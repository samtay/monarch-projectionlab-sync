# Monarch → ProjectionLab Sync

A Chrome browser extension that syncs your account balances from [Monarch Money](https://www.monarchmoney.com) to [ProjectionLab](https://app.projectionlab.com) with one click.

## How it works

1. You map each Monarch account to its matching ProjectionLab account (one-time setup)
2. On each sync, the extension fetches current balances from Monarch's API and pushes them to ProjectionLab via its Plugin API
3. Everything runs locally in your browser — your credentials never leave your machine

## Installation

1. [Download or clone this repository](https://github.com/samtay/monarch-plab-plugin) to your computer
2. Open Chrome and navigate to `chrome://extensions`
3. Enable **Developer mode** using the toggle in the top-right corner
4. Click **Load unpacked** and select the `monarch-plab-plugin` folder
5. The extension icon will appear in your toolbar

## Setup

Open the extension by clicking its icon. There are three tabs: **Connect**, **Accounts**, and **Sync**.

### 1. Connect — Monarch Money

1. Enter your Monarch Money **email** and **password**
2. Click **Connect to Monarch**
3. If your account uses two-factor authentication, a code field will appear — enter the 6-digit code from your authenticator app and click Connect again
4. On success, the header dot turns green and a "Connected" badge appears

> Your Monarch session token is stored locally in the extension. Your password is used only during login and is never stored.

### 2. Connect — ProjectionLab

1. Open [app.projectionlab.com](https://app.projectionlab.com) in a tab
2. Go to **Account Settings → Plugins**
3. Enable plugin support and copy your **Plugin API Key**
4. Paste the key into the extension and click **Save Key**

### 3. Accounts — Map your accounts

> ProjectionLab must be open in a tab for this step.

1. Go to the **Accounts** tab in the extension
2. Click **Load Accounts** — the extension fetches your accounts from both services
3. For each Monarch account shown, select the matching ProjectionLab account from the dropdown on the right. Choose **— skip —** for any accounts you don't want to sync.
4. Click **Save Mappings**

### 4. Sync

1. Go to the **Sync** tab
2. Make sure ProjectionLab is open in a tab
3. Click **Sync Now**
4. The log shows each account that was updated along with its new balance

The last sync time is displayed at the top of the Sync tab for reference.

## Troubleshooting

**"Monarch session expired. Please reconnect."**
Monarch session tokens expire periodically. Go to the Connect tab and sign in again.

**"ProjectionLab is not open."**
Open [app.projectionlab.com](https://app.projectionlab.com) in a tab before syncing or loading accounts.

**"ProjectionLab Plugin API not found."**
Make sure you've enabled plugin support in ProjectionLab's Account Settings → Plugins. If you just enabled it, refresh the ProjectionLab tab and try again.

**"Two-factor code required" but I don't use 2FA**
This can occasionally appear due to Monarch's device trust system. Try clicking Connect once more without a code entered.

**An account doesn't appear in the Monarch list**
Hidden accounts in Monarch are excluded. Unhide the account in Monarch's settings and reload accounts in the extension.

**A ProjectionLab account is missing from the dropdown**
The extension loads accounts from all four PL categories (savings, investments, assets, debts). If an account is still missing, confirm it exists in ProjectionLab's Current Finances section, then reload accounts.

## Permissions

| Permission | Why it's needed |
|---|---|
| `storage` | Save your token, API key, and account mappings locally |
| `scripting` | Inject into the ProjectionLab tab to call its Plugin API |
| `tabs` | Find the open ProjectionLab tab |
| `https://api.monarchmoney.com/*` | Fetch account balances from Monarch |
| `https://app.projectionlab.com/*` | Call the ProjectionLab Plugin API |

## Development

The extension uses Manifest V3 and has no build step or dependencies — it's plain HTML, CSS, and JavaScript.

```
background.js   Service worker: Monarch auth, GraphQL, PL injection, sync logic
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
