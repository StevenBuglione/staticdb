# OpenAlex Proof Plan

The flagship proof is full OpenAlex works search and facets over GitHub/jsDelivr-hosted shards.

## v1 Query Surface

- `search(query, { filters, facets, limit })`
- `planSearch(query, options)` for explainability.
- `getWork(id)` and `getByDoi(doi)` as deterministic lookup extensions.

## Required Index Families

- Token shards over title, abstract metadata where available, authors, sources, topics, and DOI.
- Facet shards for publication year, primary topic, source, work type, and open-access status.
- Data shards partitioned by high-cardinality OpenAlex identifiers and coarse publication-year stats.

## Success Criteria

- A public GitHub Pages app performs real search/facet planning without a backend.
- The SDK reports which manifests, index shards, and data shards a query will use.
- Every CDN URL is pinned to an immutable tag or commit hash.
- Full-corpus publishing is resumable and rate-limit aware.

## Dry-Run Full-Corpus Compiler

Use `compile-openalex --dry-run-publish` before creating or pushing repositories. The command accepts either a prepared StaticDB profile or an OpenAlex Redshift-style snapshot manifest.

Fixture proof:

```bash
node dist/src/cli.js compile-openalex \
  --snapshot-manifest fixtures/openalex-snapshot/data/works/manifest \
  --owner StevenBuglione \
  --version 0.1.0 \
  --dry-run-publish \
  --out publish-plan.json
```

Full snapshot shape:

```bash
aws s3 cp s3://openalex/data/works/manifest ./openalex-works-manifest --no-sign-request
node dist/src/cli.js compile-openalex \
  --snapshot-manifest ./openalex-works-manifest \
  --owner <github-owner> \
  --version <semver> \
  --dry-run-publish \
  --out publish-plan.json
```

The resulting `publish-plan.json` contains:

- input manifest provenance and entry count
- total planned bytes, shard count, data repo count, and repo count
- control/data repo names and GitHub URLs
- every planned file, source path, byte budget, and immutable jsDelivr URL
- publish batches for incremental repo creation and tagging
- side-effect-free steps: `create-repo`, `write-files`, `tag`, and `enable-pages`

This is the decision point before real publishing. Review repo count, byte distribution, and batch size, then publish incrementally from the plan.
