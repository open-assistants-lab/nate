# Where Nate could earn its place

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot  
**Scope:** What would make an engineer choose Nate over an existing framework, builder or managed service?

## Scope and method

Compared upstream product guides, public repositories and licence statements. The reference job is to hand a specialist to an operator who can change a rule, test it as two different users and verify a result in an existing channel. No customer interviews, hosted accounts or side-by-side deployments. Public descriptions are not performance measurements. Recheck licences and capabilities against exact releases before adoption.

## Evidence

| Alternative | What the primary source shows | Implication for Nate |
|---|---|---|
| [ZooWork Builder](https://zoowork.ai/products/agent-builder), [starter](https://github.com/SerendipityOneInc/zoowork-platform-quickstarts/tree/97ea90e37e70b8515be31d2500fa651809e0937a/starter), [custom tools](https://zoowork.ai/docs/en/build/tools) | Expert templates, a developer starter that calls a managed agent and application-executed tools. An open client is not the server. | Benchmark time to a working example. Demonstrate that a customer can keep operating Nate without a Lab account. |
| [Agno](https://github.com/agno-agi/agno) and [AgentOS control plane](https://docs.agno.com/features/control-plane) | Python SDK, customer-hosted runtime, API connections, approvals, sessions and traces. | Closest operations comparison here. A dashboard and self-hosting alone are not distinguishing features. |
| [Mastra](https://github.com/mastra-ai/mastra) | TypeScript, Studio, graph workflows and persistent suspend/resume. Its README separates Apache-2.0 core from enterprise directories. | Compare engineer-to-operator handover, not just framework feature counts. Avoid assuming every component shares one licence. |
| [Eve](https://eve.dev/docs/guides/dynamic-capabilities) and [CLI](https://eve.dev/docs/reference/cli) | Caller-dependent skills, models, connections and tools; CLI includes evaluation and traces. | Most important build-versus-buy comparison: if a small Eve project and a checklist are enough, another platform has not earned its overhead. |
| [Dify](https://github.com/langgenius/dify) | Self-hosting, workflows, review, scheduling, knowledge retrieval, APIs, MCP and embedded delivery. | Compare authoring a change and validating permissions against an existing visual builder. Don't compete on the number of editor features. |
| [Flowise](https://github.com/FlowiseAI/Flowise) | Visual agent construction and reusable integration nodes. | Useful reference for inspectability. A general canvas is not necessary to explain one decision. |
| [n8n licence guidance](https://docs.n8n.io/sustainable-use-license/) | Distinguishes internal use and consulting from making the editor available to customers under its Sustainable Use terms. | Treat existing automation as an external integration, not a component to redistribute without a licence review. |
| [OpenClaw](https://github.com/openclaw/openclaw) | A local gateway manages sessions, tools and many existing messaging channels. | Existing channels alone are not a differentiator. Test how an agent changes audience safely. |
| [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence), [ZooEval](https://github.com/SerendipityOneInc/ZooEval) | The former distinguishes thread checkpoints from longer-term storage; the latter compares skill-on and skill-off outcomes. | Reuse runtime recovery; compare business outcomes on paired cases rather than add another engine. |

## Limits

This is a capability comparison, not a completeness ranking. Omissions do not imply missing competitor features. No evidence yet establishes willingness to pay, a lower operating cost or that customers need a second runtime. No licence conclusion covers transitive dependencies or a future hosted offering.

## Conclusions

1. **Proposed first customer:** an FDE who must hand over a specialist without also handing over unrestricted credentials. The user reviews an authorised result in an existing app. The customer administrator can explain what was permitted. This is a hypothesis to test against Eve alone and Agno, not a uniqueness claim.
2. **Own:** structured rule revision, representative policy tests, and a receipt linking requested work to an independently checked outcome. **Reuse:** Eve execution and existing application authorisation. **Integrate:** supported business operations and channels. **Defer:** broad connector catalogue, visual graph programming, model gateway, hosted fleet and a staff messenger.
3. **Comparison exercise:** use identical synthetic inventory data, model, permissions and reporting rule with Eve alone, then Nate on Eve; compare AgentOS separately if practical. Record setup time separately from the second-agent effort. Ask a different operator to revise the threshold, prove the restricted user cannot see another store, and revert the change. Count minutes, engineering interventions, wrong results, unauthorised disclosures, idle memory and cost per verified answer. Any disclosure fails the run. If the operator still needs an engineer or the second deployment saves no work, narrow Nate before adding integrations.
4. **Interview before claiming demand:** ask an independent FDE to walk through their last handover and a business administrator to demonstrate how they revoke access and investigate a bad answer. Ask what they already pay to maintain. Look for repeated work in real examples, not agreement with a feature list.

## Open decisions

Owner: confirm whether operator handover is the initial buying problem. Product research: choose an external comparison participant and define acceptable overhead after measuring the baseline. No outreach authorised.

## Status of this document

Discovery evidence only. No vendor selection, commercial terms or release commitments.
