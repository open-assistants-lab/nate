# Nate

**Let AI get certain information from your business systems, or make a certain change in them, safely.** The model does the thinking. Nate controls what it can touch.

You are an engineer setting up an AI assistant for a business. Nate connects it to the systems they already have, gives each person only what they may see, and asks before it changes anything.

```text
Maria: Put sourdough up to $9 at North Street

  Change the selling price of an item
  Sourdough, North Street
  Price: 8 → 9
                                [Approve]  [Deny]
```

- **No grant, no access.** You say who may use what, and for which sites. Rows and fields they may not see never reach the model.
- **A yes covers what was shown.** If the record changes before they answer, nothing is sent and they are asked again.
- **Nothing is sent twice.** If a reply is lost, Nate says so, and blocks that change until someone has checked.
- **Any system with an API description.** You name its lookups and changes in a file. Nothing about your system goes into Nate's code.
- **Staff stay where they are:** in your own app, or Telegram.

## Try it

Ten minutes, on a made-up bakery. You need Node 24 or later, and no model account.

```bash
git clone https://github.com/open-assistants-lab/nate && cd nate
npm ci && npm run build
alias nate="node $PWD/dist/cli/main.js"
SPEC=$PWD/examples/harbour/shop.openapi.json
node examples/harbour/server.mjs 4010 &          # the made-up shop system

nate new /tmp/harbour --business "Harbour Bakery" --timezone Australia/Sydney --model mock:mock
cd /tmp/harbour
nate connect shop --spec "$SPEC" --auth bearer:SHOP_TOKEN --scope siteId --only listCounts --write setPrice
nate add stock_checker --name "Stock checker" --purpose "Tell shop managers what was counted" --action shop.list_counts --action shop.set_price
nate person maria --name Maria
nate allow maria shop.list_counts --scope north --field siteId --field item --field count   # never cost
nate allow maria shop.set_price --scope north
echo "SHOP_TOKEN=harbour-demo-token" > .env

nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"north"}'     # answers
nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"harbour"}'   # refused
nate ask stock_checker --as maria 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}'   # asks first
```

The `mock` model only follows `call:` messages. For real questions, create the project with `--model anthropic:<model>` or `openai-compatible:<model>` and put the key in `.env`.

**With a coding agent,** which is how we use it: point it at [the Nate skill](skills/nate/SKILL.md) and tell it about the business.

## Next

- [Your first assistant](docs/guides/first-assistant.md), including running it with Docker
- [Show what a change will do](docs/guides/confirming-changes.md)
- [Connect your website](docs/guides/website.md)
- [Add your own tools](docs/guides/own-tools.md)
- [Changelog](CHANGELOG.md) · [Roadmap](docs/product/roadmap.md) · [Everything else](docs/README.md)

## What it is not, yet

Nate is an early build, and not proven in production. Settings may change between versions. There is no npm package. It cannot sign in to systems with OAuth or use MCP servers; both are next. One assistant runs as one server process. It has no screens of its own: your app shows the answers, and there is an [example website](examples/website/server.ts).

It runs on [Eve](https://www.npmjs.com/package/eve), which handles the conversation.

[Contributing](CONTRIBUTING.md) · [Report a security problem](SECURITY.md) · [MIT licence](LICENSE)
