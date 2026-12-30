# Building with Nate through coding and personal agents

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** How could an engineer or business owner drive Nate from an agent they already use?

## Scope and method

Followed the [owner's direction](../decisions/2026-12-30-product-boundaries.md). Searched and read selected public pages for Claude Duet, dots and Muse through Firecrawl. No accounts, connections or tests. Coding agents and Ade were not researched here. Product capabilities change; recheck before building.

## Evidence

| Product | What the source says | Strength |
|---|---|---|
| Claude Duet | [Anthropic](https://claude.com/resources/articles/claude-duet) describes connectors and plugins, and checks before important actions with exceptions such as scheduled tasks. [Busabase](https://busabase.com/connect-agents/claude-duet) documents adding a remote MCP server in Claude, then checking that Duet can see it. | Vendor for connectors; third party for custom MCP. |
| dots | [OpenAI](https://openai.com/index/introducing-dots/) describes plugins, a cloud computer and rules that allow, require approval for or block actions. [CData](https://www.cdata.com/blog/best-mcp-servers-chatgpt-meta-muse) says dots use plugins installed on the account, including MCP servers. | Vendor for plugins and rules; third party for MCP. |
| Muse | [Meta](https://about.fb.com/newsroom/2026/09/introducing-muse-personal-ai-agent/) describes approval before some actions and a separate agent that gates internet access. [CData](https://www.cdata.com/blog/best-mcp-servers-chatgpt-meta-muse) says users can add custom MCP connectors. | Vendor for approvals; third party for MCP. |

## Limits

No evidence that any of these products can complete a Nate workflow. CData sells a connection product. Plan, region, administrator and authentication limits were not checked.

## Conclusions

These are proposals.

1. **Two interfaces, one definition.** Give coding agents a CLI with machine-readable output and a skill that teaches the workflow. Give personal agents a remote MCP server with a few business-level operations: describe, try, turn on, pause and review.
2. **Reachability matters.** An agent running in a vendor's cloud needs a reachable endpoint. A private self-hosted installation may need a secured public address or a relay. This could be the hardest part for an owner without an engineer.
3. **Do not rely on the building agent's approval.** Its rules differ by product and Nate cannot verify them. Nate should confirm wider access, new connections and production deployment with the person directly.
4. **Limit what the building agent sees.** Its vendor may process whatever Nate returns. Prefer synthetic examples and summaries; never return credentials. The business decides whether real records may be included.
5. **Test one of each first.** Try one coding agent and one personal agent on S6 before claiming broad support.

## Open decisions

Owner: can a business owner start without an FDE, or does an FDE set up the foundations first? Recommend the latter for the first version. Which coding agent and personal agent should be tested first?

## Status of this document

Discovery only. No integration, public endpoint or account connection is authorised.
