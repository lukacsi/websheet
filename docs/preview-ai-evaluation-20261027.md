# Controlled AI evaluation, 2026-10-27

Partial evaluation only; not a successful all-corpus quality gate. Campaign text
and proposals remain in Git-ignored private evidence, not this document.

## Implemented refinements

- Shared AI-only1200-unit exact-source grouping:248fine blocks ->17provider
  groups on the supplied corpus. Default local chunk/name analysis unchanged.
- Versioned scoped group IDs and full structured-context cache identity.
- Abortable serial submission,6.1s spacing, retained rate state and explicit Stop
  future submissions; no automatic retry or budget/provider-limit changes.
- Neutral evidence warning: literal quotes do not prove an interpretation.

Validation: grouping12, submission10, local analysis28, provider mocks44,
workspace18 and full verify:all+notes-parity pass; production build/typecheck and
changed-source lint/LSP pass. Independent source gate PASS-WITH-NOTES:
`preview-ai-grouping-gate-20261027.md`. Its cross-scope missing-job availability
wedge remains a documented follow-up, not triggered in the single-character run.

## Live outcome and accounting

Eight distinct Qwen requests attempted of17prepared groups;9not submitted.
Five review jobs (twoempty), one strict duplicate rejection, one60stimeout and
one unsuccessful provider HTTP response. Eleven entity proposals/two relations
passed literal evidence checks, but manual review found identity/alias quality
problems. Nothing accepted/applied; original sources/owner records untouched.
Test-character consent disabled after private result archival.

Accounted spend$0.000886; outstanding reservations$0.08; remaining app allowance
$0.919114. Reservations are NOT confirmed charges and were not refunded/reset.
No automatic retries, model substitution or alternate credentials were used.

Current official standard rates per1Mtokens:
Qwen3.5-9B $0.10input/$0.15output;
DeepSeek-V4-Flash-0731 $0.06input/$0.18output/$0.015cached-input.
An input-heavy10k/1ktoken example is$0.00115 vs$0.00078. No actual0731quality or
latency comparison has been run. Tokenization/reasoning/cache differences matter.

Full private receipt: `.preview/ai-smoke-20261027/evaluation-report.md` and
`qwen-baseline-v1.json`. Explicit model/policy decision is needed before another
evaluation pass; retain prior accounting, no deployment or Git writes authorized.

Read-only paused-state verification at2026-10-27T11:07:14.993Z confirmed test
consentfalse,8jobs/0active/0accepted,3source entries and unchanged saved notes.
Raw-source checksums also passed. The remaining Qwen baseline is stopped, not
marked complete; generic todo continuation must not restart paid dispatch.
