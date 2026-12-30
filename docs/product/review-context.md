# Nate: context and decision history

**30 December 2026 UTC · Review companion.** This is a synthesis, not a new decision record. See the [review brief](../../PEER_REVIEW.md) and [research index](../research/README.md).

## How the question changed

The starting point was forward-deployed engineering: an engineer works with a domain expert to deliver a useful outcome in an existing business. The expensive part may not be the first model call. It may be connecting identities and business systems, testing exceptions, then supporting each change after the engineer leaves. That is a hypothesis, not measured demand.

The [competitive study](../research/2026-12-30-competitive-landscape.md) found that self-hosting, tools, agents, monitoring and visual editors already exist. [ZooWork's public retail examples](https://zoowork.ai/industry/us-retail/) illustrate operational tasks, and its [quickstarts](https://github.com/SerendipityOneInc/zoowork-platform-quickstarts) illustrate a client. Neither establishes how its private runtime works or whether the approach reduces handover costs. The relevant comparison is a finished business task, not a feature count.

That led to a narrower question: **what can the engineer hand over without handing over credentials, unrestricted execution or a permanently bespoke project?** Nate would own the reviewed definition, action restrictions, evaluation cases and operator evidence. The runtime owns session execution. Business systems remain authoritative for their records. An operator should distinguish a plausible answer from a verified result.

The owner then clarified the purpose: **FDEs use Nate to deploy AI solutions for a business quickly, and owners who want an AI-native business should benefit too.** Engineers can work through coding agents; owners can work through personal agents. Handover and rule changes support that purpose rather than define it. See the [decision record](../decisions/2026-12-30-product-boundaries.md).

## Direction versus unresolved design

| Area | Direction to preserve | Still open |
|---|---|---|
| Product | Engineering and administration for business specialists, distinct from a coding agent or personal assistant. Staff remain in existing channels. | Who first adopts it, what they can maintain and which tasks justify a platform. |
| Building | FDEs through coding agents, owners through personal agents, on the same definitions. | Which agents are tested first, whether owners can start without an FDE, how changes are confirmed and whether a fuller web editor is needed. |
| Runtime | Eve first, Etti-ready. Keep business rules and tests portable. A later runtime starts a new session. | The smallest adapter surface, supported versions and whether additional runtimes justify maintenance. |
| Identity | Standalone local accounts and external identity providers in OSS. An embedded user need not become a console user. | Library, setup and recovery, exact federation packaging and revocation windows. Better Auth is an example, not a selection. |
| Authority | Built-in lightweight OSS enforcement, preserving stricter application checks. Never derive a person's grant from the connection's reach. | Native checks versus an evaluator, required delegation features and how to surface denial reasons safely. |
| Business model | Named business actions first. Objects and relationships are optional. A relationship is a fact, not permission. | How many repeated mappings justify a shared model or editor. No mandatory graph store. |
| Integration | Keep authentication, method and permission separate. A task can use multiple approved methods. SDKs are authoring interfaces. | Which methods ship first; whether a customer needs desktop or private-network workers. |
| Policy ownership | The business and engineer decide data processing and recipient rules. Enforce configured restrictions and verify recipient access. | How restrictions are represented, validated and reviewed. No claim of blanket vendor or regulatory compliance. |
| Distribution | Self-hosting without a hosted Lab account; OSS enforcement, separate central administration. | Hosting, release scope, model coverage and support commitments. A listed model is not necessarily connected, permitted or tested. |

Sources: [product boundaries](../decisions/2026-12-30-product-boundaries.md), [identity decisions](identity-and-access.md), [principles](principles.md), [editions](editions.md). The [role descriptions](personas.md), [vision](vision.md) and [positioning](positioning.md) explain the intended audience.

## Why these scenarios are different

These are design pressures translated into synthetic cases, not a claim that production installations have passed them.

| Case | Constraint that matters | Mistake the case should reveal |
|---|---|---|
| S1 · Embedded report | A host may return only the latest submissions, not an expected roster or complete inventory. | Calling an unobserved site missing or reporting zero stock without evidence. |
| S2 · Provider portal | One authorised owner can operate directly. Extending that setup to several people sharing a technical connection is a **new hypothetical requirement**, not proven safe. | Treating an operator allowlist as site-level enforcement, or adding universal confirmation where direct action is authorised. |
| S3 · Reviewed changes | Exact preview, explicit approval and read-back are distinct. The example deliberately adds independent review to test a stronger policy. | Assuming every deployment needs the same reviewer arrangement or that a message saying yes covers later edits. |
| S4 · Finance | A person may complete a step interactively even if an API cannot. The operator's login does not establish permission for automated control. | Switching to a browser to evade a denial, or sending records to an unapproved processor. |
| S5 · Legacy export | A dated file can be useful without being complete, current or writable. | Treating a file as a live permission source, a recycled key as permanent or a submitted batch as accepted. |
| S6 · Building agent | The person building works through a third-party agent, which may run in its vendor's cloud. | Letting the agent approve its own access, or assuming it can reach a private installation. |

## What is deliberately not decided

The structured editor, CLI and TypeScript/Python SDKs are product targets, not a requirement to build four interfaces for a first experiment. A general workflow designer, employee chat workspace, Nate's own conversational authoring assistant, connector marketplace and mandatory central data platform are outside initial scope. No vendor, policy engine, schema, deployment topology, delivery date or live migration has been approved.

The proposed module vocabulary is covered by [agents](../concepts/agents.md), [users and teams](../concepts/users-and-teams.md), [permissions](../concepts/permissions.md), [dynamic context](../concepts/dynamic-context.md), [integrations](../concepts/integrations.md), [channels](../concepts/channels.md), [runtimes](../concepts/runtimes.md) and [evaluations](../concepts/evaluations.md). The [domain model](domain-model.md) connects these concepts without defining software components.
