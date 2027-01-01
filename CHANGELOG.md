# Changelog

Versions of the Nate toolkit. `nate release` numbers a business project, which is a different thing. Anything that changes what people are asked, what is sent or what is recorded is listed under **Behaves differently**.

## 0.1.3 — not yet released

Mostly from what someone building on 0.1.1 had to work around.

- **Confirmations also arrive as data,** so an app can lay them out without taking text apart. The text is unchanged. See `docs/guides/website.md`.
- **Your app can list changes:** who, what, when and how it ended. People get their own; someone your app allows to manage gets everyone's.
- **An uncertain change can be settled from your app,** by someone it allows, and no longer only on the server.
- `nate check` no longer warns that a lookup reaches the model when the assistant does not offer it.
- The example website shows all three.
- **Behaves differently:** a settled receipt now also has `by`, the person who settled it. Older versions ignore it.
- The front page is for people who want to use Nate. Research moved to `docs/README.md`.

## 0.1.2 — 2 January 2027

From trying a real model on a made-up stocktake approval, set up from `nate connect`'s own suggestion.

- **One yes, not two.** The assistant no longer asks "shall I go ahead?" before the confirmation that Nate shows.
- **A plain "yes" confirms,** when one change is waiting. With several, the person is asked which. After a restart, a typed "yes" withdraws the question instead; nothing is sent, and the button and "approve" still work.
- **Typing "1" no longer confirms a change.** In earlier versions it did, because a number picked the first button.
- **A changed record says so.** If the record changed after someone said yes, the next question has a note telling them to read it again.
- **A lost reply comes with a clue.** For a change with a `preview`, Nate looks at the record again and says whether it shows the new values. The change still waits for `nate resolve`.
- **`nate connect` suggests a `preview`** when the API has a lookup for the record. It writes nothing: the engineer checks it and copies it.
- The assistant corrects a small input slip, such as "North" for "north", instead of treating the refusal as final.

## 0.1.1 — 1 January 2027

- **People see what a change will do.** Name a lookup the system already has, and the confirmation shows the record by name, with each value now and after. Nothing about a system is built into Nate. See `docs/guides/confirming-changes.md`.
- **Nate looks again just before sending.** If the record changed after it was shown, nothing is sent. A small gap remains that only the business system can close.
- The model does not receive what the person was shown. Receipts have a new phase, `asked`, with a fingerprint and no values.
- `nate check` finds people who may make a change but not see what it changes.

**Behaves differently:**

- A confirmation now also quotes a value that contains a quote mark or an arrow, or that looks like Nate's own "(none)" or "(no change)".
- If you go back to 0.1.0, `nate ask --json` and `nate test` there count changes that were only asked about, and the lookups, as used.
- The assistant gives the reason when Nate refuses to ask, instead of saying the person chose not to.
- Otherwise a change without a `preview` works as before, and projects made with 0.1.0 need no edits.

## 0.1.0 — 1 January 2027

The first numbered version, for private use by developers. Not published anywhere.

### What it does

- Connects a business system from its API description, with named reads and changes.
- Limits what each person sees and may change, by scope and field, and checks again on every call.
- Lets everyone a business's own app signs in use an assistant, when that app's systems check each person themselves.
- Asks the person to confirm each change, sends it once, and holds an uncertain one until a person has looked.
- Runs small tools written by the engineer, with every business call checked.
- Tests, releases, rolls back and packages assistants for Docker, for a website or Telegram.

### Behaves differently from builds made before this version

- **A yes must be clear.** The person who asked can confirm by button or by typing "approve". With more than one change waiting, typing it no longer confirms the first one: the person is asked to use the button on the one they mean.
- Every app is built from a list of dependencies fixed with this version. `nate deploy` no longer asks the npm registry which versions to use.
- The package in `.nate/deploy` holds `build.json`: the Nate version, runtime, release and revisions it was made from. `nate deploy` warns when the last package was made with another version.
- A project in an unknown format is refused with the version to use.

### Known limits

- After a restart, a typed "approve" with two changes waiting confirms the first one shown. Buttons are not affected.
- Confirmations show the values that will be sent, not names or what the record holds now. Added in 0.1.1.
- Systems must have an API description and a fixed login. Signing in with OAuth, and MCP servers, are planned for 0.2.0.
- `receipts.jsonl` is never trimmed, and is read in full for each change.
- The base image and its operating system packages are not fixed by digest.
- Not tried against a real business system, real Telegram or a Linux server by anyone outside the project.
