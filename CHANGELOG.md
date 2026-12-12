# Brume Changelog

## [Unreleased]

### Changed
- Renamed the extension to **Brume** and took over maintenance under `guillaume-ernst`
- Updated all dependencies: `@raycast/api` 2.x, `@raycast/utils` 2.x, `axios` 1.22, `axios-cookiejar-support` 7, `tough-cookie` 6
- Moved to `@raycast/eslint-config` 2.x with ESLint 9 flat config, TypeScript 5.9, `@types/react` 19
- When no session cookie is configured, commands now show a setup guide (open preferences / icloud.com) instead of the non-functional credentials form

### Removed
- Legacy SRP + 2FA authentication path — permanently broken by Apple's crypto changes (`fast-srp-hap`, `patch-package`, `uuid` dependencies dropped with it)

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
