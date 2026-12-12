# Brume — Hide My Email for Raycast

[![CI](https://github.com/guillaume-ernst/brume/actions/workflows/ci.yml/badge.svg)](https://github.com/guillaume-ernst/brume/actions/workflows/ci.yml)

Tired of endlessly navigating through System Settings to create a new iCloud Hide My Email address? Brume lets you create, list and manage your aliases straight from Raycast.

> **Fork note:** this project is an actively maintained continuation of [svenhofman's Hide My Email extension](https://github.com/svenhofman/hidemyemail-raycast-extension). Authentication uses Apple's current **SRP-6a** protocol (restored after the Oct 2024 migration, via the [timlaing/pyicloud](https://github.com/timlaing/pyicloud) reference), with a session-cookie fallback.

## Setup

### Option 1 — Credentials (recommended)

1. Open Raycast, run any Brume command, press `Cmd + ,` to open **Extension Preferences**
2. Fill in **Apple ID** with your iCloud email
3. Fill in **iCloud Password** with an **app-specific password** created at [account.apple.com](https://account.apple.com) → Sign-In and Security → App-Specific Passwords
4. Run a command — sign-in is automatic from then on

An app-specific password skips two-factor authentication entirely and can be revoked independently of your account. Your regular account password also works, but may prompt for a 2FA code on first login.

### Option 2 — Browser session (fallback)

If credential login fails (e.g., Apple changed the protocol again):

1. Sign in to `icloud.com` in your browser (check **"Trust this browser"** at 2FA for a ~2-month session)
2. Run a Brume command → on the setup screen, press `Cmd + I` (**Import Session from Browser**) — supported: Firefox, Chrome, Brave, Edge, Arc, Chromium. macOS may prompt once for Keychain access ("Safe Storage").
3. Alternatively, paste the full `Cookie` header of an `icloud.com` request (DevTools → Network tab → Request Headers) into the **iCloud Session Cookie** preference.

The imported cookie refreshes automatically as long as the same browser session stays alive.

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
