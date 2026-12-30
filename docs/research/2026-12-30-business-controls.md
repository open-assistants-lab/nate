# 1. Business roles, rules and internal controls

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Identify the smallest set of controls that can express workplace authority without reproducing an ERP.

## Scope and method

Compared vendor documentation and SAP's published ABAP examples via Firecrawl. Applied the distinctions to synthetic cases from [business access](2026-12-30-business-access.md). No customer system, ERP installation or permission test.

## Evidence

| Source | What the system distinguishes | Question for an engineer |
|---|---|---|
| [SAP ABAP authorisation checks](https://raw.githubusercontent.com/SAP-samples/abap-cheat-sheets/main/25_Authorization_Checks.md) | An authorisation object has fields and permitted values, including activity. | Are the operation and site authorised together? |
| [Dynamics 365 Finance](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/sysadmin/security-architecture) and [segregation of duties](https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/sysadmin/tasks/set-up-segregation-duties) | Permissions form privileges and duties, assigned through roles. Conflicting duties can be identified. | Can the same person both initiate and check a transaction? |
| [Oracle Applications Cloud](https://docs.oracle.com/en/cloud/saas/applications-common/25d/faser/role-types.html) | Job, abstract and duty roles represent different groupings of responsibilities. | Can a reusable duty be separated from a job title? |
| [Odoo 19 security](https://www.odoo.com/documentation/19.0/developer/reference/backend/security.html) | After access rights grant an operation, no applicable record rule means allow. Global rules intersect; group rules can expand access. | Would a missing mapping accidentally grant every record? |
| [ERPNext user permissions](https://docs.frappe.io/erpnext/user-permissions) | Linked documents, such as a territory on a sales order, can restrict access. | Is the actual target linked to an authorised territory? |
| [Odoo Studio approvals](https://www.odoo.com/documentation/19.0/applications/studio/approval_rules.html) | Ordered steps, exclusive approval and delegation are distinct. Delegation can cover all records and lack an end date. | Does an acting reviewer have the right scope, expiry and independence? |
| [Camunda DMN](https://docs.camunda.io/docs/components/modeler/dmn/decision-table-hit-policy/) | UNIQUE rejects overlapping matches; FIRST selects by rule order. | What happens when two approval thresholds match, or none do? |

## Limits

The SAP example is not a full PFCG configuration review. The Oracle source covers common roles, not every product's data grants. A workflow configuration does not prove enforcement across alternative APIs. None of these products determines another business's financial limits.

## Conclusions

1. **Keep a grant together.** Model who, acting for which organisation, may do what to which resources, with which conditions and for how long. Roles group grants; a position or reporting relationship alone grants nothing. An editor at site A who can read B cannot edit B. Do not combine the verb from one grant with the site from another (SAP, ERPNext, Odoo).
2. **Separate permission from review.** A denied caller cannot buy access with an approval. For an authorised draft, an optional rule may require a different eligible person to release it. Compare verified people, not login strings or technical accounts. Restrict delegated approval to a subset of current authority, record both people, expire it and recheck at execution. Escalation changes who is asked, never auto-approves (Dynamics, Odoo Studio).
3. **Make boundary cases visible.** Synthetic example: up to and including AUD 1,000.00 requires one independent reviewer; above that, two distinct eligible reviewers. Test 1,000.00 and 1,000.01, missing currency, changed beneficiary, duplicate reviewer and expired delegate. Reject ambiguous or unmatched decisions rather than silently applying a lower tier. The owner supplies the rules, not Nate (DMN).
4. **Legacy implications.** With only a shared login, record the human and external account separately. If operators can use that same account outside Nate, claim only Nate-path enforcement. If separation across the whole business is mandatory and the provider cannot identify who already approved, do not certify independence: route to the authoritative manual process. Conversely, an owner-only deployment need not invent a second operator unless the policy requires one.

## Open decisions

**Owner:** Which of scoped grants, independent approval and temporary delegation must be configurable in the first release? Recommend scoped grants first; preserve any existing mandatory approval as a release constraint.

## Status of this document

Research, not approval of default roles, financial thresholds or implementation. Next: [policy engine comparison](2026-12-30-policy-scenarios.md).
