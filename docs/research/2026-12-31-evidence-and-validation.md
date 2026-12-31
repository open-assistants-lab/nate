# Evidence and validation: Parallel, Great Expectations and a stock report

**Date:** 2026-12-31 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** How to test claims about incomplete business data without requiring an external research service or Python platform.

## Scope and method

Read primary guides and selected upstream source via Firecrawl. Compared with the synthetic [embedded and file cases](../product/reference-scenarios.md) and a read-only source snapshot of Nate `feat/fde-first` at `fc7806c`. The examples are proposed tests, not results. No integration, research API call or validation suite was run.

## Evidence

1. [Parallel Research Basis](https://docs.parallel.ai/task-api/guides/access-research-basis) describes evidence for output fields, including citations, source excerpts and confidence. A top-level list can also have per-item evidence. Its [Monitor API](https://docs.parallel.ai/monitor-api/monitor-quickstart) separately describes recurring queries with change notifications. Neither establishes that a particular internal dataset is complete.
2. **Contract discrepancy:** the guide says all processors include confidence. The [generated TypeScript FieldBasis interface](https://github.com/parallel-web/parallel-sdk-typescript/blob/main/src/resources/task-run.ts) allows missing or null confidence, says only certain processors provide it, and makes citations optional. Treat missing evidence explicitly until the chosen API version is tested. The [client licence](https://github.com/parallel-web/parallel-sdk-typescript/blob/main/LICENSE) covers the SDK, not the hosted service.
3. [Great Expectations (GX) suites](https://docs.greatexpectations.io/docs/core/define_expectations/organize_expectation_suites/) group checks for a dataset. The Python [row-count check](https://github.com/great-expectations/great_expectations/blob/develop/great_expectations/expectations/core/expect_table_row_count_to_be_between.py) distinguishes strict and inclusive bounds. The [compound uniqueness check](https://github.com/great-expectations/great_expectations/blob/develop/great_expectations/expectations/core/expect_compound_columns_to_be_unique.py) supports multiple columns and missing-value handling. GX Core is [Apache-2.0](https://github.com/great-expectations/great_expectations/blob/develop/LICENSE). Data rules depend on what a row represents: a site-day key works only when there should be one row per site per day.
4. Nate at `fc7806c`: `src/server/run-tests.ts:99–128` checks calls, denials, confirmation and text fragments. `docs/research/2026-12-30-first-build-trial.md:17–39` reports that late and missing counts were not demonstrated on the Nate path. These paths refer to the trial branch, not a claim that the code is on main. A phrase such as “not overdue” contains “overdue”; a substring cannot establish the correct classification.
5. [ZooData's market guide](https://github.com/SerendipityOneInc/ZooData-Skills/blob/main/amazon-market-analysis/references/execution-guide.md) limits conclusions by the available evidence. This is a useful precedent for an explicit rule, not proof that instructions enforce it. [Automation comparisons](2026-12-31-agent-native-automation.md) show why collection can finish with gaps.

## Limits

No paid endpoint or provider accuracy was tested. SDK and documentation snapshots may differ by release. Validation does not establish truth, permissions or complete acquisition. No conclusion about performance, licence compatibility of every dependency or the cost of a Python component.

## Conclusions

1. **Separate permission, input validity and support for each claim.** Select only authorised records and approved fields before producing model context. Validate source identifiers, dates, units and duplicates. Derive facts from explicit rules. Retain source references, as-of time, coverage and rule revision for each material conclusion. Only expose references and summaries permitted for this recipient, including in traces. A source link or confidence rating never repairs a failed prerequisite (1–5).
2. **Use typed expected facts alongside text checks.** Example: synthetic business date D, local cutoff 09:00 inclusive, one final count per site/day. At 10:00 site A submitted zero at 09:15. The operator may see A and B, not C. Evaluate the API and file paths against the same cases:

| Input variation | Required fact | Prohibited inference |
|---|---|---|
| Complete authorised roster A+B and complete submission set | A: submitted, quantity 0, late. B: missing. | B had zero stock; C exists. |
| No expected roster, or page two failed | A: observed zero at 09:15; coverage incomplete. | B missing, total number of missing sites or an all-clear. |
| A duplicated; total rows still two | Duplicate-key exception, not a complete report. | Row count proves both sites reported. |
| A's time equals 09:00; then change cutoff to 09:30 for the original example | On time in both variants. | A rule revision changed scope or quantities. |
| Yesterday's complete export replaces today's | Date the historical result; current status unknown. | No exceptions today. |
| Actual count is null or the identity cannot be mapped | Invalid or unresolved, withhold the affected claim. | Quantity zero or a best-guess site. |

3. **Do not make a model the sole judge of a model.** Compare exact site IDs, statuses, amounts, coverage and forbidden output against fixtures. Verify the delivered text as well as intermediate facts; a correct intermediate result with a contradictory summary still fails. Prefer deterministic rendering of critical numbers. Measure prose usefulness separately (3–5).
4. **Keep the first comparison small.** A few typed checks and evidence references in the existing runtime are a baseline, not a general rules engine. Accept existing business-system or GX results where available after checking origin, scope and freshness. Use external web research only for explicitly permitted tasks; a private report does not need to leave the customer's environment (1–4).

## Open decisions

**Owner:** Should a report with incomplete coverage be withheld entirely or delivered with only supported facts? Recommend the latter for routine information, but hold any action whose eligibility depends on complete coverage. Compare the paired cases before choosing a validation dependency.

## Status of this document

Research only. No product behaviour, third-party integration or additional infrastructure has been approved.
