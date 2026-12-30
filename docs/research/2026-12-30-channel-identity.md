# 4. Identity across communication channels

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** When can a message be associated with a business identity and an authorised audience?

## Scope and method

Reviewed official channel documentation, OIDC identity rules and the [Eve package assessment](2026-12-30-eve-runtime.md). No live messages, sign-ins or account links.

## Evidence

| Entry point | What is known | What still needs a decision |
|---|---|---|
| Embedded application | An authenticated host may supply verified identity. [OIDC Core §5.7](https://openid.net/specs/openid-connect-core-1_0.html#ClaimStability) uses issuer and subject together as a stable identifier. | Validate the host integration, intended audience, organisation and current access. No untrusted browser field or model-supplied role is identity evidence. |
| [Telegram](https://core.telegram.org/bots/api#message) | A message can have a user, or be sent on behalf of a chat; channel messages can lack a user. | Bind a verified bot installation, user and approved chat. Sender-chat or unknown identity is insufficient for personal authority. A private group is not one recipient. |
| [Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/) | Request verification authenticates the platform delivery. | Separately resolve installation, organisation/workspace, sender, conversation and recipients. A genuine platform request does not grant payroll access. |
| [Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview) | The cited bot SSO flow supports personal and group chats, not channel scope. | Do not assume all Teams surfaces carry a usable user token. A group member's consent does not authorise group disclosure. |
| SDK, CLI or webhook | A credential may represent an application or service rather than an individual. [OAuth security BCP](https://www.rfc-editor.org/rfc/rfc9700.html) addresses token privileges and audiences. | Identify the service explicitly. Require separate verified delegation before processing on behalf of a person. |

## Limits

Channel API versions, bot installation modes and corporate consent requirements vary. No assumption of complete roster visibility, ability to retract messages, or that email is an immutable identifier. No claim that these channels are all supported by Nate.

## Conclusions

1. Owner-only: an explicit single verified user and direct-chat mapping can suffice. Embedded app: use its existing account and current entitlements. Organisational messaging: require a managed mapping or an explicit linking ceremony proving control of both identities. Never merge accounts using display names, usernames or email similarity.
2. Scope the link to the organisation and provider installation. Let an authorised operator revoke it. Require fresh verification for reassignment. A corporate account leaving a team must lose delegated channel access even if the messaging account remains active.
3. Authorise the answer separately from the request. Verify the audience again before delayed delivery, including previews, attachments and download links. If membership is uncertain, withhold restricted content and offer a verified private destination. Do not forward automatically.
4. Test with the same user in two organisations, the same alias on two providers, a changed group during a wait, an unlinked caller and a second participant interrupting a privileged turn. Confirm that another person's earlier context is not reused.

## Open decisions

Owner: start with embedded application identity and explicitly linked private Telegram interactions? Treat group delivery of sensitive data as a separate acceptance decision.

## Status of this document

Research only; no account linking or channel rollout approved.
