# Yash OS V0.1 — Single-Owner Authentication & Security Reconciliation

> **Document Status:** ARCHITECTURE DESIGN & AUDIT (READ-ONLY PHASE)  
> **Date:** 2026-12-01  
> **Scope:** Single-owner security hardening for Yash OS V0.1 across 2 primary devices (Windows laptop + personal phone) with zero paid SMS/OTP infrastructure.  
> **AI Scope:** Explicitly deferred from V0.1; no AI changes included.

---

## Phase A — Read-Only Audit of Current Authentication State

### 1. Installed SDK & Auth Engine Versions

- **`@supabase/supabase-js`:** `2.120.0` (verified in `node_modules/@supabase/supabase-js/package.json`; `"^2.120.0"` in `package.json`).
- **`@supabase/auth-js`:** `2.120.0` (verified in `node_modules/@supabase/auth-js/package.json`).
- **Local Auth Server (GoTrue):** `v2.198.0` (verified in `supabase/.temp/gotrue-version`).
- **Linked Supabase Project Ref:** `igjfhecguvamieivzgze` (`yash-os-production`, per `supabase/.temp/linked-project.json`).
- **Local Client SDK Capability (`@supabase/auth-js@2.120.0`):**
  - **TOTP MFA (`supabase.auth.mfa`):** Full `GoTrueMFAApi` (`enroll`, `challenge`, `verify`, `challengeAndVerify`, `listFactors`, `unenroll`, `getAuthenticatorAssuranceLevel`).
  - **Passkeys (`supabase.auth.passkey`, `signInWithPasskey`, `registerPasskey`):** Present directly in `GoTrueClient.d.ts` and `lib/types.d.ts`. Note that `ExperimentalFeatureFlags.passkey` in `types.d.ts` carries `@deprecated Passkeys are enabled by default; this flag has no effect`.
  - **Recovery Codes (`supabase.auth.mfa.recoveryCodes`):** Explicitly marked in `types.d.ts` lines 139–148 with `@experimental` and `@hidden Recovery codes are not yet publicly available to projects`. Cannot be relied upon for V0.1 production projects.

### 2. Current Supabase Auth Configuration (`supabase/config.toml` & Live Local Settings)

Inspecting `supabase/config.toml` and `GET http://127.0.0.1:54321/auth/v1/settings` shows:

- **Public Signups:** `enable_signup = true` (`"disable_signup": false` live) — **anyone with the anon key and project URL can create a new user account**.
- **Email Auth:** `[auth.email] enabled = true`, `enable_confirmations = false` locally (`mailer_autoconfirm: true` live), `double_confirm_changes = true`, `secure_password_change = false`, `minimum_password_length = 6`, `password_requirements = ""` (no complexity rule configured yet).
- **Anonymous Sign-Ins / Phone SMS:** `enable_anonymous_sign_ins = false`, `[auth.sms] enabled = false`, `[auth.mfa.phone] enroll_enabled = false`.
- **Session Lifetime:** `jwt_expiry = 3600` (1 hour), `enable_refresh_token_rotation = true`, `refresh_token_reuse_interval = 10`, `[auth.sessions]` (`timebox`, `inactivity_timeout`) commented out.
- **Passkeys / WebAuthn:** `# [auth.passkey] enabled = false` and `# [auth.webauthn]` (`rp_display_name = "Supabase"`, `rp_id = "localhost"`, `rp_origins = ["http://127.0.0.1:3000"]`) are commented out; live local Auth reports `"passkeys_enabled": false`.
- **MFA:** `[auth.mfa] max_enrolled_factors = 10`, `[auth.mfa.totp] enroll_enabled = false`, `verify_enabled = false`; `# [auth.mfa.web_authn]` commented out. (Note: `config.toml` line 307 contains a legacy comment `# Multi-factor-authentication is available to Supabase Pro plan`, while Supabase Auth currently includes TOTP MFA and Passkeys across Free and Pro plans, with Advanced MFA Phone billed as a Pro add-on.)

### 3. Existing Frontend Auth & Profile Bootstrap

- **Client Factory (`src/lib/os/cloud/supabaseClient.ts`):**
  - Reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (public anon key only; zero `service_role` keys in browser).
  - Configures `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: true`, `storageKey: "yash-os-supabase-auth"`.
- **Auth Context (`src/lib/os/cloud/authContext.tsx`):**
  - Restores session on boot via `supabase.auth.getSession()` and listens via `onAuthStateChange`.
  - Exposes only `signIn(email, password)`, `signUp(email, password)`, and `signOut()`.
  - Partitioning invariant: isolates per-account IndexedDB databases (`yash_os_v1_user_<userId>` vs `yash_os_v1_anon_<deviceWorkspaceId>`) and enforces explicit adoption (`adoptAnonymousData` vs `dismissAdoption`).
  - **Verified Gaps:**
    - No TOTP MFA enrollment, challenge, or `aal2` gate (`getAuthenticatorAssuranceLevel` is never called).
    - No Passkey registration or sign-in methods wired.
    - No password recovery UI (`resetPasswordForEmail`), no password change UI (`updateUser`), and no `PASSWORD_RECOVERY` handling in `onAuthStateChange`.
    - No explicit owner device registration or session revocation UI.
- **Settings UI (`src/components/os/settings/AccountSyncPanel.tsx` & `ProfileSettings.tsx`):**
  - Displays an open `"Need an account? Sign up"` toggle unconditionally when signed out (`AccountSyncPanel.tsx` lines 199–202).
  - Minimum password length validated in UI is 6 characters (`AccountSyncPanel.tsx` line 48).
- **Profile Bootstrap (`src/lib/os/cloud/profileBootstrap.ts`):**
  - `ensureCoreProfileExists()` checks/inserts `public.core_profiles` directly via authenticated PostgREST before any RPC mutation runs (because `core_profiles` is excluded from `apply_entity_mutation`, and every domain table has `user_id REFERENCES public.core_profiles(id)`).

### 4. Existing RLS & Database Ownership Enforcement

- Inspected `supabase/migrations/20261129200000_yash_os_v0_1_canonical_schema.sql` through `20261129200004_prevent_stale_upsert_resurrection.sql`:
  - Every domain table uses `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`.
  - `core_profiles` policy enforces `USING (auth.uid() = id) WITH CHECK (auth.uid() = id)`.
  - User-owned tables enforce `FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id)`.
  - Explicit `REVOKE ALL ON TABLE ... FROM anon` protects private tables (`core_profiles`, `core_user_settings`, `core_projects`, `core_tasks`, `core_knowledge_items`, `core_day_records`, `core_period_reviews`, `core_sync_operations`, `core_report_shares`).
  - `public.apply_entity_mutation(...)` is `SECURITY DEFINER`, sets `SET search_path = ''`, scopes queries/writes to `v_user_id := auth.uid()`, enforces strict table/column allowlists + OCC + `DELETED_ON_SERVER` protection, and has `REVOKE ALL FROM PUBLIC/anon; GRANT EXECUTE TO authenticated`.
  - **Verified RLS Gaps for Single-Owner Hardening:**
    - RLS policies and `apply_entity_mutation` verify `auth.uid()` only — they do **not** check `auth.jwt()->>'aal' = 'aal2'` or active session/device revocation.
    - While `enable_signup = true`, any external user could sign up, create a `core_profiles` row (isolated from the owner's rows by RLS), and consume project Auth/DB capacity.

### 5. Passkey Compatibility Verdict

- **SDK Compatibility:** Supported by installed `@supabase/supabase-js@2.120.0` (`@supabase/auth-js@2.120.0`).
- **Operational & V0.1 Compatibility Verdict — CAUTION / OPTIONAL FOR V0.1 (DO NOT MAKE SOLE GATE):**
  1. **Experimental Server Status & Config Disabled:** Supabase Passkeys are still flagged as Beta/Experimental in Supabase documentation and are disabled in current local config (`"passkeys_enabled": false`).
  2. **Strict Relying Party (`rp_id` / Origin) Constraints:**
     - WebAuthn **rejects IP literals** (`127.0.0.1`). Note `supabase/config.toml` lines 199–200 list `rp_id = "localhost"` alongside `rp_origins = ["http://127.0.0.1:3000"]` — browsers reject passkeys unless accessed via `http://localhost:3000` locally and over a permanent HTTPS hostname in production (not rotating preview subdomains like `*.trycloudflare.com`, which invalidate previously enrolled passkeys).
  3. **Cross-Ecosystem Friction (Windows Laptop ↔ Phone):** Windows Hello stores device-bound passkeys in the laptop TPM unless synced via a cross-platform passkey manager; iOS/Android store passkeys in Apple/Google managers. Using platform passkeys therefore requires enrolling **separate passkeys per device** (supported by Supabase) or using hybrid QR sign-in.
  4. **Critical AAL1 vs AAL2 Mismatch:** Signing in with `supabase.auth.signInWithPasskey()` produces an **`aal1`** session in Supabase Auth (not `aal2`). If the owner enrolls TOTP MFA and database RLS requires `aal2`, a passkey sign-in would still prompt for TOTP unless RLS explicitly accepts either `aal = 'aal2'` or passkey authentication (`webauthn` / `passkey` in `amr`), OR unless WebAuthn is enrolled as an MFA second factor (`[auth.mfa.web_authn]`) after password sign-in.

---

## Phase B — Proposed Single-Owner Security Architecture

### 1. Single Verified Owner Identity & Signup Lockout

- **Owner Account Setup:**
  1. Enable **email confirmation** (`enable_confirmations = true`) in production Supabase Auth.
  2. Raise `minimum_password_length = 12` and `password_requirements = "lower_upper_letters_digits_symbols"` (enforced both in Supabase Auth config and frontend validation).
  3. Provision **one** owner account using the owner's verified email, verify the email link, and confirm `core_profiles` row exists.
- **Unauthorized Account Creation Prevention (3-Layer Defense, Zero Ongoing Cost):**
  1. **Supabase Auth Lockout (Primary):** Immediately after owner account verification, disable public signups in Supabase Dashboard (`Authentication -> Providers / User Signups -> Allow new users to sign up = OFF`, and `enable_signup = false` in `supabase/config.toml`). GoTrue will reject all `/auth/v1/signup` calls with an error (`Signups not allowed`).
  2. **Frontend Auth UI Simplification:** Hide `"Need an account? Sign up"` in `AccountSyncPanel.tsx` by default in production single-owner builds (controllable via explicit non-secret build flag only during initial owner setup, or removed once provisioned).
  3. **Optional DB / Auth Hook Guard:** Add a minimal `before_user_created` Postgres Auth Hook (or `auth` allowlist check configured in Supabase Dashboard) permitting only the owner's exact canonical lowercase email so even accidental re-enabling of signup cannot create a second account.

### 2. Recommended Authentication & MFA Flow

- **Recommended V0.1 Primary Path (Deterministic, Zero Domain Lock-in Risk):**
  - **Step 1 (Something You Know):** Verified Email + 12+ char strong password (stored in a password manager) via `supabase.auth.signInWithPassword()`. Issues `aal1` JWT.
  - **Step 2 (Something You Have — Offline Phone TOTP):** Mandatory TOTP MFA verification via `supabase.auth.mfa.challengeAndVerify()` using a standard offline authenticator app on the personal phone (e.g., Aegis, Ente Auth, 2FAS, Google Authenticator, or Apple Passwords). Upgrades JWT claim `aal` from `aal1` to **`aal2`**.
  - **No OTP secrets in frontend storage:** Only the temporary enrollment QR URI/secret is rendered in React memory during initial setup while the user scans it; after `mfa.verify()`, secrets remain strictly inside Supabase's managed `auth.mfa_factors` schema and the phone's authenticator app—never in IndexedDB or LocalStorage.
- **Session Assurance Enforcement:**
  - Client (`authContext.tsx`): Check `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` on boot (`getSession`) and on every sign-in. If `currentLevel !== "aal2"` while `nextLevel === "aal2"` (verified TOTP factor exists), pause cloud sync (`syncNow` / `apply_entity_mutation`) and prompt for the 6-digit TOTP code before unlocking cloud sync.
  - Database RLS & RPC (`apply_entity_mutation` + `core_*` policies): Enforce `(auth.jwt()->>'aal') = 'aal2'` once MFA is enrolled (or use a helper SQL check allowing `aal1` ONLY when the user has 0 verified factors in `auth.mfa_factors`? Wait — `auth.mfa_factors` is readable in Postgres `SECURITY DEFINER` OR simpler: once the single owner enrolls TOTP prior to production rollout, enforce `(auth.jwt()->>'aal') = 'aal2'` cleanly on `apply_entity_mutation` and all `core_*` write/read policies!).
- **Optional Passkey Enrollment (Laptop & Phone):**
  - Once hosted on a permanent HTTPS domain (e.g. Cloudflare Workers custom domain), enable `[auth.passkey]` + `[auth.webauthn]` with exact `rp_id` and `rp_origins` in Supabase Dashboard.
  - From an already `aal2`-authenticated session in Settings: enroll **Passkey 1 ("Windows Laptop")** via Windows Hello and **Passkey 2 ("Personal Phone")** via platform passkey.
  - **No Biometric Storage:** Only WebAuthn public keys and credential IDs live in Supabase Auth; biometrics remain inside TPM / Secure Enclave.
  - **Passkey + AAL Compatibility Choice:** Either keep Passkey login as password-replacement Step 1 (`aal1`) + TOTP (`aal2`), OR enroll WebAuthn under `[auth.mfa.web_authn]` (`mfa.enroll({ factorType: 'webauthn' })`) so device biometrics act directly as an `aal2` MFA factor after password!

### 3. Explicit Owner Device Registration & Revocation Design

- **Core Security Principle:** Device metadata (`device_client_id` UUID stored in local IndexedDB `meta`) is used strictly for **device labeling and revocation tracking**, **never** as proof of identity or a substitute for Supabase JWT + TOTP verification.
- **Minimal Table (`public.core_owner_devices`):**
  - Columns:
    - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
    - `user_id UUID NOT NULL REFERENCES public.core_profiles(id) ON DELETE CASCADE`
    - `auth_session_id UUID NOT NULL` (links to current `(auth.jwt()->>'session_id')::uuid`)
    - `device_client_id UUID NOT NULL` (local partition installation UUID — identifier only)
    - `device_name TEXT NOT NULL` (e.g. `"Windows Laptop - Chrome"`, `"Personal Phone"`)
    - `device_type TEXT NOT NULL CHECK (device_type IN ('desktop', 'mobile', 'other'))`
    - `status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked'))`
    - `last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
    - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
    - `revoked_at TIMESTAMPTZ`
  - RLS: `auth.uid() = user_id AND (auth.jwt()->>'aal') = 'aal2'`, plus `REVOKE ALL FROM anon`.
  - **Locking to Explicit Owner Devices:**
    - Add `allow_new_device_enrollment BOOLEAN NOT NULL DEFAULT true` (or a small count limit / lock toggle) on `core_user_settings` (not in `apply_entity_mutation` client payload if we want server/Settings control, or controlled exclusively under `aal2` + explicit owner confirmation).
    - Flow:
      1. Owner authenticates on Laptop (`aal2`) -> registers Laptop in `core_owner_devices` (`device_1`).
      2. Owner authenticates on Phone (`aal2`) -> registers Phone in `core_owner_devices` (`device_2`).
      3. Owner toggles **"Lock to Registered Devices"** in Settings (`allow_new_device_enrollment = false`).
      4. Inside `apply_entity_mutation` (and `core_*` RLS policies if enforced globally), check that the caller's `(auth.jwt()->>'session_id')::uuid` maps to a row in `core_owner_devices` where `status = 'active'` and `revoked_at IS NULL`. Any unrecognized session/browser—even with stolen tokens—cannot sync or mutate cloud tables until an active `aal2` owner unlocks device enrollment or approves/replaces a device.
- **Device Revocation Flow:**
  1. In Settings -> **Registered Devices**, click **Revoke** next to a lost/old device:
     - Updates `core_owner_devices` row (`status = 'revoked'`, `revoked_at = NOW()`).
     - Immediately blocks `apply_entity_mutation` and RLS reads/writes matching that `auth_session_id` (even before the 1-hour JWT expires).
     - Calls a tiny `SECURITY DEFINER` RPC `public.revoke_owner_device_session(p_device_id UUID)` (requiring `auth.uid() = user_id` and `aal2`) OR signs out other sessions via `supabase.auth.signOut({ scope: 'others' })` to invalidate the refresh token in `auth.sessions`.
  2. Local IndexedDB on the remaining trusted device continues working seamlessly offline and online.

### 4. Recovery & Lost-Device Procedures (Zero SMS, Zero Permanent Lockout)

Because `auth.mfa.recoveryCodes` is not yet publicly enabled in Supabase projects, recovery relies on three zero-cost layers:

1. **TOTP Redundancy Across Two Independent Factors (Mandatory at Setup):**
   - During initial MFA setup, scan/enroll **Factor 1** into the primary phone authenticator app AND **Factor 2** (second TOTP factor, or same seed backed up offline in an encrypted password vault / printed paper backup stored securely). Supabase supports up to 10 factors per user (`max_enrolled_factors = 10`).
   - **Result:** Losing the personal phone does **not** lock out the Windows laptop or future sign-ins—the owner authenticates via Factor 2, revokes the lost phone in `core_owner_devices`, and rotates/unenrolls the lost TOTP factor.
2. **Forgot Password / Compromised Credentials (Verified Email Channel):**
   - Wire `supabase.auth.resetPasswordForEmail(email, { redirectTo })` + `PASSWORD_RECOVERY` handler calling `supabase.auth.updateUser({ password })` (protected by Supabase Auth's `secure_password_change` / verified email).
   - Note: Resetting the password via email resets only Factor 1 (password); TOTP MFA (`aal2`) still protects the account from unauthorized email-only takeover if Factor 2 is enrolled!
3. **Total Device Loss Break-Glass (Last-Resort Admin Recovery):**
   - If **both** the laptop and phone (plus secondary TOTP backup) are lost simultaneously:
     - Owner retains access to their verified email and **Supabase Project Dashboard** (`yash-os-production`, protected by Supabase account login + Supabase account's own 10 recovery codes).
     - From Supabase Dashboard (`Authentication -> Users -> Owner`), the owner can reset password / remove lost MFA factors, sign in cleanly, re-enroll a new TOTP factor, register the new device, and clear the lock.
   - **Data Safety Guarantee:** Because IndexedDB stores full local state AND manual JSON export (`Export Backup (JSON)`) exists, temporary cloud lockout never destroys local work.

---

## Phase C — Scope & Minimal Implementation Plan

### 1. Feature Classification Matrix

| Security Feature                                                                  | Classification         | Rationale                                                                                                                                                                                             |
| :-------------------------------------------------------------------------------- | :--------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single verified owner account + `enable_confirmations = true`                     | **Required for V0.1**  | Establishes verified email as root identity & recovery channel.                                                                                                                                       |
| Disable public signups (`enable_signup = false` + Dashboard OFF + hide Signup UI) | **Required for V0.1**  | Eliminates unauthorized public account creation at zero cost.                                                                                                                                         |
| Minimum 12-char strong password requirement                                       | **Required for V0.1**  | Replaces weak 6-char default (`minimum_password_length = 6`).                                                                                                                                         |
| Verified TOTP MFA (`enroll`, `challengeAndVerify`, `aal2` client gate)            | **Required for V0.1**  | Strong phishing-resistant offline second factor on phone with zero SMS cost.                                                                                                                          |
| Dual TOTP factor / offline secret backup during onboarding                        | **Required for V0.1**  | Prevents permanent lockout without requiring experimental `recoveryCodes` API.                                                                                                                        |
| Password recovery flow (`resetPasswordForEmail` + `PASSWORD_RECOVERY` UI)         | **Required for V0.1**  | Standard verified-email recovery path for password loss.                                                                                                                                              |
| Database `aal2` enforcement in `apply_entity_mutation` & `core_*` RLS             | **Required for V0.1**  | Ensures stolen `aal1` JWTs cannot read or mutate cloud Postgres tables.                                                                                                                               |
| `core_owner_devices` table + explicit Register/Revoke + "Lock New Devices" toggle | **Required for V0.1**  | Satisfies explicit 2-device registration & immediate revocation requirement.                                                                                                                          |
| Native Passkeys (`registerPasskey` / `signInWithPasskey` on laptop & phone)       | **Optional for V0.1**  | SDK (`2.120.0`) supports it, but requires permanent HTTPS domain `rp_id` (breaks on `127.0.0.1` & rotating preview URLs) and produces `aal1` sessions. Add in V0.1.1 once production domain is fixed. |
| `before_user_created` Postgres email allowlist hook                               | **Optional for V0.1**  | Extra defense-in-depth behind `enable_signup = false`.                                                                                                                                                |
| Session `timebox` / `inactivity_timeout` server config                            | **Optional for V0.1**  | `auth.sessions` timeouts in Dashboard if Pro/supported; default 1h JWT + refresh rotation works for V0.1.                                                                                             |
| SMS / Phone OTP MFA                                                               | **Future enhancement** | Explicitly excluded to avoid paid SMS infrastructure.                                                                                                                                                 |
| Automated MFA Recovery Codes API (`mfa.recoveryCodes`)                            | **Future enhancement** | Currently `@experimental` / `@hidden` in `@supabase/auth-js@2.120.0`.                                                                                                                                 |
| Custom WebAuthn challenge backend outside Supabase Auth                           | **Future enhancement** | Unnecessary duplication; use native Supabase WebAuthn when domain is finalized.                                                                                                                       |

---

## Final Summary (Mandatory Sections)

### 1. Actual Current Authentication State

- Client uses `@supabase/supabase-js@2.120.0` (`@supabase/auth-js@2.120.0`) with `src/lib/os/cloud/authContext.tsx` and `src/components/os/settings/AccountSyncPanel.tsx` supporting only basic `email + password` `signIn`, open `signUp`, and `signOut`.
- `supabase/config.toml` and local GoTrue `v2.198.0` currently have `enable_signup = true`, `enable_confirmations = false`, `minimum_password_length = 6`, `totp` MFA disabled, and `passkeys_enabled = false`.
- Postgres schema enforces `auth.uid() = user_id` RLS and `apply_entity_mutation` `SECURITY DEFINER` scoping with `anon` revoked, but has no `aal2` check, no device registration/revocation table, and no password recovery UI.

### 2. Passkey Compatibility Verdict

- **Technically available in SDK (`@supabase/auth-js@2.120.0` includes `registerPasskey()`, `signInWithPasskey()`, `auth.passkey.*`), disabled by default in Auth config (`passkeys_enabled: false`), and EXPERIMENTAL for production V0.1.**
- WebAuthn is unsuitable as a blocking V0.1 requirement because it fails on `127.0.0.1`, breaks across temporary preview URLs, requires separate enrollment on Windows Hello vs. phone, and yields an `aal1` session rather than `aal2` unless paired with TOTP or `mfa.web_authn`. Recommend treating Passkeys as **Optional V0.1.1** once the production HTTPS domain is fixed.

### 3. Recommended Login and MFA Flow

1. **Sign-In:** Owner enters verified email + 12+ char password (`signInWithPassword` -> `aal1`).
2. **MFA Verification:** Client checks `mfa.getAuthenticatorAssuranceLevel()` and `mfa.listFactors()`. If a verified TOTP factor exists and `currentLevel !== "aal2"`, Settings/app lock prompts for the 6-digit phone TOTP code (`mfa.challengeAndVerify()` -> promotes JWT to `aal2`).
3. **First-Time MFA Enforcement:** Until the owner enrolls and verifies TOTP, Settings displays a mandatory TOTP setup wizard (QR code + manual secret + reminder to save backup TOTP secret offline / enroll secondary TOTP).
4. **Enforcement:** `syncEngine.ts`, `apply_entity_mutation`, and `core_*` RLS policies require `(auth.jwt()->>'aal') = 'aal2'` once MFA is configured.

### 4. Device Management Design

- Add one minimal table `public.core_owner_devices` (RLS `auth.uid() = user_id` + `aal2`) mapping `(user_id, auth_session_id, device_client_id, device_name, device_type, status, revoked_at)`.
- Client uses local `getOrCreateDeviceWorkspaceId()` strictly as an unprivileged label/UUID (`device_client_id`) alongside the authenticated `auth_session_id` from the JWT — never as proof of identity.
- After enrolling **Laptop** and **Phone**, the owner enables **"Lock New Device Registration"** (`allow_new_device_enrollment = false` in `core_user_settings`), rejecting cloud sync/mutations from any unapproved `session_id`.
- **Revoke** marks the device `revoked` (blocking its `auth_session_id` immediately in `apply_entity_mutation` and RLS) and revokes its Auth session.

### 5. Recovery Design

- **Lost Phone (Laptop Still Signed In):** Authenticate via backup TOTP factor (second enrolled authenticator or offline vault TOTP seed) -> revoke lost phone in `core_owner_devices` -> unenroll lost TOTP factor -> enroll replacement phone.
- **Forgotten Password:** Use verified-email recovery (`resetPasswordForEmail` + `PASSWORD_RECOVERY` handler -> `updateUser({ password })`), then complete existing TOTP `aal2` challenge.
- **Lost Both Devices:** Break-glass via Supabase Project Dashboard (`yash-os-production`, protected by owner's Supabase account + Dashboard recovery codes) -> remove lost MFA factor / reset password -> sign in, re-enroll TOTP, register new devices.

### 6. Exact Minimal Implementation Steps

1. **Forward-Only SQL Migration (`20261201..._single_owner_mfa_and_devices.sql`):**
   - Create `public.core_owner_devices` with `ENABLE`/`FORCE ROW LEVEL SECURITY` (`auth.uid() = user_id AND (auth.jwt()->>'aal') = 'aal2'`, `REVOKE ALL FROM anon`).
   - Add `allow_new_device_enrollment BOOLEAN NOT NULL DEFAULT TRUE` to `public.core_user_settings`.
   - Update `public.apply_entity_mutation` and `core_*` RLS policies to require `aal2` (when MFA is enabled / verified factor exists) and active non-revoked `session_id` matching `core_owner_devices` once device lock is enabled.
   - Add a minimal `SECURITY DEFINER` `revoke_owner_device_session` RPC scoped to `auth.uid()` + `aal2`.
2. **Supabase Auth Configuration (`supabase/config.toml` + Production Dashboard):**
   - Enable `[auth.mfa.totp]` (`enroll_enabled = true`, `verify_enabled = true`).
   - Set `enable_confirmations = true`, `minimum_password_length = 12`, `password_requirements = "lower_upper_letters_digits_symbols"`, `secure_password_change = true`.
   - Provision the single owner account, verify email, then set `enable_signup = false` (and Dashboard `"Allow new users to sign up" = OFF`).
3. **Frontend Auth Context (`src/lib/os/cloud/authContext.tsx`):**
   - Gate cloud sync/profile writes on `aal2` when TOTP is enrolled (`getAuthenticatorAssuranceLevel` + `listFactors`).
   - Expose `enrollTotp`, `verifyTotp`, `unenrollFactor`, `sendPasswordReset`, `updatePassword`, `registerCurrentDevice`, and `revokeDevice`.
   - Handle `PASSWORD_RECOVERY` in `onAuthStateChange`.
4. **Settings UI (`src/components/os/settings/AccountSyncPanel.tsx`):**
   - Hide public `"Sign up"` toggle in production (`VITE_ALLOW_PUBLIC_SIGNUP !== "true"`).
   - Add compact sections inside `AccountSyncPanel.tsx` (or child `SecurityMfaPanel.tsx`): Password Reset link, TOTP Enrollment QR + Verification Code modal, and Registered Owner Devices list (max 2 active devices + lock toggle + Revoke button).
5. **Verification Tests:**
   - pgTAP tests verifying `aal1` rejection when MFA factor exists, revoked `session_id` rejection, and `anon` zero access on `core_owner_devices`.
   - Vitest / live local Supabase tests for TOTP enroll + verify (`aal1 -> aal2`), `enable_signup = false` rejection, device registration/revocation, and password recovery flow.

### 7. Estimated Focused Implementation Time

- **Total Estimated Engineering Time:** **4.5 to 6.5 focused hours**
  - SQL migration + RLS/`apply_entity_mutation` hardening + pgTAP tests: **1.5–2.0 hrs**
  - `authContext.tsx` AAL2 gating, TOTP APIs, device registration, password recovery: **1.5–2.0 hrs**
  - `AccountSyncPanel.tsx` MFA QR/challenge UI & Registered Devices controls: **1.0–1.5 hrs**
  - End-to-end verification (local Supabase + laptop/phone TOTP + Dashboard signup lock): **0.5–1.0 hr**

---

## Owner Identity Reconciliation & Safe Email Migration Plan (`yashtyagi7456@gmail.com` -> `osbyyash@gmail.com`)

Local database inspection identified existing owner account:

- **Current Auth & Profile UUID:** `46f365e1-8f2b-4faf-9497-8da5a9a3b447`
- **Current Email:** `yashtyagi7456@gmail.com`
- **Owned Local Database Records:** `1` `core_user_settings`, `5` `core_projects`, `5` `core_project_goals`, `1` `core_milestones`, `26` `core_project_documents`, `1` `core_daily_plans`, `9` `core_tasks`, `1` `core_knowledge_items`, `9` `core_day_records`.

### Zero-Data-Loss Migration Plan

1. **Recommended Path (Keep Same UUID `46f365e1-8f2b-4faf-9497-8da5a9a3b447`, Update Email to `osbyyash@gmail.com`):**
   - Because all PostgreSQL foreign keys and RLS (`auth.uid() = user_id`), as well as IndexedDB partition keys (`yash_os_v1_user_46f365e1-8f2b-4faf-9497-8da5a9a3b447`), key by **UUID** rather than email, updating the existing owner user's email preserves **100% of records, revisions, and sync state** with zero FK rewrites.
   - Procedure (while signed in under AAL2 or via Supabase Dashboard -> Authentication -> Users): update email to `osbyyash@gmail.com` -> verify confirmation link on `osbyyash@gmail.com` -> `syncCoreProfile()` automatically updates `public.core_profiles.email` to match `auth.users.email` -> sign out (`scope: "local"`) / re-verify on ASUS & Samsung as needed -> disable public signup.
2. **Fallback Path (If Provisioning a Brand-New UUID for `osbyyash@gmail.com` in Production):**
   - Never overwrite or delete the old account first.
   - Sign into the old workspace -> Settings -> Data & Storage -> **Export Backup (JSON)** (and verify file size & contents).
   - Provision & verify `osbyyash@gmail.com` -> enroll Phone + Backup TOTP (`aal2`) -> sign in on ASUS -> **Import Backup** -> run **Sync Now** so new `apply_entity_mutation` creates clean cloud rows under the new UUID.
   - Verify record counts across `/projects`, `/plan`, `/reviews`, and `/knowledge` before retiring the old identity.
