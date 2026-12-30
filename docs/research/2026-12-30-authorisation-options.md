# 2. Who decides whether a tool can run?

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Compare embedded and external authorisation options for business operations, not sign-in.

## Scope and method

Compared upstream policy models against three questions: may this user read this location, change this price, and share the result here? Static review only; no performance or security tests.

## Evidence

[OWASP authorisation guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) recommends default denial and validation on every request. [Eve's approval pattern](https://eve.dev/docs/patterns/multi-tenant-approvals) allows application-supplied decisions and recommends rechecking before execution. Neither an IdP group nor a visible tool is a complete business decision.

| Choice | What it supplies | Cost or trigger |
|---|---|---|
| Existing application check | Reuse the current business permission check and a small explicit operation allowlist. | Least duplication when the application already knows the permitted resources. No general rule language. Every integration must meet the same negative tests. |
| [Casbin](https://casbin.org/docs/rbac-with-domains/) / [Node binding](https://github.com/casbin/node-casbin) | In-process subject, object and action decisions, domain-scoped roles, policy files or storage adapters. | First comparison for repeated role/tenant rules. Explicitly test conflict resolution and policy refresh; a domain is not automatic data isolation. |
| [Cedar](https://docs.cedarpolicy.com/auth/authorization.html) / [Rust and Wasm](https://github.com/cedar-policy/cedar) | Principal, action, resource and context, explicit permit/forbid policies. Applicable forbid overrides permission. | Strong candidate for typed resource/attribute rules. Validate entity completeness, diagnostics and packaging before relying on a result. |
| [Cerbos](https://docs.cerbos.dev/cerbos/latest/api/index.html) | Check resource actions via an independent policy decision API. | Useful when several services need the same centrally managed rules; adds a service dependency in this mode. |
| [OpenFGA](https://openfga.dev/docs/concepts) | Relationship tuples and contextual relationships between users, teams and objects. | Consider when delegated ownership or nested organisation relationships dominate. Requires current relationship data and revocation semantics. |
| [OPA](https://www.openpolicyagent.org/docs/integration) | Rego policies through service APIs or compiled Wasm. | Good when a customer already maintains Rego. Policy distribution and testing are extra work for a small installation. |

## Limits

No engine supplies current business records automatically. No ordering here implies measured speed. No licence, SDK feature-parity or administrative-console audit of these engines. Recheck current packages before a trial.

## Conclusions

1. Start with one server-side decision contract and existing business checks, not a new policy language or mandatory server. An operation must fit the agent's configured ceiling, the active principal's current grant, resource scope and destination policy. Missing context or a failed lookup cannot broaden access. Apply filters before data enters the model, not just in the final answer.
2. Outcomes: deny, allow within explicit limits, or require approval **within an already permitted path**. Approval cannot convert a prohibited operation into a permissible one. If the system cannot enforce a required field mask, deny that operation. Log a reason and policy revision without copying confidential values.
3. Compare Casbin and Cedar only when multiple integrations repeat rules the host system cannot express consistently. Test same-user/different-tenant, mixed-location batches, changed target, service-account fallback, group delivery, stale cache, interrupted write and privilege removal. Require identical results across SDKs; do not build separate client-side policy engines in each language.

## Open decisions

Owner: identify the first case requiring customer-authored rules beyond the host's permissions. Evaluate a policy dependency against that case, not synthetic feature counts.

## Status of this document

Research only. No policy engine or language selected.
