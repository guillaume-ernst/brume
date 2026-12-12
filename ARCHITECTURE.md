# ARCHITECTURE.md

## Overview

Brume is a two-command Raycast extension that wraps Apple's private iCloud web API for **Hide My Email** (HME). There is no public SDK: every call is an authenticated HTTP request to `*.icloud.com` endpoints reverse-engineered from the iCloud web app (via [pyiCloud](https://github.com/picklepete/pyicloud)).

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
- `iCloudService` holds `appleID`, `clientID` (`auth-<uuidv1>`), `sessionData`, `webservices`, and `data` (the `validate` response: `dsInfo`, `hsaTrustedBrowser`, …). `hideMyEmail` lazily builds a `HideMyEmailService` from `webservices["premiummailsettings"].url`.

### `HideMyEmailService` (`src/api/hide-my-email.ts`)

Thin endpoint wrapper. Reads hit `v2/hme/list`; writes hit `v1/hme/{generate,reserve,deactivate,reactivate,updateMetaData,delete}`. All requests must carry `Content-Type: application/json`. Failures surface as `iCloudAPIResponseError` when `response.data.success === false`.

### Errors (`src/api/errors.ts`)

`iCloudError` base → `iCloudAPIResponseError` (with `iCloudServiceNotActivatedError` subtype), `iCloudFailedLoginError`, `iCloud2FAError`, `iCloudNetworkError`, `iCloud2SARequiredError`. `iCloudSession.getError()` maps `AxiosError` + Apple's error payload to these, using `ERROR_MAPPINGS` for known codes.

## Authentication

**Active path — session cookie.** The `sessionCookie` extension preference holds a raw `Cookie` header copied from an authenticated `icloud.com` session. `iCloudSession.init()` sets it as a default `Cookie` header (plus `Origin`/`Referer`); `authenticate()` then just calls `POST setup.icloud.com/setup/ws/1/validate`. Success yields `data.webservices`, from which the HME service URL is read. Cookie mode uses the literal identity `"cookie-session-user"` for storage keys.

**Legacy path — SRP + 2FA (non-functional, kept for reference).** `srpAuthenticate()` runs Apple's SRP variant against `idmsa.apple.com/appleauth/auth` using a patched `fast-srp-hap` (`computeM2`, RFC 5054 `g` padding, custom `hashIP`), then `authenticateWithToken()` exchanges the session token at `setup/ws/1/accountLogin`. `requires2FA` / `validate2FACode` / `sendVerificationCode` / `trustSession` cover the HSA2 flow, including the `scnt` header dance in `getAuthHeaders(true)`. Apple has since changed their crypto; treat this as documentation, not a fallback.

## State & persistence

| Where | What |
|---|---|
| `LocalStorage["<appleID>.session"]` | `sessionData`: clientID + harvested `X-Apple-*`/`scnt` tokens |
| `LocalStorage["<appleID>.cookies"]` | serialized `tough-cookie` jar |
| `LocalStorage["appleID"]` | remembered login (legacy path only) |
| Extension preference `sessionCookie` | injected `Cookie` header (password field, stored by Raycast) |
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

- Apple's API is private and can change without notice; every endpoint call is a potential breakage point.
- Auth cookies are HttpOnly — the extension cannot help the user extract them; the README flow is manual by necessity.
- Session lifetime is bounded by the browser session the cookie came from (~2 months with "Trust this browser"); expiry surfaces as `iCloudFailedLoginError("Session expired…")`.
