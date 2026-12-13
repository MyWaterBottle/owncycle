# 0017: Tactile UX Upgrade, Reversible Viewer-Only Mode, and Installable PWA with Privacy-Preserving Mobile Push

Context:
After completing core period logging, estimates, multi-viewer invites, tiered partner sharing, and the hash-chained audit log (Tasks 5–8), real walkthroughs showed three retention and usability gaps:
1. Home (`/dashboard`) was too sparse — static text blocks with no visual cycle state, no 1-tap flow logging on an active period, no mini-calendar glance, and no 1-tap shortcut for linked viewers.
2. History (`/history`) did not scale cleanly for users with many logged cycles and lacked interactive visual rhythm/filtering.
3. Partner/viewer ergonomics had unnecessary friction: someone signing up purely to view a partner's shared cycle still saw personal cycle-tracking screens, opening a partner view required navigating through `/sharing`, and `/partner/[relationshipId]` rendered plain text instead of interactive visuals.
4. The owner explicitly prioritized turning OwnCycle into an **installable mobile-first PWA with opt-in mobile push notifications** (not email reminders) for upcoming estimated periods and late-period nudges, with a clean option to turn notifications completely off.

Options:
1. Proceed straight to Task 9 and leave UX polish + PWA/push for post-apply v2 (original ADR 0001 / 0007 plan).
2. Add a focused 4-slice UX + PWA phase (UX-1 Home, UX-2 History, UX-3 Viewer-Only Mode & Interactive Partner View, UX-4 Installable PWA & Web Push) on small feature branches before Task 9, while strictly preserving all Hard Rules (no fertility/ovulation/contraception advice, server-enforced permissions, zero health data in logs or push previews).

Decision:
Option 2 (owner, 2026-12-12). Executed in 4 incremental branches off `main`:
- **UX-1 (`feat/ux-home-experience`):** Extract shared `src/components/ui/` primitives (`DESIGN.md` §5), upgrade Home with an interactive SVG **Cycle Arc**, **1-tap Today's Flow** (using a data-minimized single-day `dayFlow` PATCH that never decrypts `privateNote`), **interactive Home Mini-Calendar** (solid confirmed days vs dashed estimated window + pre-filled `/periods/new?start=YYYY-MM-DD`), toggleable in-app calm nudges, 3-stat rhythm snapshot, 1-tap `Shared with you` card (`prefetch={false}`), and first-run welcome state.
- **UX-2 (`feat/ux-history-interactive`):** Interactive horizontal **Cycle Rhythm Chart** (SVG), derived **Cycle Insights Strip** (purely descriptive, zero medical claims), two-way **Calendar ↔ Cycle Inspector**, and scalable year/flow/note filters + collapsible grouping.
- **UX-3 (`feat/ux-viewer-mode-and-partner-view`):** Reversible `User.trackingEnabled` boolean (`@default(true)`) selectable on `/signup` (auto-defaulted to Viewer-only when arriving via `/invite/[token]`) and toggleable anytime in `/account`, adaptive navigation (`Shared` + `Account` in viewer-only mode), viewer-side unlink, and an interactive **Partner View** (Cycle Countdown Arc, Shared Calendar, and Flow Pattern Bars strictly gated by the owner's server-side `SharingPreferences`).
- **UX-4 (`feat/pwa-and-push-reminders`):** Installable PWA (`src/app/manifest.ts`, PNG icons, minimal push-only `public/sw.js`) + opt-in owner **Web Push notifications** (`web-push` RFC 8291 + VAPID, `PushSubscription` + `ReminderPreferences` models, opt-in upcoming window / late-period nudge / all off, default **12:00 PM** delivery in the user's saved IANA timezone via idempotent hourly-ready `GET /api/cron/reminders` secured with `CRON_SECRET` + `timingSafeEqual`, triggered hourly by GitHub Actions with `vercel.json` daily fallback). **Lock-screen privacy rule (Option B):** discreet generic copy by default (`"You have a cycle check-in waiting. Open OwnCycle to view."`), with an explicit opt-in `showReminderDetails` toggle that still never includes calendar dates, flow levels, private notes, or medical/birth-control advice. Partner push notifications (strictly gated by owner toggles) are planned for a future v2 slice.

Consequences:
- Supersedes the earlier "no PWA / no push reminders" deferral in ADR 0007 and `docs/product.md` while keeping **no fertility/ovulation windows, no birth-control/medical claims, no streaks, and no scores** strictly enforced.
- Keeps every slice small, testable, and aligned with `DESIGN.md` ("Warm Paper & Terracotta" tactile craft, WCAG AA, `prefers-reduced-motion`, zero inline CSP-breaking styles).
- All user-facing docs (`DESIGN.md`, `docs/product.md`, `docs/roadmap.md`, `docs/architecture.md`) are updated upfront so future sessions never drift back to the minimal MVP layout.
