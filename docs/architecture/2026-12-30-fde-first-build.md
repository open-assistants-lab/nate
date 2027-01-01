# FDE-first build: design

**30 December 2026 UTC · Built on a local branch at the owner's request while they were away. Owner review pending.** Nothing here is published or deployed.

## Goal

An engineer, usually working through a coding agent, takes a business from an empty folder to a working assistant quickly, then adds a second one faster. Synthetic data only.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| A template Eve project per customer | Least code. Every customer project then carries its own access checks, receipts and deployment, and they drift apart. | Rejected: it repeats the work Nate should remove. |
| Generate Eve's own OpenAPI connections | Eve already turns an API description into tools and supports approval. Row and field limits, live per-person grants and safe retries still need our code around each call. | Rejected for access; its docs shaped ours. |
| **A business project compiled into an Eve app, with a small guard that owns every call** | More code than a template. Access rules and tests stay independent of Eve. | Chosen. |

## The business project

```text
acme/
  nate.yaml                      business, time zone, model
  systems/stock.yaml             connection and allowed actions
  systems/stock.openapi.json     pinned API description
  people.yaml                    who may do what, where
  assistants/stock_checker/
    assistant.yaml               purpose, actions, channels
    instructions.md
    tests.yaml                   example questions and expected behaviour
  .env                           secrets, never read into a definition or printed
  .nate/                         generated apps, releases, receipts (ignored by git)
```

## Rules

1. **No grant, no access.** A grant keeps person, action, scopes and fields together. Unknown people, actions, inputs and scopes are refused.
2. **The guard decides twice:** when the model asks, and again when the call runs. It reads `people.yaml` each time, so removing access works without a restart.
3. **Rows and fields are filtered before the model sees them.** If a scoped response does not have the declared shape, it is withheld.
4. **Changes need confirmation by default.** `direct` must be granted explicitly. Confirmation comes from the person who asked. It is not independent approval.
5. **An uncertain change is never repeated.** The guard records an attempt before sending it. A lost reply becomes `unknown`, and the same change stays blocked until someone resolves it. A change belongs to one assistant, because each keeps its own record. For the same reason, `nate ask` and `nate dev` stop sending changes once a deployed copy exists.
6. **When access changes, the old conversation is closed to that person**, because a transcript can contain data they may no longer see.
7. **A rollback restores definitions, never people's access.**
8. **Secrets are referenced by variable name.** They never appear in definitions, generated files, receipts or output.
9. `nate test` never sends a change, even for someone with `direct` access.
10. Eve's vendor telemetry is off in every app Nate runs or packages. Eve turns it on by default.
11. Importing an API enables reads only. Each write is named explicitly.
12. **A reply proves only what it says.** With `response.success` set, for example `response: { success: { field: saved, equals: true } }`, a 2xx reply with another value there is `failed`, and one without the field is `unknown`. Without it, a 2xx reply that reports an error (`success: false`, `ok: false`, or a non-empty `error` or `errors`) and an HTTP 202 are `unknown`, so nobody repeats a change that may have happened. `ok` means the business system answered that it accepted the change. The note "The change was accepted" is used only when `response.success` confirmed it.
13. **A list says whether it is whole.** Each list result carries `coverage`: `complete` when the reply's `response.complete` field has its value, for example `response: { complete: { field: hasMore, equals: false } }`, `incomplete` when the field has another value, and `unknown` when the setting or the field is absent. The field, its value, cursors and totals never reach the model. The assistant may only say that a list may be partial when coverage is not `complete`.
14. **When the business system has its own access rules, it decides.** Nate sends the verified person's id in the header the system expects, on every call. No input can change it, a person without an id is refused before anything is sent, and a changed id closes old conversations. This is only as safe as the system's trust in that header: it must accept it from Nate's login alone.
15. **A list cut to one person's access says so,** whether Nate or the system cut it, and in the same words every time. Otherwise "not in the list" reads as "all is well".
16. **Everyone the business's app signs in can be let in without listing them,** but only to systems that are told who is asking and decide for themselves. Such a person is always `hub:<id>`, which no listed name can be, and a listed person whose app id is recorded keeps exactly their own access. `nate check` names anyone listed without one.
17. **The engineer's own tools are trusted code.** Nate checks who may use one, its inputs, and every business call it makes, as the same person. A change inside one needs a `direct` grant, because nobody can be asked. If a tool stops after making a change, the run is `unknown` and waits for a person. Nate does not check what else the code does.
18. **A yes covers what was shown.** With a `preview`, Nate reads the record as the same person, shows it now and after, and reads it again just before sending. A difference in anything shown stops the change. It knows only "a record with fields": names, labels and lookups come from the definition. Receipts keep a fingerprint of what was shown, which is also what survives a restart. After a lost reply it looks once more and reports what the record shows, without closing the change.
19. **The app decides who manages changes.** Its server signs `manage: true` into the token. Without it, a person lists only their own changes and settles none. Of what was sent, lists hold only the scope, and settling never sends anything.

## Parts

| Part | Responsibility | Knows about Eve |
|---|---|---|
| `src/runtime` | Grants, guard, receipts, HTTP call. Copied into each generated app. | No |
| `src/core` | Load, validate and edit a project; import OpenAPI | No |
| `src/eve` | Generate the Eve app | Yes |
| `src/server` | Run an app locally and talk to it | Yes |
| `src/cli` | Commands, all with `--json` | No |

## Not included

Web console, remote MCP for owners, MCP and browser systems, independent approval, scheduling, provider read-back verification, group chats, Python SDK, Etti runtime, more than one server process.
