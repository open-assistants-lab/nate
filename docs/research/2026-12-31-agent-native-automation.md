# Agent-native integrations: seven tools, four different jobs

**Date:** 2026-12-31 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Compare browser drivers, reusable commands, packaged jobs and collection frameworks for engineers delivering business specialists.

## Scope and method

Read public upstream documentation, selected source and licence files via Firecrawl. Compare against [business actions](../decisions/2026-12-30-product-boundaries.md), [legacy interfaces](2026-12-30-agent-integration-methods.md) and [reference scenarios](../product/reference-scenarios.md). This is a source review, not a runtime benchmark. No installation, account, browser session, adapter test or paid API call. Links follow upstream branches; recheck a pinned release before adoption.

## Evidence

### 1. OpenCLI — package a repeated operation

[OpenCLI](https://opencli.build/) combines a local browser bridge and site-specific adapters. The [registry](https://github.com/jackwener/opencli/blob/main/src/registry.ts) declares command arguments, browser and non-browser functions, and requires `access` to be `read` or `write`. That is more expressive than inferring the effect from an HTTP verb, but the declaration comes from the adapter author. The [authoring skill](https://github.com/jackwener/opencli/blob/main/skills/opencli-adapter-author/SKILL.md) distinguishes definition checks from tests that actually execute the adapter. The [security policy](https://github.com/jackwener/opencli/blob/main/SECURITY.md) excludes same-user process isolation and untrusted adapters: local code has Node and session privileges. [Apache-2.0](https://github.com/jackwener/opencli/blob/main/LICENSE).

**Implication:** an engineer could package a portal task as a named command. Restricting the menu of commands is not sufficient if the deployed agent can still reach an unrestricted browser or shell. Test only with synthetic accounts or a supported dry run.

### 2. Apify — package and operate a job

[Actors](https://docs.apify.com/platform/actors) have structured inputs, builds and runs. An [input schema](https://docs.apify.com/platform/actors/development/actor-definition/input-schema) can generate a form. The [JS SDK](https://github.com/apify/apify-sdk-js) supports local and hosted execution; [Actor source](https://github.com/apify/apify-sdk-js/blob/master/src/actor.ts) separates inputs, datasets, lifecycle and charging. The [CLI](https://docs.apify.com/cli/docs/reference) simulates platform environment variables locally. [Apache-2.0](https://github.com/apify/apify-sdk-js/blob/master/LICENSE.md) applies to this SDK, not a self-hostable copy of the managed platform or every third-party Actor.

**Implication:** borrow schema-driven forms and reusable test fixtures. A valid input is not necessarily authorised. A job finishing successfully does not prove a supplier accepted a change. Hosted scheduling and storage are separate product decisions.

### 3. Stagehand — combine code and model-assisted steps

[Stagehand](https://github.com/browserbase/stagehand) shows local Chrome and hosted execution. The [TypeScript SDK](https://github.com/browserbase/stagehand/blob/main/packages/sdk-ts/src/stagehand.ts) exposes `observe`, `act` (instruction or action) and structured `extract`. The [local browse CLI](https://github.com/browserbase/stagehand/tree/main/packages/cli) is distinct from using model-backed SDK operations. Running Chrome locally does not establish where model inputs go. [MIT](https://github.com/browserbase/stagehand/blob/main/LICENSE).

**Implication:** use observation to propose a changed locator. If a page changes, a repaired selector must not silently change which account, record or button an approval covers. Check the selected target independently before acting. Measure model calls separately from browser time.

### 4. agent-browser — inspect and interact one step at a time

The [Rust CLI](https://github.com/vercel-labs/agent-browser) uses compact snapshots with temporary element references and a browser daemon. Refresh references after page changes. The [CLI source](https://github.com/vercel-labs/agent-browser/blob/main/cli/src/main.rs) handles domain and policy options. Its [security guide](https://agent-browser.dev/security) says navigation, action and output restrictions are opt-in, content markers are not isolation, and a domain allowlist is not a firewall. [Apache-2.0](https://github.com/vercel-labs/agent-browser/blob/main/LICENSE).

**Implication:** useful baseline for a coding agent exploring a synthetic page or checking a UI. A browser session name is not a business identity; a click is not proof of a completed transaction.

### 5. Browser Use — delegate navigation to a model

[Browser Use](https://github.com/browser-use/browser-use) documents Python and local or hosted browsers. The reviewed [agent implementation](https://github.com/browser-use/browser-use/blob/main/browser_use/agent/service.py) uses a persistent Python execution environment and explicitly warns that model-written code is not sandboxed. This concerns the reviewed library path, not a conclusion about the hosted service. [MIT](https://github.com/browser-use/browser-use/blob/main/LICENSE).

**Implication:** compare on variable, unfamiliar read-only pages in a disposable environment. Do not grant a general code interpreter the credentials, files or browser profile of a privileged operator merely to obtain one record. For stable repeatable tasks compare against a fixed adapter first.

### 6. Skyvern — model a longer browser workflow

[Skyvern](https://github.com/Skyvern-AI/skyvern) combines browser automation, visual reasoning and workflows. The [block definitions](https://github.com/Skyvern-AI/skyvern/blob/main/skyvern/forge/sdk/workflow/models/block.py) include human interaction, validation, loops and branches. Its Python server quickstart can use SQLite; the full Compose example includes Postgres, API and UI. The published core is [AGPL-3.0](https://github.com/Skyvern-AI/skyvern/blob/main/LICENSE). Review licensing and deployment obligations before modification, embedding or distribution; hosted features differ.

**Implication:** study pause, handover and resumption before building them. A human interaction step is not automatically independent approval. A complete workflow platform duplicates some responsibilities of Nate's runtime; require a concrete gap before adding one.

### 7. Crawlee — collect many records reliably

[Crawlee](https://github.com/apify/crawlee) offers persistent URL queues, routing, retry controls and pluggable storage, including local storage. Its [BasicCrawler](https://github.com/apify/crawlee/blob/master/packages/basic-crawler/src/internals/basic-crawler.ts) distinguishes retry and terminal failure handlers and defaults `maxRequestRetries` to three in the inspected source. [Apache-2.0](https://github.com/apify/crawlee/blob/master/LICENSE.md). Crawlee can be used without Apify hosting.

**Implication:** a useful collection layer for authorised multi-page reads. Record failed partitions and incomplete pagination. Never import a crawler's automatic retry policy into a non-idempotent business write. A queue drained after failures is not a complete dataset.

## Limits

No measured RAM, operating cost, accuracy, installation friction, repair rate or comparative speed. Licence labels describe the linked repositories, not dependency audits or vendor permission to automate a target. Local execution can still send page contents to remote processors. No evidence here proves compatibility with any particular customer portal.

## Conclusions

1. **Separate discovery from production.** An engineer can explore using agent-browser or Stagehand and turn a recurring task into a reviewed command using an OpenCLI-style adapter. These are alternatives at particular steps, not three required dependencies. Prefer a supported application operation when available (1, 3, 4).
2. **Separate execution from packaging.** An Apify-style action definition could describe validated inputs, output fields, human-readable purpose, effect, verification and supported test mode. Define allowed targets and credentials outside the model. Treat charges and outbound data independently of read/write classification (1, 2, 7).
3. **Avoid the broadest tool by default.** Browser Use and Skyvern are interesting where task variability or human handover justifies the extra runtime. Crawlee addresses collection rather than interactive task completion (5–7).
4. **Suggested comparison, not run:** use a synthetic supplier portal with two sites, a hidden cost field, pagination and an expired session. Compare direct code, agent-browser and one reviewed OpenCLI adapter. Add Stagehand only for a changed layout. Measure first setup, next run, repair effort, browser memory, paid calls, scope errors and verified results. A changed tenant, missing page or ambiguous submit must stop or narrow the outcome. No writes during discovery. Use the [evidence study](2026-12-31-evidence-and-validation.md) to grade the result.

## Open decisions

**Owner:** is there a repeated, permitted portal read worth a comparative trial after the deterministic report? Recommend testing the adapter contract before selecting any dependency. Separate approval is needed for installation or live access.

## Status of this document

Discovery only. No product integration, deployment or new execution authority is approved.
