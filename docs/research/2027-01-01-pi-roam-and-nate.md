# Pi Roam and Nate: resuming work without overstating the result

**Date:** 2027-01-01 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Compare Pi Roam's session, permission and extension patterns with Nate's latest work on signed-in callers, custom tools and results.

## Scope and method

Read the [Pi Roam overview](https://pi.dev/roam), [user guide](https://docs.earendil.com/pi/latest/roam) and project documentation and source pinned below via Firecrawl. Reviewed Nate `git log fc7806c..1faab20`, `git diff --stat fc7806c..1faab20` (10 commits, 56 files, 1,694 insertions and 139 deletions), code and test definitions. No test execution, installation, real account or deployment. Code findings below are static review, not observed production incidents.

## Evidence

### What changed in Nate

- **Information:** `src/core/connect.ts:88–128` accepts explicitly named POST searches while retaining conservative defaults. `src/runtime/filter.ts:42–58` emits complete, incomplete or unknown coverage, and avoids returning raw pagination metadata. `src/runtime/decide.ts:16–45` restricts app-signed callers to matching identity-aware business calls. `src/eve/app-support.ts:85–94,156–186` ties access to session identity and describes available actions to the model. See `test/unit/host-app.test.ts` and `test/unit/signed-in.test.ts`.
- **Changes:** `src/runtime/guard.ts:278–326` treats HTTP 202 and missing or incorrectly typed configured confirmation as unknown. It can check a named success field. This is provider response interpretation, not independent read-back. `test/unit/guard-writes.test.ts:134–195` covers distinct replies and replay.
- **Extensions:** `src/core/project.ts:138–178` separates visible tools from underlying actions and compiles custom tools as reads. `src/runtime/guard.ts:179–206` re-enters the guard as the same person on `ctx.call`. [Custom tool guidance](../guides/own-tools.md) explicitly says code is trusted and has access to secrets. Calling the guard is a contract for the engineer, not a sandbox around arbitrary code.
- **Deployment:** `src/release/compose.ts:27–61` sets a 384m container memory limit and optional business network membership. This limit is not a measured memory requirement. See `test/unit/private-network.test.ts`.

### What Roam does differently

1. **Recheck when work resumes.** The pinned [harness guide](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/harness.md#L448-L464) describes sleeping on a request, then re-running checks after each wake. It warns that a disappearing extension can remove a gate and recommends an always-installed guard. Its [examples](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/harness.md#L830-L868) distinguish retryable reads from interrupted writes and bind answers to arguments. These are documented patterns, not universal business guarantees.
2. **Remember subcalls, not only a final status.** Roam's [code-mode replay](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/harness.md#L640-L646) reuses finished call results during script replay. That does not establish exactly-once effects across external services or new user requests.
3. **Acknowledgement is not verification.** Roam's [MCP request source](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/plugins/mcp/sign-in-request.ts) and [operator instructions](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/plugins/mcp/README.md#L63-L70) distinguish resolving a sign-in card from checking the server is connected. A card can be answered in the session or inbox without granting rights by itself.
4. **Control discovery and admission separately.** [Session access](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/sessions.md#L166-L188) derives caller identity from trusted admission, follows access live and separates read, send and stop. The [harness plugin](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/plugins/harness/README.md#L15-L19) advertises one line per tool namespace and expands descriptions on demand. Server [plugins](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/plugins.md#L29) are trusted. Roam's [testing guide](https://github.com/earendil-works/pi/blob/0bf1039d2114805fbbc88d9f5493b70205f55398/apps/roam/docs/testing.md#L202-L212) includes whole-server tests with real workers and signed-in clients.

## Limits

This was a targeted review of the changed paths, not an independent security audit. The two projects have different runtimes. An application can revoke its own permissions independently of Nate's local policy. No evidence here establishes end-to-end revocation during every pending delivery, or that any provider honours idempotency keys.

## Conclusions

1. **Before allowing multi-step writes, reproduce partial failure.** At `src/runtime/guard.ts:191–205`, the `changed` flag protects the exception path. If step one writes successfully and step two returns a refusal or failure normally, forwarding that result takes the `failed` path, not the exception path. The outer tool is a read unless settled unknown (`:166–172`). `src/runtime/receipts.ts:110–120` only holds unresolved writes. A new call ID may therefore repeat step one. Existing `test/unit/signed-in.test.ts:103–130` exercises throwing after a change and passing through a refusal separately. Combine them: count external effects across retry and restart. Require explicit partial outcome and reconciliation, or restrict these tools to read-only until safe. Do not assume replay of the same call ID covers a fresh request.
2. **Keep replay as precise as the first answer.** A successful HTTP reply without a configured positive confirmation can settle `ok` even with details withheld (`guard.ts:305–326`). Replay converts any such `ok` to “This change was already made” (`:378–380`). Preserve the original evidence level. Test unconfirmed acknowledgement, positive confirmation and independent verification as separate cases. No second dispatch in any replay.
3. **Use the new context before adding a rules engine.** The [owner direction](../decisions/2026-12-30-product-boundaries.md) says to improve context first and add rules only on demonstrated need. The [custom tool example](../guides/own-tools.md) selects the oldest job in returned rows without checking coverage. With a missing page it can justify only “oldest returned”, not “oldest overall”. Test complete, partial and unknown lists, including empty results. `src/server/run-tests.ts:99–128` still compares text fragments and calls; a small fact-level test is useful even if the model does the reasoning. The earlier [handoff](../product/next-development.md) is a proposal, not a mandate for a new language.
4. **Copy the handoff, not the workspace.** Surface a pending action in the customer's existing channel with exact target, requester, revision and expiry. Recheck authority, parameters and current state after waiting. Test a removed policy, changed target, revoked reviewer and sign-in acknowledged without a connection. A missing required gate must stop the operation. Keep executable extensions engineer-reviewed; let owners configure bounded actions, not upload arbitrary server code. Consider progressive tool discovery only after measuring prompt cost. No new Roam server, editor, shell or second runtime is required.

## Open decisions

**Owner:** Should custom tools be limited to reads until the multi-step replay cases pass? Recommend keeping consequential multi-step writes out of production meanwhile. Which first trial best tests the information path? Recommend the partial maintenance list and the existing stock scenario using the same signed-in user.

## Status of this document

Review and research only. No fixes, release, integration or policy change authorised.
