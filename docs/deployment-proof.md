# Deployment Proof

StaticDB v0.1.0 is published as a working end-to-end proof under the authenticated GitHub owner `StevenBuglione`.

## Public Repositories

- Framework, SDK, CLI, docs, and demo: https://github.com/StevenBuglione/staticdb
- OpenAlex control manifest and indexes: https://github.com/StevenBuglione/staticdb-openalex-control
- OpenAlex data shard repository: https://github.com/StevenBuglione/staticdb-openalex-data-000001

## Public Demo

- GitHub Pages: https://stevenbuglione.github.io/staticdb/

## CDN Assets

- Manifest: https://cdn.jsdelivr.net/gh/StevenBuglione/staticdb-openalex-control@0.1.0/data/manifest.json
- Search index: https://cdn.jsdelivr.net/gh/StevenBuglione/staticdb-openalex-control@0.1.0/data/indexes/search/token-n-z.json
- Parquet shard: https://cdn.jsdelivr.net/gh/StevenBuglione/staticdb-openalex-data-000001@0.1.0/tables/works/publication_year=2018/part-00000.parquet

## Verified Behavior

- `npm test`: 16 tests pass.
- `npm run typecheck`: passes.
- `npm run build`: passes.
- GitHub Actions CI on `main`: passes.
- GitHub Pages deployment: passes.
- jsDelivr returns `200` for manifest, index, and Parquet shard.
- CDN-served Parquet shard starts and ends with `PAR1`.
- SDK remote search against jsDelivr returns the OpenAlex work `https://openalex.org/W2741809807`.
- The same remote Parquet shard can be read back with `parquetjs-lite`.

## FreeDomain Status

GitHub Pages is ready for a custom domain, but FreeDomain itself requires the external DigitalPlat dashboard/account flow. No FreeDomain API token or granted domain is available in this environment, so the domain request cannot be completed automatically here.

Once a `staticdb.*` FreeDomain is granted, point it at GitHub Pages and configure the custom domain on `StevenBuglione/staticdb` or the final organization-owned repo.
