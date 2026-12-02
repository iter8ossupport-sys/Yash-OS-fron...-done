/**
 * Single-Owner Authentication Policy Helpers
 *
 * Pure validation and formatting utilities used by AuthSyncProvider and Settings UI.
 */

export const MIN_OWNER_PASSWORD_LENGTH = 12;

export function isPublicSignupAllowed(): boolean {
  const env =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : {};
  return env["VITE_ALLOW_PUBLIC_SIGNUP"]?.trim().toLowerCase() === "true";
}

export function validateStrongPassword(password: string): {
  valid: boolean;
  error?: string;
} {
  if (password.length < MIN_OWNER_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Password must be at least ${MIN_OWNER_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    return {
      valid: false,
      error:
        "Password must include lowercase letters, uppercase letters, and at least one number.",
    };
  }
  return { valid: true };
}

export function normalizeTotpCode(raw: string): string {
  return raw.replace(/\s+/g, "").trim();
}

/**
 * Formats Supabase MFA TOTP `qr_code` (raw SVG string or data URI) into an <img>-safe data URL
 * without using dangerouslySetInnerHTML.
 */
export function formatTotpQrDataUrl(qrCode: string): string {
  const trimmed = qrCode.trim();
  if (trimmed.startsWith("data:image/")) {
    return trimmed;
  }
  return `data:image/svg+xml;utf-8,${encodeURIComponent(trimmed)}`;
}
