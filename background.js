// background.js — Service worker for Monarch → ProjectionLab Sync

// ─── Utilities ────────────────────────────────────────────────────────────────

async function getStorage(...keys) {
  return chrome.storage.local.get(keys.length === 1 ? keys[0] : keys);
}

async function setStorage(data) {
  return chrome.storage.local.set(data);
}

// ─── Monarch Access (via logged-in tab) ─────────────────────────────────────────
//
// Monarch's API sits behind bot protection that blocks requests not originating
// from a real browser page (header spoofing alone doesn't beat it). Instead of
// authenticating from the extension, we run Monarch's GraphQL queries *inside* a
// tab the user is already logged into. Those requests carry the genuine origin,
// cookies, and session token, so they pass the WAF. No login/2FA needed here.

async function findMonarchTab() {
  const tabs = await chrome.tabs.query({
    url: ['https://app.monarch.com/*', 'https://app.monarchmoney.com/*'],
  });
  return tabs[0] || null;
}

// Runs inside the Monarch page context (world: MAIN). Monarch authenticates the
// web app with an httpOnly session cookie, so issuing the GraphQL request from
// the page's own origin with `credentials: 'include'` attaches that cookie
// automatically — and because the request originates from the real page it also
// passes Monarch's bot protection. (If a bearer token is ever found in
// localStorage we include it too, but current Monarch stores none.)
//
// ALWAYS resolves to a plain, serializable object — { json } or { error } — and
// never throws, since errors thrown across the MAIN-world boundary are lost
// (they come back as a null result).
function monarchPageQuery(query, variables) {
  function deepFindToken(value, depth) {
    if (depth > 8 || value == null) return null;
    if (typeof value === 'string') {
      const s = value.trim();
      if (s.startsWith('{') || s.startsWith('[')) {
        try {
          return deepFindToken(JSON.parse(s), depth + 1);
        } catch {
          return null;
        }
      }
      return null;
    }
    if (typeof value !== 'object') return null;
    for (const [k, v] of Object.entries(value)) {
      if (k.toLowerCase() === 'token' && typeof v === 'string' && v.length > 20) {
        return v;
      }
      const found = deepFindToken(v, depth + 1);
      if (found) return found;
    }
    return null;
  }

  try {
    let token = null;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      const raw = localStorage.getItem(key) || '';
      if (
        /token/i.test(key) &&
        !/csrf|refresh|device|expo|gist|userleap|sprig/i.test(key) &&
        raw.length > 20 &&
        !raw.startsWith('{') &&
        !raw.startsWith('[')
      ) {
        token = raw.replace(/^"|"$/g, '');
        break;
      }
      const found = deepFindToken(raw, 0);
      if (found) {
        token = found;
        break;
      }
    }

    const headers = {
      accept: '*/*',
      'client-platform': 'web',
      'content-type': 'application/json',
    };
    if (token) headers.authorization = 'Token ' + token;

    // Monarch uses Django session auth, which requires the CSRF token from the
    // (non-httpOnly) csrftoken cookie echoed back in the X-CSRFToken header.
    function getCookie(name) {
      const parts = document.cookie ? document.cookie.split('; ') : [];
      for (const part of parts) {
        const eq = part.indexOf('=');
        if (eq > -1 && part.slice(0, eq) === name) {
          return decodeURIComponent(part.slice(eq + 1));
        }
      }
      return null;
    }
    const csrf = getCookie('csrftoken') || getCookie('csrf') || getCookie('XSRF-TOKEN');
    if (csrf) headers['X-CSRFToken'] = csrf;

    const apiBase = location.origin.replace('://app.', '://api.');
    return fetch(apiBase + '/graphql', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ query, variables: variables || {} }),
    })
      .then(async r => {
        const text = await r.text();
        if (r.status === 401 || r.status === 403) {
          return {
            error:
              'Monarch rejected the request (' +
              r.status +
              '). Make sure the Monarch tab is logged in (reload it if needed), then retry. ' +
              '[csrf ' +
              (csrf ? 'sent' : 'NOT FOUND') +
              '] Body: ' +
              text.slice(0, 200),
          };
        }
        if (!r.ok) {
          return { error: 'Monarch API error (' + r.status + '): ' + text.slice(0, 200) };
        }
        try {
          return { json: JSON.parse(text) };
        } catch {
          return { error: 'Monarch returned a non-JSON response: ' + text.slice(0, 200) };
        }
      })
      .catch(e => ({
        error: 'Network error calling Monarch: ' + (e && e.message ? e.message : String(e)),
      }));
  } catch (e) {
    return Promise.resolve({ error: e && e.message ? e.message : String(e) });
  }
}

// Executes a GraphQL query inside the user's logged-in Monarch tab.
async function queryMonarch(query, variables) {
  const tab = await findMonarchTab();
  if (!tab) {
    throw new Error(
      'Monarch is not open. Open https://app.monarch.com in a tab and log in, then try again.'
    );
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: monarchPageQuery,
    args: [query, variables || null],
  });

  if (results[0]?.error) {
    throw new Error(results[0].error.message);
  }

  const out = results[0]?.result;
  if (!out) {
    throw new Error(
      'No response from the Monarch tab. Reload the Monarch tab (and make sure it is logged in), then try again.'
    );
  }
  if (out.error) {
    throw new Error(out.error);
  }
  return out.json;
}

// ─── Monarch Data ─────────────────────────────────────────────────────────────

const GET_ACCOUNTS_QUERY = `
  query GetAccountBalances {
    accountTypeSummaries {
      type {
        name
        display
      }
      accounts {
        id
        displayName
        displayBalance
        isHidden
        isAsset
      }
    }
  }
`;

async function fetchMonarchAccounts() {
  const json = await queryMonarch(GET_ACCOUNTS_QUERY);

  if (json.errors?.length) {
    throw new Error(json.errors[0].message || 'GraphQL error from Monarch');
  }

  const accounts = [];
  for (const summary of json.data.accountTypeSummaries) {
    for (const acct of summary.accounts) {
      if (!acct.isHidden) {
        accounts.push({
          id: acct.id,
          name: acct.displayName,
          balance: acct.displayBalance,
          type: summary.type.display,
          typeName: summary.type.name,
          isAsset: acct.isAsset,
        });
      }
    }
  }

  return accounts;
}

// ─── ProjectionLab Integration ────────────────────────────────────────────────

async function findPLTab() {
  const tabs = await chrome.tabs.query({ url: 'https://app.projectionlab.com/*' });
  return tabs[0] || null;
}

// Runs inside the PL page context (world: MAIN) to retrieve all accounts
function plGetAccounts(apiKey) {
  if (!window.projectionlabPluginAPI) {
    throw new Error(
      'ProjectionLab Plugin API not found. ' +
        'Enable it under Account Settings → Plugins in ProjectionLab.'
    );
  }
  return window.projectionlabPluginAPI.exportData({ key: apiKey }).then(data => {
    const today = (data && data.today) || {};
    return [
      ...(today.savingsAccounts || []),
      ...(today.investmentAccounts || []),
      ...(today.assets || []),
      ...(today.debts || []),
    ].map(a => ({ id: a.id, name: a.name }));
  });
}

// Runs inside the PL page context to push balance updates
function plUpdateAccounts(updates, apiKey) {
  const api = window.projectionlabPluginAPI;
  if (!api) throw new Error('ProjectionLab Plugin API not found.');

  return updates.reduce((chain, update) => {
    return chain.then(results =>
      api
        .updateAccount(update.plId, { balance: update.balance }, { key: apiKey })
        .then(() => [...results, { ...update, success: true }])
        .catch(err => [...results, { ...update, success: false, error: err.message }])
    );
  }, Promise.resolve([]));
}

async function fetchPLAccounts(plApiKey) {
  const tab = await findPLTab();
  if (!tab) {
    throw new Error(
      'ProjectionLab is not open. Please open https://app.projectionlab.com in a tab first.'
    );
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: plGetAccounts,
    args: [plApiKey],
  });

  if (results[0]?.error) {
    throw new Error(results[0].error.message);
  }

  return results[0].result;
}

async function pushBalancesToPL({ plApiKey, updates }) {
  const tab = await findPLTab();
  if (!tab) {
    throw new Error('ProjectionLab is not open. Please open it in a tab and try again.');
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: plUpdateAccounts,
    args: [updates, plApiKey],
  });

  if (results[0]?.error) {
    throw new Error(results[0].error.message);
  }

  return results[0].result;
}

// ─── Sync ─────────────────────────────────────────────────────────────────────

// Monarch uses 'credit' as the type name for credit cards (distinct from loans/mortgages).
function isCreditCard(mapping) {
  const name = (mapping.typeName || '').toLowerCase();
  return name === 'credit' || name === 'credit_card';
}

async function runSync() {
  const stored = await getStorage(['plApiKey', 'accountMappings']);

  if (!stored.plApiKey) throw new Error('ProjectionLab API key not set. Go to the Connect tab.');
  if (!stored.accountMappings?.length) {
    throw new Error('No account mappings configured. Go to the Accounts tab.');
  }

  // Fetch current balances from Monarch (runs inside your logged-in Monarch tab)
  const monarchAccounts = await fetchMonarchAccounts();
  const balanceById = new Map(monarchAccounts.map(a => [a.id, a.balance]));

  // Group mappings by PL account, summing balances when multiple Monarch accounts
  // point at the same PL account (e.g. two joint checking accounts → one PL entry).
  const plGroups = new Map(); // plId → { plId, plName, balance, monarchNames[] }

  for (const m of stored.accountMappings) {
    if (!m.monarchId || !m.plId || !balanceById.has(m.monarchId)) continue;
    // Only credit cards subtract — other liabilities (mortgages, loans) stay positive
    const raw = balanceById.get(m.monarchId);
    const signed = isCreditCard(m) ? -raw : raw;
    if (plGroups.has(m.plId)) {
      const group = plGroups.get(m.plId);
      group.balance += signed;
      group.monarchNames.push(m.monarchName);
    } else {
      plGroups.set(m.plId, {
        plId: m.plId,
        plName: m.plName,
        balance: signed,
        monarchNames: [m.monarchName],
      });
    }
  }

  const updates = [...plGroups.values()];

  if (updates.length === 0) {
    return { synced: 0, skipped: stored.accountMappings.length, results: [] };
  }

  const results = await pushBalancesToPL({ plApiKey: stored.plApiKey, updates });
  const synced = results.filter(r => r.success).length;
  const skipped = stored.accountMappings.length - updates.length;

  await setStorage({ lastSyncTime: Date.now() });

  return { synced, skipped, results };
}

// ─── Message Handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  dispatch(message)
    .then(sendResponse)
    .catch(err => sendResponse({ error: err.message }));
  return true; // keep channel open for async response
});

async function dispatch(message) {
  const { type, payload = {} } = message;

  switch (type) {
    case 'CONNECT_MONARCH': {
      // Verify we can reach Monarch through the user's logged-in tab.
      const accounts = await fetchMonarchAccounts();
      await setStorage({ monarchConnected: true });
      return { connected: true, accountCount: accounts.length };
    }

    case 'DISCONNECT_MONARCH': {
      await chrome.storage.local.remove('monarchConnected');
      return { success: true };
    }

    case 'FETCH_MONARCH_ACCOUNTS': {
      return fetchMonarchAccounts();
    }

    case 'FETCH_PL_ACCOUNTS': {
      const { plApiKey } = await getStorage('plApiKey');
      const key = plApiKey || payload.plApiKey;
      if (!key) throw new Error('ProjectionLab API key not configured.');
      return fetchPLAccounts(key);
    }

    case 'SAVE_PL_API_KEY': {
      await setStorage({ plApiKey: payload.plApiKey });
      return { success: true };
    }

    case 'SAVE_MAPPINGS': {
      await setStorage({ accountMappings: payload.mappings });
      return { success: true };
    }

    case 'SYNC': {
      return runSync();
    }

    case 'GET_STATUS': {
      const s = await getStorage(['monarchConnected', 'plApiKey', 'accountMappings', 'lastSyncTime']);
      return {
        connected: !!s.monarchConnected,
        plConfigured: !!s.plApiKey,
        mappingCount: s.accountMappings?.length || 0,
        lastSyncTime: s.lastSyncTime || null,
      };
    }

    default:
      throw new Error(`Unknown message type: ${type}`);
  }
}
