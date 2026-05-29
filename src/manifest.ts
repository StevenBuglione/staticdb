import type {
  CompilePlan,
  ManifestFacetIndexShard,
  ManifestRangeIndexShard,
  StaticDbManifest
} from "./types.js";

export function buildManifest(plan: CompilePlan): StaticDbManifest {
  const controlBase = jsDelivrBase(plan.owner, plan.controlRepo, plan.version, "data/");

  const tables = Object.fromEntries(
    Object.values(plan.tables).map((table) => [
      table.name,
      {
        ...table,
        shards: plan.shards
          .filter((shard) => shard.table === table.name)
          .map((shard) => ({
            table: shard.table,
            repo: shard.repo,
            path: shard.path,
            url: jsDelivrFile(plan.owner, shard.repo, plan.version, shard.path),
            rows: shard.rows,
            bytes: shard.bytes,
            keyRange: shard.keyRange,
            partition: shard.partition,
            stats: shard.stats
          }))
      }
    ])
  );

  return {
    schemaVersion: 1,
    dataset: plan.dataset,
    version: plan.version,
    owner: plan.owner,
    controlRepo: plan.controlRepo,
    baseUrl: controlBase,
    tables,
    search: plan.search
      ? {
          table: plan.search.table,
          fields: plan.search.fields,
          tokenShards: plan.search.tokenShards.map(
            (shard): ManifestRangeIndexShard => ({
              ...shard,
              url: new URL(shard.path, controlBase).toString()
            })
          ),
          facetShards: plan.search.facetShards.map(
            (shard): ManifestFacetIndexShard => ({
              ...shard,
              url: new URL(shard.path, controlBase).toString()
            })
          )
        }
      : undefined
  };
}

export function jsDelivrBase(
  owner: string,
  repo: string,
  version: string,
  path = ""
): string {
  return `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${version}/${path}`;
}

export function jsDelivrFile(
  owner: string,
  repo: string,
  version: string,
  path: string
): string {
  return jsDelivrBase(owner, repo, version, path);
}
