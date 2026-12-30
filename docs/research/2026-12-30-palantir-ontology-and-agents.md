# Palantir: how a business object becomes an agent action

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** What Foundry's Ontology and AIP teach a lightweight agent platform about modelling business operations, limiting authority and verifying effects.

## Scope and method

Read Palantir's public documentation using Firecrawl search and scrape. Followed a synthetic price change from object selection to external execution. Compared the documented boundaries with Nate's [business access cases](2026-12-30-business-access.md) and [product direction](../decisions/2026-12-30-product-boundaries.md). No account, deployment, SDK installation, customer records or API operations.

## Evidence

1. **Model facts and changes together.** The [Ontology overview](https://www.palantir.com/docs/foundry/ontology/overview) calls objects, properties and links the semantic elements, and actions and functions the kinetic elements. The first express what exists; the second express what can change and the logic behind it. [Action types](https://palantir.com/docs/foundry/action-types/overview/) define reusable changes, not just labels on data.
2. **Reading a record and changing it are different decisions.** [Object security](https://www.palantir.com/docs/foundry/object-permissioning/object-security-policies/) filters individual objects and optionally properties, independently of backing-source permissions. The page explicitly excludes downstream outputs and exports from those controls. [Submission criteria](https://palantir.com/docs/foundry/action-types/submission-criteria/) can test the current user, parameters and execution context. Being able to edit an action definition is different from satisfying its criteria. [Read/write authorisations](https://www.palantir.com/docs/foundry/action-types/read-write-authorizations) add constraints, not privileges; the documentation warns of disclosure when boundaries are omitted.
3. **The user and the external credential need not be identical.** [Source setup](https://palantir.com/docs/foundry/data-connection/set-up-source/) recommends narrowly scoped dedicated service accounts. The [webhook reference](https://palantir.com/docs/foundry/data-connection/webhooks-reference/) describes both individual OAuth authorisation and client credentials. This demonstrates multiple connection options, not that the external system automatically knows each human or that any vendor permits shared access.
4. **External writes can leave two systems disagreeing.** [Webhook ordering](https://palantir.com/docs/foundry/action-types/webhooks/) distinguishes a writeback before object changes from a side effect afterwards. A failed writeback prevents Foundry edits; a successful remote write can still be followed by a failed Ontology change. The webhook reference also distinguishes errors known not to have changed external data. A timeout alone is insufficient evidence of failure.
5. **Agents are one consumer of the model.** [Ontology SDK](https://www.palantir.com/docs/foundry/ontology-sdk/overview) exposes typed access including TypeScript and Python, with application scope in addition to user permissions. [AIP Agent Stack](https://www.palantir.com/docs/foundry/aip/agent-stack/) describes visual and code-based authoring, third-party SDKs, sessions with typed context and events, and integration into existing applications. [Agent Manager](https://palantir.com/docs/foundry/agent-manager/overview/) supports inspection and participation. Separately, [Chatbot Studio tools](https://www.palantir.com/docs/foundry/chatbot-studio/tools) document automatic or user-confirmed actions. Confirmation is not evidence of independent approval or permission to execute.

## Limits

Vendor documentation, not an independent security assessment. No evidence here that all agent surfaces propagate identity identically, that two external systems commit atomically, or that an arbitrary browser session enforces object policies. No deployment sizing, pricing or productivity comparison. The example below is a proposed Nate test, not a Palantir deployment claim.

## Conclusions

1. **Borrow the business action first (1, 5).** A reusable `change_site_price(site, item, expected_price, new_price)` is more useful than giving a model generic portal access. Give direct tools a place to declare their target, authority, allowed changes and verification. Only add shared object definitions when several operations need the same meaning. A simple read-only agent need not model an organisation.
2. **Keep facts separate from grants (1–3).** `Manager → assigned to → Region` is a fact. Whether it permits editing prices is an owner-defined policy. Resolve assignments from their authoritative source. An engineer can reuse a site identity across systems without assuming a store, accounting category and legal entity are interchangeable. Missing or ambiguous mappings stop the affected operation.
3. **Test one connection with several callers (2–4).** Hold the agent and approved technical credential fixed. A reader can see site A's selling price but not cost. An editor can change only that site's selling price. A user assigned elsewhere cannot learn whether the item exists there. Try a mixed-site batch, revocation during approval and an alternative tool. If a generic browser or command can bypass those checks, the restricted profile is unsafe. Preserve both identities in the audit record.
4. **Separate execution, verification and delivery (2, 4).** If the external price changed but the local receipt failed, verify the exact target before considering another write. A failed notification is not a failed price change. Let the business specify recipient and model restrictions; do not assume read access grants export rights.
5. **Use optional modelling, not mandatory replication (1, 5).** For an internal app, reuse native checks. For a supplier portal, enforce explicit grants at a trusted connector. For standard SaaS, preserve tenant and provider scope. In all three cases the FDE should be able to test the same operation without committing to a new system of record, graph store or runtime.

## Open decisions

**Owner:** Should a named action with a checkable target and outcome be the first reusable unit, with shared object and link definitions optional? What repeated mapping problem would justify a dedicated ontology editor rather than ordinary configuration?

## Status of this document

Discovery only. No implementation, vendor adoption or architecture decision is implied.
