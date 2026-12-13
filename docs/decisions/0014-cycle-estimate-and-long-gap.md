# 0014: Adaptive MAD Estimate Window & User-Controlled Long-Gap Override

Context:
Roadmap Task 6 computes a clearly labelled next-period estimate range from logged start dates. A fixed ±2 day window is honest for sparse history (2–3 logged cycles), but once a user has 4+ logged cycles their real variation matters. At the same time, forgetting to log a cycle creates a multi-month gap (e.g., 58–90 days) that would skew a naive estimate — yet silently discarding long cycles would encode unverified medical assumptions and break trust for users who genuinely have irregular cycles.

Options:
1. Fixed ±2 day window on raw consecutive gaps with no gap detection (simplest, but one skipped log breaks estimates).
2. Fixed ±2 day window + silent exclusion of gaps outside a hardcoded `[15, 60]` medical range (violates hard rule against medical claims and silently hides real irregular cycles).
3. Median + MAD adaptive window (`clamp(ceil(MAD), 2, 5)` for 3+ cycles, `±2` fallback for 1–2 cycles) + statistical long-gap detection (`>= 60` days OR `>= 1.75×` personal baseline median) paired with transparent user-controlled prompt (`Log missing cycle` or `No, keep in estimate` persisted as `Period.includeLongGap`).

Decision:
Option 3.
- **Pure calculation (`src/features/cycles/median.ts`):** `estimateNextCycle()` computes the exact median of up to the 6 most recent eligible start-to-start gaps. With 1–2 eligible gaps, half-width defaults to `±2` days; with 3+ eligible gaps, half-width adapts using **MAD** (`median(|gap - median|)`) clamped to `[2, 5]` days so we never over-promise a single exact day and never blow up the calendar on outliers.
- **Statistical long-gap flagging (zero medical claims):** Gaps `>= 60` days or `>= Math.round(baselineMedian * 1.75)` (computed from non-60+ gaps when at least 2 exist) are flagged as likely unlogged gaps and excluded by default, while surfacing a calm prompt (`Log missing cycle` or `No, keep in estimate`). Ancient excluded gaps that fall strictly outside the 6-cycle estimation window are not nagged about.
- **Persisted override (`Period.includeLongGap Boolean @default(false)`):** Stored on the *later* `Period` of the gap so no separate join table is needed. Because moving a start date or deleting a preceding period changes which gap the override described, `updatePeriodForUser` and `deletePeriodForUser` atomically reset affected `includeLongGap` flags inside `db.$transaction` using conditional `updateMany` (scoped by `userId`).
- **Data minimization on toggle:** Boolean-only `PATCH /api/periods/[id]` (`{ includeLongGap }`) routes through `setPeriodIncludeLongGapForUser()`, returning `PeriodSummaryDto` (`hasPrivateNote`) without ever unwrapping the user's DEK or putting `privateNote` plaintext on the wire.
- **Partner isolation (Task 7/8 forward invariant):** `includeLongGap` and `excludedLongGaps` are owner-only and must never enter partner DTOs.

Consequences:
- Users get an adaptive, non-medical estimate that degrades gracefully to `"Not enough data yet"` (including near the `2100-12-31` calendar boundary).
- One migration (`20261212213339_add_period_include_long_gap`) adds a constant-default boolean column (instant, zero-downtime in Postgres 17).
- Owner always retains explicit control: they can log the missing cycle, include the long gap, or exclude it again in one tap from Home or History.
