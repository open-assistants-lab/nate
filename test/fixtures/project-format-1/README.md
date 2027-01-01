# Harbour Bakery

A Nate business project. It turns the APIs this business uses into assistants with limited access.

- `nate.yaml`: the business name, time zone, model and id. The id names the deployed containers, so keep it to this folder.
- `systems/`: each API an assistant may use, with its pinned API description.
- `assistants/`: one folder per assistant: purpose, actions, instructions and example tests.
- `people.yaml`: who may use which assistant, and with which scope.
- `.env`: secret values, read by variable name only. Copy `.env.example` to `.env`. Never commit it.
- `.nate/`: generated apps and receipts. Git ignores it.

Nobody can use an assistant until `people.yaml` grants them access to its actions.
