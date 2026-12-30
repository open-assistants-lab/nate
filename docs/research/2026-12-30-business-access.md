# 6. Business-system access: one connection, many callers

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Test the proposed [access model](../product/identity-and-access.md) against an internal application, a vendor-customised portal and a common SaaS product.

## Scope and method

Compared synthetic access scenarios with public vendor terms, identity documentation and [delegation findings](2026-12-30-delegated-authority.md). No credentials, customer data, live requests to business APIs or runtime tests. This is not legal advice.

## Evidence

1. [OWASP authorisation guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) calls for least privilege, default denial and checks per request. [Eve's multi-tenant pattern](https://eve.dev/docs/patterns/multi-tenant-approvals) relies on application policy and rechecking when a call executes. A successful login or approval alone does not establish current resource access.
2. [Xero permissions](https://developer.xero.com/faq/permissions) describes the authorising user's rights and extra requirements for reports and payroll. [Connections](https://developer.xero.com/documentation/best-practices/managing-connections/connections/) distinguishes the user–tenant connection; multiple users may connect the same organisation. [Single-organisation FAQ](https://developer.xero.com/faq/custom-integration) also describes machine-to-machine access. Neither establishes the rights of an arbitrary person messaging an agent.
3. [Xero developer terms](https://developer.xero.com/xero-developer-platform-terms-conditions), clauses 7, 8 and 29, restrict use to approved purposes, prohibit training or improving AI models with API data, require associated-user consent for third-party passthrough and impose additional restrictions including aggregation, scraping and automation. Consent alone is not blanket permission. Check the precise application, plan, recipients, processing and current terms before any use. Do not assume a browser fallback or general data relay is allowed.

## Limits

No vendor contract was reviewed for the customised portal. Whether credentials may be reused, what individual identity the provider can record and whether a specific model may process data remain deployment questions. These scenarios are not prebuilt connector commitments.

## Conclusions

1. Treat ownership, credential type and enforcement as distinct attributes. A self-owned app may use a service account. A vendor portal may support personal delegation. One person may have different rights across multiple connected organisations. Record both the caller and the actual credential reference, never the secret.
2. Offer FDEs an operation-level access matrix in configuration, with a non-executing way to check the result. Evaluate active identity, resource and field limits, agent ceiling, channel, approval and allowed data destinations. Show which controls the provider enforces and which rely on Nate. A missing capability never becomes an implicit allow.
3. First proof: hold the connection and agent fixed. Change only the caller. Check a reader at site A, an editor at site A and an unassigned caller. Repeat against site B, a mixed-site batch, a restricted export, a revoked grant during approval and a request through another tool. Require zero unauthorised downstream writes, no restricted data entering model context, and distinct attributable decisions. Where read filtering requires a broader provider response, isolate it in the trusted connector; do not leak counts or raw payloads into traces. Distinguish unknown upstream effects from denial.
4. Standard SaaS example: an approved organisation connection permits invoice reads and writes. The reporting agent is read-only; a finance operator cannot use it to create a draft even if their personal role normally permits creation. Verify organisation and data destination before exposing any records. Use synthetic invoices for evaluation.

## Open decisions

Owner: require an explicit credential and enforcement profile before any shared technical connection is enabled? Recommend yes. Confirm provider permission, identify who may approve its scope, and test that users and the runtime have no unrestricted alternative path.

## Status of this document

Discovery update only. No live integration, migration, publication or vendor selection authorised.
