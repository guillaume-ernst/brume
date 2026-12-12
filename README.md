# Brume — Hide My Email for Raycast

[![CI](https://github.com/guillaume-ernst/brume/actions/workflows/ci.yml/badge.svg)](https://github.com/guillaume-ernst/brume/actions/workflows/ci.yml)

Tired of endlessly navigating through System Settings to create a new iCloud Hide My Email address? Brume lets you create, list and manage your aliases straight from Raycast.

> **Fork note:** this project is an actively maintained continuation of [svenhofman's Hide My Email extension](https://github.com/svenhofman/hidemyemail-raycast-extension). Apple's SRP-based login no longer works, so Brume authenticates with **session cookie injection** instead.

## Setup (Required)

Since Apple changed their authentication protocol, you must provide a browser session cookie:

### Step 1: Extract Your Cookie

1. Open a **regular browser window** (not private/incognito — you want the longer session)
2. Navigate to `https://icloud.com` and log in
3. **Critical:** When prompted for 2FA, check **"Trust this browser"** (extends session to ~2 months)
4. Open Developer Tools (`F12` or `Cmd+Option+I`)
5. Go to the **Network** tab
6. Click around in iCloud (open Mail, Drive, etc.) to generate some requests — or just refresh the page
7. Find the cookie (see browser-specific instructions below)

#### Chrome

1. In the Network tab, click any request to `icloud.com` or `setup.icloud.com`
2. In the right panel, click the **Headers** tab
3. Scroll down to the **Request Headers** section (not Response Headers!)
4. Find the row labeled `cookie:` — right-click it → **Copy value**

#### Safari

1. In the Network tab, click any request (e.g., `getToken`, `getFamilyDetails`, or anything to `setup.icloud.com`)
2. A details panel will appear
3. Look for **Request Headers**
4. Find the `Cookie:` line and copy everything after it

> **Note:** `document.cookie` in the Console won't work — Apple's auth cookies are HttpOnly and invisible to JavaScript. You must use the Network tab.

### Step 2: Configure the Extension

1. Open Raycast
2. Search for "Brume" and run any command
3. Press `Cmd + ,` to open **Extension Preferences**
4. Paste your cookie into the **"iCloud Session Cookie"** field
5. Press `Esc` and run the command again

### Refreshing the Cookie

When the extension shows *"Session expired"*:

1. Repeat **Step 1** above
2. Press `Cmd + ,` while the extension is active
3. Paste the new cookie and run again

---

## Commands

### List Emails

Provides an interface for managing all generated iCloud Hide My Email addresses.

### Create New Email

A quick way to generate a new iCloud Hide My Email address.

## Screenshots

<p align="center">
  <img src="metadata/brume-1.png" alt="Screenshot 1" width="49%">
  <img src="metadata/brume-2.png" alt="Screenshot 2" width="49%">
</p>
<p align="center">
  <img src="metadata/brume-3.png" alt="Screenshot 3" width="49%">
  <img src="metadata/brume-4.png" alt="Screenshot 4" width="49%">
</p>

---

## Development

```bash
# Install dependencies
npm install

# Run unit tests
npm test

# Lint (ESLint flat config + Prettier)
npm run lint

# Build extension
npm run build

# Dev mode (hot reload)
npm run dev

# Import into Raycast
# Open Raycast → Extensions → Import Extension → Select this directory
```

CI runs `npm run lint`, `npm test` and `npm run build` on every push and pull request.

See [ARCHITECTURE.md](ARCHITECTURE.md) for an overview of the codebase and [AGENTS.md](AGENTS.md) for agent-facing development notes.

## Acknowledgments

- Original extension by [svenhofman](https://github.com/svenhofman/hidemyemail-raycast-extension)
- iCloud API derived from [pyiCloud](https://github.com/picklepete/pyicloud/tree/master)
