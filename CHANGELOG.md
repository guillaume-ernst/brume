# Brume Changelog

## [Unreleased]

### Added
- Real authentication is back: **SRP-6a** sign-in (Apple's post-Oct-2024 protocol, ported from `timlaing/pyicloud`) with `appleID` + `applePassword` preferences — account password + one-time 2FA; app-specific passwords may be rejected by Apple's sign-in endpoint
- `LoginForm` / `TwoFactorAuthForm` are back for interactive sign-in and 2FA codes
- **Import Session from Browser** (`Cmd+I` on the setup screen, or automatic on cookie expiry): reads the iCloud session cookie from local Firefox (plaintext) or Chromium-family browsers (Chrome/Brave/Edge/Arc — AES-128-CBC decrypted via the `<Browser> Safe Storage` Keychain item)

### Changed
- Renamed the extension to **Brume** and took over maintenance under `guillaume-ernst`
- Updated all dependencies: `@raycast/api` 2.x, `@raycast/utils` 2.x, `axios` 1.22, `axios-cookiejar-support` 7, `tough-cookie` 6, `fast-srp-hap` 2.0.5
- Moved to `@raycast/eslint-config` 2.x with ESLint 9 flat config, TypeScript 5.9, `@types/react` 19
- `authenticate()` is now a fallback chain: stored session token → SRP-6a password login → injected cookie → browser-extracted cookie

### Security
- The session cookie is now only attached to `icloud.com`/`*.icloud.com` requests and redirects are never followed, so it cannot leak to another host
- The error logger redacts `cookie`/`set-cookie`/`scnt`/`x-apple-*` headers

### Added
- Vitest unit suite (`tests/`) covering the iCloud API layer, error mapping, and the security invariants — `npm test`

## [1.0.1] - 2026-01-14

### Fixed
- Added explicit `Content-Type: application/json` headers to all Hide My Email API requests
- This fixes potential issues with requests being rejected by Apple's API

### Notes
- If you encounter "Invalid global session" errors, refresh your cookie from the browser's Network tab (see README for instructions)

## [Initial Version] - {PR_MERGE_DATE}
