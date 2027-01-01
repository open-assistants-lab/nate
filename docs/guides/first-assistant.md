# Your first assistant

About ten minutes, on made-up data. You need Node 24 or later, and Docker only for the last step.

Install Nate from the package you were given, then check it:

```bash
npm install -g ./open-assistants-lab-nate-0.1.1.tgz
nate --version
NATE_HOME=$(npm root -g)/@open-assistants-lab/nate
```

In one terminal, start the made-up shop:

```bash
node "$NATE_HOME/examples/harbour/server.mjs" 4010
```

In another, build the assistant:

```bash
NATE_HOME=$(npm root -g)/@open-assistants-lab/nate
nate new harbour --business "Harbour Bakery" --timezone Australia/Sydney --model mock:mock
cd harbour
nate connect shop --spec "$NATE_HOME/examples/harbour/shop.openapi.json" --auth bearer:SHOP_TOKEN --scope siteId --only listCounts --write setPrice
nate add stock_checker --name "Stock checker" --purpose "Tell shop managers what was counted" --action shop.list_counts --action shop.set_price
nate person maria --name Maria
nate allow maria shop.list_counts --scope north --field siteId --field item --field count
nate allow maria shop.set_price --scope north
echo "SHOP_TOKEN=harbour-demo-token" > .env
nate check
```

Ask as Maria. The `mock` model only follows messages written as `call:`, so this tests access, not wording:

```bash
nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"north"}'
nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"harbour"}'
nate ask stock_checker --as maria 'call:shop_set_price {"siteId":"north","itemId":"sourdough","price":9}'
```

The first answers. The second is refused, and the shop is never asked. The third shows the change and, because nobody confirmed it, sends nothing. Add `--confirm` to send it.

To show the price now as well as the new one, see [Show what a change will do](confirming-changes.md).

Package it for a server, and start it here with Docker:

```bash
echo "NATE_WEB_SECRET=$(openssl rand -hex 32)" >> .env
nate deploy --up
nate status
```

**With a coding agent:** point it at `skills/nate/SKILL.md` in the installed package and tell it about the business. **With a real model:** create the project with `--model anthropic:<model>` or `openai-compatible:<model>` and put the key in `.env`.
