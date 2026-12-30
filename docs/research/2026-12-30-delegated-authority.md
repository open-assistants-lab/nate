# 3. Delegation, service agents and approvals

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Preserve the distinction between requester, executing agent, connected account, approver and recipient.

## Scope and method

Compared standards and Eve's documented approval behaviour with the [team scenarios](2026-12-30-identity-and-teams.md). No tokens issued, real approvals requested or systems accessed.

## Evidence

- [RFC 8693 §§1.1 and 4.1](https://www.rfc-editor.org/rfc/rfc8693.html) distinguishes delegation and impersonation, including an actor claim. This is a model for provenance, not a requirement for every customer to deploy token exchange.
- [MCP authorisation](https://modelcontextprotocol.io/specification/latest/basic/authorization) requires access-token audience validation for protected HTTP resources. A credential issued for the console does not authorise an unrelated MCP server.
- [Eve multi-tenant approvals](https://eve.dev/docs/patterns/multi-tenant-approvals) documents separate checks for who can see a session and who can respond. The default response policy is not independent review. [Eve recovery](https://eve.dev/docs/concepts/execution-model-and-durability) does not guarantee exactly-once external writes.

## Limits

A business system may expose only one technical credential and no separate delegated user or idempotency mechanism. The existence of a login or audit record cannot prove the operation was authorised. No connector certification here.

## Conclusions

| Request | Effective authority | Stop condition |
|---|---|---|
| Employee requests a report | Current employee permissions, agent limits and destination constraints | No recognised user or requested resource outside scope |
| Owner runs a private specialist | Explicit owner/channel binding and allowed operations | Different principal, chat or bot; do not force artificial team membership |
| A recurring report runs unattended | Named service principal, scoped purpose and destinations, accountable owner | Disabled service, expired grant or destination no longer eligible |
| A helper acts for a parent | Same business boundary and a narrower grant for this task | Missing origin or request for broader rights |
| A separate reviewer approves | Verify both requester's remaining rights and reviewer's authority over the exact change | Approval expired, reused, same actor where separation is required, or changed target/value |

For a shared technical credential, enforce user and resource scope at a trusted boundary before calling the system. If that is not possible, exclude the operation. Never pass a user's login token through indiscriminately or let a model choose the actor. Prefer operation-specific downstream grants where available.

For writes, retain a minimal reference linking the actor, active scope, agent revision, operation, approval if required, verified effect and delivery destination. After an ambiguous reply, reconcile against the business system before any retry. Distinguish “approved”, “attempted”, “confirmed”, “uncertain” and “delivered”.

## Open decisions

Owner: which exceptional tasks require independent review rather than direct execution? Should scheduled tasks pause or transfer ownership when their sponsor leaves? Default proposal: pause until a responsible owner is confirmed.

## Status of this document

Research only. No authority granted to real agents.
