import { z } from "zod";

export const DELETE_ACCOUNT_PHRASE = "DELETE";

/**
 * The typed phrase is required for every account, `password` for credential
 * accounts and `email` for OAuth-only accounts (ADR 0019). Passwords are never
 * trimmed: leading and trailing spaces are legitimate characters.
 */
export const deleteAccountSchema = z
  .object({
    confirmation: z.literal(DELETE_ACCOUNT_PHRASE),
    password: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => /\S/.test(value))
      .optional(),
    email: z.string().trim().email().max(320).optional(),
  })
  .strict();

export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
