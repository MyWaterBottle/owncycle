# Product

Problem: record periods, see a clearly labelled estimate, and share only chosen information with a trusted person.

Users: owner (controls all data) and invited partner (sees only what the owner shares).

## User stories
| Story | Done when |
|---|---|
| Register and log in | Works in production; protected pages reject visitors |
| Log a whole cycle retroactively (primary flow) | Batch form after it ends; end not before start; overlaps rejected |
| Mark "started today" / "ended today" & today's flow | One tap from home while a cycle is live (< 30s check-in) |
| Fix a forgotten start or end | Both endpoints editable on any past cycle; tap any calendar day to pre-fill a past log |
| Per-day details | Flow level (`Had flow` default `null`, plus `NO_FLOW`/`LIGHT`/`MEDIUM`/`HEAVY` overrides) on period days; mood deferred to v2 |
| Private cycle note | Optional `privateNote` on a period, envelope-encrypted at the app layer and strictly owner-only (never shared with partners) |
| Optional daily check-in (v2, post-apply) | One tap, any day, off by default, no streaks or scores |
| Interactive history & insights | Calendar ↔ cycle inspector, rhythm chart, year/flow/note filters; only my own records appear |
| See next period estimate | Clearly separated confirmed days vs dashed estimated window (or "not enough data"); never fertility/ovulation predictions |
| Viewer-only mode (UX-3) | Reversible toggle on signup & account so partners who don't track their own cycle get a clutter-free Shared-first view |
| Flexible PWA push reminders (UX-4) | Installable PWA with opt-in owner mobile push alerts around 12:00 PM in the user's timezone (upcoming estimated window, late-period nudge, or completely off); discreet lock-screen copy by default (optional date-free descriptive copy). Partner push notifications (strictly gated by owner toggles) deferred to v2 |
| Invite a partner | Single-use, expiring link; sharing is off by default |
| Partner main view | Interactive visual status/countdown for derived signals the owner toggled (cycle timing, heavy-flow heads-up) |
| Partner detailed view | Off by default; interactive calendar/flow bars showing only raw fields (dates, flow) the owner enabled |
| Partner access audit log | Tamper-evident hash-chained log of partner reads, invite accepts, and revokes (zero health data inside); owner can verify chain integrity |
| Revoke access, delete account | Partner blocked on the next request; data removed |

## Not building
Chatbot, medical/fertility/ovulation/contraception advice or birth-control reminders, native iOS/Android binaries (installable PWA instead), offline sync, messaging, microservices, full client-side E2EE, email reminders, streaks, scores, "guess the mood" games (ADR 0017).

## Screens (mobile-first PWA, full specs in `DESIGN.md`)
1. Home (`/dashboard`): interactive Cycle Arc hero, 1-tap "Started today" / "Ended today" + live Today's Flow strip, interactive Home Mini-Calendar (confirmed vs dashed estimate), toggleable calm nudges, 3-stat rhythm snapshot, and 1-tap `Shared with you` shortcut.
2. Log / Edit cycle (`/periods/new`, `/periods/[id]/edit`): retro-first batch form (supports `?start=YYYY-MM-DD`), per-day flow chips, encrypted owner-only private note.
3. History (`/history`): interactive Cycle Rhythm Chart, derived insights strip, two-way Calendar ↔ Cycle Inspector, scalable year/flow/note filters and grouping.
4. Partner sharing (`/sharing`): top status banner, 1-tap Shared-with-you cards, multi-viewer invites, progressive-disclosure Tier 1 & Tier 2 toggles, owner-only hash-chained audit log.
5. Partner view (`/partner/[relationshipId]`): interactive Cycle Countdown Arc, shared calendar/flow pattern bars strictly rendering only toggled signals; everything estimated carries `Estimate · Not medical advice`.
6. Account (`/account`): profile, reversible **Track my own cycle / Viewer-only** mode toggle, opt-in PWA push reminder controls (UX-4), sign out, delete account.

## Open questions and user feedback
- 2026-12-08, tester (the owner's partner): logs after the cycle ends, all dates at once, marks heaviest-flow days; wants flow and mood per day; partner should know what support is needed across the whole cycle, not just period days; will use it every cycle.
- Fun/guessing ideas are parked until sharing works end to end.
