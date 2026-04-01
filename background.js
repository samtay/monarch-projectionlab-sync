// background.js — Service worker for Monarch → ProjectionLab Sync

// Monarch migrated from api.monarchmoney.com to api.monarch.com; try new endpoint first.
const MONARCH_GRAPHQL = 'https://api.monarch.com/graphql';
const MONARCH_AUTH = 'https://api.monarch.com/auth/login/';
const MONARCH_AUTH_FALLBACK = 'https://api.monarchmoney.com/auth/login/';
const MONARCH_GRAPHQL_FALLBACK = 'https://api.monarchmoney.com/graphql';

// ─── Utilities ────────────────────────────────────────────────────────────────

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function getStorage(...keys) {
  return chrome.storage.local.get(keys.length === 1 ? keys[0] : keys);
}

async function setStorage(data) {
  return chrome.storage.local.set(data);
}

// ─── Monarch Auth ─────────────────────────────────────────────────────────────

async function monarchAuthFetch(url, bodyObj) {
  return fetch(url, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'client-platform': 'web',
      'content-type': 'application/json',
      Origin: 'https://app.monarchmoney.com',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    body: JSON.stringify(bodyObj),
  });
}

async function loginMonarch({ email, password, mfaCode }) {
  const stored = await getStorage('deviceUuid');
  const deviceUuid = stored.deviceUuid || generateUUID();
  if (!stored.deviceUuid) {
    await setStorage({ deviceUuid });
  }

  const loginBody = {
    username: email,
    password,
    device_uuid: deviceUuid,
    trusted_device: false,
    supports_mfa: true,
    supports_email_otp: true,
    supports_recaptcha: false,
    totp: mfaCode || null,
  };

  // Try new endpoint, fall back to legacy if network-level failure
  let response;
  try {
    response = await monarchAuthFetch(MONARCH_AUTH, loginBody);
  } catch {
    response = await monarchAuthFetch(MONARCH_AUTH_FALLBACK, loginBody);
  }

  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    // Check for MFA requirement
    if (
      response.status === 403 ||
      body.mfa_required ||
      body.detail?.toLowerCase().includes('mfa') ||
      body.detail?.toLowerCase().includes('two-factor')
    ) {
      return { mfaRequired: true };
    }
    throw new Error(body.detail || body.message || `Login failed (${response.status})`);
  }

  if (body.mfa_required || body.isMFARequired) {
    return { mfaRequired: true };
  }

  if (!body.token) {
    throw new Error('Login response did not include a token.');
  }

  await setStorage({ monarchToken: body.token });
  return { token: body.token };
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

async function monarchGraphqlFetch(url, token, body) {
  return fetch(url, {
    method: 'POST',
    headers: {
      accept: '*/*',
      authorization: `Token ${token}`,
      'client-platform': 'web',
      'content-type': 'application/json',
      Origin: 'https://app.monarchmoney.com',
    },
    body: JSON.stringify(body),
  });
}

async function fetchMonarchAccounts(token) {
  const gqlBody = { query: GET_ACCOUNTS_QUERY };

  let response;
  try {
    response = await monarchGraphqlFetch(MONARCH_GRAPHQL, token, gqlBody);
  } catch {
    response = await monarchGraphqlFetch(MONARCH_GRAPHQL_FALLBACK, token, gqlBody);
  }

  if (response.status === 401 || response.status === 403) {
    // Clear stale token
    await chrome.storage.local.remove('monarchToken');
    throw new Error('Monarch session expired. Please reconnect in the Connect tab.');
  }

  if (!response.ok) {
    throw new Error(`Monarch API error (${response.status})`);
  }

  const json = await response.json();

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

async function runSync() {
  const stored = await getStorage(['monarchToken', 'plApiKey', 'accountMappings']);

  if (!stored.monarchToken) throw new Error('Not connected to Monarch. Go to the Connect tab.');
  if (!stored.plApiKey) throw new Error('ProjectionLab API key not set. Go to the Connect tab.');
  if (!stored.accountMappings?.length) {
    throw new Error('No account mappings configured. Go to the Accounts tab.');
  }

  // Fetch current balances from Monarch
  const monarchAccounts = await fetchMonarchAccounts(stored.monarchToken);
  const balanceById = new Map(monarchAccounts.map(a => [a.id, a.balance]));

  // Group mappings by PL account, summing balances when multiple Monarch accounts
  // point at the same PL account (e.g. two joint checking accounts → one PL entry).
  const plGroups = new Map(); // plId → { plId, plName, balance, monarchNames[] }

  for (const m of stored.accountMappings) {
    if (!m.monarchId || !m.plId || !balanceById.has(m.monarchId)) continue;
    const balance = balanceById.get(m.monarchId);
    if (plGroups.has(m.plId)) {
      const group = plGroups.get(m.plId);
      group.balance += balance;
      group.monarchNames.push(m.monarchName);
    } else {
      plGroups.set(m.plId, {
        plId: m.plId,
        plName: m.plName,
        balance,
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
    case 'LOGIN_MONARCH': {
      const result = await loginMonarch(payload);
      return result;
    }

    case 'DISCONNECT_MONARCH': {
      await chrome.storage.local.remove('monarchToken');
      return { success: true };
    }

    case 'FETCH_MONARCH_ACCOUNTS': {
      const { monarchToken } = await getStorage('monarchToken');
      if (!monarchToken) throw new Error('Not connected to Monarch.');
      return fetchMonarchAccounts(monarchToken);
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
      const s = await getStorage(['monarchToken', 'plApiKey', 'accountMappings', 'lastSyncTime']);
      return {
        connected: !!s.monarchToken,
        plConfigured: !!s.plApiKey,
        mappingCount: s.accountMappings?.length || 0,
        lastSyncTime: s.lastSyncTime || null,
      };
    }

    default:
      throw new Error(`Unknown message type: ${type}`);
  }
}
