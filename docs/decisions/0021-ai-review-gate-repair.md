# 0021: Repairing the AI Security Review Gate Without Weakening It

Context:
The `AI security review` job (ADR 0019) began failing on every pull request. Two independent faults, each hidden behind the other:

1. The reviewer called OpenCode Go without the `x-opencode-session` header and with the default `node` user agent. Go rejects such requests with `400 missing_session_id`, so the model never ran.
2. The gate keyed off `steps.review.outcome`, and the script used exit code `1` for both "HIGH findings" and "the request failed". A rejected API call therefore surfaced as *"reported blocking findings"*, sending the owner to look for a finding that did not exist.

Fixing those exposed a third problem: the workflow deliberately ran the reviewer script from the **base** branch, so a PR that fixes the reviewer could never go green — its own check would always execute the broken version. The gate was unrepairable through the normal PR path.

Options:
1. Bypass the PR: commit the fix straight to `main`. Fast, but breaks the project's own rule that everything lands through a reviewed PR.
2. Merge the fix with a permanently red check. Works, but trains the owner to ignore a red security gate — the worst habit to build into a security project.
3. Keep the trusted-base rule absolutely and accept that the gate can never be repaired by a PR again.
4. Keep the trusted-base rule for untrusted PRs, and allow **owner-authored** PRs to run their own reviewer script.

Decision:
Option 4 (owner, 2026-12-13), with the gate made honest at the same time:
- `x-opencode-session` is sent, stable per PR (`<repo>@<ref>`), so re-runs share routing and prompt caching; the client identifies itself as `owncycle-ai-security-review/1.0`.
- Base URL is the documented Go path `/inference/go/openai/v1`; the model stays `deepseek-v4.1-flash` ("DeepSeek V4.1 Flash 1017") with `reasoning_effort: high`, a value the live model list documents as supported.
- If the gateway answers `400` to that field, the request is retried once without it, so an unsupported parameter cannot silently disable the review.
- Timeout is 300 s (was 120 s, which killed a legitimate ~2 min answer), overridable with `AI_REVIEW_TIMEOUT_MS` and clamped to 10–600 s.
- Exit codes are distinct: `2` = blocking findings, `1` = the reviewer could not run. Two separate gate steps fail with accurate messages, so a crash is never reported as a finding.
- **Trusted-base rule, narrowed:** fork and other-author PRs still execute the base-branch script. Owner-authored PRs run their own, because only the owner can push here and the owner already controls every workflow on the branch. `workflow_dispatch` uses the selected ref for the same reason.

Consequences:
- The gate is repairable again, and a red check now means exactly one of two things, both named.
- The owner exception is a real trade, and the review itself flagged it (4 findings, 0 HIGH): a compromised owner account could point the reviewer at a script that exfiltrates the key. That risk already exists for every workflow file in the repo, so it is accepted rather than hidden.
- If the repository ever takes outside contributors, the exception must be re-examined; the comment in `security-review.yml` says so.
- Review runs cost minutes, not seconds, and consume Go allowance per PR push; `AI_REVIEW_REASONING_EFFORT` is the knob if that becomes expensive.
