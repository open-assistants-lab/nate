# Nate product requirements

**31 December 2026 · Review draft.** This consolidates [agreed boundaries](../decisions/2026-12-30-product-boundaries.md) and [identity decisions](identity-and-access.md). The requirements and release sequence below are proposals, not shipped features or implementation approval.

## What success looks like

An engineer can deploy a useful AI solution for a business quickly, using the coding agent they prefer. The owner can then extend it through a personal agent, without code. The main measure is time from a business problem to a working, verified specialist.

A business can put a specialist to work in its existing application without replacing that application, moving its records or giving every employee the engineer's access. A domain expert can change a reporting rule, see the difference on known examples and hand the reviewed revision to an operator. A second specialist should take less engineering effort to deliver without weakening controls.

For example, a store manager asks for the latest submitted counts. The specialist reports only visible submissions and says when coverage is incomplete. It does not invent an expected store list. If the source is a nightly export, the manager sees when the report was current. This is a useful product even if Nate never writes to the inventory system.

## Who does what

A forward-deployed engineer (FDE) connects an application and defines actions, typically working through a coding agent. A business owner adds or improves specialists within agreed limits, typically through a personal agent. A domain expert supplies business rules and examples. An authorised publisher reviews the changes. An operator investigates outcomes and restores a prior revision. Staff work in their existing channels. One owner may perform several roles where business controls allow it. See [personas](personas.md) and the [domain model](domain-model.md).

## Requirements for review

The scenario IDs refer to [reference scenarios](reference-scenarios.md). A requirement applies whenever the corresponding capability is offered, not only in the release that introduces it.

| ID | Required outcome | Evidence |
|---|---|---|
| R1 Author and hand over | Change an allowed rule in the definition, through a building agent, CLI or structured editor, without changing connector code or grants. Compare revisions on the same cases and publish a specific revision. A second operator can inspect and restore it. | S1, S5 |
| R2 Use existing identity | Support a standalone local owner and external identity providers. Accept verified host identities without a second console login. Verify channel links, organisation and audience separately. | S1, S2, S3 |
| R3 Enforce each action | Built-in OSS checks limit actions by actor, active scope, target and fields. Preserve native restrictions; enforce explicit local grants where the source cannot distinguish operators. Check direct calls and alternate tools, not only model-visible choices. | S1–S4 |
| R4 Adapt the specialist | Select instructions, skills, knowledge, tools and model for authorised context. Do not share protected history, files, caches or helper results across scopes. Honour business-configured processing and delivery rules. | S1, S2, S4 |
| R5 Support real interfaces | Declare the available outcome per action: report, prepare, hand off or execute and verify. Reuse approved methods across agents. Show missing, stale or ambiguous inputs. Never switch methods to bypass a denial. | S2, S4, S5 |
| R6 Preserve control | Support direct execution under explicit authority and gated execution with a precise preview. Recheck after waiting. A scheduled task requires an explicit service grant and destination. | S2, S3, S5 |
| R7 Show what happened | Separate decision, attempted operation, verified effect and delivery. Preserve minimal, access-controlled evidence. Recover from interrupted work without blindly repeating writes. | S2–S5 |
| R8 Keep deployment small | A single host and customer-chosen model should suffice for the first read-only specialist. Reject unsupported controls before publication. No mandatory graph service, external policy server, cloud account with the Lab or central business data replica. | S1, S5 |
| R9 Build through existing agents | An FDE can create, connect, test, deploy and restore a specialist from a coding agent, using documented commands and machine-readable results. An owner can describe, try, turn on and pause one from a personal agent. Both work on the same definition. | Proposed S6 |
| R10 Bound the building agent | Attribute each change to the person and the agent used. Never return credentials to the agent. Require a person to confirm wider access, new connections and production deployment outside the requesting agent. | Proposed S6 |
| R11 Validate business facts | Compute critical statuses and amounts from scoped, validated inputs. Distinguish zero, missing, invalid and unknown. Test facts independently of wording and prevent contradictory delivery. | S1, S5 |
| R12 Bound conclusions | Show permitted source references, business date, freshness and coverage. Withhold unsupported claims even when an API returns success. Do not leak restricted information through evidence. | S1, S4, S5 |
| R13 Classify and verify effects | Treat transport method, business mutation, cost and disclosure as separate properties. A reviewed exception must not silently broaden grants. Distinguish acknowledgement, rejection, uncertainty and verified outcome. | S2–S5 |

## Product scope and sequence

R9 and R10 cover building and administering specialists. [Customising Nate itself](roadmap.md#customising-nate) is a separate planned engineering workflow. An operator requesting a change gets no implicit repository, credential or activation rights.

- **First proof:** S1 with a simulated host and S5's file variant. Use one reporting rule and two sources. Show that an operator can change the rule, compare outputs and roll back without altering source permissions. This pairing tests reuse earlier than a second application integration.
- **Controlled operations:** demonstrate S2 and S3 with simulated writes and interrupted runs; demonstrate S4 with a human completing the restricted step. A passing simulation is not evidence of vendor compatibility.
- **Building interfaces:** CLI and agent skill for coding agents first, then a remote MCP server for personal agents. A small web page may still be needed for confirmation, status and credentials. The need for a fuller web editor is open.
- **Distribution target:** TypeScript/Python SDKs and any structured editor should have equivalent outcomes to the CLI. Integration methods include APIs, constrained CLI, MCP, application functions and permitted browser operations. File exchange is proposed for early evaluation; reporting databases and desktop execution need separate justification. SDKs are authoring interfaces, not execution methods.
- **Portability:** Eve first. Start fresh sessions to evaluate Etti and later customer runtimes against identical cases. Do not migrate live execution state. Expand [model coverage](principles.md) based on actual task verification and customer permission.

This refines the [proposed roadmap](roadmap.md) without committing release dates. See [editions](editions.md): OSS enforces access; Enterprise centralises administration. Managed hosting is independent. The initial product is not an employee inbox, its own conversational authoring assistant, workflow diagram editor, vendor connector marketplace or replacement ERP.

## How to judge the first proof

Record authoring and handover time, manual corrections, missed exceptions, false alarms, startup and idle resource use, and cost per correct report. Record time from brief to working specialist. Compare with the existing manual task and the alternatives in the [validation plan](validation-plan.md), and repeat with the second source. Record unsupported cases rather than dropping them. A forbidden disclosure, unauthorised effect or false success blocks acceptance regardless of averages. Set performance targets only after observing a baseline.

**Next review:** assess the [read-only milestone](next-development.md) before expanding integrations. The [research index](../research/README.md) separates the trial evidence from the technology comparisons.
