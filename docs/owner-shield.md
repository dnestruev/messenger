# Owner Shield — phase 1

Native Supabase Auth TOTP enrollment and login UI. No production database changes. No custom OTP generation, no client storage of enrollment secrets. Tests use mock factors and codes only.

This is not yet a server-side MFA enforcement release. Before enforcing privileged requests: confirm owner has two independent recovery factors or a securely backed-up authenticator, test real sign-in from a second browser, and verify recovery with the owner. Then audit all privileged RPCs, RLS policies and edge functions; require a verified aal2 JWT and an active session server-side, including direct API calls. Do not rely on the client gate. Do not enable enforcement before recovery is verified.

Docs: https://supabase.com/docs/guides/auth/auth-mfa/totp
