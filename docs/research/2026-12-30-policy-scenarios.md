# 2. Policy engines under mixed roles, bad data and revocation

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Compare six ways to enforce [business controls](2026-12-30-business-controls.md), especially when the source cannot check the human caller.

## Scope and method

Extended the [runtime and licence survey](2026-12-30-authorisation-options.md) with primary evaluator documentation via Firecrawl. This is a paper comparison: the scenarios below are proposed acceptance criteria, not benchmark or test results.

## Evidence

| Candidate | Documented behaviour or design assumption | Consequence for the reference cases |
|---|---|---|
| Narrow native checks | Proposed baseline: a finite list of allowed operations, scoped grants and existing application checks. No evaluator dependency. | Good comparator for one application. Nate owns conflict rules, versioning, diagnostics and parity; avoid creating a general expression language. |
| [Casbin](https://casbin.org/docs/rbac-with-domains/) | A user can have different roles per domain. | Good fit for organisation-specific roles. Test tenant, site, action and field together; domain membership by itself does not establish all four. |
| [Cedar](https://docs.cedarpolicy.com/auth/authorization.html) | Default deny; matching forbid beats permit. An erroring policy is skipped and reported in diagnostics. | A broken restriction alongside a valid permit can leave an allow. Require complete trusted inputs and reject evaluation errors for restricted actions. Test missing fields separately from errors. |
| [Cerbos](https://docs.cerbos.dev/cerbos/latest/policies/resource_policies.html) | For a single role deny wins; across roles one allowing role can suffice. | Do not expect one role's deny to veto every role. Model mandatory ceilings separately and check the active scope. |
| [OpenFGA](https://openfga.dev/docs/interacting/consistency) | Default reads may use cached results; higher consistency bypasses that cache with a latency cost. | Useful for deep relationships. A fresh tuple check cannot fix an upstream revocation that has not reached the tuple store. |
| [OPA Wasm](https://www.openpolicyagent.org/docs/wasm) | Not every built-in is native to Wasm; some need host support. | Attractive for existing Rego users. Verify the actual policy in the intended host; avoid implicit network lookups during evaluation. |

## Limits

No engine was installed. No latency, memory, policy portability or security equivalence claims. A policy decision cannot prevent use of an unguarded credential or make two remote updates atomic.

## Conclusions

1. **Compare decisions before choosing syntax.** Give each candidate identical synthetic inputs and require the outcomes below. Separate eligibility from approval and execution. Explain the decision with a policy revision and non-sensitive reason, not raw financial records.

| Scenario | Required outcome |
|---|---|
| Internal app removes access after preview | Current app denial wins; no operation on resume. |
| Same portal credential; person edits A and reads B | Allow an eligible A edit; reject B and a mixed A+B change before the first write. A different person with no grant is denied. |
| Legacy export lacks site or uses a recycled code | Unknown target; no wildcard, no fallback to the account's default site. |
| SaaS token covers two organisations; agent is read-only for one | Reject another organisation and every write, even if the user personally has broader rights. |
| Approver loses authority; cached relationship still grants it | Revalidate with the authority or hold; never substitute a service identity. |
| Valid permit plus malformed restriction | No effect; show an operator diagnostic. Test missing attributes, policy error and unavailable decision service independently. |

2. **Shortlist, not selection.** Compare a minimal native reference with Casbin for scoped roles and Cedar for richer conditions. Prefer one authoritative decision path across SDKs. Reconsider a dedicated service for existing customer policy infrastructure or relationship complexity, not simply because a customer has multiple sites (table above).
3. **Legacy boundary:** if an application has no live permission interface, only explicitly owner-managed local grants can supply that authority. Do not infer entitlements from past transactions or an old export. A policy engine cannot create facts that the system lacks.

## Open decisions

**Owner:** Is a small offline comparison of the three shortlisted options warranted after the required cases are agreed? No selection or experiment is authorised here.

## Status of this document

Discovery only. Next: [modelling and legacy identity](2026-12-30-lightweight-ontology.md).
