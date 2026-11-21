# Spec 08b — One sign-in form

Branch `stage8b-login-form` from `github/main` (0.11.0). Brief from Bala, 2026-11-21 (recorded here as given).

The /login page shows two side-by-side cards with a password each. Replace with ONE standard
sign-in form; the account decides the role.

1. One card "Sign in": Username, Password, Sign in. Clinic name + tagline above, as now.
   Inputs: autocomplete="username" / "current-password" (password managers work).
2. Accounts: username "anu" → doctor (Dr. Anu Darshini), "sheikh" → front desk (Mr. Sheikh
   Rahman). Usernames are constants in src/lib/session.ts (not secrets); trimmed, case-insensitive.
   Passwords stay DOCTOR_PASSWORD / FRONTDESK_PASSWORD.
3. POST /api/session takes { username, password } (no role field). Unknown user and wrong password
   give the SAME answer after the same 500 ms: 401 "Wrong username or password". Still compare
   SHA-256 digests in constant time, and still compute a digest for unknown users so timing doesn't
   reveal which usernames exist.
4. Demo mode (DEMO_SHOW_PASSWORDS=true): below the form, a small "Demo accounts" box:
     Dr. Anu Darshini · Doctor       anu / <password>     [Use]
     Mr. Sheikh Rahman · Front desk  sheikh / <password>  [Use]
   "Use" fills both fields and focuses Sign in; it does NOT submit. Keep the banner line
   "passwords are shown so judges can try both roles. A real clinic sets its own." Without demo
   mode, no box.
5. Tests for the new session body, unknown user vs wrong password (same status, message), and the
   demo box (shown/hidden). Update docs that describe the login page (security.md, architecture.md,
   operations.md, CHANGELOG under Unreleased). Screenshot at 1280 and 375.

Push both remotes and tell Bala.

---

## Codio report

### What changed

- `src/lib/session.ts`: `ROLE_USERNAMES` (`anu` → doctor, `sheikh` → frontdesk), `roleForUsername` (trimmed,
  case-insensitive), `authenticate(username, password, passwords)` and `demoAccounts(passwords)`.
  `authenticate` always runs `passwordMatches` — for an unknown username against a fixed placeholder — so both
  failure paths compute and compare the same two SHA-256 digests; the result is gated on the username being known.
- `src/lib/auth-server.ts`: the sign-in POST moved here as `signInResponse(request, config)` so it can be tested
  without the router: same-Origin check, `{ username, password }` body (a `role` field is ignored), one failure
  branch (500 ms, 401 `"Wrong username or password"`, no cookie). `src/routes/api/session.ts` POST calls it.
- `src/routes/api/login-info.ts` / `src/lib/login.ts`: `demoPasswords` → `demoAccounts` (name, title, username,
  password), still only with `DEMO_SHOW_PASSWORDS=true`. `signIn(username, password)` posts `signInBody(...)`.
- `src/components/login/sign-in-form.tsx` (new): one "Sign in" card — Username (`autocomplete="username"`,
  no autocapitalise/spellcheck), Password (`autocomplete="current-password"`), full-width Sign in; one error
  line "Wrong username or password."; the "Demo accounts" box below with a **Use** button per account
  (`aria-label="Use <name>'s account"`) that fills both fields and focuses Sign in without submitting.
- `src/routes/login.tsx`: renders the form in a centred `max-w-md` column (header column narrowed to match);
  the demo banner line is kept above the card, unchanged.
- Docs: `security.md`, `architecture.md`, `operations.md`, `fhir-api.md`, `requirements.md` (CL-34), README
  "Roles", CHANGELOG under Unreleased.

### How each criterion was verified

| # | Criterion | How |
|---|---|---|
| 1 | One "Sign in" card, clinic name + tagline above, autocomplete attributes | Screenshots `08b-screens/login-1280.png`, `login-375.png` (no horizontal overflow at 375: `scrollWidth > innerWidth` false). Test `sign-in-form.test.tsx` checks one form and both `autocomplete` values. |
| 2 | `anu` / `sheikh`, trimmed, case-insensitive, passwords from env | `session.test.ts` (`roleForUsername`, `authenticate`); `auth-server.test.ts` signs in `" SHEIKH "` as frontdesk. Live: `" ANU "` + doctor password → 200 + cookie; `sheikh` → `{"role":"frontdesk"}`. |
| 3 | `{ username, password }`, same 401 + message + 500 ms, digest for unknown users | `auth-server.test.ts`: unknown user and wrong password → both 401, identical body, each ≥ 490 ms; old `{role, password}` body → 401; malformed bodies → 401 without cookie; cross-site → 403. `session.test.ts` spies on `crypto.subtle.digest`: 2 calls for a wrong password, 2 for an unknown user. Live on the dev server: unknown user 0.509 s, wrong password 0.504 s, old role body 0.504 s, all 401 `{"error":"Wrong username or password"}`. |
| 4 | Demo box with Use (fill + focus, no submit); banner kept; no box without demo mode | `sign-in-form.test.tsx`: box and both `username / password` lines shown with accounts; nothing (no box, no password, no Use) with `null`; Use fills both fields, Sign in enabled and focused, `fetch` not called. Headless Chromium on the dev server: after Use → `{u:"anu", pwFilled:true, focused:"Sign in", path:"/login"}`; then Enter → `/`, `GET /api/session` role `doctor`. Dev server restarted with `DEMO_SHOW_PASSWORDS=false`: `/api/login-info` → `demoAccounts: null`. |
| 5 | Tests, docs, screenshots | 542 tests pass (`bun run test`); `tsc --noEmit` clean; `bun run build` OK; lint 23 errors / 6 warnings = baseline, all changed files prettier-clean. Screenshots in `docs/specs/08b-screens/` (`login-1280`, `login-375`, `login-filled-1280`, `login-error-375`). |

### Skipped or deviated

- No spec file existed for this brief; I recorded it here so the report has a home.
- `GET /api/login-info` renamed its field `demoPasswords` → `demoAccounts` (now carries name and username too).
  The only reader is the login page.
- `docs/decisions.md` not changed: D-032 (server-enforced roles) stays true; the role still comes from the
  session. Say if you want a D-036 for "username decides the role".
- Network: the login page's requests are unchanged (`GET /api/login-info`, then one `POST /api/session`).
- Nothing was written to the FHIR tenant.

### Proposed scar-tissue entry

None — nothing non-obvious bit this time.
