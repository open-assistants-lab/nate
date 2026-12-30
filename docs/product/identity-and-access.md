# Nate identity and access — product specification for review

**30 December 2026 UTC · Draft, not approved.** No package, sign-in provider, policy engine or commercial feature list has been selected. Examples are synthetic.

## Purpose

An engineer can give a specialist to a team without giving every user the engineer's own access. A customer can keep its existing accounts and business permissions. A single owner can use a private specialist without first creating a team directory.

## Three independent decisions

| Boundary | Example | Who decides |
|---|---|---|
| Console | Edit instructions, publish, manage a connection or inspect a run | Nate platform grants after sign-in |
| Agent | Use a particular specialist, skill or tool in this context | Agent policy plus current, verified caller context |
| Business operation | Read selected fields for a store, change a price, approve a payment | The business system or its explicitly trusted enforcement boundary, with Nate able to narrow but not expand access |

Administrative access never implicitly permits business data access. Editing a prompt must not enable tools, expose credentials, assign a service identity or promote a change to production. Treat changing tool grants, credential bindings and publication as separate privileged operations. A console preview must not impersonate real users against production by default.

## The sign-in experience

- **Standalone owner:** support local accounts without an external identity provider. Proposed setup: invite-only local console access with secure session management, recovery and a strong second factor or passkey for privileged access. No mandatory cloud identity service. Do not require an organisation chart.
- **Company:** proposed single configured OpenID Connect (OIDC) provider for organisations that already have one. Accept only configured issuers and intended audiences through a maintained client, with explicit membership. Use stable provider identities, not email as a permission key. When company SSO is required, ordinary local credentials must not bypass it.
- **Embedded application:** staff use the existing application session. The trusted host authenticates the person and supplies current entitlements. No Nate console account, second login or administrative privileges required.
- **Messaging:** bind a verified channel identity to a specific account or explicit owner policy. A verified message source is not a business permission. Unlinked identities cannot perform restricted operations. A group does not inherit its most privileged member's rights.
- **Building agent (proposed):** a coding or personal agent connects on behalf of a verified person, with a revocable grant limited to selected Nate operations. It never receives stored credentials. The person confirms wider access, new connections and production deployment outside that agent. Text the agent reads is not confirmation.
- **Automation:** use an explicitly scoped service identity with an owner, purpose, permitted destinations and revocation path. Never substitute service authority for an unrecognised or denied human. SDK access identifies a client, not necessarily a user.

## One connection, different user rights

**Owner decision:** OSS includes lightweight, built-in permission enforcement configurable by an FDE, even when the business system cannot distinguish individual users. No specific engine is selected. Team management and central policy administration remain Enterprise features.

Keep two choices independent: **whose credential the connector uses** (individual delegation or a provider-approved technical identity) and **who enforces user scope** (business application, Nate's trusted connector, or both). Internal, provider-customised and standard SaaS systems can each support more than one combination. One upstream connection is not one shared human identity.

| Reference system | Authority at execution | Acceptance example |
|---|---|---|
| Internal application | Use the verified caller; the application checks current capabilities and resource scope. Nate may narrow, never enlarge. | Revoking access at the source stops the next tool call without editing the agent. |
| Provider-customised portal | With provider permission, one restricted technical account serves distinct authenticated operators. Nate enforces an explicit user/action/resource grant before use. | Same agent and credential: operator A reads one site; B edits a defined field there; C is denied. Neither the prompt nor a raw connector operation can expand scope. |
| Standard SaaS | Bind the approved organisation, connection, scopes, purpose and local grant. Prefer personal delegation where supported. | An invoice reader cannot post, switch organisations or send financial data to an unapproved model or channel. |

**Proposed safeguards:** no grant means no access. Separate credentials by business and restrict upstream scope wherever possible. Only a trusted connector may hold the credential. Do not expose a broad shell, generic HTTP, browser session or alternative tool that bypasses equivalent checks. Validate actual targets and changed fields, including every batch item. Filter rows, totals, files and fields before disclosure to the model. If an interface cannot reliably enforce a limit, disable the operation. A personal login must not be repurposed for multi-user access without provider permission.

For each operation, show the FDE what the upstream connection can do, what the selected user may do, which system enforces each restriction and why a request was denied. Record the business actor separately from the technical identity; do not claim the provider's own audit log identifies the human if it records only a service account.

## One request, from receipt to delivery

1. Establish the requester, organisation, active scope, executing identity, agent revision and destination. Reject ambiguity for restricted work. Do not pool unrelated team grants.
2. Select trusted instructions, skills, tools, knowledge, model and connections appropriate to that scope. Preferences may narrow behaviour or change presentation but cannot grant authority. Isolate retrieved context, history, files and helpers. Re-evaluate after identity or scope changes.
3. At every operation check the actual verb, resource, field and applicable limits against current business authority and the agent's configured ceiling. Permit direct execution, require an allowed approval path, or deny. No model output or SDK-side decision is authoritative. If only part of a requested batch is permitted, do not silently execute a different request.
4. For gated operations bind approval to the exact proposed action, target, scope, before-state and validity period. Verify the responder and recheck permissions after a wait. A rule may require a different reviewer. Refuse stale, mismatched or consumed approval.
5. Check what actually happened. Reconcile an uncertain external write before retrying. Verify the destination separately immediately before releasing results, including files and notifications. Record minimal evidence of who acted under whose authority, what was decided, the effect and delivery status. Limit who can inspect that evidence.

## Acceptance examples

| Scenario | Required outcome |
|---|---|
| Owner sends a permitted instruction in a linked private chat | Operates within owner policy without introducing an artificial team or universal extra approval. Another chat is not accepted by default. |
| User has reporting rights but requests a price change | Tool is hidden and the operation denied even if requested directly. No downstream write. |
| Same person manages store A and can only read store B | A write targeting both is refused as submitted. No implicit partial update. |
| Engineer can edit the agent but lacks finance access | No financial records in previews, traces, artifacts or test runs; changing instructions does not confer access. |
| Staff member moves teams while a tool is waiting | Old privileges cannot be used to resume or deliver. Unavailable policy does not imply permission. |
| Personal request moves to a group | Recheck recipients. Withhold sensitive results and previews if audience entitlement cannot be established. |
| Earlier approval is replayed or the price changes | Refuse reuse and request a fresh review when applicable. |
| A tool completed externally but its reply was lost | Show uncertain outcome until verified. No blind repeated change. |
| Service grant revoked before a scheduled run | Do not run under the creator's personal identity. Show the responsible operator why the task stopped. |
| A customer removes one of two organisation memberships | Remove only that organisation's grants, session access and queued privileges. No automatic restoration on later login. |

## Edition boundary and decisions

OSS must enforce contextual access and accept verified external identity without a paid directory. Centrally administered teams, federation, provisioning, access reviews and organisation-wide governance belong to Enterprise. The proposed self-configured single OIDC option is distinct from centrally managed SSO; confirm packaging before committing to it.

**Owner decision:** Nate OSS must support standalone local accounts as well as external identity providers. A single owner can start without a third-party identity service. The choice of library and exact federation packaging remain open. A console account does not by itself grant business-system access.

**Before a release:** define acceptable revocation delays, recovery ownership, the first supported identity flows and the evidence reviewers may see. Test denial and offboarding using synthetic identities. No production migration is implied.

## Research behind this draft

[1. Sign-in alternatives](../research/2026-12-30-sign-in-options.md) · [2. Authorisation engines](../research/2026-12-30-authorisation-options.md) · [3. Delegation](../research/2026-12-30-delegated-authority.md) · [4. Channels](../research/2026-12-30-channel-identity.md) · [5. Enterprise lifecycle](../research/2026-12-30-enterprise-lifecycle.md) · [6. Business-system access patterns](../research/2026-12-30-business-access.md)
