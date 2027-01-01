# Adding your own tool

Most tools are an action in `systems/<id>.yaml`. Write one yourself when the job is not a single call: a link into the business's app, or two calls with a step between them.

Put a file in `assistants/<assistant>/tools/<name>.ts`:

```ts
export default {
  description: "Say which open job at a shop has waited longest.",
  inputs: { properties: { siteId: { type: "string" } }, required: ["siteId"] },
  async run({ siteId }, ctx) {
    const jobs = await ctx.call("shop.list_jobs", { siteId });
    if (jobs.status !== "ok") return jobs;
    const [oldest] = jobs.data.items.sort((a, b) => a.reportedAt.localeCompare(b.reportedAt));
    // Part of a list cannot show which job is oldest, so say what it was worked out from.
    return { oldest, coverage: jobs.data.coverage };
  },
};
```

Then list it in `assistant.yaml`, with the actions it may use, and give people access to both:

```yaml
actions: []
tools: [oldest_job]
toolActions: [shop.list_jobs]   # the tool may use these; the model is not offered them
```

```bash
nate allow maria own.oldest_job --scope '*'
nate allow maria shop.list_jobs --scope north
```

`ctx` holds:

- `ctx.call(action, input)`: a business call, checked and recorded as the same person. It returns `{ status, data }` like any action. Your code cannot ask anyone to confirm, so a change needs a grant with `--direct`; otherwise it is refused.
- `ctx.person`: `id`, `name` and `ids`.
- `ctx.askModel({ prompt, file, maxOutputTokens })`: one separate question to the assistant's model, such as reading a photo.

**This is your code, running on the server with the assistant's secrets.** Nate checks who may use the tool and every `ctx.call`. It does not check what else the code does. Reach the business only through `ctx.call`, return only what the person may see, and review it like any other server code. An error's message goes to the server log, not to the model. If your code makes a change and then throws, or returns a refused or failed result, the run is `unknown` and is not repeated until someone resolves it. Return a refused or failed `ctx.call` result as it is, and the model sees it as one.

Files in the folder can import each other, node built-ins, `zod` and `yaml`. Nothing else is installed: another package fails when the assistant starts, not at `nate deploy`, so run `nate ask` first. Changing any of them makes a new revision of the assistant.
