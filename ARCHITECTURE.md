# ARCHITECTURE.md

## Overview

Brume is a two-command Raycast extension that wraps Apple's private iCloud web API for **Hide My Email** (HME). There is no public SDK: every call is an authenticated HTTP request to `*.icloud.com` endpoints reverse-engineered from the iCloud web app (reference implementation: [timlaing/pyicloud](https://github.com/timlaing/pyicloud)).

```
list-emails.tsx ─┐
                 ├─► Login (components/Login.tsx) ─► iCloudService ─► iCloudSession ─► axios + tough-cookie
create-new-email ┘         (auth gate)                    │                  │            (+ interceptors)
                 │                                        │                  │
                 └─► forms (AddressForm, MetaDataForm)    ▼                  ▼
                                               hideMyEmail service    LocalStorage
                                               (HME endpoints)     (session + jar)
```

## Layers

### Command entrypoints (`src/*.tsx`)

One file per `commands[].name` in `package.json`. Each renders `<Login>` until it receives an authenticated `iCloudService`, then its own UI. All side effects go through `service.hideMyEmail` — components never call axios directly.

### `iCloudService` / `iCloudSession` (`src/api/connect.ts`)

The seam between UI and Apple.

- `iCloudSession` owns the `AxiosInstance` (wrapped by `axios-cookiejar-support` over a `tough-cookie` jar), a 5s timeout, and two response interceptors:
  1. resolve `409` (Apple's "action needed" status) instead of rejecting;
  2. verbose error logging of request/response.
- `iCloudSession.request()` is the only egress point: after every response it harvests `X-Apple-*`/`scnt` headers into `sessionData`, then persists `sessionData` and the serialized jar to `LocalStorage` (unless `updateLocalStorage = false`, used by HME calls).
- `iCloudService` holds `appleID` (defaults to `"cookie-session-user"`, only used for storage keys), `sessionData`, `webservices`, and `data` (the `validate` response: `dsInfo`, `webservices`). `hideMyEmail` lazily builds a `HideMyEmailService` from `webservices["premiummailsettings"].url`.

### `HideMyEmailService` (`src/api/hide-my-email.ts`)

Thin endpoint wrapper. Reads hit `v2/hme/list`; writes hit `v1/hme/{generate,reserve,deactivate,reactivate,updateMetaData,delete}`. All requests must carry `Content-Type: application/json`. Failures surface as `iCloudAPIResponseError` when `response.data.success === false`.

### Errors (`src/api/errors.ts`)

`iCloudError` base → `iCloudAPIResponseError` (with `iCloudServiceNotActivatedError` subtype), `iCloudFailedLoginError`, `iCloudNetworkError`. `iCloudSession.getError()` maps `AxiosError` + Apple's error payload to these, using `ERROR_MAPPINGS` for known codes.

## Authentication

`iCloudService.authenticate()` tries each mechanism in order; first success populates `data.webservices`:

1. **Stored session token** — if `sessionData.sessionToken` exists (previous SRP login), `POST /setup/ws/1/validate` reuses it.
2. **SRP-6a password login** — with a password (preference `applePassword` or the interactive `LoginForm`): `GET {idmsa}/authorize/signin` → `POST {idmsa}/signin/init` (sends client public `A`, receives `salt`, `b`, `c`, `iteration`, `protocol`) → `POST {idmsa}/signin/complete` (`m1`/`m2` proofs + `trustTokens`) → `POST /setup/ws/1/accountLogin`. The `protocol` field selects the key derivation: `s2k` uses `sha256(pw).digest()` as the PBKDF2 input, `s2k_fo` (Apple's Oct 2024 SRP-6a variant) uses `sha256(pw).hex().encode()`. App-specific passwords skip 2FA; account passwords may require the `TwoFactorAuthForm` flow (`verify/trusteddevice/securitycode` → `2sv/trust` → re-login).
3. **Injected session cookie** — the `sessionCookie` preference or the `browserCookie` LocalStorage entry, attached by a request interceptor scoped to `icloud.com`/`*.icloud.com` hosts (`maxRedirects: 0`, error logs redact `cookie`/`set-cookie`/`scnt`/`x-apple-*`).
4. **Browser cookie extraction** — when the injected cookie is rejected, `browser-cookies.ts` reads the local browsers' cookie stores (Firefox `cookies.sqlite` plaintext; Chromium-family AES-128-CBC decrypted with the `<Browser> Safe Storage` Keychain item), persists the fresh header to `browserCookie`, and retries once.

Storage keys are namespaced by `appleID` (`"<appleID>.session"`, `"<appleID>.cookies"`); cookie mode uses the literal identity `"cookie-session-user"`.

When nothing works, `components/Login.tsx` renders a setup view offering the preferences (credentials or cookie), an `Import Session from Browser` action, and `icloud.com`.

## State & persistence

| Where | What |
|---|---|
| `LocalStorage["<appleID>.session"]` | `sessionData`: harvested `X-Apple-*`/`scnt` tokens |
| `LocalStorage["<appleID>.cookies"]` | serialized `tough-cookie` jar |
| Extension preference `appleID` / `applePassword` | SRP-6a credentials (password stored as Raycast password pref) |
| Extension preference `sessionCookie` | manually injected `Cookie` header (fallback path) |
| `LocalStorage["browserCookie"]` | cookie header extracted from a local browser |
| Command preference `sortByCreationDate` | list ordering toggle |

In-memory only: `webservices`, `data`/`dsInfo`, the alias list — re-fetched per command run.

## Data model

```ts
HideMyEmail {
  anonymousId       // opaque id used by all v1 mutations
  hme               // the generated alias address
  label, note       // user metadata (≤256 / ≤2048 chars)
  forwardToEmail    // real inbox
  createTimestamp   // ms epoch
  isActive          // false = deactivated (still reserved, reversible)
  recipientMailId, origin
}
```

Deactivation is reversible (`reactivate`); deletion requires the alias to be inactive first — `list-emails.tsx` enforces that in `remove()`.

## Constraints

- Apple's API is private and can change without notice; every endpoint call is a potential breakage point. Auth protocol changed once already (SRP → SRP-6a, Oct 2024); `timlaing/pyicloud` is the community's fastest-moving reference.
- App-specific passwords can be revoked by the user at account.apple.com; revocation surfaces as `iCloudFailedLoginError` on the next auth.
- Cookie sessions expire with the browser session (~2 months with "Trust this browser"); the browser-extraction fallback refreshes automatically when the same browser still holds a live session.
