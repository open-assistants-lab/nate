# Product principles

- Keep [product customisation](roadmap.md#customising-nate) portable. Prefer Etti, but never require it. Hand engineering to a coding agent rather than building one into Nate. A request to change the software is not authority to activate it.

- Start small. Measure idle memory, startup time, recovery and cost per verified outcome before adding infrastructure.
- Keep self-hosting viable without a managed Nate account. Allow the business to choose its infrastructure, channels, integrations and identity source.
- Start with Eve. Keep the agent's business rules and tests independent of runtime internals. Expose capability gaps instead of quietly changing behaviour.
- Target the breadth of the [Open Assistants model catalogue](https://openassistants.org/models/) over time. Distinguish listed, connected, verified for a task and permitted by the customer.
- Treat prompts as guidance, not authority. Enforce access at the operation and verify that recipients may receive the result.
- Work through the agents people already use. Give a coding agent and a personal agent the same underlying definitions, with operations suited to each user. The building agent never gains more authority than the person using it and cannot approve its own request for wider access.
- Show evidence. A finished run, an approved request and a verified business change are three different claims.
