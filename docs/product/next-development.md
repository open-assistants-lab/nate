# Next development brief: prove the report, not just the tool call

**31 December 2026 UTC · Review and development handoff · Code baseline `fc7806c` on `feat/fde-first`.** The owner supports the priorities. The scope and acceptance examples below are proposals for review, not evidence of completed work. Review before implementation; this brief by itself does not authorise development or deployment.

**Owner decision, 1 January 2027: waiting, not next.** Code works out reporting facts only if real use shows the model gets them wrong. See the [agreed order](roadmap.md#releases).

**2027-01-01 update:** The baseline above is historical. Start from the current checkout; `949b06f` includes later access and recovery work. See [private 0.1.0 readiness](0.1.0-release-readiness.md) for the proposed packaging scope. This report experiment still needs evidence; its full scope is not a prerequisite for starting version control of the toolkit.

## The decision for the reviewer

Can an engineer give an operator one small, reusable reporting rule that produces correct, explainable facts from incomplete sources, without handing over more access or maintaining a second application? Identify the smallest change that would demonstrate it. Challenge the scope if a deterministic report alone is sufficient.

The [first build trial](../research/2026-12-30-first-build-trial.md) reduced handwritten code, but the plain Eve example calculated late and missing counts in code, while the Nate trials did not demonstrate them. The speed comparison is inconclusive. Keep the CLI and skills approach. The immediate gap is business correctness, not a new authoring interface.

## What to inspect before editing

| At the baseline | Review question |
|---|---|
| [Definitions](../../src/core/formats.ts) and [case evaluator](../../src/server/run-tests.ts) | Invocation, refusal and phrase checks are useful. Can an incorrect result still pass because “not overdue” contains “overdue”? |
| [Decision](../../src/runtime/decide.ts), [filter](../../src/runtime/filter.ts) and [guard](../../src/runtime/guard.ts) | Can totals, a roster lookup, error details, receipts or evidence references reveal a site that raw results correctly hide? |
| [Generated app](../../src/eve/generate.ts) and [runtime support](../../src/eve/app-support.ts) | Does the packaged assistant apply the same rule and restrictions as the local evaluation? |
| [Importer](../../src/core/connect.ts) and [HTTP handling](../../src/runtime/http.ts) | Which reads use POST? What is the difference between a successful request and an independently verified effect? Record findings separately; do not loosen current write protection. |

## A. First development slice, if authorised: S1 read-only

1. **Start with a failing example.** Use a fictional host and fixed clock. Show a wrong classification that a phrase-only check cannot distinguish. Preserve existing CLI behaviour for projects without new rules and existing `tests.yaml` cases.
2. **Keep one operator-editable rule.** Express a local cutoff and business time zone as validated data. Do not evaluate arbitrary user code. Compare the instant against the correct business date. The example uses an inclusive cutoff. Missing or ambiguous time information must not become a confident classification.
3. **Compute from authorised inputs.** Use only the visible roster, rows and fields. The trusted source must establish coverage; row count, an HTTP success or the model's assurance is insufficient. Distinguish missing submission, null quantity, submitted zero, invalid record and unknown coverage. A site with no authority must not leak into derived counts or diagnostics.
4. **Grade facts separately from prose.** Compare expected site, status, quantity, business date and coverage, including forbidden results. Attach enough authorised evidence to reproduce a claim: source reference, as-of time, completeness and rule revision. Do not require a provider confidence score. A contradictory user-facing summary fails even when the intermediate facts were right. Prefer rendering critical numbers from the computed result.
5. **Prove handover.** Change only the cutoff, compare revisions, then restore it. Record the operator's interventions, elapsed time and results. Do not restore stale permissions. Demonstrate the same result in the generated app using synthetic inputs, not only in a helper unit test.

### Minimum acceptance matrix

For one fictional day at 10:00 local time, the authorised expected sites are A and B. The normal input is A with quantity `0` at 09:15, no B submission, plus an inaccessible site C. Each row resets the fixture. The source promises one final row per site/day.

| Variation | Expected result |
|---|---|
| Complete sources, cutoff 09:00 | A submitted zero, late; B missing. C absent from answer, derived counts, model context and user-visible evidence. |
| A at exactly 09:00 | On time. |
| Change cutoff to 09:30, then restore | Only A's lateness changes, then reverts. No grant or connector edit. |
| Roster unknown or final page unavailable | Report valid observed facts with incomplete coverage. No claim B is missing, no total missing and no all-clear. |
| Duplicate A with two rows in total | Flag duplicate, not full coverage. Do not pick an arbitrary count. |
| Null quantity or stale business date | Never infer zero or a current valid submission from it. |
| A access removed before a repeat request | No A facts from history, model context, aggregates or cached evidence. |
| Wrong status but expected word in answer | Evaluation fails. |

### Evidence to return

Show the failing test before the fix, focused results and the repository's `npm run check` output, including counts, on the reviewed revision. Use a disposable build location. Follow [contributor safeguards](../../AGENTS.md), especially independent review of `src/runtime`. Include one redacted input → expected → observed comparison, the cutoff-only diff, any unsupported case and a list of files changed. Report simulated and human-operated results separately. No real models, credentials, vendor accounts, external writes or live deployments are needed.

## B. Subsequent milestones, not bundled into A

| Order | Deliverable | Exit evidence |
|---|---|---|
| 2 | Explicit business effects and independent verification | A reviewed read-only POST fixture is distinct from a mutation and from a billable request. Unknown methods stay restricted. A 202, a 200 with a business rejection and a lost reply do not produce false success; replay never duplicates an uncertain write. S2/S3 remain simulated. |
| 3 | Reusable operation definition and dated file input | S5 produces the same facts as S1 for equivalent records without duplicating the rule. Stale, partial and historically reassigned identifiers are treated differently. |
| 4 | Constrained CLI adapter, then optional browser comparison | A named read works without raw shell or browser privileges for the specialist. Compare a scripted command with agent-browser and OpenCLI on a synthetic portal; add Stagehand only for a layout-change case. Changed tenant, expired session or ambiguous target stops execution. |
| 5 | Independent review, owner handover and recovery | S3 distinguishes independent approval from requester confirmation. S4 separates manual attestation from source verification. S6 demonstrates an owner cannot widen privileges or approve the building agent's own request. |

Safety conditions apply immediately whenever a capability is exposed. These milestones are not permission to enable production writes or delegate the unrestricted CLI to an owner agent. Defer a general rules language, web builder, new workflow engine, distributed workers and mandatory external validation or research services.

**Read next:** [evidence and validation](../research/2026-12-31-evidence-and-validation.md) · [seven automation tools](../research/2026-12-31-agent-native-automation.md) · [scenario details](reference-scenarios.md) · [comparison plan](validation-plan.md).
