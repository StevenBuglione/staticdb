export type Primitive = string | number | boolean | null;

export type PartitionValue = string | number | boolean;

export interface DatasetProfile {
  dataset: string;
  version: string;
  owner: string;
  repoPrefix: string;
  maxShardBytes: number;
  maxRepoBytes: number;
  tables: readonly TableProfile[];
  search?: SearchProfile;
}

export interface TableProfile {
  name: string;
  primaryKey: string;
  records: readonly RecordProfile[];
}

export interface RecordProfile {
  id: string;
  bytes: number;
  rows: number;
  partition: Record<string, PartitionValue>;
  stats?: Record<string, Record<string, Primitive>>;
  data?: Record<string, Primitive>;
}

export interface SearchProfile {
  table: string;
  fields: readonly string[];
  tokenShards: readonly RangeIndexShard[];
  facetShards: readonly FacetIndexShard[];
}

export interface RangeIndexShard {
  from: string;
  to: string;
  path: string;
}

export interface FacetIndexShard {
  field: string;
  path: string;
}

export interface CompilePlan {
  dataset: string;
  version: string;
  owner: string;
  repoPrefix: string;
  controlRepo: string;
  maxShardBytes: number;
  maxRepoBytes: number;
  repos: PlannedRepo[];
  tables: Record<string, PlannedTable>;
  shards: PlannedShard[];
  search?: SearchProfile;
}

export interface PlannedRepo {
  name: string;
  bytes: number;
  shardCount: number;
}

export interface PlannedTable {
  name: string;
  primaryKey: string;
  rows: number;
  bytes: number;
  shardCount: number;
}

export interface PlannedShard {
  table: string;
  repo: string;
  path: string;
  rows: number;
  bytes: number;
  keyRange: {
    from: string;
    to: string;
  };
  partition: Record<string, PartitionValue>;
  stats: Record<string, Record<string, Primitive>>;
  sourceRecordIds: string[];
}

export interface StaticDbManifest {
  schemaVersion: 1;
  dataset: string;
  version: string;
  owner: string;
  controlRepo: string;
  baseUrl: string;
  tables: Record<string, ManifestTable>;
  search?: ManifestSearch;
}

export interface ManifestTable {
  name: string;
  primaryKey: string;
  rows: number;
  bytes: number;
  shards: ManifestShard[];
}

export interface ManifestShard {
  table: string;
  repo: string;
  path: string;
  url: string;
  rows: number;
  bytes: number;
  keyRange: {
    from: string;
    to: string;
  };
  partition: Record<string, PartitionValue>;
  stats: Record<string, Record<string, Primitive>>;
}

export interface ManifestSearch {
  table: string;
  fields: readonly string[];
  tokenShards: ManifestRangeIndexShard[];
  facetShards: ManifestFacetIndexShard[];
}

export interface ManifestRangeIndexShard extends RangeIndexShard {
  url: string;
}

export interface ManifestFacetIndexShard extends FacetIndexShard {
  url: string;
}

export interface SearchOptions {
  filters?: Record<string, { gte?: Primitive; gt?: Primitive; lte?: Primitive; lt?: Primitive; in?: Primitive[] }>;
  facets?: string[];
  limit?: number;
}

export interface SearchQueryPlan {
  query: string;
  tokenShardUrls: string[];
  facetShardUrls: string[];
  candidateDataShards: ManifestShard[];
  estimatedBytes: number;
  limit: number;
}

export interface SearchResult {
  id: string;
  shardPath: string;
  score: number;
}

export interface SearchResponse {
  plan: SearchQueryPlan;
  results: SearchResult[];
  facets: Record<string, unknown>;
}

export interface GetQueryPlan {
  table: string;
  key: string;
  shard: ManifestShard;
}
