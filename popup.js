// popup.js

// ─── Messaging ────────────────────────────────────────────────────────────────

function send(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, response => {
      if (chrome.runtime.lastError) {
        return reject(new Error(chrome.runtime.lastError.message));
      }
      if (response?.error) {
        return reject(new Error(response.error));
      }
      resolve(response);
    });
  });
}

// ─── Formatting ───────────────────────────────────────────────────────────────

function fmtCurrency(value) {
  if (value === null || value === undefined) return '';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.abs(value));
}

function fmtDate(ts) {
  if (!ts) return 'Never';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// ─── Alert Helper ─────────────────────────────────────────────────────────────

function showAlert(el, text, type) {
  el.textContent = text;
  el.className = `alert ${type}`;
  el.classList.remove('hidden');
}

function hideAlert(el) {
  el.className = 'alert hidden';
  el.textContent = '';
}

// ─── Tab Switching ────────────────────────────────────────────────────────────

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const id = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.panel').forEach(p => {
      p.classList.toggle('active', p.id === `panel-${id}`);
    });
    if (id === 'sync') refreshSyncInfo();
  });
});

// ─── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  try {
    const status = await send('GET_STATUS');
    applyStatus(status);

    // Pre-fill PL key input if already saved
    const stored = await chrome.storage.local.get('plApiKey');
    if (stored.plApiKey) {
      document.getElementById('plApiKey').value = stored.plApiKey;
      document.getElementById('plBadge').classList.remove('hidden');
    }
  } catch (e) {
    console.error('[Monarch Sync] init error:', e);
  }
}

function applyStatus(status) {
  const dot = document.getElementById('statusDot');
  dot.classList.toggle('connected', status.connected);
  dot.title = status.connected ? 'Monarch: connected' : 'Monarch: not connected';

  document.getElementById('monarchConnected').classList.toggle('hidden', !status.connected);
  document.getElementById('monarchForm').classList.toggle('hidden', status.connected);
  document.getElementById('monarchBadge').classList.toggle('hidden', !status.connected);
}

// ─── Connect Tab ──────────────────────────────────────────────────────────────

const connectBtn = document.getElementById('connectBtn');
const disconnectBtn = document.getElementById('disconnectBtn');
const monarchStatusEl = document.getElementById('monarchStatus');
const mfaField = document.getElementById('mfaField');

connectBtn.addEventListener('click', async () => {
  const email = document.getElementById('monarchEmail').value.trim();
  const password = document.getElementById('monarchPassword').value;
  const mfaCode = document.getElementById('monarchMfa').value.trim();

  if (!email || !password) {
    showAlert(monarchStatusEl, 'Please enter your email and password.', 'error');
    return;
  }

  connectBtn.disabled = true;
  showAlert(monarchStatusEl, 'Signing in to Monarch…', 'loading');

  try {
    const result = await send('LOGIN_MONARCH', { email, password, mfaCode: mfaCode || null });

    if (result.mfaRequired) {
      mfaField.classList.remove('hidden');
      document.getElementById('monarchMfa').focus();
      showAlert(monarchStatusEl, 'Two-factor code required. Enter the 6-digit code from your authenticator app, then click Connect again.', 'info');
      connectBtn.disabled = false;
      return;
    }

    // Success
    hideAlert(monarchStatusEl);
    applyStatus({ connected: true });
  } catch (e) {
    showAlert(monarchStatusEl, e.message, 'error');
  } finally {
    connectBtn.disabled = false;
  }
});

disconnectBtn.addEventListener('click', async () => {
  await send('DISCONNECT_MONARCH');
  document.getElementById('monarchEmail').value = '';
  document.getElementById('monarchPassword').value = '';
  document.getElementById('monarchMfa').value = '';
  mfaField.classList.add('hidden');
  applyStatus({ connected: false });
});

const savePlKeyBtn = document.getElementById('savePlKeyBtn');
const plStatusEl = document.getElementById('plStatus');

savePlKeyBtn.addEventListener('click', async () => {
  const key = document.getElementById('plApiKey').value.trim();
  if (!key) {
    showAlert(plStatusEl, 'Please enter your ProjectionLab API key.', 'error');
    return;
  }

  savePlKeyBtn.disabled = true;
  try {
    await send('SAVE_PL_API_KEY', { plApiKey: key });
    document.getElementById('plBadge').classList.remove('hidden');
    showAlert(plStatusEl, 'API key saved.', 'success');
  } catch (e) {
    showAlert(plStatusEl, e.message, 'error');
  } finally {
    savePlKeyBtn.disabled = false;
  }
});

// ─── Accounts Tab ─────────────────────────────────────────────────────────────

let monarchAccounts = [];
let plAccounts = [];

const loadAccountsBtn = document.getElementById('loadAccountsBtn');
const accountsStatusEl = document.getElementById('accountsStatus');
const saveMappingsBtn = document.getElementById('saveMappingsBtn');

loadAccountsBtn.addEventListener('click', async () => {
  loadAccountsBtn.disabled = true;
  document.getElementById('mappingTable').innerHTML = '';
  saveMappingsBtn.classList.add('hidden');

  try {
    showAlert(accountsStatusEl, 'Fetching accounts from Monarch…', 'loading');
    monarchAccounts = await send('FETCH_MONARCH_ACCOUNTS');

    showAlert(accountsStatusEl, 'Fetching accounts from ProjectionLab…', 'loading');
    plAccounts = await send('FETCH_PL_ACCOUNTS');

    showAlert(
      accountsStatusEl,
      `Loaded ${monarchAccounts.length} Monarch account${monarchAccounts.length !== 1 ? 's' : ''} and ${plAccounts.length} ProjectionLab account${plAccounts.length !== 1 ? 's' : ''}.`,
      'success'
    );

    await renderMappings();
    saveMappingsBtn.classList.remove('hidden');
  } catch (e) {
    showAlert(accountsStatusEl, e.message, 'error');
  } finally {
    loadAccountsBtn.disabled = false;
  }
});

async function renderMappings() {
  const container = document.getElementById('mappingTable');
  container.innerHTML = '';

  const stored = await chrome.storage.local.get('accountMappings');
  const savedMap = new Map((stored.accountMappings || []).map(m => [m.monarchId, m.plId]));

  // Sort: mapped accounts first, then by name
  const sorted = [...monarchAccounts].sort((a, b) => {
    const aHas = savedMap.has(a.id) ? 0 : 1;
    const bHas = savedMap.has(b.id) ? 0 : 1;
    return aHas - bHas || a.name.localeCompare(b.name);
  });

  const plOptions = plAccounts
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(pl => `<option value="${escHtml(pl.id)}" data-name="${escHtml(pl.name)}">${escHtml(pl.name)}</option>`)
    .join('');

  for (const acct of sorted) {
    const balanceClass = acct.balance >= 0 ? 'positive' : 'negative';
    const balanceStr = (acct.balance < 0 ? '-' : '') + fmtCurrency(acct.balance);
    const savedPlId = savedMap.get(acct.id) || '';

    const row = document.createElement('div');
    row.className = 'mapping-row';
    row.innerHTML = `
      <div class="monarch-info">
        <div class="monarch-name" title="${escHtml(acct.name)}">${escHtml(acct.name)}</div>
        <div class="monarch-meta">
          <span class="monarch-type">${escHtml(acct.type)}</span>
          <span class="monarch-balance ${balanceClass}">${balanceStr}</span>
        </div>
      </div>
      <span class="arrow-icon">→</span>
      <select
        class="pl-select"
        data-monarch-id="${escHtml(acct.id)}"
        data-monarch-name="${escHtml(acct.name)}"
      >
        <option value="">— skip —</option>
        ${plOptions}
      </select>
    `;

    // Pre-select saved mapping
    const select = row.querySelector('.pl-select');
    if (savedPlId) {
      const opt = [...select.options].find(o => o.value === savedPlId);
      if (opt) opt.selected = true;
    }

    container.appendChild(row);
  }
}

saveMappingsBtn.addEventListener('click', async () => {
  const rows = document.querySelectorAll('.pl-select');
  const mappings = [];

  rows.forEach(sel => {
    if (sel.value) {
      const opt = sel.options[sel.selectedIndex];
      mappings.push({
        monarchId: sel.dataset.monarchId,
        monarchName: sel.dataset.monarchName,
        plId: sel.value,
        plName: opt.dataset.name || opt.text,
      });
    }
  });

  saveMappingsBtn.disabled = true;
  try {
    await send('SAVE_MAPPINGS', { mappings });
    showAlert(
      accountsStatusEl,
      `Saved ${mappings.length} mapping${mappings.length !== 1 ? 's' : ''}.`,
      'success'
    );
  } catch (e) {
    showAlert(accountsStatusEl, e.message, 'error');
  } finally {
    saveMappingsBtn.disabled = false;
  }
});

// ─── Sync Tab ─────────────────────────────────────────────────────────────────

async function refreshSyncInfo() {
  try {
    const status = await send('GET_STATUS');
    document.getElementById('lastSyncTime').textContent = fmtDate(status.lastSyncTime);

    const countEl = document.getElementById('mappingCount');
    if (status.mappingCount > 0) {
      countEl.textContent = status.mappingCount;
      countEl.className = 'info-value';
    } else {
      countEl.textContent = 'None — configure in Accounts tab';
      countEl.className = 'info-value warn';
    }
  } catch (e) {
    console.error('[Monarch Sync] refreshSyncInfo:', e);
  }
}

const syncNowBtn = document.getElementById('syncNowBtn');
const syncStatusEl = document.getElementById('syncStatus');
const syncLogEl = document.getElementById('syncLog');

syncNowBtn.addEventListener('click', async () => {
  syncNowBtn.disabled = true;
  syncLogEl.innerHTML = '';
  showAlert(syncStatusEl, 'Syncing balances…', 'loading');

  try {
    const result = await send('SYNC');

    const msg =
      result.synced === 0
        ? 'No accounts were updated.'
        : `Successfully updated ${result.synced} account${result.synced !== 1 ? 's' : ''}.` +
          (result.skipped > 0 ? ` (${result.skipped} skipped — no match found in Monarch)` : '');

    showAlert(syncStatusEl, msg, result.synced > 0 ? 'success' : 'info');

    for (const item of result.results) {
      const div = document.createElement('div');
      div.className = `log-item ${item.success ? 'success' : 'error'}`;
      if (item.success) {
        const sources = Array.isArray(item.monarchNames)
          ? item.monarchNames.map(escHtml).join(' + ')
          : escHtml(item.monarchName);
        div.innerHTML = `<span class="log-icon">✓</span><span>${sources} → ${escHtml(item.plName)}: <strong>${fmtCurrency(item.balance)}</strong></span>`;
      } else {
        div.innerHTML = `<span class="log-icon">✗</span><span>${escHtml(item.plName)}: ${escHtml(item.error || 'Unknown error')}</span>`;
      }
      syncLogEl.appendChild(div);
    }

    document.getElementById('lastSyncTime').textContent = fmtDate(Date.now());
  } catch (e) {
    showAlert(syncStatusEl, e.message, 'error');
  } finally {
    syncNowBtn.disabled = false;
  }
});

// ─── Utilities ────────────────────────────────────────────────────────────────

function escHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

init();
