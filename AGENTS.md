# Nate — contributor instructions

This is an early build. Read [the design](docs/architecture/2026-12-30-fde-first-build.md), [the direction](docs/decisions/2026-12-30-product-boundaries.md) and [roadmap](docs/product/roadmap.md) before proposing changes. Product direction is not implementation approval. Mark proposals and distinguish targets from shipped features.

- Keep product requirements in `docs/product/`, definitions in `docs/concepts/`, dated decisions in `docs/decisions/`. Use `docs/research/` for public evidence, `docs/architecture/` for approved technical designs and `docs/work/` for agreed work. Do not create empty scaffolding.
- Treat the full history as potentially public. Synthetic examples only. Never commit customer names, transcripts, credentials, private endpoints, live configurations, internal strategy or commercial terms. Keep credentials, databases and build artifacts outside synced source folders.
- Do not call live systems, change agents, deploy, publish, add dependencies or initiate migrations without explicit approval. Do not assume that an integration inherits the operator's privileges.
- Keep the core usable without a hosted account or another Lab product. Enterprise administration is not part of this repository.
- Code: `npm run check` runs types, unit tests and end-to-end tests. Write the failing test first. `src/runtime` is the safety boundary and is copied into every generated app: it imports only node builtins, `yaml` and `ajv`. A change there needs an independent review.
- For docs, verify relative links and `git diff --check` (also `--cached` when staged).  Report what you checked and what remains unverified.
