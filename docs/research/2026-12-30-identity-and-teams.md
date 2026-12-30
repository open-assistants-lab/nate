# Shared agents: who can ask, act, approve and receive?

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** Assess whether a single specialist can serve multiple teams without pooling their authority or exposing private results.

## Scope and method

Compared [Nate's edition boundary](../product/editions.md), [permissions](../concepts/permissions.md) and [team model](../concepts/users-and-teams.md) with Eve 1.29.0 package documents and Telegram instrumentation. Applied them to synthetic scenarios below. These are proposed acceptance tests, not observed production outcomes or evidence of a vulnerability.

## Evidence

1. [Eve dynamic capabilities](https://eve.dev/docs/guides/dynamic-capabilities) can narrow instructions, skills, tools, connections and model selection. The same turn can span multiple model calls. Dynamic context shapes what the agent sees; it cannot revoke data already in a transcript.
2. [Eve multi-tenant approvals](https://eve.dev/docs/patterns/multi-tenant-approvals) assigns policy to the application. Its default responder is the caller, not a separate supervisor. Session membership and authority to approve are distinct. A downstream service must check permission again before a side effect.
3. [Eve 1.29.0](https://registry.npmjs.org/eve/1.29.0), `package/docs/concepts/security-model.md:80–113,153–167`: a turn can retain its initiating identity when another participant steers. Shared credentials require application checks. `package/dist/src/channels/telegram/audience.js` classifies a Telegram group as a shared space even when visibility says private. Private group does not mean a direct message or permission for each member.
4. [Nate's channel boundary](../concepts/channels.md) distinguishes the requester from recipients. [Integration principles](../concepts/integrations.md) keep the business system authoritative. These are product requirements, not implemented guarantees.

## Limits

No directory, group roster, channel credentials or real employee data were accessed. No live revocation or denial was tested. A channel might not expose complete membership, and historical disclosures cannot be recalled reliably. The policy below is a recommendation.

## Conclusions

**Resolve four questions separately:** who is initiating this task, whose authority applies, who may approve this exact action, and which audience may receive the answer? A service identity is not a fallback for missing user permission. If the authority or destination is ambiguous, withhold the restricted operation or result and explain how to proceed without disclosing its contents.

| Synthetic situation | Expected decision and evidence |
|---|---|
| One person belongs to Finance and Operations; request arrives in Operations | Use the active business purpose and scope, not the union of memberships. No Finance-only context, files or tools. |
| An allowed user asks for a confidential comparison in a private group | No sensitive group output, including attachments, previews or counts. Offer a verified private destination; do not silently forward. |
| Another member interrupts a privileged turn | Queue separately or require the original caller to confirm the changed operation. Do not transfer authority or reveal earlier restricted history. |
| Role revoked during an approval wait | Re-read current entitlements before dispatch and delivery. Deny even if the earlier preview was valid. |
| Target, price, store or underlying record changes after preview | Invalidate approval and request a fresh review. An approval is not a reusable write token. |
| A service schedule reads a report for a team | Apply the service's own scope and check the destination independently; do not copy the creator's personal credential. |
| A helper, cached response or export is requested under a narrower scope | Re-authorise retrieval; filter at the source or start a clean session. No broader data in memory, retrieval, diagnostics or attachments. |
| Permission service unavailable or user cannot be mapped | Refuse restricted work. No broader account fallback. Log a reason, not private content. |

**Practical boundary:** a small business supplies existing identity and an explicit policy; a multi-location operator adds resource scope and delegated approval; a larger organisation may buy central directory, policy and audit administration. These are usage hypotheses, not employee-count thresholds. The same enforcement applies in OSS. Keep permission decisions separate from language, style and personalisation.

**Minimum review evidence:** scoped actor and service references, organisation, active scope, operation, definition/policy revision, approval reference when required, permitted destination, outcome and verification status. Use opaque references, minimal retention and restricted access instead of storing raw prompts or credentials. Distinguish denial, pending, uncertain effect, verified effect and delivered result.

## Open decisions

Owner: approve a conservative initial channel policy (one verified principal per sensitive conversation; no confidential group delivery without explicit destination approval). Validate delegated approvals separately from normal requests.

## Status of this document

Research and negative cases for review, not a shipped policy or security assurance.
