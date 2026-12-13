# 0018: Teach-back replaces quizzing

Context: challenge mode (ADR 0004) and the recall bank (ADR 0008) had the AI explain a non-trivial file, then ask the owner interview questions about it. That tests recognition more than reconstruction: the questions arrive in the AI's own vocabulary, so the owner can answer by pattern-matching the phrasing rather than by rebuilding the mechanism. The portfolio bar is "can explain every line to an interviewer", which is a production task, not an answer task. Owner raised teach-back on 2026-12-13 (Feynman-style "you teach me, and keep asking until I can explain it").

Options:
- Keep AI-led quizzing as-is: cheap (~30s per item) but the wording does half the work; a vague answer can pass on a friendly grader.
- Free-form "teach it to me until you understand": no completion test. The AI already knows the code, so it fills gaps mentally and accepts a first pass that a real interviewer would not. Also drifts into endless loops and leading questions.
- Teach-back against a fixed rubric with bounded probing: the owner explains unaided first, the AI probes only the missing slots with open questions, capped at 3 rounds, and grades by quoting the owner's own words.

Decision: teach-back (2026-12-13). Rules live in `AGENTS.md` (challenge mode). The completion bar is five slots — what it does, where it lives, the mechanism/invariant, the failure mode it prevents, the rejected alternative. `strong` = all five unaided on the first pass, `weak` = only after probes, `fail` = the AI had to explain it. Probing is capped at 3 rounds, questions must be open and answer-free, and the last item of a session gets no probes at all so there is always one unaided measurement. Decisions are excluded: an open design choice stays options/pros/cons/recommendation, never a teach-back.

Consequences: costs roughly 3 minutes per concept instead of 30 seconds, so /wrap carries 3 concepts rather than 3 questions. The 30 parked items clear at 3 per session, nothing deleted. The model teach-back in the five slots shows the target and can still be read only after attempting. Bank rows name concepts, and probe counts live inside the verdict instead of a new column. Both artifacts stay in the owner's private learning log, outside this repository. Supersedes the *mechanism* in ADR 0008; the retrieval-practice principle there still holds.
