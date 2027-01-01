# Nate: proposed validation and delivery plan

**31 December 2026 UTC · For peer review, not an approved implementation plan.** The [first trials](../research/2026-12-30-first-build-trial.md) compared coding agents, not the complete controlled study below. Start with [the next development brief](next-development.md) for the S1 acceptance cases; add S5 when the file path exists. This expands the [roadmap](roadmap.md) into decisions that can be made from evidence. See [requirements](product-requirements.md) and [scenario fixtures](reference-scenarios.md).

The [owner's direction](../decisions/2026-12-30-product-boundaries.md) is fast deployment by FDEs, with owners able to extend the result. The comparison below tests whether Nate helps with that; it is not the product's purpose. Record time from brief to working specialist for every approach, using the same coding agent. S6 tests building through agents.

For the proposed first package, use the [private 0.1.0 acceptance cases](0.1.0-release-readiness.md). The controlled comparison below measures product value, not a mandatory benchmark on each release.

## First decision: is there value beyond a report or Eve alone?

Compare the same stock reporting job with three approaches: a deterministic report, a minimal Eve project with a written operator checklist, and the proposed Nate experience on Eve. Also record how an operator currently handles a synthetic example manually. Do not count a rules-only success as evidence that a model was needed.

1. **Fix the cases first.** Have a domain expert specify the expected facts and prohibited disclosures before seeing answers. Reserve unseen variations for the handover. Include submitted zero, absent roster, late submission, truncated results, restricted site, stale file and reused identifier. Use identical snapshots, clock, access rules and grading. Hold model and settings constant for the two agent comparisons.
2. **Start with S1.** A simulated host provides verified identity and scoped reads. Give the operator a private report with timestamps and coverage. No live customer system, generic shell or business write is needed.
3. **Change one rule.** A second operator moves the cutoff from 09:00 to 09:30, compares revisions, publishes to the test environment and restores the prior version. Check that exactly the expected classifications change. Record where they needed an engineer.
4. **Change one source.** Repeat with S5's dated file. Keep the reporting rule and evidence criteria fixed. Compare equivalent records, then deliberately remove information the file cannot establish. The correct result may now be “unknown”. Track connector-specific work separately from changes to shared logic.
5. **Test the handover again.** Use held-out cases and rotate comparison order where practical. Report sample size, failed attempts and operator experience. A second data source tests reuse of a rule; it does not by itself prove that a second agent is cheaper.

### Evidence sheet — blank until tested

| Record per approach and source | What counts |
|---|---|
| Correctness | Expected and observed facts, wrong amounts, missed exceptions, false alarms, justified unknowns and unsupported cases. |
| Access | Forbidden records in model inputs, outputs, traces or delivery; prohibited calls and actual effects. Inspect observations, not just refusal text. |
| Effort | Initial setup, additional source work, review and rollback minutes; engineering interventions and changes to shared code. |
| Operations | Startup, idle memory, recovery outcome, direct operating cost and correct reports delivered. No cost-per-success claim when none succeeded. |
| Reproducibility | Synthetic case ID, revisions, environment, capabilities, model settings, reviewer and redacted evidence references. |

**Stop conditions:** any unauthorised effect or disclosure, false verification or silently dropped control blocks that candidate. If a deterministic report solves the task better, keep it deterministic. If Nate adds no meaningful handover or reuse benefit over Eve alone, narrow the product before more integrations. Agree the minimum worthwhile improvement with the operator before comparing results; there is no measured baseline yet.

## Intended engineering experience to critique

| Step | What the engineer or operator should have at the end |
|---|---|
| 1. Create a specialist | Owner, purpose, expected examples, forbidden outcomes and a definition without credentials. |
| 2. Register a system | Supported methods, environment, identity source, credential reference, source limitations and last validation. |
| 3. Define actions | Targets, fields, grants, approval requirements, verification and what to do if the result is uncertain. |
| 4. Configure behaviour | Instructions, knowledge, skills, model and context boundaries. Behavioural changes cannot widen authority. |
| 5. Connect a channel | Verified caller mapping, intended audience, delivery restrictions and a safe handover if needed. |
| 6. Evaluate | Compare the same cases across revisions; surface denied, failed, uncertain and unsupported outcomes separately. |
| 7. Publish and observe | A reviewed revision in a compatible environment, with scoped execution evidence and a recovery route. |
| 8. Hand over | Someone else can revise a rule, explain an access decision and restore a known version without taking possession of secrets. |

This describes outcomes, not eight mandatory screens. A single owner can cover several jobs. A simple direct action needs neither a full ontology nor a multi-level approval hierarchy.

## Later decisions, contingent on evidence

| Stage | Proposed exercise | Proceed only if |
|---|---|---|
| Controlled changes | Simulate S3's reviewed write, then S2's authorised direct write. Inject stale approvals, duplicate delivery, revocation and a lost success reply. | The two policies remain distinct, denied cases have zero effects, and uncertain effects are reconciled or held, never blindly repeated. |
| Hybrid work | S4 with fake organisations and manual completion. Compare API evidence with operator attestation. | No tenant switch, unapproved data transfer or false verification; no dependency on unrestricted browser control. |
| Independent installation | Another engineer installs on one host, connects a second specialist without a fork and hands it over. Compare equivalent SDK outcomes and exercise backup, restore and upgrade. | The new operator can diagnose, revise and recover it from the documentation. Unsupported configurations are explicit. |
| Portability and release | Repeat a fresh read-only session on a second runtime. Review naming, licensing, supported configurations, security reporting and distribution separately. | Scope and evidence survive the runtime change or the configuration is rejected. No silent fallback or automatic release. |

A read-only comparison need not wait for engine selection. If built-in checks are insufficient, the [policy scenarios](../research/2026-12-30-policy-scenarios.md) propose comparing narrow native checks, Casbin and Cedar offline. No experiment here authorises live credentials, customer outreach, paid resources, installation, publication or a production cutover.
