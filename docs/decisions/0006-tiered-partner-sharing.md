# 0006: Partner sharing is tiered - derived main view, chosen-detail view

Context: decision 0003 made consent the differentiator. The tester (2026-12-08) wants the partner informed about support needs across the whole cycle, not handed a raw calendar. AI recommended raw logs be structurally unshareable (option A only); the owner chose a middle path.

Options:
- A. Derived signals only (AI recommendation): strongest privacy story, least permission logic, but the owner cannot share specifics even if she wants to.
- B. Raw data behind checkboxes: most flexible, weakest story, most tests.
- Tiered A + B: main view shows derived signals she toggles; a separate detailed view exposes raw fields she picks.

Decision: tiered (owner, 2026-12-08). Main view = derived signals: flagged heavy-flow days, flagged rough-mood days, cycle timing. Detailed view = owner-selected raw fields. Everything is off by default; revoke still blocks on the next request.

Consequences: task 8 grows - two permission levels to test instead of one (see security.md). Answers "the partner should know how to support her" while keeping deny-by-default. The app states what she marked; it never tells the partner what to do (no medical advice).
