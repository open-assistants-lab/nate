# Nate domain model

**30 December 2026 · Review draft.** Shared vocabulary for the [requirements](product-requirements.md) and [scenarios](reference-scenarios.md). This is not a database schema, SDK contract or service layout.

## Start with a business action

“Change the selling price of item P at site A from 4.00 to 4.50” is an **action request**. “Change a site price” is the reusable **business action**. The action names the target, allowed change, required authority and evidence of success. A **tool** is how a runtime asks for an operation. A tool call is neither permission nor proof that the price changed.

| Concept | Meaning and relationship |
|---|---|
| Business system | Application that owns the relevant record or decision. One task can involve several systems. |
| Connector | Knows how to translate a business operation into one or more supported interfaces. Keeps legacy codes and application quirks out of agent instructions. |
| Connection | An authorised binding to a system, environment and account or tenant. Credentials stay behind a protected reference. One system can have several connections. |
| Execution method | API, constrained command, application function, MCP tool, approved interactive operation or file exchange. A method may offer only part of a task. |
| Action request | Specific actor, organisation, target, operation, parameters and expected state. One request may involve several calls. A changed target or value requires a new decision. |
| Verification | Evidence from the source that establishes the intended outcome. Operator attestation and a submitted request are distinct from independent verification. |

A connector may expose a safe read but no safe write. If an account can edit every site but the connector cannot reliably limit the site, that connection is unsuitable for restricted editing. Do not expose broader tools alongside the restriction.

## Who has authority?

| Concept | Meaning |
|---|---|
| Principal | A verified human or explicitly authorised service. A channel handle, agent name or shared account alone does not identify a human. |
| Organisation and active scope | The business boundary and current assignment within it. A person can have several memberships without combining their rights. |
| Team, role, duty | A team groups people; a role groups responsibilities; a duty groups related actions. All are optional for a direct owner grant. |
| Grant | A permission for a principal or role to perform an action on specific resources and fields under stated conditions. Keep these values together. |
| Policy | Rules that evaluate grants, required restrictions and review conditions. The business sets policy. Nate enforces it and preserves source denials. |
| Delegation | A bounded mandate to act for another party, with scope and validity. It does not transfer credentials or imply approval. |
| Approval | An eligible reviewer's decision on an exact proposed change. It cannot grant missing underlying rights. |
| Audience | People or services that may receive an output. A valid requester does not establish that every recipient is entitled. |

For each request distinguish **requester**, **whose authority applies**, **technical account**, **reviewer if required** and **recipient**. In S2 two people use one technical account; in S3 the requester and reviewer must differ. In S5 a scheduled service has no implied right to act as its creator.

## What should be shared across agents?

An optional **business object** represents a thing such as a site. Properties describe it; relationships link it to other things. A mapping relates a source identifier to an object in an organisation and time period. A relationship is evidence, not a grant. A reporting category covering three sites cannot identify a unique write target. Use source-native IDs for one system. Add a shared model only when reuse warrants it. See [historical mappings](../research/2026-12-30-lightweight-ontology.md).

## What runs and what survives?

- A **building agent** is the coding or personal agent someone uses to work on Nate, such as Etti or Ade. It is separate from the deployed specialist and its runtime. It acts for a verified person, with no more authority than that person, and is recorded separately from them.
- An **agent definition** names a specialist, owner, instructions, skills, knowledge sources, allowed actions and evaluations. A skill guides work; it cannot confer rights. A revision preserves the reviewed definition, not a frozen entitlement to business data.
- A **deployment** binds one revision to a runtime, model, channels and permitted connection references in an environment. A definition can have several deployments. A rollback changes future work, not past effects.
- A **channel** carries requests and results. A **session** is runtime-owned context. A **run** is one execution and can contain multiple action requests. A resumed run must recheck current access; old conversation content cannot substitute for it.
- An **evaluation** specifies a synthetic actor, inputs, required facts, prohibited effects and evidence. An **execution receipt** records the identities and revisions used, scoped target reference, decision, effect evidence and delivery status without storing secrets or unnecessary raw data.

Keep these questions independent. Example after a connection failure:

| Question | Possible answer |
|---|---|
| Was the request eligible? | Yes, and the required review was valid. |
| Was it sent? | Yes. |
| Did the business system change? | Unknown until checked. |
| Was the result delivered? | No verified result yet. |

A stopped run does not imply a failed business operation. A failed message does not justify repeating a verified write. See [recovery research](../research/2026-12-30-deployment-and-legacy-operations.md).
