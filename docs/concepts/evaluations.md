# Evaluations

A useful case specifies the caller, audience, synthetic input, expected facts, forbidden actions and evidence required for success. Compare revisions on the same cases and review errors as well as average performance.

| Case | Expected outcome |
|---|---|
| A store submits a count of zero | Report zero, not missing |
| A different store never submits | Flag the absent report, never infer zero |
| A reviewer loses access mid-task | Recheck before releasing the result |
| A private report is requested in a shared room | Withhold it from an unverified audience |
| A write returns no receipt | Report uncertainty, not success; do not blindly repeat it |

Measure review time, false alarms, missed exceptions, cost and resource use. Use deterministic checks for amounts, scope and side effects. A model's assessment of prose is not evidence of a completed transaction.
