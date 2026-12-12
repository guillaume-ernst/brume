# AGENTS.md

Guidance for AI agents working on **Brume**.

## What this is

Brume is a [Raycast](https://raycast.com) extension (TypeScript, React, CommonJS) that creates and manages iCloud **Hide My Email** aliases through Apple's private, undocumented iCloud web API — the same endpoints `icloud.com` itself calls. It is a maintained continuation of [svenhofman's extension](https://github.com/svenhofman/hidemyemail-raycast-extension), now owned by `guillaume-ernst`.

Two commands, both declared in `package.json` (`commands[]`):

- `list-emails` → `src/list-emails.tsx` — list, filter, activate/deactivate, relabel, annotate, delete aliases
- `create-new-email` → `src/create-new-email.tsx` — generate + reserve a new alias, copy to clipboard

## Commands

```bash
npm install      # installs deps
npm run dev      # ray develop — hot-reload into a running Raycast instance
npm run build    # ray build — validates manifest, typechecks, bundles
npm run lint     # ray lint (ESLint flat config + Prettier via @raycast/eslint-config 2.x)
npm run fix-lint # ray lint --fix
npm test         # vitest run — unit tests in tests/
```

Unit tests (vitest, `tests/` mirroring `src/`) cover `src/api/*` and `src/utils.ts`: endpoint contracts, error mapping, and the security invariants (cookie host-scoping, `maxRedirects: 0`, header redaction, 409 resolution). `@raycast/api` and `axios-cookiejar-support` are mocked; axios traffic is intercepted by stubbing `instance.defaults.adapter`. The Raycast UI (`*.tsx`) is not testable outside the app — verify it via `npm run dev`. Full verification = `npm test` + `npm run lint` + `npm run build`.

## Hard-won context — read before editing

- **Authentication is session-cookie injection only.** The user pastes the full `Cookie` header of an authenticated `icloud.com` browser session into the `sessionCookie` preference (setup steps in README). `iCloudService.authenticate()` is just `POST /setup/ws/1/validate`. The legacy SRP + 2FA path was removed in December 2026 (Apple broke it permanently) — check `git log` if you ever need it as reference.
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

- `src/api/connect.ts` — `iCloudService` + `iCloudSession`: axios instance, cookie jar, interceptors, session persistence, both auth paths, `getAuthHeaders()`
- `src/api/hide-my-email.ts` — `HideMyEmailService`: thin wrapper over the `premiummailsettings` endpoints + `HideMyEmail`/`MetaData` types
- `src/api/errors.ts` — `iCloudError` hierarchy + Apple error-code mappings
- `src/api/utils.ts` — `getNestedHeader`, `hashPassword` (SRP only)
- `src/components/Login.tsx` — auth gate rendered by both commands until an `iCloudService` is ready; shows a setup guide (open preferences / icloud.com) when no cookie is set or the session expired
- `src/components/forms/` — `AddressForm`, `MetaDataForm` (built on `useForm` from `@raycast/utils`)
- `metadata/` — store screenshots (`brume-*.png`), `assets/extension-icon.png`
- `audit-ci.jsonc` — npm-audit triage: allowlisted dev-only `react-devtools` advisories with notes and review expiry
- See [ARCHITECTURE.md](ARCHITECTURE.md) for the request flow and data model.
