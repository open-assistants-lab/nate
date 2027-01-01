# Nate

**Let AI get certain information from your business systems, or make a certain change in them, safely.** The model does the thinking. Nate controls what it can touch.

Nate is Open Assistants Lab’s self-hosted toolkit for engineers to deploy AI assistants into a business quickly. Business owners should be able to extend them too. Staff use their existing applications and channels. Nate is where the people responsible for those agents configure, test and operate them.

**Work through the agent you already use.** Engineers could drive Nate from Etti, Claude Code, Codex, Pi or OpenCode; owners from Ade, Muse, dots or Claude Duet. This is the intended direction, not current support.

**Status: early build.** The engineer's path works on made-up data: connect a business system, set access, try questions, test, and package for a server. Nothing is published. It has answered questions through a real model on made-up data, and has not run against a real business system.

**Changing Nate itself is a different job.** The [Nate skill](skills/nate/SKILL.md) helps an engineer build a business specialist today. A separate [portable `build-nate` skill and Build Mode handoff to Etti or another coding agent](docs/product/roadmap.md#customising-nate) are planned for modifying Nate, not required to use it.

**Release planning:** [Private 0.1.0 readiness](docs/product/0.1.0-release-readiness.md) describes the proposed first developer package. It is not an available release. `nate release` versions a business project, not the Nate CLI.

## Try it

You need Node 24 or later. Docker is needed only for `nate deploy --up`.

```bash
npm install && npm run build
node test/support/harbour-api.ts 4010 &          # a made-up shop system
alias nate="node $PWD/dist/cli/main.js"
SPEC=$PWD/examples/harbour/shop.openapi.json

nate new /tmp/harbour --business "Harbour Bakery" --timezone Australia/Sydney --model mock:mock
cd /tmp/harbour
nate connect shop --spec "$SPEC" --auth bearer:SHOP_TOKEN --scope siteId
nate add stock_checker --name "Stock checker" --purpose "Tell shop managers what was counted" --action shop.list_counts
nate person maria --name Maria
nate allow maria shop.list_counts --scope north
echo "SHOP_TOKEN=harbour-demo-token" > .env
nate check
nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"north"}'
nate ask stock_checker --as maria 'call:shop_list_counts {"siteId":"harbour"}'   # refused
```

The `mock` model only follows `call:` messages. For real answers use `--model anthropic:<model>` or `openai-compatible:<model>` and put the key in `.env`.

If you use a coding agent, point it at [the skill](skills/nate/SKILL.md) and tell it about the business. How it works: [design](docs/architecture/2026-12-30-fde-first-build.md).

**Next milestone:** [Deterministic reporting and evidence — review and development handoff](docs/product/next-development.md). Start with the read-only example; the later milestones are separate.

**For peer reviewers:** [Review brief and reading order](PEER_REVIEW.md) · [Context](docs/product/review-context.md) · [Proposed validation plan](docs/product/validation-plan.md) · [Research index](docs/research/README.md)

## Start here

**Review drafts:** [Product requirements](docs/product/product-requirements.md) · [Domain model](docs/product/domain-model.md) · [Six reference scenarios](docs/product/reference-scenarios.md)

- [Vision](docs/product/vision.md) · [Positioning](docs/product/positioning.md) · [Who it serves](docs/product/personas.md)
- [Principles](docs/product/principles.md) · [Editions](docs/product/editions.md) · [Roadmap](docs/product/roadmap.md)
- [Agents](docs/concepts/agents.md) · [Runtimes](docs/concepts/runtimes.md) · [Users and teams](docs/concepts/users-and-teams.md)
- [Dynamic context](docs/concepts/dynamic-context.md) · [Permissions](docs/concepts/permissions.md) · [Integrations](docs/concepts/integrations.md) · [Channels](docs/concepts/channels.md) · [Evaluations](docs/concepts/evaluations.md)

- [Identity and access: draft product specification and six supporting studies](docs/product/identity-and-access.md)

## Discovery research

### Engineering for existing and legacy systems

1. [Business roles, rules and internal controls](docs/research/2026-12-30-business-controls.md)
2. [Policy engines: mixed roles, bad data and revocation](docs/research/2026-12-30-policy-scenarios.md)
3. [Lightweight ontology and historical identifiers](docs/research/2026-12-30-lightweight-ontology.md)
4. [Agent integration: APIs, files, shared accounts and human handover](docs/research/2026-12-30-agent-integration-methods.md)
5. [Deployment, operations and recovery](docs/research/2026-12-30-deployment-and-legacy-operations.md)

### Building with Nate

- [First build trial: Nate against plain Eve](docs/research/2026-12-30-first-build-trial.md)
- [Building through coding and personal agents](docs/research/2026-12-30-building-agents.md)

### Earlier studies

- [Palantir: how a business object becomes an agent action](docs/research/2026-12-30-palantir-ontology-and-agents.md)

- [Competitive landscape and the case for Nate](docs/research/2026-12-30-competitive-landscape.md)
- [Eve runtime: capabilities and limits](docs/research/2026-12-30-eve-runtime.md)
- [Identity, permissions and teams](docs/research/2026-12-30-identity-and-teams.md)

See [contributing](CONTRIBUTING.md), [security](SECURITY.md) and the [MIT licence](LICENSE).
