import { z } from "zod";

/**
 * Every sharing choice starts OFF (ADR 0006). A row that is missing for any
 * reason reads as this object, so the deny-by-default rule never depends on the
 * preferences row having been written.
 */
export const DEFAULT_SHARING_PREFERENCES = {
  shareCycleTiming: false,
  shareHeavyFlowHeadsUp: false,
  shareDetailView: false,
  shareDetailDates: false,
  shareDetailFlow: false,
} as const;

export interface SharingPreferencesDto {
  shareCycleTiming: boolean;
  shareHeavyFlowHeadsUp: boolean;
  shareDetailView: boolean;
  shareDetailDates: boolean;
  shareDetailFlow: boolean;
}

/** A viewer sees the detailed view only when both the master and a field are on. */
export function isPartnerDetailAvailable(
  preferences: SharingPreferencesDto,
): boolean {
  return (
    preferences.shareDetailView &&
    (preferences.shareDetailDates || preferences.shareDetailFlow)
  );
}

export function hasAnySharingEnabled(
  preferences: SharingPreferencesDto,
): boolean {
  return (
    preferences.shareCycleTiming ||
    preferences.shareHeavyFlowHeadsUp ||
    isPartnerDetailAvailable(preferences)
  );
}

/** Ids are TEXT, so Postgres will not case-fold: normalize before querying. */
export const relationshipIdParamSchema = z
  .uuid()
  .transform((value) => value.toLowerCase());

export const updateSharingPreferencesSchema = z
  .object({
    shareCycleTiming: z.boolean().optional(),
    shareHeavyFlowHeadsUp: z.boolean().optional(),
    shareDetailView: z.boolean().optional(),
    shareDetailDates: z.boolean().optional(),
    shareDetailFlow: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one preference must be provided",
  });

export type UpdateSharingPreferencesInput = z.infer<
  typeof updateSharingPreferencesSchema
>;
