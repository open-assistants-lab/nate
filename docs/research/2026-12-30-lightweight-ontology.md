# 3. Lightweight ontology: when two sites are not the same site

**Date:** 2026-12-30 UTC · **Author:** Open Assistants Lab research assistant · **Status:** snapshot

**Scope:** Determine what agents need to share across applications before adopting an ontology engine.

## Scope and method

Compared the [Palantir study](2026-12-30-palantir-ontology-and-agents.md) with public modelling documentation retrieved through Firecrawl. Applied each approach to a synthetic operational site, historical export and accounting dimension. No customer mapping was inspected.

## Evidence

- [Microsoft Fabric IQ ontology (preview)](https://learn.microsoft.com/en-us/fabric/iq/ontology/overview) separates definitions and bindings to supported sources from general data querying. Sharing meaning does not necessarily require another copy of every record.
- [Salesforce ObjectInfo](https://developer.salesforce.com/docs/platform/graphql/guide/query-objectinfo.html) exposes metadata including fields, child relationships and updateability. This can help discover structure, not establish equivalence with another system.
- [Domain-driven design](https://learn.microsoft.com/en-us/azure/architecture/microservices/model/domain-analysis) gives each business context its own vocabulary and boundaries. [dbt semantic models](https://docs.getdbt.com/docs/build/semantic-models) describe entities, join keys and time dimensions for metrics. A calculation needs more than a matching name.
- [Neo4j's property graph](https://neo4j.com/docs/getting-started/appendix/graphdb-concepts/) describes nodes, relationships and properties. A storage choice is distinct from the meaning or authority of a relationship.
- [Azure's adapter pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) translates incompatible legacy semantics at a boundary rather than forcing the new application to adopt them.

## Limits

No product interoperability or query-performance tests. Fabric's preview status matters. Salesforce metadata is not an assessment of its whole semantic platform. These sources do not prove a graph database is required or unnecessary at scale.

## Conclusions

1. **Start at the target of an action.** A site price change needs a stable site and product, the expected prior state and an authoritative write target. A single source can use its own identifiers. Add reusable objects and links only when several actions or systems need them (Palantir, Fabric).
2. **Do not equate identifiers across contexts.** Example: an old register exports site `007`. Until June it meant North; in July it was reassigned to East. Finance posts both to regional category R. A May report needs the May mapping. An East manager must not receive North's May sales. R cannot identify a unique site for a price update. Preserve leading zeros, source, organisation, effective dates, mapping owner and evidence. Unresolved matches go to review, never fuzzy matching for permission or execution (DDD, Salesforce, adapter pattern).
3. **Separate reporting from authority.** For a consumption-to-sales ratio, confirm units, trading day, location coverage and comparable data windows. Missing submissions are not zero. Present coverage or withhold the ratio. An aggregation link can support a report without authorising a write or an unrestricted export (dbt, Palantir).
4. **Model relationships without requiring a graph service.** A reviewed mapping or a live application lookup may suffice. Consider graph infrastructure only when measured multi-hop traversal, maintenance or query needs exceed that approach. A simple owner-operated action should require neither a model editor nor a replicated directory (Neo4j, Fabric).

## Open decisions

**Owner:** Should historical mappings be required only for cross-period operations? Recommend requiring an unambiguous mapping for the relevant time, and declining unsupported historical joins rather than requiring every installation to maintain a history.

## Status of this document

Research only; no schema, graph engine or editor selected. Next: [integration and legacy methods](2026-12-30-agent-integration-methods.md).
