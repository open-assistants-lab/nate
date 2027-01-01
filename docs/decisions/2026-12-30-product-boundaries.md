# 2026-12-30 — Product boundaries

**Direction:** Nate is Open Assistants Lab's specialist team agent platform. It focuses on engineering and administration. Users stay in existing channels; a testing playground serves the engineer, not the entire workforce.

Start with Eve and keep a path to Etti and other runtimes. Aim for a small self-hosted footprint. Prefer reusable integration methods over maintaining a vendor connector catalogue. Accept external identity and team context. Keep permission enforcement available in OSS; organisation-wide administration belongs to Enterprise.

**Who builds with Nate, and how (owner direction, 30 December 2026):** Forward-deployed engineers use Nate to deploy AI solutions for a business quickly. Ideally, a business owner who wants to make the business AI-native benefits too. Both can work through an AI agent they already use:

| Person | Works through, for example | Uses Nate to |
|---|---|---|
| Forward-deployed engineer | Etti, Claude Code, Codex, Pi, OpenCode | Connect systems, define actions and limits, test and deploy |
| Business owner | Ade, Muse, dots, Claude Duet | Describe a job, try the specialist, turn it on and improve it |

These are examples, not supported integrations. Neither Etti nor Ade is required. Nate does not need its own authoring chat, because the conversation happens in the agent the person already uses. This is separate from the runtime that executes a deployed specialist, where Eve remains first.

**Proposed, not agreed:** a coding agent uses the Nate CLI and a published skill; a personal agent uses a remote MCP server with a narrower set of operations; an engineer sets up connections and limits before an owner adds specialists within them. Changes that widen access need a person to confirm them outside the requesting agent. See the [building agents study](../research/2026-12-30-building-agents.md).

**Two kinds of job (owner, 31 December 2026):** people come to Nate for certain information to be extracted, or for a certain change to be made. An alert is information on a schedule; a workflow is information that leads to a change. Describe, set up and judge every job that way. Do not be harsher on the model than the result deserves: give it better context first, and add rules only when real use shows they are needed.

**Business actions first (owner agreed):** A business action describes what someone may accomplish, on which target and how to verify the result. A tool is one way to carry it out. For example, changing a site's price requires the same user and site checks whether performed through an API or an approved browser session. The connection's capabilities are not the caller's permissions.

An engineer can define an action without modelling the whole organisation. Shared business objects, properties and relationships are optional when multiple actions need them. Relationships describe facts; business policies decide what those facts permit. See the [Palantir study](../research/2026-12-30-palantir-ontology-and-agents.md).

**Owner decision, 1 January 2027:** for Nate, [building always means building an assistant](../product/roadmap.md#building-always-means-building-an-assistant). No `build-nate` skill and no build mode inside Nate. This replaces the same day's plan for a skill to modify Nate itself.

**Proposals to validate:** the agent-facing interfaces, the need for a structured editor, SDK coverage, first deployment profiles, evaluation criteria and [release milestones](../product/roadmap.md). No runtime, infrastructure, customer migration or public release is approved by this record.
