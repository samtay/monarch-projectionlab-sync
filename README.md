# Monarch → ProjectionLab Sync

A Chrome browser extension that syncs your account balances from [Monarch Money](https://www.monarchmoney.com) to [ProjectionLab](https://app.projectionlab.com) with one click.

## How it works

1. You map each Monarch account to its matching ProjectionLab account (one-time setup)
2. On each sync, the extension reads current balances from your open, logged-in Monarch tab and pushes them to ProjectionLab via its Plugin API
3. Everything runs locally in your browser — the extension never sees your Monarch password or two-factor code

> **Why a Monarch tab must be open:** Monarch's API is behind bot protection that rejects requests not coming from a real browser session. Rather than logging in (which gets blocked), the extension runs Monarch's balance query *inside* a tab you're already signed into, reusing that session. This is the same approach it already uses for ProjectionLab.

## Installation

1. [Download or clone this repository](https://github.com/samtay/monarch-plab-plugin) to your computer
2. Open Chrome and navigate to `chrome://extensions`
3. Enable **Developer mode** using the toggle in the top-right corner
4. Click **Load unpacked** and select the `monarch-plab-plugin` folder
5. The extension icon will appear in your toolbar

## Setup

Open the extension by clicking its icon. There are three tabs: **Connect**, **Accounts**, and **Sync**.

### 1. Connect — Monarch Money

1. Open [app.monarch.com](https://app.monarch.com) in a tab and log in normally (including two-factor, in Monarch's own UI)
2. In the extension's **Connect** tab, click **Connect to Monarch**
3. The extension verifies it can reach Monarch through your tab and reports how many accounts it found
4. On success, the header dot turns green and a "Connected" badge appears

> The extension never handles your Monarch password or two-factor code — it reuses the session from your logged-in Monarch tab. Keep that tab open when loading accounts or syncing.

### 2. Connect — ProjectionLab

1. Open [app.projectionlab.com](https://app.projectionlab.com) in a tab
2. Go to **Account Settings → Plugins**
3. Enable plugin support and copy your **Plugin API Key**
4. Paste the key into the extension and click **Save Key**

### 3. Accounts — Map your accounts

> Both Monarch and ProjectionLab must be open in tabs (and logged in) for this step.

1. Go to the **Accounts** tab in the extension
2. Click **Load Accounts** — the extension fetches your accounts from both services
3. For each Monarch account shown, select the matching ProjectionLab account from the dropdown on the right. Choose **— skip —** for any accounts you don't want to sync.
4. Click **Save Mappings**

### 4. Sync

1. Go to the **Sync** tab
2. Make sure both Monarch and ProjectionLab are open in tabs (and logged in)
3. Click **Sync Now**
4. The log shows each account that was updated along with its new balance

The last sync time is displayed at the top of the Sync tab for reference.

## Troubleshooting

**"Monarch is not open."**
Open [app.monarch.com](https://app.monarch.com) in a tab and log in before connecting, loading accounts, or syncing.

**"Could not find your Monarch session in this tab."**
You're not logged in to Monarch in the open tab, or your session has lapsed. Reload the Monarch tab and sign in, then try again.

**"Monarch rejected the request (401/403)."**
Your Monarch session in the tab has expired. Reload the Monarch tab, log in again, and retry.

**"ProjectionLab is not open."**
Open [app.projectionlab.com](https://app.projectionlab.com) in a tab before syncing or loading accounts.

**"ProjectionLab Plugin API not found."**
Make sure you've enabled plugin support in ProjectionLab's Account Settings → Plugins. If you just enabled it, refresh the ProjectionLab tab and try again.

**An account doesn't appear in the Monarch list**
Hidden accounts in Monarch are excluded. Unhide the account in Monarch's settings and reload accounts in the extension.

**A ProjectionLab account is missing from the dropdown**
The extension loads accounts from all four PL categories (savings, investments, assets, debts). If an account is still missing, confirm it exists in ProjectionLab's Current Finances section, then reload accounts.

## Permissions

| Permission | Why it's needed |
|---|---|
| `storage` | Save your connection state, API key, and account mappings locally |
| `scripting` | Inject into the Monarch and ProjectionLab tabs to read balances and call the PL Plugin API |
| `tabs` | Find the open Monarch and ProjectionLab tabs |
| `https://app.monarch.com/*`, `https://app.monarchmoney.com/*` | Read account balances from your logged-in Monarch session |
| `https://api.monarch.com/*`, `https://api.monarchmoney.com/*` | Monarch's GraphQL endpoint, called from within the Monarch tab |
| `https://app.projectionlab.com/*` | Call the ProjectionLab Plugin API |

## Development

The extension uses Manifest V3 and has no build step or dependencies — it's plain HTML, CSS, and JavaScript.

```
background.js   Service worker: Monarch + PL tab injection, GraphQL, sync logic
popup.html      Three-tab popup UI
popup.css       Styles
popup.js        Popup logic and messaging
manifest.json   Extension manifest
icons/          PNG icons (regenerate with: python3 icons/generate.py)
```

To regenerate the icons after modifying `icons/generate.py`:

```bash
python3 icons/generate.py
```
