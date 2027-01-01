# Nate — peer review brief

**31 December 2026 UTC · Independent review of the early build and next milestone**

Start with the [development handoff](docs/product/next-development.md) and [current build design](docs/architecture/2026-12-30-fde-first-build.md). Compare the branch code at `fc7806c` with the trial evidence. Prioritise section A: what is the smallest defensible way to prove the report correct? Flag issues with existing writes separately even though this slice is read-only.

Nate is a proposed self-hosted platform that helps engineers deploy AI solutions for businesses quickly, and helps owners extend them. Engineers can work through a coding agent and owners through a personal agent. Staff use existing applications and messaging channels. An early build of the engineer's path exists; see the [README](README.md) and [first trial](docs/research/2026-12-30-first-build-trial.md). This review asks whether the proposed product is necessary, safe to narrow into a first experiment and practical for businesses with older systems.

**Central question:** Does Nate shorten the path from a business problem to a working specialist, for an engineer first and then an owner? Can a second operator change, check and restore a business rule without engineering help, while preserving the original system's permissions and producing a result the operator can independently verify? Would a small project using Eve directly, or a report without an agent, do this just as well?

For a release review, start with [private 0.1.0 readiness](docs/product/0.1.0-release-readiness.md). Separate defects that block an internal developer package from open questions about public launch.

## Reading order

1. [Context and decision history](docs/product/review-context.md) — why these constraints exist, alternatives and unresolved choices.
2. [Product requirements](docs/product/product-requirements.md) — users, requirements and scope. Compare the [edition boundary](docs/product/editions.md) and [roadmap](docs/product/roadmap.md).
3. [Domain model](docs/product/domain-model.md) and [identity and access](docs/product/identity-and-access.md) — who may do what, with whose credentials and what evidence.
4. [Six reference scenarios](docs/product/reference-scenarios.md) — synthetic examples, including a shared account and an application with no API.
5. [Proposed validation plan](docs/product/validation-plan.md) — controls, comparison methods, stop conditions and the proposed engineering experience. The first build trials did not complete this controlled comparison.
6. [Research index](docs/research/README.md) — all studies, with original sources and limitations. Use these to challenge the conclusions, not as independent proof that Nate works.

If time is short, read the requirements, S1 and S5 in the scenarios, and the first comparison in the plan. For a security review, prioritise S2–S4, the identity draft and the policy comparison.

## Questions to answer

- **Product:** Which outcome is worth a new platform rather than a template, existing framework or deterministic report? What could be removed from the first proof?
- **Building agents:** What can a coding or personal agent safely do for its user? Which changes must a person confirm elsewhere?
- **Authority:** Can you construct a case where two valid grants combine into an invalid one, a shared credential bypasses a restriction, or a reviewer sees information they should not? Identify the missing check and who can enforce it.
- **Legacy systems:** Where does missing data, an unreliable identifier or an unobservable write make the advertised outcome impossible? What useful reduced outcome remains?
- **Operations:** Walk through permission revocation, a crash after an external write, an old backup restore and a failed notification. Which claims could the operator actually prove?
- **Feasibility:** Which constraints are incompatible with lightweight self-hosting? Which proposed SDK, runtime, editor or integration capabilities should wait?
- **Evidence:** Which primary sources do not support the stated inference? What would falsify the recommendation? Flag inconsistent terminology, scope and decision status.

## Requested response

Review the code and documents without editing them. Cite the revision, file and line or heading. Separate observed defects from untested hypotheses. A developer can take up the agreed scope in a separate pass after owner authorisation. Return one recommendation: **proceed to a bounded proof**, **revise before a proof**, or **stop and use an alternative**. State the strongest reason against your own recommendation.

| Severity | File and heading / requirement | Counterexample or evidence | User impact | Smallest correction or experiment |
|---|---|---|---|---|
| Blocker / material / minor | | | | |

Separate blockers for the first read-only proof from risks for later writes or release. Finish with the three decisions the owner should make next. Identify anything you could not verify. Use fictional data only; no access to a live business system is needed.

## Scope of the handoff

This repository is the complete public-safe review set. It contains no private deployment instructions, customer records, original internal audit or discussion transcript. The scenario assumptions are explicit so a reviewer does not need those materials. Dated studies preserve earlier alternatives. Follow the [decision record](docs/decisions/2026-12-30-product-boundaries.md) and explicit owner decisions in the identity draft for direction. Treat other design choices as proposals and report conflicts rather than silently resolving them.
