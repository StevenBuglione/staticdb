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
