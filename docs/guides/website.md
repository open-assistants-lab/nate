# Connect a website to an assistant

**For the engineer connecting a business's own website to a deployed assistant.** Synthetic examples only. The assistant's HTTP API is Eve's default API under `/eve/v1`, as documented in `node_modules/eve/docs/channels/eve.mdx`. Nate adds the token check and the access rules. A runnable example is in `examples/website/`.

## How the pieces fit

```text
browser  --(cookie, no token)-->  website server  --(Bearer token minted here)-->  assistant
                                  signs the person in,                             /eve/v1 on 127.0.0.1:<port>
                                  keeps the token,                                 (through the HTTPS proxy in production)
                                  shows only the assistant's text
```

- The website's server signs the person in with the website's own login. It mints a short-lived token for that person and calls the assistant with it.
- The browser never sees a token, the secret, or the assistant's address. It talks to the website only.
- The assistant checks each token, and checks the person against `people.yaml` on every request. Removing access takes effect on the next request.

## 1. Deploy, and share the secret with the website's server only

Run `nate deploy --up` in the project. Each assistant then listens on `127.0.0.1:<port>`. Its `port:` is in `assistants/<name>/assistant.yaml`.

Put the secret in the project's `.env` as `NATE_WEB_SECRET`, at least 32 characters. The assistant and the website's server must have the same value. Put it in the website server's environment. Never put it in a page, a URL, a log or a shared file.

## 2. Mint a token on the website's server

A token is a JWT signed with HS256, with these claims:

| Claim | Value |
|---|---|
| `sub` | The person's id in `people.yaml`, for example `maria` |
| `aud` | The assistant's folder name, for example `stock_checker` |
| `iat` | Now, in seconds since 1970 |
| `exp` | At most one hour after `iat`. Ten minutes is plenty: mint a new one for each page or request |

The website's server mints it after it has signed the person in. This is the whole thing in Node 24, with no package:

```js
import { createHmac } from "node:crypto";

// On the website's server, after it has signed the person in. Never in the browser.
export function mintToken(person) {
  // Ten minutes: the assistant accepts at most one hour.
  const now = Math.floor(Date.now() / 1000);
  const secret = process.env.NATE_WEB_SECRET;
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: person, aud: "stock_checker", iat: now, exp: now + 600 })}`;
  const signature = createHmac("sha256", secret).update(head).digest("base64url");
  return `${head}.${signature}`;
}
```

Any JWT library works if it signs HS256 and sets those claims. For example, `jwt.sign({ sub, aud }, secret, { algorithm: "HS256", expiresIn: "10m" })` with `iat` set by the library.

Never mint in the browser: the secret would be in the page.

## 3. Reverse proxy paths

Put HTTPS in front of the assistant's port. Forward these paths to it, and nothing else:

- `/eve/`
- `/.well-known/workflow/`

Set the assistant's public address in `.env` as `<NAME>_PUBLIC_URL`, for example `STOCK_CHECKER_PUBLIC_URL=https://stock.example.com`. The deploy README lists the variable for each assistant.

If the website's server runs on the same machine, it can call `http://127.0.0.1:<port>` directly. Either way the call is made by the website's server, so the browser needs no CORS access.

## 4. Have a conversation

Use `eve/client` from the website's server. Create a client for each request, so each call carries the current token:

```js
import { Client } from "eve/client";

const client = (person) => new Client({
  baseUrl: process.env.ASSISTANT_URL,
  headers: () => ({ authorization: `Bearer ${mintToken(person)}` }),
});
```

**Start a conversation with a first message.** Keep `session.state` with the person's conversation on the server, and nowhere else:

```js
const { session, delivery } = await client(person).sessions.create({ message: "How many sourdough were counted at North Street?" });
const result = await delivery.result();
conversation.state = session.state;
```

**Read the reply.** `result.status` is `completed`, `awaiting-input` (a confirmation is needed; see below), or `failed`. `result.reply` is the text to show. Show it with `textContent`, never as HTML.

**Send a follow-up** in the same conversation. Reattach with the saved state:

```js
const session = client(person).sessions.attach(conversation.state.sessionId, conversation.state);
const result = await (await session.send("And at Harbour Quay?")).result();
conversation.state = session.state;
```

**Show a pending confirmation, and answer it.** When `result.status` is `awaiting-input`, `result.interactions` lists each change the assistant wants to make. `interaction.request.prompt` is the exact change: the action and every value it will send. Show all of it, escaped, with Confirm and Cancel buttons. Nothing has changed yet.

**To lay it out yourself, use the data.** The same question arrives in the conversation as a `data.emitted` event of kind `nate.confirmation`, whose `id` is `interaction.call.callId`:

```js
for await (const event of session.stream({ startIndex: 0, follow: false })) {
  if (event.type === "data.emitted" && event.data.kind === "nate.confirmation") cards.set(event.data.id, event.data.value);
}
```

```json
{
  "callId": "…", "action": "shop.set_price", "title": "Change the selling price of an item at one site",
  "record": "Sourdough, North Street", "changedSinceAsked": false,
  "changes": [{ "label": "Price", "now": "8", "after": "9" }],
  "sends": [{ "name": "siteId", "value": "north" }, { "name": "itemId", "value": "sourdough" }]
}
```

Values are text, and `null` means nothing is there. Show every entry in `changes` and `sends`, always as text and never as HTML. `after` is missing when that value is only for information. When `changedSinceAsked` is true, they said yes a moment ago and the record had changed, so make that stand out. If the event is missing, show the prompt.

The prompt is plain text, one item to a line, so you can lay it out your own way. The first line is the action. With a [preview](confirming-changes.md), the next line says which record it is, if the definition names one, and then come lines such as `Price: 8 → 9`. Any value that contains a line break, a quote or an arrow is quoted, so splitting a line at its first `: ` and at ` → ` is safe. If the record changed after an earlier question, the second line is a `Note: ` that says so; make it stand out. Show a line you do not recognise as it is.

```js
// Confirm: approve. Cancel: deny. Both come from the same person's conversation.
// `pending` is what you stored from result.interactions when the question was shown.
const answers = conversation.pending.map((i) => ({ interactionId: i.interactionId, optionId: approve ? "approve" : "deny" }));
const session = client(person).sessions.attach(conversation.state.sessionId, conversation.state);
const answered = await (await session.respond(answers)).result();
conversation.state = session.state;
```

Keep the pending `interactionId`s on the server with the conversation. Do not accept an answer from the browser that names an interaction the server did not show.

The raw routes are `POST /eve/v1/session` (create, with `message`), `POST /eve/v1/session/<id>` (a follow-up with `message`, or `answers`) and `GET /eve/v1/session/<id>/stream` (events as NDJSON). Prefer `eve/client`, which reads the reply and the pending confirmations for you.

## A finished tool call is not always a success

Nate returns `{ status, ... }` from every action: `ok`, `denied`, `failed` or `unknown`. All four arrive as a *completed* call, so read `output.status` before showing a tick. Show `denied` and `failed` as not done, and `unknown` as "needs checking".

A person can confirm with your button, which sends the interaction's id and `optionId`, or by typing "yes" or "approve" on its own. With more than one change waiting, the typed word gets `422` with code `which_change` and a sentence to show them, and the questions stay open.

Any other message sent while a question is open withdraws that question, and its button then does nothing. Either refuse new messages until it is answered, as the example does, or remove the button when you send one.

## List changes, and settle an uncertain one

With the same token, your server can list what was changed. Each person gets their own:

`GET /eve/v1/nate/changes` returns `{ changes, total }`, newest first. Add `?open=1` (or `true`) for those nobody is sure about, and `limit` up to 200. Each has `receipt`, `at`, `person`, `personName` for a listed person, `action`, `title`, `scopes`, `reason`, `settledBy`, and an `outcome`: `done`, `not_done` or `unknown`. Of what was sent, it has only the scope, such as the site.

For someone your app allows to manage changes, add `manage: true` to the token's claims. They then get everyone's changes, and can settle an unknown one after checking the business system:

`POST /eve/v1/nate/changes/<receipt>` with `{ "outcome": "happened" }` or `{ "outcome": "did_not_happen" }`. Settling sends nothing. It lets the change be asked for again. `403` means the token does not allow it, and `409` that it is not open.

Your app decides who may manage, on its server. Never let the browser ask for it, and never hand it the token. A change that is being sent at that moment also shows as `unknown`; settling waits for it to finish.

## 5. When the assistant refuses: 401, 404, 409

Each of these means the conversation cannot go on. Tell the person their access changed or they signed out, and that they should start a new conversation. Clear the stored state for that conversation.

| Status | What it means | What the website does |
|---|---|---|
| `401` | The token was refused: wrong or old `NATE_WEB_SECRET`, an expired token, or the person is no longer in `people.yaml`. | Start a new conversation. If the person is no longer listed, they cannot sign in. |
| `403` on the first message | The person's access changed since the conversation began. | Start a new conversation. |
| `404` | Reading a session this person cannot use: it was made by someone else, or it no longer exists. Sending to one gives `409`. | Start a new conversation. |
| `409` | The session is no longer active (it ended, or its access changed). | Start a new conversation. |

A `409` can also mean the session cannot take the message yet. The example avoids that by refusing a new message while a confirmation is pending. Answer the confirmation first.

The errors from `eve/client` carry the same statuses: `ClientError` has `status`, and `SessionNotActiveError` means the `409` case.

## 6. The example

`examples/website/server.ts` is one file with no framework and no new dependency. From an installed package, copy it to a folder of its own and run `npm install eve@1.29.0 yaml` there: Node does not run TypeScript inside `node_modules`. It serves a plain page with a chat box and Confirm / Cancel buttons. It mints and keeps the token on the server, and shows only the assistant's text.

```sh
ASSISTANT_URL=http://127.0.0.1:4100 ASSISTANT=stock_checker NATE_WEB_SECRET=... PEOPLE_FILE=../../people.yaml PORT=8080 node examples/website/server.ts
```

Its person picker is a stand-in for a real login. It lists the people in `people.yaml` and signs in as the one you choose. Replace it with the website's own sign-in before any real use. Everything else in the example is what the website's server needs.

## Checks before a real user

- Sign in as a person and ask a question for their own site. Ask for another site, and check that nothing from it appears.
- Ask for a change, then Cancel it. The business system must not change.
- Remove that person from `people.yaml` and run `nate sync-access` on a deployed project. Their next message must be refused, and an old conversation must not continue.
- Run `nate status`. Each port should say `ok`, not `not ours` or `unverified`.

## Requests from other websites

Your sign-in and message routes need the protection any login needs. Accept only `application/json`, refuse an `Origin` that is not your own, use `HttpOnly`, `Secure` and `SameSite` cookies, and serve the site over HTTPS. The example does the first two. It leaves out `Secure`, because it runs on plain HTTP on your own machine.

## If your app's users are not listed in people.yaml

Run `nate signed-in hub`, then add two things to the token: `from: "hub"`, and your own user id as `sub`. Nate treats that person as `hub:<your id>` and sends the id to every system connected with `--person <header>:hub`. Only do this when that system checks each person itself on every request. Nobody gets in without `from`, and a token with `from` can never pass as a listed person.
