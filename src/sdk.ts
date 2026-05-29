import type {
  GetQueryPlan,
  ManifestShard,
  Primitive,
  SearchOptions,
  SearchQueryPlan,
  SearchResponse,
  SearchResult,
  StaticDbManifest
} from "./types.js";

export async function openStaticDb(manifest: StaticDbManifest | string): Promise<StaticDb> {
  if (typeof manifest === "string") {
    const response = await fetch(manifest);
    if (!response.ok) {
      throw new Error(`Failed to fetch manifest: ${response.status}`);
    }
    return new StaticDb(await response.json() as StaticDbManifest);
  }
  return new StaticDb(manifest);
}

export class StaticDb {
  constructor(private readonly manifest: StaticDbManifest) {
    if (manifest.schemaVersion !== 1) {
      throw new Error(`Unsupported manifest schemaVersion: ${manifest.schemaVersion}`);
    }
  }

  listTables(): string[] {
    return Object.keys(this.manifest.tables);
  }

  planSearch(query: string, options: SearchOptions = {}): SearchQueryPlan {
    if (!this.manifest.search) {
      throw new Error("Manifest does not define a search index");
    }

    const token = firstSearchToken(query);
    const tokenShardUrls = this.manifest.search.tokenShards
      .filter((shard) => token >= shard.from && token <= shard.to)
      .map((shard) => shard.url);

    const requestedFacets = new Set(options.facets ?? []);
    const facetShardUrls = this.manifest.search.facetShards
      .filter((shard) => requestedFacets.has(shard.field))
      .map((shard) => shard.url);

    const table = this.manifest.tables[this.manifest.search.table];
    if (!table) {
      throw new Error(`Search table is missing: ${this.manifest.search.table}`);
    }

    const candidateDataShards = table.shards.filter((shard) =>
      shardMatchesFilters(shard, options.filters ?? {})
    );

    return {
      query,
      tokenShardUrls,
      facetShardUrls,
      candidateDataShards,
      estimatedBytes: candidateDataShards.reduce((sum, shard) => sum + shard.bytes, 0),
      limit: options.limit ?? 10
    };
  }

  async search(
    query: string,
    options: SearchOptions = {},
    fetchJson: (url: string) => Promise<unknown> = defaultFetchJson
  ): Promise<SearchResponse> {
    const plan = this.planSearch(query, options);
    const tokenIndexes = await Promise.all(
      plan.tokenShardUrls.map((url) => fetchJson(url) as Promise<TokenIndex>)
    );
    const facetIndexes = await Promise.all(
      plan.facetShardUrls.map((url) => fetchJson(url) as Promise<FacetIndex>)
    );
    const queryTokens = tokenize(query);
    const scores = new Map<string, SearchResult>();

    for (const index of tokenIndexes) {
      for (const token of queryTokens) {
        for (const posting of index.postings[token] ?? []) {
          const current = scores.get(posting.id) ?? {
            id: posting.id,
            shardPath: posting.shardPath,
            score: 0
          };
          current.score += 1;
          scores.set(posting.id, current);
        }
      }
    }

    const facets = Object.fromEntries(
      facetIndexes.map((index) => [index.field, index.values])
    );

    return {
      plan,
      results: [...scores.values()]
        .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
        .slice(0, plan.limit),
      facets
    };
  }

  planGet(tableName: string, key: string): GetQueryPlan {
    const table = this.manifest.tables[tableName];
    if (!table) {
      throw new Error(`Unknown table: ${tableName}`);
    }
    const shard =
      table.shards.find((candidate) => key >= candidate.keyRange.from && key <= candidate.keyRange.to) ??
      table.shards[stableHash(key) % table.shards.length];
    if (!shard) {
      throw new Error(`Table has no shards: ${tableName}`);
    }
    return { table: tableName, key, shard };
  }
}

interface TokenIndex {
  postings: Record<string, Array<{ id: string; shardPath: string }>>;
}

interface FacetIndex {
  field: string;
  values: Record<string, unknown>;
}

function firstSearchToken(query: string): string {
  return query.trim().toLowerCase().match(/[a-z0-9]+/)?.[0]?.[0] ?? "a";
}

function tokenize(query: string): string[] {
  return query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch index: ${response.status} ${url}`);
  }
  return response.json();
}

function shardMatchesFilters(
  shard: ManifestShard,
  filters: Record<string, { gte?: Primitive; gt?: Primitive; lte?: Primitive; lt?: Primitive; in?: Primitive[] }>
): boolean {
  return Object.entries(filters).every(([field, filter]) => {
    const stats = shard.stats[field];
    if (!stats) {
      return true;
    }
    const min = stats.min;
    const max = stats.max;
    if (typeof min !== "number" || typeof max !== "number") {
      return true;
    }
    if (typeof filter.gte === "number" && max < filter.gte) return false;
    if (typeof filter.gt === "number" && max <= filter.gt) return false;
    if (typeof filter.lte === "number" && min > filter.lte) return false;
    if (typeof filter.lt === "number" && min >= filter.lt) return false;
    if (
      filter.in &&
      !filter.in.some(
        (value) => typeof value === "number" && value >= min && value <= max
      )
    ) {
      return false;
    }
    return true;
  });
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
