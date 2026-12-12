# AGENTS.md

Guidance for AI agents working on **Brume**.

## What this is

Brume is a [Raycast](https://raycast.com) extension (TypeScript, React, CommonJS) that creates and manages iCloud **Hide My Email** aliases through Apple's private, undocumented iCloud web API — the same endpoints `icloud.com` itself calls. It is a maintained continuation of [svenhofman's extension](https://github.com/svenhofman/hidemyemail-raycast-extension), now owned by `guillaume-ernst`.

Two commands, both declared in `package.json` (`commands[]`):

- `list-emails` → `src/list-emails.tsx` — list, filter, activate/deactivate, relabel, annotate, delete aliases
- `create-new-email` → `src/create-new-email.tsx` — generate + reserve a new alias, copy to clipboard

## Commands

```bash
npm install      # installs deps, then postinstall applies patches/ via patch-package
npm run dev      # ray develop — hot-reload into a running Raycast instance
npm run build    # ray build — validates manifest, typechecks, bundles
npm run lint     # ray lint (ESLint flat config + Prettier via @raycast/eslint-config 2.x)
npm run fix-lint # ray lint --fix
npm test         # vitest run — unit tests in tests/
```

Unit tests (vitest, `tests/` mirroring `src/`) cover `src/api/*` and `src/utils.ts`: endpoint contracts, error mapping, and the security invariants (cookie host-scoping, `maxRedirects: 0`, header redaction, 409 resolution). `@raycast/api` and `axios-cookiejar-support` are mocked; axios traffic is intercepted by stubbing `instance.defaults.adapter`. The Raycast UI (`*.tsx`) is not testable outside the app — verify it via `npm run dev`. Full verification = `npm test` + `npm run lint` + `npm run build`.

## Hard-won context — read before editing

- **Authentication chain, first success wins** (see `iCloudService.authenticate()`): stored session token reuse → SRP-6a password login → injected session cookie → browser-extracted cookie. Apple migrated to **SRP-6a in Oct 2024** (protocol `s2k_fo`); the working reference implementation is `timlaing/pyicloud` (`base.py`, `srp_password.py`) — check there first if auth breaks again.
- **SRP-6a specifics vs the old flow**: `GET {auth}/authorize/signin` prefetch *before* `signin/init` (OAuth params incl. `authVersion=latest`, `skVersion=7`), and the `protocol` field in the init response picks the password derivation — `s2k` = `pbkdf2(sha256(pw).digest())`, `s2k_fo` = `pbkdf2(sha256(pw).hex().encode())`. See `hashPassword()` in `src/api/utils.ts`.
- **idmsa.apple.com 503s non-browser clients.** All requests need `User-Agent` = Safari string (set as axios default); auth calls additionally need `X-Apple-FD-Client-Info` (JSON fingerprint), `X-Apple-Frame-Id` (clientID) and `Referer: {auth_endpoint}` — see `getAuthHeaders()`. The `appleauth_shld*` Set-Cookie from the authorize prefetch must also be replayed (cookie jar handles it).
- **App-specific passwords are rejected at `signin/complete`** on this account (`-20101` "check the account information") — verified empirically; account password + 2FA is the working SRP path despite community reports that app passwords succeed for some users. After one trusted login, the stored `trustToken` is replayed in `trustTokens`, so subsequent SRP logins typically skip 2FA.
- **`patches/fast-srp-hap+2.0.5.patch`** adds `SrpClient.computeM2()` and drops `I` from `getx`'s `hashIP` (Apple's `no_username_in_x` variant). Upstream 2.0.5 has `computeM2`/RFC-5054 padding only on `SrpServer`, hence the patch. Applied by patch-package on postinstall.
- **Browser cookie extraction** (`src/api/browser-cookies.ts`) writes the assembled header to LocalStorage `browserCookie` and is tried automatically when the injected cookie is rejected. Firefox `cookies.sqlite` is plaintext; Chromium-family (Chrome/Brave/Edge/Arc/Chromium) values are AES-128-CBC with a key from the `<Browser> Safe Storage` Keychain item (`security find-generic-password`) — macOS may prompt once. Safari (binarycookies + Full Disk Access) is not implemented.
- **`npm audit` is expected to show ~10 vulnerabilities**, all transitive through `react-devtools@8` (dev-only peer of `@raycast/api`, never bundled into the built extension). No upstream fix exists. They are triaged in `audit-ci.jsonc` — don't try to `npm audit fix --force` (it would downgrade react-devtools to 1.x and break the peer requirement).
- **Every `HideMyEmailService` call must send `Content-Type: application/json`** — Apple rejects requests without it (fixed in 1.0.1).
- `getAllAdresses()` (sic — the typo is in the method name) hits `v2/hme/list`; all mutations hit `v1/hme/*` on the `premiummailsettings` webservice URL returned by `validateToken()`. Don't "fix" the typo without updating call sites.
- An axios interceptor **resolves HTTP 409 instead of rejecting** — Apple uses 409 for "action needed" responses; requests then inspect `response.data.success`.
- Session data and the tough-cookie jar persist in Raycast `LocalStorage` under `<appleID>.session` / `<appleID>.cookies` (literal key `"cookie-session-user"` in cookie mode).
- **The session cookie is scoped to iCloud hosts.** It's attached by a request interceptor only when the target hostname is `icloud.com`/`*.icloud.com`, and the axios instance sets `maxRedirects: 0` so it can never ride a redirect off-domain. The error logger redacts `cookie`/`set-cookie`/`scnt`/`x-apple-*` headers — never log them raw.
- React Strict Mode mounts `useEffect`s twice; components guard one-shot async work with an `effectRan` ref (see `Login.tsx`, `AddressForm.tsx`). Keep that pattern when adding mount-time effects.

## Conventions

- TypeScript `strict`, CommonJS, `react-jsx`, ES2022 target. No path aliases.
- ESLint: `@raycast/eslint-config`. Prettier: `printWidth: 120`, double quotes.
- UI copy is English (Raycast Store audience). Code and comments in English.
- File layout: command entrypoints at `src/<command-name>.tsx` matching `commands[].name` in `package.json`; shared UI in `src/components/` (forms in `src/components/forms/`); iCloud client in `src/api/`.
- Error style: typed errors extending `iCloudError` in `src/api/errors.ts`; surface failures to the user via `showToast`/`showHUD`, never silent catches.
- Commits: conventional commits in English, `<type>(<scope>): <subject>`.

## Where things live

- `src/api/connect.ts` — `iCloudService` + `iCloudSession`: axios instance, cookie jar, interceptors, session persistence, the auth chain (token reuse → SRP-6a → cookie → browser extraction), 2FA endpoints, `getAuthHeaders()`
- `src/api/browser-cookies.ts` — iCloud cookie extraction from local browser stores (Firefox plaintext, Chromium-family AES via Keychain)
- `src/api/hide-my-email.ts` — `HideMyEmailService`: thin wrapper over the `premiummailsettings` endpoints + `HideMyEmail`/`MetaData` types
- `src/api/errors.ts` — `iCloudError` hierarchy + Apple error-code mappings
- `src/api/utils.ts` — `getNestedHeader`, `hashPassword` (SRP `s2k`/`s2k_fo` derivation)
- `src/components/Login.tsx` — auth gate rendered by both commands; state machine `loading → login | twoFactor | setup`; setup view offers preferences, `Import Session from Browser`, icloud.com
- `src/components/forms/` — `AddressForm`, `MetaDataForm`, `LoginForm`, `TwoFactorAuthForm` (built on `useForm` from `@raycast/utils`)
- `patches/` — patch-package patches (`fast-srp-hap+2.0.5`: `SrpClient.computeM2` + `no_username_in_x`)
- `metadata/` — store screenshots (`brume-*.png`), `assets/extension-icon.png`
- `audit-ci.jsonc` — npm-audit triage: allowlisted dev-only `react-devtools` advisories with notes and review expiry
- See [ARCHITECTURE.md](ARCHITECTURE.md) for the request flow and data model.
