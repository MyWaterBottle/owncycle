# 0001: Web app, not native iOS

Context: the point is a live demo a hiring manager can open in seconds; the real user is on iPhone. Decided in the planning chat, 2026-12-07/08.

Options:
- Web app, mobile first: anyone can open a link; React/Next.js skills interviewers ask about.
- Native iOS: nicer for the real user, but Mac + signing + App Store review could stall the portfolio for weeks.
- A different project idea (ride booking, expense splitter): loses the real user and the privacy story.

Decision: privacy-first web app, mobile first.

Consequences: no App Store presence; "common idea" risk, offset by the security and consent model (0003).
