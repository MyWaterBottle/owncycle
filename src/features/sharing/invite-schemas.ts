import { z } from "zod";

/** Invite links are deliberately short-lived: 48 hours from creation. */
export const INVITE_TTL_HOURS = 48;
export const MAX_PENDING_INVITES_PER_OWNER = 5;
export const MAX_ACTIVE_PARTNERS_PER_OWNER = 5;
export const INVITE_LABEL_MAX_LENGTH = 40;

// Same filter as auth-schemas: these characters render as nothing, so without
// stripping they would let a "blank" label pass the length cap and reach the DB.
const INVISIBLE_CHARACTERS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u00AD\uFEFF]/g;

/**
 * 32 random bytes base64url-encoded is 43 characters. The upper bound keeps a
 * pasted-in paragraph from reaching the hash function at all.
 */
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

/**
 * Optional short label ("Alex") so the owner can tell pending links apart. The
 * length cap runs on the raw string before stripping; invisible characters are
 * removed next so a zero-width-only label stores `null` rather than junk, and
 * an oversized invisible payload is still rejected instead of being laundered
 * into a short one.
 */
export const createInviteSchema = z
  .object({
    label: z
      .string()
      .max(
        INVITE_LABEL_MAX_LENGTH,
        `Label must be ${INVITE_LABEL_MAX_LENGTH} characters or fewer`,
      )
      .transform((value) => value.replace(INVISIBLE_CHARACTERS, ""))
      .transform((value) => value.trim())
      .transform((value) => (value.length > 0 ? value : null))
      .nullable()
      .optional(),
  })
  .strict();

export const acceptInviteSchema = z
  .object({
    token: z.string().regex(INVITE_TOKEN_PATTERN, "Invalid invite token"),
  })
  .strict();

/**
 * Ids are stored as TEXT, so Postgres will not case-fold them: an uppercase id
 * from a hand-typed URL must be normalized here or the cancel becomes a 404.
 */
export const inviteIdParamSchema = z
  .uuid()
  .transform((value) => value.toLowerCase());

export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
