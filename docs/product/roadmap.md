# Roadmap — proposed outcomes

The agreed order is under [Releases](#releases). The [early trials](../research/2026-12-30-first-build-trial.md) did not establish that an outside person can use Nate. The [reporting experiment](next-development.md) is waiting, not next. A supported command is not a passed scenario.

No release dates are committed. Each stage should demonstrate a user outcome before the next expands scope.

## Building always means building an assistant

**Owner decision, 1 January 2027.** Nate has no build mode, chat or `build-nate` skill of its own. An engineer's coding agent, such as Etti in Build Mode, Claude Code or Codex, uses the [Nate skill](../../skills/nate/SKILL.md) and commands to build and change assistants. Unusual jobs use the [engineer's own tools](../guides/own-tools.md). Nate's own source is changed like any open-source project, following `AGENTS.md` and `CONTRIBUTING.md`. Being allowed to change an assistant gives nobody the right to change Nate, business access or a deployment.

## Releases

**Order agreed by the owner, 1 January 2027.** One order replaces the separate ones in other documents. No dates.

| Version | Outcome |
|---|---|
| 0.1.0 | A numbered private package that installs and works on a clean machine, and a change needs a clear yes from the person who asked. [Readiness](0.1.0-release-readiness.md) |
| 0.1.1 | A person sees what one change will do before confirming it, whatever the system. [Scope](confirmed-changes.md) |
| 0.1.2 | Making a real change goes smoothly: one plain yes, suggested previews, a clue when a reply is lost |
| 0.1.3 | The business's own app gets confirmations as data, lists changes and settles an uncertain one |
| 0.2.0 | Connect more systems without changing Nate: standard sign-in first, then MCP servers |

Reporting rules computed in code wait until real use shows the model needs them. Each version is tested on made-up systems that differ from one another.

## Interfaces

**Recommended 1 January 2027, for the owner to confirm.** Nate has no interface for staff. It sends structured data: answers, rows with their coverage, a change to confirm, and what happened. The business's app, Telegram or another channel draws it, so it looks like the app people already use.

- **Generated screens belong to the app.** An app may let the model arrange tables and charts from a fixed set of its own components, as an action that Nate calls like any other. Nate does not choose or require a format such as A2UI, and its data should map to one easily.
- **A confirmation is never generated.** Its words and values come from the business system or the exact input, in a layout the app controls.
- The example website shows one way to draw it. It is an example, not a product.

## Specialist delivery milestones

1. **Discovery.** Establish a baseline for the time and effort to deliver an agent and review its output. Define expected results and forbidden actions on synthetic examples.
2. **Internal alpha.** An engineer uses a coding agent and the Nate CLI to take a synthetic business from an empty project to a working read-only specialist. Record the time and repeat with a second one. A domain expert changes a read-only reporting rule, compares results and hands off a reviewed revision. The existing application controls identity and recipients. Verify wrong-location denials and recovery on one host.
3. **Private beta.** An owner adds a specialist within existing limits through a personal agent. Demonstrate embedded web and Telegram delivery. Test both preview-before-approval and authorised direct execution with simulated writes, including interrupted operations. A new specialist should not require a fork.
4. **Public OSS readiness (version unassigned).** An independent engineer installs without a Lab account, connects a sample using the SDKs and hands it to a second operator. Demonstrate core TypeScript/Python parity, scheduling, diagnostics, rollback and recovery. Review naming, licensing, security reporting and release materials before publication.
5. **Portability.** Test a second runtime against the same business scenarios. Extend provider and channel coverage based on real demand. Consider a stable release only after independent operation and upgrade evidence.

Enterprise administration is a separate offering, not a public release gate. See [editions](editions.md).
