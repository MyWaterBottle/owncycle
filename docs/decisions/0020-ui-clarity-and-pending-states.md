# 0020: Low-Clutter Screens and Honest Pending States

Context:
After Tasks 4–9 and UX-1…UX-4 shipped, real use surfaced two problems that were not missing features but presentation and feedback:

1. Every screen had grown to show everything at once. `/sharing` rendered five sections and twenty-plus controls with one viewer auto-expanded, the encryption sentence four times, and an always-open audit log. `/account` stacked six sections, and the reminder card alone was a settings page inside a card. `/history` put an insights strip, a rhythm chart, a calendar, an inspector and the list on one scroll. Home showed the same month calendar History already owns and repeated the estimate caveat four times.
2. Changing one control made unrelated controls look changed, and content moved while data arrived:
   - A single global `pending`/`busy` flag disabled and dimmed every sibling switch, so saving one reminder or one sharing toggle read as "all my settings reset".
   - Turning one master switch off unmounted eight controls in a single frame.
   - `month={visibleMonth ?? initialMonth}` was controlled by a today-derived anchor, so the calendar repainted a different month immediately after hydration on nearly every load.
   - The cycle arc animated its first resolved day count, which read as a flash.
   - Save buttons cleared their pending label before `router.push` had rendered, so they flipped back to idle while the user was still on the page.
   - There was no `loading.tsx`, `error.tsx` or `Suspense` boundary anywhere.

Options:
1. Leave it: the app works, the clutter is cosmetic, and each screen is "complete".
2. Declutter by deleting features until the screens are short.
3. Add a focused clarity pass: progressive disclosure plus a single documented contract for pending states, keeping every feature reachable and every privacy flow unchanged.

Decision:
Option 3 (owner, 2026-12-13), one branch `feat/ui-clarity-and-pending-states`, grouped commits, keeping all Hard Rules:
- **Progressive disclosure, no new routes.** Rarely used groups collapse behind one `Disclosure` (native `<details>`, so it opens before hydration). Nothing is deleted except two components that had zero imports.
- **One scan path.** Per screen: one primary action, rare controls folded, one copy of each disclaimer sentence.
- **Per-control pending.** A control locks and labels only itself; siblings never dim. Writes for one form are chained so a whole-object response cannot land out of order and revert a field the user just changed.
- **Server stays authoritative.** Revoke, leave, invite accept, account delete, tracking mode, reminders and private notes stay confirm-then-server-then-refresh. The optimistic allowlist is narrow and local: flow chips, calendar selection, filters and disclosure state.
- **Refresh keeps data.** No skeleton on an in-place refresh; a first load may use `loading.tsx`, a failure uses `error.tsx` with Next 16 `retry()`.
- **Deterministic first paint.** The calendar month anchor is clock-free (newest logged start) and pinned for the mount; "today" stays client-only for day-level meaning. First resolved values paint without animation.

Consequences:
- `DESIGN.md` gains a permanent clutter-and-waiting section, and its Home / History / Account specs are updated to match, so a future agent does not "restore" the clutter.
- Any future screen inherits the same rules instead of re-inventing them, and the banned pattern (one `pending` boolean disabling every sibling) is written down with its failure mode.
- The trade is one extra tap for rarely used settings and a calendar that opens on the newest cycle rather than the current month; both are deliberate, and the nav and the existing jump controls keep the destinations reachable.
- No schema, API, authorization or crypto change: this ADR is presentation and feedback only, so `docs/security.md` invariants are untouched.
