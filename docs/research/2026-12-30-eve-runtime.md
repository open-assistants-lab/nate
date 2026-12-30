# Eve as Nate's first runtime: fit and limits

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** What does Eve 1.29.0 supply for a lightweight self-hosted pilot, and what must remain outside it?

## Scope and method

Read the [npm record for eve@1.29.0](https://registry.npmjs.org/eve/1.29.0), inspected the matching cached archive without executing it and checked the archive SHA-512 against the lockfile integrity value. Paths below are relative to `package/` in that archive. Compared bundled documents with current upstream guides; current docs are not proof that a pinned version supports every option. No installation, provider request, restart, benchmark or end-to-end test.

## Evidence

| Area | Finding | Decision implication |
|---|---|---|
| Distribution | npm metadata: Apache-2.0, Node >=24, `ai` peer ^7.1.20. Export map includes `./client`, `./channels/telegram`, `./tools/approval`, `./workflow`, `./schedules`. | Eve is a Node runtime, not a standalone native executable. A Python caller need not run a second agent loop. Review notices and dependency licences before distribution. |
| Persistence | `docs/guides/deployment/workflow-worlds.md:6–26` and [worlds](https://eve.dev/docs/guides/deployment/workflow-worlds): local SQLite under `.eve/.workflow-data`, one process. Local sessions cannot simply resume across a changed Eve version. | Keep state on persistent local storage. A process restart, a replacement with the same version, and an upgrade are different tests. No requirement for a second scheduler or distributed backend in the first trial. |
| Tool exposure | `docs/guides/dynamic-capabilities/index.md:10,89` and [dynamic capabilities](https://eve.dev/docs/guides/dynamic-capabilities): definitions can resolve before every model call. Memoised work may be reused. | Use trusted context for visibility, not network lookups repeated for every token or model step. Memoise only within the correct authority scope and recheck at execution. |
| Approvals | `docs/patterns/multi-tenant-approvals.md:179–193`, `dist/src/harness/hitl/approvals.js` and [approval guide](https://eve.dev/docs/patterns/multi-tenant-approvals): application supplies policy, requester is default responder; another approver needs both session access and response policy. | A pending approval is not a general entitlement. Recheck scope and payload before acting. Do not infer that a supervisor can approve by virtue of title. |
| Recovery | `docs/human-in-the-loop.md:46`, `docs/patterns/durable-cross-channel-notifications.md:8`, [execution model](https://eve.dev/docs/concepts/execution-model-and-durability): interrupted work can repeat, and delivery may be at least once. | Preserve a business operation identifier across attempts. After an uncertain write, reconcile or stop; a new model call is not permission to repeat the effect. |
| Scheduling | `docs/guides/deployment/index.md:26`, `dist/src/schedules/runtime/dispatch-occurrence.js` dispatches to `ScheduleDispatcher.triggerCollection`. [Current schedule guide](https://eve.dev/docs/schedules) distinguishes `eve start` from an HTTP-only process. | Verify a real scheduled occurrence with a synthetic handler. A healthy HTTP endpoint is not evidence the scheduler runs. Specify time zone, missed-run policy and delivery checks. |
| Shared channels | `dist/src/channels/telegram/audience.js` maps known chat types to a `private` instrumentation audience; its `space` distinguishes `direct` from `shared`. `docs/concepts/security-model.md:80–113,153–167` distinguishes caller and steering participants. | Instrumentation is not authorisation. Check delivery recipients separately and prevent another speaker borrowing the initiating principal. See [team study](2026-12-30-identity-and-teams.md). |
| Sandbox | `docs/guides/deployment/self-hosting/index.md:48` and [sandbox guide](https://eve.dev/docs/sandbox): build environment affects provider detection; direct host access is not isolation. | Do not expose a shell to a report-only agent. Test deployment-specific isolation before adding arbitrary command execution. |

## Limits

Exports show API surface, not deployment parity. No independent claim about memory, throughput, total cost, missed schedule delivery or safe multi-tenant hosting. A customer deployment may have other dependencies. An upgrade can change these constraints; recheck the pinned release. No production support commitment.

## Conclusions

1. **Use Eve first, not as the product contract.** Reuse its loop, waits, tools and channel handling for the pilot. Do not add Temporal or LangGraph merely to duplicate those features. Keep business policy, operation identity, expected outcomes and agent revision history portable.
2. **Minimum portability demonstration:** the same scoped request should produce the same permissible evidence on a fresh session with another supported runtime. If a required approval or identity check is unavailable, refuse that deployment. Do not translate live workflow databases. Both SDKs should expose equivalent outcomes rather than a copy of every Eve method.
3. **Proposed trial, in order:** run synthetic reads on one host; record cold start, idle and peak memory, latency and cost per verified result. Restart while waiting; repeat with the same version and retained volume. Test an upgrade on disposable state and confirm the operator sees stranded work. Simulate a lost response after a write and require no duplicate. Check one scheduled delivery, downtime and replay. Only the first read-only comparison is needed to test the initial product value; do not approve real writes based on it.

## Open decisions

Owner: acceptable resource budget, supported upgrade policy and the first required portability test. Revisit storage only if a measured workload requires more than one worker.

## Status of this document

Static dependency and capability assessment. Not a deployment certification or an implementation plan.

## Follow-up from the first build (30 December 2026)

Eve 1.29.0 was installed and run locally, with a scripted model and Telegram simulated by a local server.

- **Observed:** a build took about two seconds. An approval policy runs when the model asks and again after the person answers. `ctx.approval` is present only when a person approved. Session state and an unresolved change survived a restart of the same version.
- **Observed:** Eve's command line sends usage telemetry to Vercel by default, including from `eve start`. Its documentation lists version, platform, command, outcome and random identifiers, and says prompts and files are not sent. Nate sets `EVE_TELEMETRY_DISABLED=1`.
- **Observed:** a web session refuses a caller whose recorded identity differs, so putting a fingerprint of the person's access in the identity closes old conversations when access changes.
- **Not tested:** upgrades between Eve versions, real Telegram, long waits, load and memory.
