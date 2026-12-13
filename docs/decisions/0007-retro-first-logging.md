# 0007: Logging is retro-first, with live quick marks

Context: the tester logs a whole cycle after it ends, marking the heaviest-flow days, and fixes forgotten start/end dates. She also wants a "cycle started today" marker for the present day (2026-12-08).

Options:
- Live day-by-day logging: a chore; she would quit by cycle two.
- Retro batch only: misses "it started today".
- Retro-first plus one-tap quick marks.
- Gamified daily prompts with reminders: scope creep; push needs PWA (already on the cut list).

Decision: retro-first. Batch entry is the primary flow; "started today / ended today" are one-tap marks; both endpoints are editable later; per-day flow and mood are collected in the batch form. An optional one-tap daily check-in may be added later - off by default, no streaks, no scores. Reminders and "guess the mood" games are parked: they must route through the same sharing toggles anyway.

Consequences: editing is core, so task 5 includes full edit of both endpoints. The batch form is the main UI effort. Fun ideas wait until sharing works end to end.
