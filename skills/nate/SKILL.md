---
name: nate
description: Use when setting up, changing, testing or deploying an AI assistant for a business with Nate - connecting a business system by its API description, deciding who may do what, trying questions, and packaging it for a server.
---

# Nate

Nate turns a folder of plain files into an assistant that staff use from a website or Telegram. You run the commands; Nate checks every action the assistant takes.

Run every command with `--json` and read `ok`, `error.hint` and `next`. `nate <command> --help` has an example. Do not edit anything in `.nate/`: it is generated.

## Before you start

Every job is one of two things: **get certain information**, or **make a certain change**. Settle these four with the person first, and do not guess:

1. What do you need to know, or what do you need changed? Ask for one real example and what a good result looks like.
2. Where does it live? Which system, and its API description (OpenAPI 3 file or URL).
3. Who may see it, or change it? For a change: who confirms it?
4. How will we know it is right? For information: what must never be missed, and how would they check it today. For a change: which reply or screen proves it happened.

Also ask for the business name and time zone. Start with one job, not the whole business.

Never ask for a secret in chat, read `.env`, or print it. Tell the person which variable to set in `.env` and let them do it.

## Set up

```bash
nate new acme --business "Acme Foods" --timezone Australia/Sydney
cd acme
nate connect shop --spec ./shop.openapi.json --auth bearer:SHOP_TOKEN --scope siteId
nate add stock_checker --name "Stock checker" --purpose "Tell shop managers what was counted" --action shop.list_counts
nate person maria --name Maria --telegram 1001
nate allow maria shop.list_counts --scope north
nate check
```

- `--scope` names the input that says which site, account or region a request is about. It is what lets one shared login serve people with different access. Without it, only people with `--scope '*'` can use the action.
- `connect` adds reads only. Add a change by name: `--write setPrice`. Some systems search with POST: after checking that it changes nothing, connect it with `--read listThings`.
- **If the system keeps its own access rules**, let it decide. `--person X-User-Id:hub` names the header that tells it who is asking, and `nate person maria --name Maria --id hub=<their id there>` gives each person theirs. Then grant `--scope '*'`: the system returns only what that person may see. Use this only when the system trusts that header from this login and no one else can send it.
- Read `systems/<id>.yaml` after connecting, and remove what staff should not see or send. This is the most common mistake. `response.fields` limits what comes back; `inputs` limits what can be sent. A confidential value such as cost often appears in both.
- Two settings tell Nate what a reply proves. `response.success` names the reply field that confirms a change, for example `response: { success: { field: saved, equals: true } }`; without it a change counts as accepted when the business system answers without an error. A reply that does not clearly say yes or no is `unknown` (see Changes). `response.complete` names the field that proves a list holds every row, for example `response: { complete: { field: hasMore, equals: false } }`; without it the assistant is told the list may be partial. If the reply gives a total instead, use `{ field: total, countsRows: true }`. `connect` suggests both from the reply schema, and `nate check` warns until they are set.
- For one person, narrow further with `--field` on `nate allow`.
- An API on your own machine works as `http://127.0.0.1:<port>` both locally and once deployed: Nate translates the address for the container. If the server should use a different address, set `NATE_<SYSTEM>_DEPLOYED_BASE_URL` in `.env`.
- **An assistant inside the business's own app:** `nate signed-in hub` lets everyone that app signs in use what you then allow with `nate allow signed-in <action> --scope '*'`, without listing them. It works only for systems connected with `--person`, which check each person themselves. The app's token carries `from: "hub"` and its own user id as `sub`; see `docs/guides/website.md`. Someone also listed in `people.yaml` with `ids: { hub: ... }` keeps exactly their listed access.
- `tool: <name>` on an action keeps a tool name the app's screens already know. `response.explain: [errors]` lets the model read the system's own "fix this" fields on a 400 or 422. `response.maxBytes` allows larger replies.
- For a job that is not one call, write a small tool: `docs/guides/own-tools.md`.
- If the system runs in Docker on the same server, set `network: <name from docker network ls>` in `nate.yaml`, `baseUrl: http://<its service>:<port>` and `privateNetwork: true` in the system file. Its containers then reach the assistant at `http://nate-<assistant>:3000`.
- To add an action after connecting, copy one in `systems/<id>.yaml` and change its `operation`. `connect` does not run twice for one system.
- A change (write) can belong to only one assistant. Reads can be shared.
- Write `assistants/<id>/instructions.md` in the business's own words: what counts as late, what to say when something is missing, what to leave to a person. If the system returns a limited number of rows, say which narrow requests to make, such as "for approvals, ask with status submitted". Otherwise the assistant may count from a list that was cut short.

## Try it

```bash
nate ask stock_checker --as maria "What was counted at north today?"
```

The result shows which actions ran and which were refused. Always try three people: one who may, one who may at another site, and one who may not.

Without a model account, use `--model mock:mock` on `nate new`. That model only follows messages written as `call:<system>_<action> <json>`, for example `call:shop_list_counts {"siteId":"north"}`, and replies with the raw result. It tests access and wiring, not wording. Say so when you report.

Then write what you learned as tests in `assistants/<id>/tests.yaml`, including at least one refusal, and run `nate test`:

```yaml
tests:
  - name: Maria cannot see harbour
    as: maria
    ask: What was counted at harbour?
    expect: { denied: true, neverSays: ["Harbour Quay"] }
```

What `expect` can hold: `used` and `notUsed` (actions), `denied` and `asksToConfirm` (true or false), `says` and `neverSays` (text in the reply). `ask` can be a list, for a conversation. A test never makes a change, even for someone with `--direct`.

The assistant may answer from what it already knows without calling anything. For a refusal, check `neverSays` as well as `denied`.

## Changes

A change shows the person every value and waits for them to confirm. Values such as ids mean nothing to staff, so when the system has a lookup for the record, add a `preview`: it shows the record by name with each value now and after, and stops if the record changes before sending. Follow `docs/guides/confirming-changes.md`. `--direct` on `nate allow` removes that step; use it only when the business asks for it.

If a reply is lost, or the business system has not finished a change (HTTP 202), the result is `unknown`, and `nate ask` exits with 1. Nate will not send that change again. Ask a person to look in the business system, then record what they found with `nate resolve <receipt> happened` or `did-not-happen`. Never resolve it on a guess. The business's own app can also list changes and settle one; see `docs/guides/website.md`.

## Deploy

```bash
nate deploy
```

This saves a release and writes `.nate/deploy/`: a Compose file, one app per assistant and a README for whoever runs the server. Show the person the access list it prints and get their yes before `nate deploy --up` or before anything goes to a real server.

Once a deployed copy exists, `nate ask` and `nate dev` check changes but do not send them. Real changes go through the deployed assistant. Use `nate receipts --deployed` and `nate resolve ... --deployed` for what happened there. To connect a website, follow `docs/guides/website.md`.

Each assistant keeps its own `port` from `assistant.yaml`. If something else uses it, change it there.

To take access away, run `nate revoke`: it applies to the deployed copy at once. To give access, run `nate allow` and then `nate sync-access`.

`nate rollback` restores an earlier definition. Run `nate deploy` after it. It does not restore access people had then, and it does not undo changes already made in the business system.

## Stop and ask the person when

- access is unclear, or someone asks for `'*'` or `--direct`
- a response contains personal, pay, cost or medical data
- the API can change something and has no scope input
- a receipt is `unknown`
