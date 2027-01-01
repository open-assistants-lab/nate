# GoRules v2 and Nate: personal reminders versus business decisions

**Date:** 2027-01-01 UTC · **Author:** Open Assistants Lab research assistant · **Status:** research snapshot · **Scope:** cross-product comparison, not an implementation plan.

## Scope and method

Firecrawl search and direct scrapes of the vendor's release notes, manuals and engine README. Compared with [Noodle's scheduling approach](2027-01-01-noodle.md) and its Go mode gate. No installs or execution. Distinguish design from shipped capability.

## Evidence

1. The [5 August 2026 release notes](https://docs.gorules.io/changelog) introduce document-style Policies, typed models, backward chaining, dictionaries, static analysis, natural language and updated graph editing. The [Git-like project version](https://docs.gorules.io/brms/setup/project-versions) and [ZEN Engine 2.0](https://github.com/gorules/zen#whats-new-in-20) are separately versioned. The MIT Rust engine has Node bindings; [architecture](https://docs.gorules.io/developers/overview/architecture) separates rule management from embedded or REST evaluation. The REST Agent is not a personal assistant.
2. [Policy blocks](https://docs.gorules.io/learn/authoring/policies) compute typed properties; explanatory text does not execute. Duplicate writers and circular dependencies are rejected. [Natural language](https://docs.gorules.io/learn/authoring/natural-language) renders the same expression using typed phrases and dictionary labels. Values can be edited directly. Free-form rewriting uses AI to propose an expression for inspection.
3. [Simulator traces](https://docs.gorules.io/learn/authoring/testing) explain a run. [Saved test cases](https://docs.gorules.io/brms/build/testing) use subset matching, not full-output equality. [Preflight](https://docs.gorules.io/brms/review/review) distinguishes passed, failed, absent and unrun tests. [Remote MCP](https://docs.gorules.io/developers/mcp) uses a private working copy; committing from main opens a branch and merge request. [Review requests](https://docs.gorules.io/brms/review/requests) allow different approval settings for changes and deployments. These are governance over definitions, not individual transactions.
4. Noodle's [skills](https://github.com/poteto/noodle/blob/82d2921c52370f23f29086de81ccfb600939c037/docs/concepts/skills.md) describe when work would be useful in prose. The [brief](https://github.com/poteto/noodle/blob/82d2921c52370f23f29086de81ccfb600939c037/mise/types.go) supplies recent context. Its [supervised mode](https://github.com/poteto/noodle/blob/82d2921c52370f23f29086de81ccfb600939c037/internal/mode/gate.go) allows dispatch but gates auto-merge. For a business transaction, review must precede any effect that requires approval.

## Limits

No performance, packaging, AI accuracy or licensing assessment of the whole platform. Do not infer from the engine licence that all authoring and governance features are included. A traced decision cannot establish complete inputs or authorise an external effect.

## Conclusions

- Personal assistants (2, 4): use scoped context, pending commitments and prior notifications to decide whether to interrupt. Render personal routines with precise editable dates, exceptions and recipients. A deterministic timer protects deadlines.
- Nate (1–3): expose reviewed business parameters with a single executable definition and an owner-readable preview. Test the boundary, unknown evidence and forbidden outputs. A matching subset cannot exclude an extra confidential field. Preserve the business system's authority. Avoid a second copy of its pricing or approval logic.
- Example (2–4): moving my reminder to 09:30 is personal. Moving the official submission deadline from 09:00 to 09:30 changes how a 09:15 submission is classified. A personal assistant may propose that change, but it requires separate business authority, preview, tests and release. Neither implies permission to contact others.

## Open decisions

Would a single editable cutoff and before/after examples suffice? Prefer this until real interdependent decisions justify comparing an embedded engine with ordinary validated code. No new scheduler or rules platform recommended now.

## Status of this document

Research only. No product decision, integration, dependency or release authorised.
