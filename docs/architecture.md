# StaticDB Architecture

StaticDB treats GitHub repositories as immutable object stores and jsDelivr as the global read edge. A dataset is compiled into small files, sidecar indexes, and manifests that let a browser SDK plan queries before touching data shards.

## Repository Layout

- `staticdb`: framework, SDK, CLI, docs, and demo.
- `staticdb-openalex-control`: root manifests, search/facet manifests, release channels.
- `staticdb-openalex-data-000001...N`: generated data shard repositories.

GitHub Pages hosts the documentation and product demo. Data is served from jsDelivr using immutable semver tags:

```text
https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-data-000001@1.0.0/tables/works/year=2026/part-00042.parquet
```

## Compiler Phases

1. Inspect the input corpus and normalize table profiles.
2. Sort records deterministically by primary key.
3. Split planned shard units below `maxShardBytes`.
4. Bin-pack shards into numbered data repositories below `maxRepoBytes`.
5. Emit a root manifest with jsDelivr URLs, key ranges, partitions, stats, and index locations.
6. Validate manifest consistency and local shard presence before publish.

The current implementation includes deterministic planning, local build output, manifest generation, SDK query planning, and CLI validation. The Parquet writer is intentionally behind the compiler adapter boundary; this environment does not include DuckDB CLI.

## Search Planning

Search is static and deterministic. The SDK selects token index shards by token range, facet sidecars by requested facet field, and candidate data shards by manifest statistics. The first public OpenAlex product demo should layer real inverted/facet index files on this plan shape.

## Domain

The docs/demo site should request a FreeDomain-backed `staticdb.*` name, preferring an available `.dpdns.org` or `.us.kg` suffix. Use explicit DNS records for GitHub Pages and verify the domain in GitHub.
