---
name: OwnCycle Design System
version: 1.2.0
aesthetic: Warm Editorial Minimal ("Warm Paper & Terracotta") — tactile, interactive, inclusive
framework: Next.js App Router + Tailwind CSS v4 (@theme in src/app/globals.css) + Installable PWA
mobile_first: true
tokens:
  colors:
    canvas: "#FAF9F7"
    surface: "#FFFFFF"
    surface_muted: "#F3EFEA"
    border: "#E5DFD7"
    border_strong: "#CFC6BC"
    ink: "#1C1917"
    ink_muted: "#57534E"
    ink_subtle: "#78716C"
    accent: "#A63D38"
    accent_hover: "#8C322E"
    accent_soft: "#FCEEEA"
    accent_ink: "#7D2B27"
    private: "#334155"
    private_soft: "#EEF2F6"
    private_border: "#CBD5E1"
    shared: "#1F6E5C"
    shared_soft: "#EBF6F2"
    shared_border: "#B8DFD3"
    danger: "#B91C1C"
    danger_hover: "#991B1B"
    danger_soft: "#FEF2F2"
    danger_border: "#FECACA"
    flow_none_bg: "#FAF9F7"
    flow_none_border: "#CFC6BC"
    flow_none_ink: "#57534E"
    flow_had_bg: "#F8CFC7"
    flow_had_border: "#E2A095"
    flow_had_ink: "#691F1C"
    flow_light_bg: "#FDEEEB"
    flow_light_border: "#F1C4BC"
    flow_light_ink: "#7D2B27"
    flow_medium_bg: "#C94D46"
    flow_medium_border: "#B13E38"
    flow_medium_ink: "#FFFFFF"
    flow_heavy_bg: "#8F2722"
    flow_heavy_border: "#751D19"
    flow_heavy_ink: "#FFFFFF"
  radius:
    sm: "0.5rem"     # 8px - badges, small chips
    md: "0.75rem"    # 12px - buttons, inputs
    lg: "1rem"       # 16px - cards, banners
    full: "9999px"   # pills, toggles, flow dots
  spacing:
    page_x_mobile: "1rem"     # 16px (px-4)
    page_x_desktop: "1.5rem"  # 24px (sm:px-6)
    max_width_app: "42rem"    # 672px (max-w-2xl) - focused single-column reading/logging
    max_width_auth: "28rem"   # 448px (max-w-md) - auth forms
    touch_min: "2.75rem"      # 44px - Apple HIG / WCAG minimum touch target
    bottom_nav_h: "4rem"      # 64px + safe-area-inset-bottom
  typography:
    font_sans: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
    font_mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    scale:
      page_title: "1.5rem / 1.25 (text-2xl font-semibold tracking-tight)"
      section_title: "1rem / 1.4 (text-base font-semibold tracking-tight)"
      card_label: "0.75rem / 1.3 (text-xs font-medium uppercase tracking-wider)"
      body: "0.9375rem / 1.5 (text-[15px] leading-relaxed)"
      caption: "0.8125rem / 1.4 (text-[13px])"
---

# OwnCycle — `DESIGN.md`

> Every agent (Antigravity or OpenCode) MUST read this file before designing, creating, or modifying any UI component or page.

---

## 1. Design Philosophy & Emotional Tone

OwnCycle is a **privacy-first, mobile-first PWA period tracker with optional partner sharing**. The interface must feel:
- **Calm, warm, tactile, and rewarding to use** — like Apple Health, Oura, or a finely edited notebook: responsive micro-interactions, clear interactive visualizers (Cycle Arc, Rhythm Chart, interactive calendars), never clinical hospital software and never stereotypical hot-pink / cutesy / patronizing wellness tropes.
- **Inclusive & low-clutter** — keep daily check-ins under 30 seconds, avoid assuming a single aesthetic or tracking goal, and let users switch cleanly between full cycle tracking and **Viewer-only mode** (`User.trackingEnabled`) without clutter.
- **Explicit about privacy boundaries** — the owner must be able to tell *at a glance* what is **Private (owner-only)** vs what is **Shared with partner**. Push notifications never expose health details on lock screens.
- **Honest about uncertainty** — every prediction is a simple median estimate, never a medical claim. Confirmed logged days (solid Apple Health red gradient + dots) are always unmistakably separated from estimated future windows (dashed outline + `Estimate · Not medical advice`).
- **Low-friction for real use** — fast retro batch logging, one-tap **Started today** / **Ended today**, one-tap **Today's flow** on Home while active, and tapping any calendar date to inspect or start logging forgotten past dates.

---

## 2. Semantic Color Roles (WCAG AA Verified)

All color tokens are defined in `src/app/globals.css` inside `@theme` so Tailwind v4 exposes them directly (`bg-canvas`, `text-ink`, `bg-accent`, `border-border`, etc.).

| Role | Token | Hex | Where to use |
|---|---|---|---|
| Page canvas | `bg-canvas` | `#FAF9F7` | Full-page background (`<body>`) |
| Elevated surface | `bg-surface` | `#FFFFFF` | Cards, forms, modals, nav bars |
| Muted surface | `bg-surface-muted` | `#F3EFEA` | Secondary buttons, inactive chips, recessed callouts |
| Default border | `border-border` | `#E5DFD7` | Card outlines, dividers (`1px` — prefer borders over heavy shadows) |
| Control border | `border-border-strong` | `#CFC6BC` | Form inputs, checkboxes, secondary button outlines |
| Primary text | `text-ink` | `#1C1917` | Headings, primary copy, active nav items |
| Secondary text | `text-ink-muted` | `#57534E` | Descriptions, form labels, metadata |
| Subtle text | `text-ink-subtle` | `#78716C` | Helper hints, placeholders, inactive nav icons (use on `#FFFFFF`/`#FAF9F7` only) |
| Primary action & cycle accent | `bg-accent` / `text-accent-ink` | `#A63D38` / `#7D2B27` | Primary CTA buttons, active cycle status, period calendar highlights (`>= 5.8:1` white text contrast) |
| Soft accent fill | `bg-accent-soft` | `#FCEEEA` | Selected date range tint, active cycle summary banner |
| **Private / Encrypted cue** | `text-private` / `bg-private-soft` | `#334155` / `#EEF2F6` | Strictly owner-only elements (e.g., encrypted `privateNote` section & lock badge). Never mix with partner color. |
| **Shared / Partner cue** | `text-shared` / `bg-shared-soft` | `#1F6E5C` / `#EBF6F2` | Active partner sharing badges, enabled sharing toggles, partner view header. |
| Destructive / Error | `bg-danger` / `bg-danger-soft` | `#B91C1C` / `#FEF2F2` | Delete period, revoke partner access, delete account, validation errors. |

### Flow Level Indicators (Apple Health Red Gradient — Never Color-Only)
Flow levels MUST pair the red-gradient fill with a clear text label and dot/level indicator so color-blind users can distinguish them instantly. Default for every logged period day is **Had flow** (`null` unspecified):
- **`NO_FLOW`:** `bg-flow-none-bg border-dashed border-flow-none-border text-flow-none-ink` + `No flow`
- **`Had flow` (default, `null`):** `bg-flow-had-bg border-flow-had-border text-flow-had-ink` + `Had flow`
- **`LIGHT`:** `bg-flow-light-bg border-flow-light-border text-flow-light-ink` + `• Light`
- **`MEDIUM`:** `bg-flow-medium-bg border-flow-medium-border text-flow-medium-ink` + `•• Medium`
- **`HEAVY`:** `bg-flow-heavy-bg border-flow-heavy-border text-flow-heavy-ink` + `••• Heavy`

---

## 3. Mobile-First Layout & Navigation Architecture

OwnCycle is designed for **375px–430px phone screens first**, scaling cleanly to tablet and desktop without changing mental models.

### Viewport & Shell Rules
- **Auth & Landing pages (`/`, `/login`, `/signup`):** Centered single column, `max-w-md mx-auto px-4 sm:px-6 py-10`.
- **Authenticated app shell (`src/app/(app)/layout.tsx` or shared shell):**
  - Content column: `mx-auto w-full max-w-2xl px-4 sm:px-6 pt-5 pb-24 md:pt-8 md:pb-12`.
  - Use `min-h-dvh` (not `100vh`) so mobile browser address bars never clip content.
- **Mobile Navigation (`< 768px`, `md:hidden`):**
  - **Fixed Bottom Tab Bar** pinned to `bottom-0 inset-x-0 z-40` with `bg-surface/95 backdrop-blur border-t border-border` and `pb-[env(safe-area-inset-bottom)]`.
  - **Tracking mode (`trackingEnabled = true`, default) — 4 top-level destinations** (thumb-zone standard, Apple HIG & Material 3):
    1. **Home** (`/dashboard`) — interactive Cycle Arc, 1-tap Today's Flow (when live), Home Mini-Calendar, toggleable nudges, Rhythm Snapshot, and 1-tap `Shared with you` card when linked as a viewer
    2. **History** (`/history`) — interactive Cycle Rhythm Chart, Insights Strip, two-way Calendar ↔ Cycle Inspector, and scalable year/flow/note filtered cycle list
    3. **Sharing** (`/sharing`) — invite link, per-viewer summary/detail toggles, partner access audit log, and shared-with-you links
    4. **Account** (`/account`) — profile, Tracking vs Viewer-only mode toggle, PWA/push reminder controls (UX-4), sign out, delete account
  - **Viewer-only mode (`trackingEnabled = false`, UX-3) — 2 focused destinations:**
    1. **Shared** (`/sharing` or direct `/partner/[relationshipId]` hub) — immediate access to cycles shared with you, zero personal period-logging clutter
    2. **Account** (`/account`) — profile, one-tap toggle to re-enable personal cycle tracking anytime, sign out, delete account
  - **Audit-safe navigation rule:** Every `<Link>` pointing to `/partner/[relationshipId]` (on Home, Nav, or Sharing) MUST pass `prefetch={false}` so Next.js never logs phantom `PARTNER_VIEWED_SUMMARY` audit events.
  - Each tab item MUST be at least `min-h-[48px]` with icon + short 1-word label (`text-[11px] font-medium`) and `aria-current="page"` when active.
- **Desktop Navigation (`>= 768px`, `hidden md:flex`):**
  - Sticky top header (`h-16 border-b border-border bg-surface/95 backdrop-blur`) inside `max-w-2xl mx-auto px-6` with the `OwnCycle` wordmark on the left and the same 4 horizontal nav links on the right.

### Touch Targets, Spacing & Typography
- **Minimum touch target:** Every interactive control (buttons, chips, toggles, date cells, edit/delete icons) MUST be at least `44px × 44px` (`min-h-11 min-w-11`).
- **Prevent iOS auto-zoom:** All `<input>`, `<select>`, and `<textarea>` elements MUST use at least `text-base` (`16px`) on mobile (`text-base sm:text-sm`).
- **Tabular numbers:** Use `tabular-nums` on all dates, cycle lengths, day counts, and audit timestamps so numbers align cleanly.
- **Spacing rhythm:** `space-y-6` between major page sections, `p-4 sm:p-5` inside cards, `gap-3` between related controls.

---

## 4. Accessibility & Interaction Baseline

1. **Keyboard & Focus:** Every focusable element uses a visible `2px` focus ring (`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent`). Never remove focus outlines without replacing them.
2. **Form semantics:** Every input has an explicit `<label htmlFor>` (never placeholder-only). Inline field errors use `aria-invalid="true"` and `aria-describedby`.
3. **Live feedback:**
   - Error banners use `role="alert"` (`bg-danger-soft border-danger-border text-danger`).
   - Status/success notices use `role="status"` (`bg-shared-soft border-shared-border text-shared`).
4. **Double-submit protection & no optimistic privacy states:** Forms and mutations disable the trigger and show a clear pending label (`Saving...`, `Revoking...`) with an in-flight guard (see `auth-form.tsx`). **Never optimistically display privacy/revocation success** (e.g., flipping `"Linked with ..."` to `"Sharing is OFF"`) before the server confirms the mutation; on failure, re-render the last confirmed server state plus a `role="alert"` error banner.
5. **Destructive confirmations:** Deleting a period, revoking a partner, or deleting an account requires an explicit confirmation step with clear consequence copy.
6. **Reduced motion:** Respect `motion-reduce:transition-none` on any animations; prefer crisp 150ms state transitions over flashy motion.
7. **Clutter and waiting (ADR 0020):**
   - **One scan path per screen.** One primary action; rarely used groups (device list, lock-screen preview, audit log, danger zone, chart) collapse behind a single `Disclosure` from `src/components/ui/disclosure.tsx`. Never show two paragraphs explaining the same thing; keep one disclaimer per screen.
   - **Never dim siblings.** A control that is saving locks and labels only itself (`Saving…` inline with its label, `aria-busy`). A single `pending`/`busy` flag that disables every sibling switch is banned: users read it as "all my settings reset".
   - **Never unmount a control group on a toggle.** Keep the controls mounted and show a muted note when the parent setting is off.
   - **Refresh keeps data.** An in-place refresh must never fall back to a skeleton; old values stay on screen and the triggering control shows the progress. `loading.tsx` is for a first load only, `error.tsx` for a failed one.
   - **Hold the busy label until the work lands.** Clear a pending label after the navigation/refresh commits, not before `router.push` renders.
   - **Deterministic first paint.** Anything that decides *geometry* (calendar month, chart height) must be identical on the server and after hydration. The server resolves "today" in the user's saved timezone (`ReminderPreferences.timezone`) and passes it as the date store's server snapshot; the browser clock then takes over for day-level meaning (today highlight, ongoing fill) and re-anchors after travel. Never derive geometry from a clock the server cannot see, and never render a null today on the server.
   - **Optimistic allowlist (narrow).** Allowed: flow chips, calendar selection, filters, disclosure open state. Never: partner revoke or leave, invite accept, account delete, tracking mode, reminder delivery, private notes (see `docs/security.md`).

---

## 5. Component Recipes

Build small, reusable primitives in `src/components/ui/` matching these recipes (no heavy UI component library unless approved via `AGENTS.md`).

### Card
```tsx
<section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
  <h2 className="text-base font-semibold tracking-tight text-ink">Title</h2>
  {/* body */}
</section>
```

### Buttons (always `min-h-11`, `rounded-xl`, `text-sm font-medium`)
- **Primary:** `bg-accent text-white hover:bg-accent-hover disabled:opacity-50`
- **Secondary:** `border border-border-strong bg-surface text-ink hover:bg-surface-muted disabled:opacity-50`
- **Ghost:** `text-ink-muted hover:bg-surface-muted hover:text-ink`
- **Destructive:** `bg-danger text-white hover:bg-danger-hover disabled:opacity-50` (or soft outline `border border-danger-border bg-danger-soft text-danger hover:bg-danger hover:text-white` for secondary delete triggers)

### Privacy & Estimate Badges (`rounded-full px-2.5 py-0.5 text-xs font-medium`)
- **Private / Owner-only:** `border border-private-border bg-private-soft text-private` (with lock icon + `"Encrypted at rest · Never shared with partners"` — never imply client-side E2EE; see `docs/security.md`)
- **Shared with partner:** `border border-shared-border bg-shared-soft text-shared` (with `"Shared with partner"`)
- **Estimate label:** `border border-border bg-surface-muted text-ink-muted` (with `"Estimate · Not medical advice"`)

### Toggle Row (Partner Sharing)
- Full-width row (`min-h-14 py-3`), clear title + 1-line explanation of **exactly what the partner sees** on the left, accessible `<button role="switch" aria-checked={...}>` on the right (`w-11 h-6 rounded-full`, `bg-shared` when ON, `bg-border-strong` when OFF).

---

## 6. Screen Specs & Required States

Every screen MUST implement **Loading**, **Empty**, **Populated**, and **Error** states.

### Screen 1: Home (`/dashboard`)
```text
+----------------------------------+
| Home                 [Cycle Arc] |
+----------------------------------+
| [ Interactive Cycle Arc Hero ]   |
|  (SVG progress ring, tabular)    |
|  Day 4 of period   OR  Day 18    |
|  ~11 days to estimated window    |
|  [ Ended today ] [ Edit ]        |
|  Today's flow (when live):       |
|  [No][Had][• L][•• M][••• H]     |
+----------------------------------+
| [ Calm In-App Nudge (toggleable)]| <- upcoming window / late nudge / skipped gap
+----------------------------------+
| [ Home Mini-Calendar Glance ]    |
|  Confirmed (solid) vs Est (dash) |
|  Tap logged day -> quick card    |
|  Tap empty day  -> /periods/new  |
+----------------------------------+
| [ Rhythm Snapshot: 3 stats ]     | <- Median | Typical length | Logged
| [ + Log a past cycle ] (Primary) |
+----------------------------------+
| [ Shared with you ] (if viewer)  | <- 1-tap prefetch={false} -> /partner/:id
| Sharing: Off / Active summary    | <- 1-line link to /sharing
+----------------------------------+
| Home | History | Sharing | Acct  | <- Mobile bottom bar
+----------------------------------+
```
- **First-run empty state (0 cycles):** Replaces empty stats with a warm 15-second welcome card offering **Log your first cycle** (`/periods/new`), **Started today**, or **Have a partner invite?** (`/sharing`).
- **Clutter rules (ADR 0020):** the month calendar sits behind one `Calendar glance` disclosure (History owns the full browsing surface); the **Sharing** summary row renders only when there is a linked viewer or a pending invite; and the screen carries exactly **one** `Estimate · Not medical advice` line, attached to the arc.
- **Browser-local today:** The Cycle Arc day count, countdown to estimate, Today's Flow strip, and nudges compute "today" on the client via `useSyncExternalStore`. Their server snapshot is a `null` today (a neutral first paint, and none of it is layout geometry). The calendar instead takes the server-resolved today from the user's saved timezone, because the month it opens on *is* geometry — see §4.7.
- **Data-minimized 1-tap Today's Flow:** Tapping a flow chip while a period is ongoing sends `PATCH /api/periods/[id]` with `{ dayFlow: { date, flowLevel } }` (returns `PeriodSummaryDto`, never decrypts `privateNote`).

### Screen 2: Log / Edit Cycle (`/periods/new` & `/periods/[id]/edit`)
- **Retro-first batch form:** Start date (`YYYY-MM-DD`, supports `?start=YYYY-MM-DD` pre-fill from calendar taps) + optional End date (`YYYY-MM-DD`, blank = still ongoing).
- **Per-day flow strip:** Once start (and optional end) is selected, render one compact row/chip-group per day (`Mon Dec 8` → `[No flow] [Had flow] [• Light] [•• Medium] [••• Heavy]`). Default unselected (`null` = `"Had flow"`).
- **Private Note box:** Visually framed with `bg-private-soft/60 border-private-border` and the badge `Encrypted at rest · Never shared with partners`.
- **Validation:** Inline errors for `endDate < startDate`, invalid calendar date, or overlap rejection from Postgres.

### Screen 3: History (`/history`)
- **Order (ADR 0020):** header → **Cycle Insights Strip** → **Calendar ↔ Cycle Inspector** → **All cycles** list → collapsed `Cycle chart` disclosure. The list comes before the chart so the page opens on something tappable.
- **Cycle Insights Strip (100% private, derived):** at most 3 tiles (median cycle length, typical period length, spread as `±N days`). No repeated disclaimer; the chart and strip never restate the same sentence.
- **Interactive Cycle Rhythm Chart (SVG):** horizontal bar timeline of recent cycles showing period duration vs cycle length + dashed median reference line; tapping any bar selects/inspects that cycle. Folded behind `Cycle chart` once the list exists.
- **Two-Way Calendar ↔ Cycle Inspector:** Month calendar grid separating confirmed logged days (Apple Health red gradient + dots) from dashed estimated window; tapping a logged day opens an inline **Selected Cycle Card** (`Edit`/`Delete`), tapping an empty day offers `"Log period starting <Date>"`.
- **Cycle rows:** the row header is itself the Inspect control (`min-h-11`, `aria-pressed`, selected tint) — never a third "Inspect" button beside Edit and Delete. Delete keeps its confirm step.
- **Scalable List Controls (for 1 to 100+ cycles):** Year filter pills (`All`, `2026`, `2025`...), quick filter chips (`Heavy flow`, `Has private note`, `Long gaps`), collapsible year grouping or `"Show more"` pagination, and `Clear filters` only when a filter is active.
- **Empty state:** Calm explanation + direct `Log your first cycle` CTA.

### Screen 4: Partner Sharing (`/sharing`)
- **Top status banner:** Clearly states either `Sharing is OFF — your data is completely private` (private slate styling) or `Linked with <Partner>` + two-step `Revoke access` destructive button.
- **Shared with you (1-tap access):** Prominent cards for owners sharing with you (always `prefetch={false}`), plus viewer-side leave/unlink (UX-3).
- **Invite section (when unlinked / multi-viewer up to 5):** Generate single-use expiring invite link (copy button + expiry countdown).
- **Tier 1 — Summary signals (default OFF):** Explicit toggles (cycle timing estimate, heavy-flow day heads-up).
- **Tier 2 — Detailed view (separate card, default OFF):** Explicit opt-in toggle for raw dates and raw flow levels. Always displays a static note: *"Private cycle notes are encrypted and can never be shared."*
- **Partner Access Audit Log (strictly owner-only):** Folded behind a `Partner access log` disclosure so it never occupies the first screen. Compact tamper-evident timeline (`Partner viewed summary · Dec 12, 9:14 AM`) + `"Verify log integrity"` status pill. Never readable by partners and contains zero health data (only actor, action, timestamp, and hash chain).
- **Clutter rules (ADR 0020):** one scenario opens on at most 3 blocks — status banner, shared-with-you / viewers, invite. Each viewer's toggle set collapses behind `What this partner can see` and is **not** auto-expanded. The encryption fact appears exactly once, as a badge. Saving one toggle must never disable or dim another.

### Screen 5: Partner View (`/partner/[relationshipId]`)
- **Authentication & Caching:** Requires an authenticated session belonging to the accepted partner (`force-dynamic` on the page, `Cache-Control: no-store` on all `/api/partner*` and `/api/periods*` routes). The invite token grants nothing after acceptance.
- Calm top banner in `bg-shared-soft`: `"Viewing what <Owner> chose to share"`.
- Renders **only** enabled signals returned by the server (never hidden via CSS; unshared fields never leave the API):
  - **Visual Cycle Countdown Arc** (only when `shareCycleTiming` is ON; clearly badged `Estimate · Not medical advice`).
  - **Heavy-Flow Heads-Up Card** (only when `shareHeavyFlowHeadsUp` is ON).
  - **Interactive Shared Calendar / Flow Pattern Bars** (UX-3, after explicit `"Load detailed view"` tap): Calendar view when `shareDetailDates` is ON (with Apple Health flow colors only if `shareDetailFlow` is also ON); visual dot-intensity bars with zero dates and zero day numbers when `shareDetailFlow` is ON without dates.
- **Revoked / Unlinked vs All-Toggles-Off:** A stranger, unaccepted invite holder, or revoked partner MUST be rejected by the server (`404` `notFound()`) with zero cycle metadata. Only an actively linked partner with all toggles off sees a neutral `"Nothing is currently shared"` state.

### Screen 6: Account (`/account`, ADR 0020)
```text
+----------------------------------+
| Account                          |
+----------------------------------+
| Profile (name, email, Verified)  |
| How you use OwnCycle  [switch]   |
| Cycle reminders       [switch]   |
|   Reminder timing and wording  > |  <- collapsed (Disclosure)
|   Devices with notifications   > |  <- collapsed (Disclosure)
| Privacy + Sharing link, Sign out |  <- one compact card
| Delete account                 > |  <- collapsed (Disclosure)
+----------------------------------+
```
- Three things visible without scrolling: profile, tracking mode, reminders. Everything else is folded, not removed.
- The sign-out control stays one tap from the top level (a compact row, not a card).
- `Delete account` sits behind a disclosure but keeps its full two-step confirm; folding must never make the danger flow easier to trigger.
- Reminder controls: one master switch plus a this-device control stay visible; timing, wording, the lock-screen preview and the test button sit in one disclosure; the device list in another. Each field saves and shows `Saving…` on its own.

### PWA & Mobile Push Notifications (UX-4)
- Installable web app (`manifest.webmanifest`, `192×192` / `512×512` / `180×180` icons, minimal push-only service worker `public/sw.js`) designed for iOS Add-to-Home-Screen and Android install prompts.
- Opt-in owner reminder toggles in `/account`: upcoming estimated window alert (1–3 days before), late-period check-in nudge, delivery hour in user's local IANA timezone (default **12:00 PM**), or **all notifications off** (default OFF), plus a `"Send test notification"` trigger.
- **Lock-screen privacy rule (Option B):** Push payloads are **discreet by default** (`"OwnCycle"` / `"You have a cycle check-in waiting. Open OwnCycle to view."`). Users may optionally enable descriptive wording (`showReminderDetails`, OFF by default), which still NEVER includes calendar dates, flow levels, private notes, or medical/birth-control claims.

---

## 7. Strict Do / Don't List (Anti-AI-Slop Rules)

### DO
- Use `@theme` semantic tokens (`bg-canvas`, `bg-surface`, `text-ink`, `bg-accent`, `bg-private-soft`, `bg-shared-soft`) instead of random Tailwind palette shades.
- Keep layouts single-column and scannable (`max-w-2xl` max for app pages, `max-w-md` for auth).
- Use `1px` `border-border` cards with subtle elevation (`shadow-xs` at most) instead of blurry drop shadows.
- Always show explicit copy explaining privacy (`Encrypted at rest · Never shared with partners`) and estimates (`Estimate · Not medical advice`).
- Keep dates strictly as `YYYY-MM-DD` strings across UI props and API payloads (formatted cleanly for display without local timezone shifts).

### DON'T
- **Never** use hot pink, neon gradients, glassmorphism blur cards, emoji-heavy headers, confetti, streaks, scores, or "wellness guru" copy.
- **Never** render fertility windows, ovulation predictions, contraception claims, or medical advice.
- **Never** rely on color alone to convey flow level, error state, or active navigation tab.
- **Never** hide unshared partner data with CSS (`hidden`) — the server must omit it, and the UI renders only what the API sends.
- **Never** use `<input>` font sizes below `16px` on mobile, touch targets below `44px`, or placeholder text in place of `<label>`.
