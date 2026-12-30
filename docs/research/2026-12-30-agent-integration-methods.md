# 4. Agent engineering for mixed and legacy applications

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** How an engineer can offer a useful business action when integrations range from native APIs to a manual desktop workflow.

## Scope and method

Compared interface, automation and failure documentation via Firecrawl against the [business action decision](../decisions/2026-12-30-product-boundaries.md), [Eve assessment](2026-12-30-eve-runtime.md) and [business access study](2026-12-30-business-access.md). No login, integration, executable or production data used.

## Evidence

1. [Odoo 19 JSON-2](https://www.odoo.com/documentation/19.0/developer/reference/external_api.html) documents plan restrictions on its hosted API and separate SQL transactions for separate calls. A supported API may be unavailable on the installed plan; reading then writing in two calls is not a single atomic check.
2. [Microsoft desktop automation](https://learn.microsoft.com/en-us/power-automate/desktop-flows/ui-elements) distinguishes UI Automation selectors and older MSAA controls used by some legacy Windows applications. A browser is not a universal desktop integration.
3. [RFC 4180](https://www.rfc-editor.org/rfc/rfc4180.html) documents optional CSV headers and quoted fields. It does not define business keys, coverage, export freshness or import acknowledgement.
4. [MCP tools, 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) define tool schemas but warn that annotations from untrusted servers cannot be trusted. [Palantir's example](2026-12-30-palantir-ontology-and-agents.md) separates the business action from the tool that invokes it.
5. [Azure's translation boundary](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) isolates incompatible semantics. [Retry guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry) explains why losing the response does not establish that an effect failed.

## Limits

No support promise for particular ERP versions, protocols, operating systems or automation rights. Desktop execution, direct database access and file exchange are options to assess, not new built-in connectors. A vendor may prohibit automation even with a valid login.

## Conclusions

1. **Profile each operation, not the whole product.** The following is a proposed discovery checklist for a forward-deployed engineer. The same application may appear on several rows.

| Available interface | Useful outcome | Limit or safe fallback |
|---|---|---|
| Native application function or authorised API | Check live caller and resource scope; prefer a conditional source-side update | If the prior state cannot be protected and a race matters, prepare a proposal rather than promising an atomic change. |
| Shared technical login behind a constrained CLI or MCP tool | Grant a named action per user, site and field | If users or the model can reach arbitrary commands or the raw session, do not offer restricted writes through that path. |
| Approved read-only reporting view or replica | Query bounded rows and fields with a known refresh time | No direct transactional table writes; missing native validations or permissions cannot be guessed. |
| Nightly export / batch import | Produce a dated report or validated import proposal | Check schema, file completeness, duplicates and per-row acknowledgement. File arrival is not acceptance. Hold missing or ambiguous rows. |
| Browser or desktop only | Where permitted, support interactive login and a narrow handover | Stop on changed controls, unexpected organisation, MFA or missing verification. Otherwise give instructions for manual completion. |
| No reliable machine interface | Prepare a reviewed checklist with target and expected result | Record operator attestation separately from independent verification. |

2. **Keep one business action above the methods.** A finance specialist could use an API to find candidates, let a person complete the operation in the application, then check the result through an authorised read. A missing capability may justify a pre-approved alternate method; a permission denial never does. Recheck the actual actor, tenant, target, rights and approval at each transition. Do not pass session secrets through prompts (1–5).
3. **Design for the engineer's first deliverable.** Describe inputs, resource resolver, allowed fields, permission check, preview, approval conditions, execution, verification and evidence of failure. TypeScript and Python are authoring interfaces to those same rules, not two independent security implementations. Start by showing a synthetic success, denied target and ambiguous result. A configuration-only change to the runtime must not broaden access (4–5).
4. **Show the limit before publication.** Label the available outcome per operation: dated read, prepare only, human completion, verified execution or unavailable. Do not advertise autonomous execution merely because a demonstration worked once. Make environment, plan, version and last validation visible to the operator (1–3).

## Open decisions

**Owner:** Should the first legacy example use a file export rather than desktop automation? Recommend a synthetic export with a recycled site code and incomplete coverage. It exercises identity, data quality and reporting without a vendor session.

## Status of this document

Discovery only. Next: [deployment and recovery](2026-12-30-deployment-and-legacy-operations.md).
