import { z } from "zod";

// Zero-width / bidi-control / soft-hyphen characters that render as nothing but
// would make a "blank" name pass a length check. Stripped before trimming.
const INVISIBLE_CHARACTERS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u00AD\uFEFF]/g;

const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email must be 254 characters or fewer")
  .pipe(z.email("Enter a valid email address"));

export const signUpSchema = z.object({
  name: z
    .string()
    .transform((value) => value.replace(INVISIBLE_CHARACTERS, ""))
    .pipe(
      z
        .string()
        .trim()
        .min(1, "Enter your name")
        .max(80, "Name must be 80 characters or fewer"),
    ),
  email: emailField,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be 128 characters or fewer")
    // Never trim passwords: leading/trailing spaces are legitimate characters.
    .refine((value) => /\S/.test(value), "Password cannot be only spaces"),
});

export const signInSchema = z.object({
  email: emailField,
  password: z
    .string()
    .min(1, "Enter your password")
    .max(128, "Password must be 128 characters or fewer")
    .refine((value) => /\S/.test(value), "Enter your password"),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;

/**
 * Only same-origin app paths may be redirected to after auth. The allowlist
 * (not a blocklist) is what stops `//evil.com`, `/\evil.com`, `https://…` and
 * `?next=` smuggling from turning `?next=` into an open redirect.
 */
const SAFE_NEXT_PATH =
  /^\/(?:invite\/[A-Za-z0-9_-]{32,128}|dashboard|history|sharing|account)$/;

export function sanitizeNextPath(
  raw: string | string[] | null | undefined,
): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== "string") {
    return "/dashboard";
  }
  const trimmed = candidate.trim();
  return SAFE_NEXT_PATH.test(trimmed) ? trimmed : "/dashboard";
}

export function mapAuthErrorCode(code: string | undefined): string | null {
  if (!code) return null;
  switch (code) {
    case "state_mismatch":
    case "state_security_mismatch":
    case "state_not_found":
      return "Your sign-in session expired or did not match. Please try signing in again.";
    case "access_denied":
      return "Sign-in was cancelled. You can try again anytime.";
    case "email_not_verified":
      return "Please verify your email address before logging in.";
    case "unable_to_link_account":
    case "account_already_linked_to_different_user":
    case "email_does_not_match":
    case "account_not_linked":
      // Deliberately non-enumerating: never reveal whether the email is
      // registered or which provider it uses.
      return "Could not link your Google account. Please try again or sign in with your email.";
    default:
      return "Sign-in could not be completed. Please try again.";
  }
}
