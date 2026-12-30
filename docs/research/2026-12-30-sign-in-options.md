# 1. Does Nate need its own identity provider?

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Compare sign-in options for the engineering console, including but not assuming Better Auth.

## Scope and method

Read the standards, upstream documentation and npm metadata linked below. Evaluated operational dependencies, responsibility for accounts, interoperability and self-hosting. No installation, live login, security review, benchmark or provider selection. Versions and terms change; recheck before adoption.

## Evidence

**Vocabulary.** An identity provider (IdP) authenticates a person. A relying party (RP) accepts the verified result. Single sign-on (SSO) means the user can reuse their organisational sign-in. OpenID Connect (OIDC) is one standard for doing that; SAML is another. OAuth delegates API access and is not by itself a login identity. See [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html) and [Okta's explanation](https://developer.okta.com/docs/concepts/oauth-openid/). An “auth provider” can mean a library, a service or the IdP itself; compare by job instead of label.

| Job | Candidates and evidence | Fit for Nate |
|---|---|---|
| Reuse a company login | [Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference), [Google](https://developers.google.com/identity/openid-connect/openid-connect), [Okta](https://developer.okta.com/docs/concepts/oauth-openid/) support OIDC. | First choice where the customer already manages staff. The company authenticates; Nate still controls console membership and operation policy. |
| Connect to one existing IdP | [openid-client](https://github.com/panva/openid-client) supports discovery and authorisation code flow. [6.9.1 metadata](https://registry.npmjs.org/openid-client/6.9.1) reports MIT. | Narrow protocol client for a JS server; not an account database, session UI, policy engine or directory. Use the equivalent maintained RP library if the console backend is not JS. |
| Embed local accounts and sessions | [Better Auth installation](https://better-auth.com/docs/installation) supports SQLite. [Organisations](https://better-auth.com/docs/plugins/organization), [SSO](https://better-auth.com/docs/plugins/sso) and [SCIM](https://better-auth.com/docs/plugins/scim) are separate capabilities. npm reports MIT for [core](https://registry.npmjs.org/better-auth/1.7.32), [SSO](https://registry.npmjs.org/@better-auth/sso/1.7.32) and [SCIM](https://registry.npmjs.org/@better-auth/scim/1.7.32) at 1.7.32. [Auth.js](https://authjs.dev/) now identifies itself as part of Better Auth. | Strong candidate if local sign-in is required on a TypeScript console. No separate IdP container needed. Nate takes responsibility for session handling, recovery, upgrades and local account security. Do not install every plugin by default. |
| Customer-operated sign-in service | [Pocket ID](https://github.com/pocket-id/pocket-id) is a passkey-only OIDC provider. [Dex](https://dexidp.io/docs/) brokers upstream identity via connectors. [Keycloak](https://www.keycloak.org/) supports OIDC/SAML and brokering. | Useful optional IdPs for customers who want a separate service. Pocket ID needs a recovery plan; Dex is useful when bridging existing directories; Keycloak for broader federation. None should be mandatory. |
| Other self-hosted identity suites | [authentik](https://docs.goauthentik.io/install-config/install/docker-compose/) documents a 2-core, 2 GB minimum host and PostgreSQL; [ZITADEL](https://zitadel.com/docs/self-hosting/deploy/overview) and [Logto](https://github.com/logto-io/logto) document PostgreSQL deployments. | Integrate through standards when present. Bundling an independent identity stack conflicts with a one-host, low-dependency default. These are not measured RAM comparisons. |
| Buy managed federation | [WorkOS SSO](https://workos.com/docs/sso) and [Directory Sync](https://workos.com/docs/directory-sync), [Auth0 enterprise connections](https://auth0.com/docs/authenticate/identity-providers/enterprise-identity-providers), [Clerk enterprise connections](https://clerk.com/docs/guides/configure/auth-strategies/enterprise-connections/overview). | Optional future service for managing many customer directories. [WorkOS pricing](https://workos.com/pricing) counts connections, so estimate by customer organisations, not just headcount. Assess data processing, outage and exit costs before buying. |

### Better Auth findings that change the decision

- [SSO provisioning](https://better-auth.com/docs/plugins/sso/provisioning) documents account resolution and implicit signup. Require explicit admission and immutable identity binding; avoid matching a local administrator by email. [Domain verification](https://better-auth.com/docs/plugins/sso/domain-verification) is important for customer-configured providers but not a grant of administrator rights.
- [SCIM](https://better-auth.com/docs/plugins/scim) does not automatically turn groups into application permissions. Ending sessions on final-source deactivation does not by itself prevent another login. The application must persist and enforce lifecycle state.
- This is an integration-fit comparison, not an endorsement of a particular version. Before adoption check supported releases, database migrations and recovery, advisories, dependency licences and actual footprint. Test the exact backed-up SQLite deployment, not just a quickstart.

## Limits

No evidence yet on customers' directory mix, whether local login is essential at first launch, or which provider is fastest. Identity product documentation does not establish customer entitlement to a feature on a given plan.

## Conclusions

1. Nate should normally be the application that accepts identity, not an IdP issuing identities to unrelated systems. Do not require external directory infrastructure. Embedded agents can trust an authenticated host integration without a second interactive login.
2. For a console with local accounts, trial Better Auth first **if** the server is TypeScript; test customer OIDC with that same session boundary. If every pilot has an IdP, compare a direct OIDC client instead. Do not stack two session managers or add two libraries by default.
3. Compare three journeys on disposable identities: owner without an IdP sets up and recovers access, corporate operator signs in with no second password, embedded user never needs console membership. Record dependencies, idle memory, setup steps, lockout recovery and revocation behaviour. A fallback login that bypasses required corporate SSO fails.

## Open decisions

Owner: must the first install work without an external IdP? Is one configured OIDC issuer per installation sufficient initially? No vendor selected.

## Status of this document

Research only; see the [draft product requirements](../product/identity-and-access.md).
