import { z } from "zod";

/**
 * Viewer-only mode is a single reversible flag. `.strict()` keeps a client from
 * smuggling any other User column through the same PATCH.
 */
export const updateAccountPreferencesSchema = z
  .object({
    trackingEnabled: z.boolean(),
  })
  .strict();

export type UpdateAccountPreferencesInput = z.infer<
  typeof updateAccountPreferencesSchema
>;
