---
name: nate
description: Use when setting up, changing, testing or deploying an AI assistant for a business with Nate - connecting a business system by its API description, deciding who may do what, trying questions, and packaging it for a server.
---

# Nate

Nate turns a folder of plain files into an assistant that staff use from a website or Telegram. You run the commands; Nate checks every action the assistant takes.

Run every command with `--json` and read `ok`, `error.hint` and `next`. `nate <command> --help` has an example. Do not edit anything in `.nate/`: it is generated.

## Before you start

Ask the person for what you cannot find: the business name and time zone, the API description (OpenAPI 3 file or URL), who will use the assistant, and what each of them may see and change. Do not guess access.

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
- `connect` adds reads only. Add a change by name: `--write setPrice`.
- Read `systems/<id>.yaml` after connecting, and remove what staff should not see or send. This is the most common mistake. `response.fields` limits what comes back; `inputs` limits what can be sent. A confidential value such as cost often appears in both.
- Two settings tell Nate what a reply proves. `response.success` names the reply field that confirms a change, for example `response: { success: { field: saved, equals: true } }`; without it a change counts as accepted when the business system answers without an error (see Changes). `response.complete` names the field that proves a list holds every row, for example `response: { complete: { field: hasMore, equals: false } }`; without it the assistant is told the list may be partial. `connect` suggests both from the reply schema, and `nate check` warns until they are set.
- For one person, narrow further with `--field` on `nate allow`.
- An API on your own machine works as `http://127.0.0.1:<port>` both locally and once deployed: Nate translates the address for the container. If the server should use a different address, set `NATE_<SYSTEM>_DEPLOYED_BASE_URL` in `.env`.
- To add an action after connecting, copy one in `systems/<id>.yaml` and change its `operation`. `connect` does not run twice for one system.
- A change (write) can belong to only one assistant. Reads can be shared.

With `response.success`, a change is reported as done only when its reply carries that value. Without it, a 2xx reply counts as accepted unless its body reports an error or the status is 202; those results are `unknown`, and the assistant says so.
- Write `assistants/<id>/instructions.md` in the business's own words: what counts as late, what to say when something is missing, what to leave to a person.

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

A change shows the person every value and waits for them to confirm. `--direct` on `nate allow` removes that step; use it only when the business asks for it.

If a reply is lost, or the business system has not finished a change (HTTP 202), the result is `unknown`, and `nate ask` exits with 1. Nate will not send that change again. Ask a person to look in the business system, then record what they found with `nate resolve <receipt> happened` or `did-not-happen`. Never resolve it on a guess.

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
