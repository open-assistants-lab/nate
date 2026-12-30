# 5. Deployment and recovery when the business system is elsewhere

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Compare a single host with private-network and interactive legacy execution; identify what an operator needs after a failure.

## Scope and method

Read platform guidance through Firecrawl and cross-checked the [Eve runtime snapshot](2026-12-30-eve-runtime.md). Considered a single owner, an embedded application and an external portal. No live service, deployment, restore, failure injection or performance measurement.

## Evidence

1. [Docker Compose production guidance](https://docs.docker.com/compose/how-tos/production/) describes single-server deployment. [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) allow service-specific secret access rather than ordinary environment variables. Neither establishes isolation of untrusted tools inside one process.
2. [SQLite WAL](https://sqlite.org/wal.html) requires processes on the same host and allows one writer at a time. [Online backup](https://sqlite.org/backup.html) can produce a consistent snapshot. The Eve study documents additional single-process and replay constraints; database capabilities are not a runtime guarantee.
3. [Microsoft's on-premises gateway](https://learn.microsoft.com/en-us/data-integration/gateway/service-gateway-onprem) illustrates the separate installation and ongoing version support involved in reaching private resources. [Desktop selectors](https://learn.microsoft.com/en-us/power-automate/desktop-flows/ui-elements) show why a local Windows application may have requirements a headless Linux server cannot satisfy.
4. [Temporal activities](https://docs.temporal.io/activity-definition) recommend idempotence, meaning repetition has no extra effect. [Retry guidance](https://learn.microsoft.com/en-us/azure/architecture/patterns/retry) and [external writeback](https://palantir.com/docs/foundry/action-types/webhooks/) illustrate lost replies and split outcomes. Changing workflow engines alone does not solve those problems.
5. [Incremental replacement](https://learn.microsoft.com/en-us/azure/architecture/patterns/strangler-fig) allows old and new routes to coexist. This is an analogy for staged adoption, not a requirement to replace the customer's application.

## Limits

No evidence for a minimum VM size, high availability, cross-runtime session migration or unattended desktop compatibility. The gateway is a precedent, not a recommended dependency. No new infrastructure approved.

## Conclusions

1. **Prefer the smallest deployment that can reach the approved interface.** A single process with local durable storage is a candidate for one owner. Keep an internal application's permission check in that application. If access is confined to a private network, first consider running the integration there; only consider a separately maintained worker when separation is necessary. For a workstation-bound operation, use human completion when a safe local execution environment is unavailable. Never share a live WAL database via a network mount (1–3).
2. **Preserve the business outcome independently of the conversation.** Proposed operator responses (4):

| Observation | Operator response |
|---|---|
| Request never dispatched | Recheck authority, approval and current target before dispatch. |
| Timeout after dispatch | Mark unknown. Check the provider's operation ID or authoritative history before any retry. A matching price alone may reflect another actor. |
| Batch accepted 8 of 10 rows | Record per-row outcomes. Do not resubmit the full batch. Resolve uncertain rows separately. |
| Write verified; notification failed | Retry only permitted delivery after checking the audience again. |
| Host restored from backup | Pause affected writes; reconcile operations since the snapshot with the external system. A restore cannot undo them. |
| Site offline or export stale | Show source timestamp and coverage; do not execute using stale authority. |

3. **Operate incrementally.** Compare a read-only report against the existing process, then simulate a change, then consider a narrowly authorised write with verification. Keep only one active writer for each task during cutover. Record the agent, connector and policy revisions. If a portal or file schema changes, suspend affected operations rather than all agents. Rolling code back does not reverse a business transaction (2, 4–5).
4. **Measure before adding infrastructure.** Future evidence should include restore time, duplicate effects, unresolved operations, permission failures, memory and worker availability. Test expired sessions, a lost success reply and an operator completing the same task during an outage. No numerical gate is proposed without baseline data.

## Open decisions

**Owner:** Should the first supported deployment be one host with explicit human completion for workstation-only actions? Recommend yes unless a selected reference task needs a separate execution host.

## Status of this document

Research only. No hosting, installation, gateway, service change or migration authorised. Return to [business controls](2026-12-30-business-controls.md).
