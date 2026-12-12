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
npm run lint     # ray lint (@raycast eslint config)
npm run fix-lint # ray lint --fix
```

There are no tests. Verification = `npm run lint` + `npm run build`, then manual check via `npm run dev`.

## Hard-won context — read before editing

- **Authentication is session-cookie injection, not SRP.** The user pastes the full `Cookie` header of an authenticated `icloud.com` browser session into the `sessionCookie` preference (setup steps in README). `iCloudService.authenticate()` short-circuits to `validateToken()` when that preference is set.
- **The legacy SRP + 2FA path is dead code kept for reference.** `srpAuthenticate`, `authenticateWithToken`, `validate2FACode`, `sendVerificationCode`, `trustSession`, plus `LoginForm` / `TwoFactorAuthForm` — Apple changed their auth crypto and this path cannot succeed. Do not attempt to "fix" it speculatively; removing it is a legitimate cleanup but should be a deliberate change, not a side effect.
- **`patches/fast-srp-hap+2.0.4.patch` exists only for the legacy SRP path** (adds `computeM2()`, RFC 5054 `g`-padding, fixes the `I` mix-in in `hashIP`). Applied by patch-package on postinstall. If the SRP path is ever deleted, `fast-srp-hap`, the patch, and patch-package can go with it.
- **Every `HideMyEmailService` call must send `Content-Type: application/json`** — Apple rejects requests without it (fixed in 1.0.1).
- `getAllAdresses()` (sic — the typo is in the method name) hits `v2/hme/list`; all mutations hit `v1/hme/*` on the `premiummailsettings` webservice URL returned by `validateToken()`. Don't "fix" the typo without updating call sites.
- An axios interceptor **resolves HTTP 409 instead of rejecting** — Apple uses 409 for "action needed" responses; requests then inspect `response.data.success`.
- Session data and the tough-cookie jar persist in Raycast `LocalStorage` under `<appleID>.session` / `<appleID>.cookies` (literal key `"cookie-session-user"` in cookie mode).
- **Never log the session cookie or `X-Apple-*` tokens.** The second axios response interceptor dumps full request headers on errors — keep that in mind before enabling it in shared logs or extending it.
- React Strict Mode mounts `useEffect`s twice; components guard one-shot async work with an `effectRan` ref (see `Login.tsx`, `AddressForm.tsx`). Keep that pattern when adding mount-time effects.

## Conventions

- TypeScript `strict`, CommonJS, `react-jsx`, ES2022 target. No path aliases.
- ESLint: `@raycast/eslint-config`. Prettier: `printWidth: 120`, double quotes.
- UI copy is English (Raycast Store audience). Code and comments in English.
- File layout: command entrypoints at `src/<command-name>.tsx` matching `commands[].name` in `package.json`; shared UI in `src/components/` (forms in `src/components/forms/`); iCloud client in `src/api/`.
- Error style: typed errors extending `iCloudError` in `src/api/errors.ts`; surface failures to the user via `showToast`/`showHUD`, never silent catches.
- Commits: conventional commits in English, `<type>(<scope>): <subject>`.

## Where things live

- `src/api/connect.ts` — `iCloudService` + `iCloudSession`: axios instance, cookie jar, interceptors, session persistence, both auth paths, `getAuthHeaders()`
- `src/api/hide-my-email.ts` — `HideMyEmailService`: thin wrapper over the `premiummailsettings` endpoints + `HideMyEmail`/`MetaData` types
- `src/api/errors.ts` — `iCloudError` hierarchy + Apple error-code mappings
- `src/api/utils.ts` — `getNestedHeader`, `hashPassword` (SRP only)
- `src/components/Login.tsx` — auth gate rendered by both commands until an `iCloudService` is ready
- `src/components/forms/` — `AddressForm`, `MetaDataForm` (built on `useForm` from `@raycast/utils`), `LoginForm`, `TwoFactorAuthForm` (legacy)
- `metadata/` — store screenshots (`brume-*.png`), `assets/extension-icon.png`
- See [ARCHITECTURE.md](ARCHITECTURE.md) for the request flow and data model.
