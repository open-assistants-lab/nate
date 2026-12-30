# 5. Enterprise sign-in, provisioning and revocation

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Scope single sign-on (SSO), directory synchronisation and administration without making enterprise infrastructure a prerequisite for OSS use.

## Scope and method

Compared provider documentation and [Nate's edition boundary](../product/editions.md) against joining, moving and leaving an organisation. No customer directory or sign-in tests. Product behaviour and licensing must be checked against the selected deployment.

## Evidence

- [OIDC Core §5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability) specifies the issuer and subject as the stable pair. [Microsoft Entra claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference) notes that email can change, subject identifiers can be app-specific and large memberships can produce group overage rather than a complete list.
- [Better Auth SSO](https://better-auth.com/docs/plugins/sso) supports per-organisation OIDC and SAML. [Provisioning](https://better-auth.com/docs/plugins/sso/provisioning) distinguishes linking and admission. [SCIM](https://better-auth.com/docs/plugins/scim) supports inbound user and group provisioning. A group has no implicit application permissions. Removing sessions is not permanent denial of sign-in.
- [WorkOS Directory Sync](https://workos.com/docs/directory-sync) offers a managed alternative to processing directory changes directly. Neither SSO nor a directory event can itself revoke every downstream API key, running operation, conversation export or notification.

## Limits

No evidence yet that pilot customers need multiple IdPs, SAML, automated provisioning or a particular revocation service level. Do not promise instantaneous propagation from an external directory. No compliance certification inferred.

## Conclusions

| Lifecycle event | Proposed observable outcome |
|---|---|
| Join | Verify provider ownership, tenant and immutable subject; require admission or an explicit provisioning policy. No automatic business access simply because the person can sign in. |
| Move team | Recompute current scopes, remove prior grants and invalidate obsolete access to memory, files, queues and exports. Missing group data is not a positive grant. |
| Suspend or leave | Block new sessions and linked actions, end current access, recheck queued work and approvals, and transfer or pause owned automations. Disable only the affected organisation's relationship. Preserve minimal accountable records. |
| Directory unavailable | Do not broaden access. Refuse sensitive work without fresh authority. Record when access was last confirmed and what could not be refreshed. |
| Reinstate | Require fresh authentication and current grants. Old approvals and sessions must not silently revive. |

Separate **SSO** (how users sign in) from **SCIM** (how IT provisions and removes accounts and groups) and **authorisation** (what the user may do now). Start with customer-supplied identities. Consider one configured OIDC connection in OSS without shipping a directory console. Reserve centrally managed federation, group mappings, directory lifecycle, delegated administration and organisation-wide audit for Enterprise. Prioritise SAML versus SCIM based on whether the first customer is blocked by login compatibility or offboarding.

Measure revocation in two intervals: upstream change to receipt, then receipt to effective denial across tools, active sessions and pending delivery. A denial observed only at the next login is not sufficient.

## Open decisions

Owner: single-provider OSS configuration versus external host integration only; acceptable stale-access windows by risk; first enterprise directory and recovery owner. Confirm with an IT administrator before choosing a vendor.

## Status of this document

Research, not a commercial feature promise or rollout decision.
