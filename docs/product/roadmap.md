# Roadmap — proposed outcomes

**31 December 2026 update:** The [early trials](../research/2026-12-30-first-build-trial.md) exercised the coding-agent path but did not establish reporting correctness or human handover. The [next milestone](next-development.md) prioritises deterministic facts, validation and evidence on S1. Follow with explicit effects and verification, then the same report from a file, constrained adapters and independent approval. Do not interpret a supported command as a passed scenario.

No release dates are committed. Each stage should demonstrate a user outcome before the next expands scope.

1. **Discovery.** Establish a baseline for the time and effort to deliver an agent and review its output. Define expected results and forbidden actions on synthetic examples.
2. **Internal alpha.** An engineer uses a coding agent and the Nate CLI to take a synthetic business from an empty project to a working read-only specialist. Record the time and repeat with a second one. A domain expert changes a read-only reporting rule, compares results and hands off a reviewed revision. The existing application controls identity and recipients. Verify wrong-location denials and recovery on one host.
3. **Private beta.** An owner adds a specialist within existing limits through a personal agent. Demonstrate embedded web and Telegram delivery. Test both preview-before-approval and authorised direct execution with simulated writes, including interrupted operations. A new specialist should not require a fork.
4. **Public OSS 0.1 candidate.** An independent engineer installs without a Lab account, connects a sample using the SDKs and hands it to a second operator. Demonstrate core TypeScript/Python parity, scheduling, diagnostics, rollback and recovery. Review naming, licensing, security reporting and release materials before publication.
5. **Portability.** Test a second runtime against the same business scenarios. Extend provider and channel coverage based on real demand. Consider a stable release only after independent operation and upgrade evidence.

Enterprise administration is a separate offering, not a public release gate. See [editions](editions.md).
