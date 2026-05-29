import type {
  CompilePlan,
  DatasetProfile,
  PlannedRepo,
  PlannedShard,
  PlannedTable,
  RecordProfile
} from "./types.js";

export function createCompilePlan(profile: DatasetProfile): CompilePlan {
  validateProfile(profile);

  const repos: PlannedRepo[] = [];
  const shards: PlannedShard[] = [];
  const tables: Record<string, PlannedTable> = {};

  for (const table of profile.tables) {
    const records = [...table.records].sort((a, b) => a.id.localeCompare(b.id));
    const seen = new Set<string>();
    let tableRows = 0;
    let tableBytes = 0;
    let tableShardCount = 0;

    for (const record of records) {
      if (seen.has(record.id)) {
        throw new Error(`Duplicate primary key in ${table.name}: ${record.id}`);
      }
      seen.add(record.id);

      const splitRecords = splitRecord(record, profile.maxShardBytes);
      for (const split of splitRecords) {
        const repo = assignRepo(repos, profile.repoPrefix, split.bytes, profile.maxRepoBytes);
        const shardPath = shardPathFor(table.name, split.partition, shards.length);
        const shard: PlannedShard = {
          table: table.name,
          repo: repo.name,
          path: shardPath,
          rows: split.rows,
          bytes: split.bytes,
          keyRange: { from: split.id, to: split.id },
          partition: split.partition,
          stats: split.stats ?? {},
          sourceRecordIds: [split.id]
        };
        shards.push(shard);
        repo.bytes += split.bytes;
        repo.shardCount += 1;
        tableRows += split.rows;
        tableBytes += split.bytes;
        tableShardCount += 1;
      }
    }

    tables[table.name] = {
      name: table.name,
      primaryKey: table.primaryKey,
      rows: tableRows,
      bytes: tableBytes,
      shardCount: tableShardCount
    };
  }

  return {
    dataset: profile.dataset,
    version: profile.version,
    owner: profile.owner,
    repoPrefix: profile.repoPrefix,
    controlRepo: `${profile.repoPrefix}-control`,
    maxShardBytes: profile.maxShardBytes,
    maxRepoBytes: profile.maxRepoBytes,
    repos,
    tables,
    shards,
    search: profile.search
  };
}

function validateProfile(profile: DatasetProfile): void {
  if (profile.maxShardBytes <= 0) {
    throw new Error("maxShardBytes must be greater than zero");
  }
  if (profile.maxRepoBytes < profile.maxShardBytes) {
    throw new Error("maxRepoBytes must be greater than or equal to maxShardBytes");
  }
  const tableNames = new Set<string>();
  for (const table of profile.tables) {
    if (tableNames.has(table.name)) {
      throw new Error(`Duplicate table name: ${table.name}`);
    }
    tableNames.add(table.name);
    for (const record of table.records) {
      if (record.bytes <= 0) {
        throw new Error(`Record bytes must be greater than zero: ${table.name}/${record.id}`);
      }
      if (record.rows < 0) {
        throw new Error(`Record rows cannot be negative: ${table.name}/${record.id}`);
      }
    }
  }
  if (profile.search && !tableNames.has(profile.search.table)) {
    throw new Error(`Search table does not exist: ${profile.search.table}`);
  }
}

function splitRecord(record: RecordProfile, maxShardBytes: number): RecordProfile[] {
  if (record.bytes <= maxShardBytes) {
    return [record];
  }

  const parts = Math.ceil(record.bytes / maxShardBytes);
  const split: RecordProfile[] = [];
  let remainingBytes = record.bytes;
  let remainingRows = record.rows;

  for (let part = 0; part < parts; part += 1) {
    const bytes = Math.min(maxShardBytes, remainingBytes);
    const rows = part === parts - 1 ? remainingRows : Math.floor(record.rows / parts);
    remainingBytes -= bytes;
    remainingRows -= rows;
    split.push({
      ...record,
      id: `${record.id}#${String(part).padStart(4, "0")}`,
      bytes,
      rows
    });
  }

  return split;
}

function assignRepo(
  repos: PlannedRepo[],
  repoPrefix: string,
  bytes: number,
  maxRepoBytes: number
): PlannedRepo {
  const current = repos.at(-1);
  if (current && current.bytes + bytes <= maxRepoBytes) {
    return current;
  }

  const repo: PlannedRepo = {
    name: `${repoPrefix}-data-${String(repos.length + 1).padStart(6, "0")}`,
    bytes: 0,
    shardCount: 0
  };
  repos.push(repo);
  return repo;
}

function shardPathFor(
  table: string,
  partition: Record<string, string | number | boolean>,
  index: number
): string {
  const partitionPath = Object.entries(partition)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${safePath(key)}=${safePath(String(value))}`)
    .join("/");
  const base = partitionPath.length > 0 ? `${partitionPath}/` : "";
  return `tables/${safePath(table)}/${base}part-${String(index).padStart(5, "0")}.parquet`;
}

function safePath(value: string): string {
  return encodeURIComponent(value).replaceAll("%2F", "-");
}
