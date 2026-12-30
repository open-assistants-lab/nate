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
- Read `systems/<id>.yaml` after connecting. Remove fields staff should not see, such as cost, from `response.fields`. This is the most common mistake.
- Write `assistants/<id>/instructions.md` in the business's own words: what counts as late, what to say when something is missing, what to leave to a person.

## Try it

```bash
nate ask stock_checker --as maria "What was counted at north today?"
```

The result shows which actions ran and which were refused. Always try three people: one who may, one who may at another site, and one who may not.

Then write what you learned as tests in `assistants/<id>/tests.yaml`, including at least one refusal, and run `nate test`:

```yaml
tests:
  - name: Maria cannot see harbour
    as: maria
    ask: What was counted at harbour?
    expect: { denied: true, neverSays: ["Harbour Quay"] }
```

The assistant may answer from what it already knows without calling anything. For a refusal, check `neverSays` as well as `denied`.

## Changes

A change shows the person every value and waits for them to confirm. `--direct` on `nate allow` removes that step; use it only when the business asks for it.

If a reply is lost, the result is `unknown`. Nate will not send that change again. Ask a person to look in the business system, then record what they found with `nate resolve <receipt> happened` or `did-not-happen`. Never resolve it on a guess.

## Deploy

```bash
nate deploy
```

This saves a release and writes `.nate/deploy/`: a Compose file, one app per assistant and a README for whoever runs the server. Show the person the access list it prints and get their yes before `nate deploy --up` or before anything goes to a real server.

`nate rollback` restores an earlier definition. It does not restore access people had then, and it does not undo changes already made in the business system.

## Stop and ask the person when

- access is unclear, or someone asks for `'*'` or `--direct`
- a response contains personal, pay, cost or medical data
- the API can change something and has no scope input
- a receipt is `unknown`
