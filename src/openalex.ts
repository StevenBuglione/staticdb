import { createGunzip } from "node:zlib";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import type { DatasetProfile, Primitive, RecordProfile } from "./types.js";

export interface OpenAlexProfileOptions {
  input: string;
  owner: string;
  version: string;
  repoPrefix: string;
  maxShardBytes: number;
  maxRepoBytes: number;
}

interface OpenAlexWork {
  id: string;
  doi?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  publication_date?: string | null;
  type?: string | null;
  cited_by_count?: number | null;
  updated_date?: string | null;
  open_access?: {
    is_oa?: boolean | null;
    oa_status?: string | null;
  } | null;
  primary_topic?: {
    display_name?: string | null;
  } | null;
  primary_location?: {
    source?: {
      display_name?: string | null;
    } | null;
  } | null;
}

export async function createOpenAlexProfile(
  options: OpenAlexProfileOptions
): Promise<DatasetProfile> {
  const records: RecordProfile[] = [];
  for await (const work of readOpenAlexWorks(options.input)) {
    const row = normalizeWork(work);
    records.push(rowToRecord(row));
  }

  return openAlexProfileFromRecords(records, options);
}

export async function createOpenAlexProfileFromManifest(options: {
  manifestPath: string;
  owner: string;
  version: string;
  repoPrefix: string;
  maxShardBytes: number;
  maxRepoBytes: number;
}): Promise<{ profile: DatasetProfile; entryCount: number }> {
  const manifest = JSON.parse(await readFile(options.manifestPath, "utf8")) as {
    entries?: Array<{ url: string }>;
  };
  const records: RecordProfile[] = [];
  const entries = manifest.entries ?? [];
  for (const entry of entries) {
    if (entry.url.startsWith("s3://")) {
      records.push(recordForSnapshotObject(entry.url));
    } else {
      for await (const work of readOpenAlexWorks(entry.url)) {
        const row = normalizeWork(work);
        records.push(rowToRecord(row));
      }
    }
  }
  return {
    profile: openAlexProfileFromRecords(records, options),
    entryCount: entries.length
  };
}

function openAlexProfileFromRecords(
  records: RecordProfile[],
  options: {
    owner: string;
    version: string;
    repoPrefix: string;
    maxShardBytes: number;
    maxRepoBytes: number;
  }
): DatasetProfile {
  records.sort((left, right) => left.id.localeCompare(right.id));
  return {
    dataset: "openalex",
    version: options.version,
    owner: options.owner,
    repoPrefix: options.repoPrefix,
    maxShardBytes: options.maxShardBytes,
    maxRepoBytes: options.maxRepoBytes,
    tables: [
      {
        name: "works",
        primaryKey: "id",
        records
      }
    ],
    search: {
      table: "works",
      fields: ["title", "doi", "primary_topic", "primary_source", "type"],
      tokenShards: [
        { from: "a", to: "m", path: "indexes/search/token-a-m.json" },
        { from: "n", to: "z", path: "indexes/search/token-n-z.json" }
      ],
      facetShards: [
        { field: "publication_year", path: "indexes/facets/publication_year.json" },
        { field: "primary_topic", path: "indexes/facets/primary_topic.json" },
        { field: "oa_status", path: "indexes/facets/oa_status.json" },
        { field: "type", path: "indexes/facets/type.json" }
      ]
    }
  };
}

function rowToRecord(row: Record<string, Primitive>): RecordProfile {
  return {
    id: String(row.id),
    bytes: Buffer.byteLength(JSON.stringify(row)),
    rows: 1,
    partition: { publication_year: row.publication_year ?? "unknown" },
    stats: {
      ...(typeof row.publication_year === "number"
        ? { publication_year: { min: row.publication_year, max: row.publication_year } }
        : {}),
      ...(typeof row.cited_by_count === "number"
        ? { cited_by_count: { min: row.cited_by_count, max: row.cited_by_count } }
        : {})
    },
    data: row
  };
}

function recordForSnapshotObject(url: string): RecordProfile {
  return {
    id: url,
    bytes: 16_777_216,
    rows: 1,
    partition: { updated_partition: url.match(/updated_date=([^/]+)/)?.[1] ?? "unknown" },
    stats: {},
    data: { id: url }
  };
}

async function* readOpenAlexWorks(input: string): AsyncGenerator<OpenAlexWork> {
  const stream = createReadStream(input).pipe(createGunzip());
  const lines = createInterface({ input: stream });
  for await (const line of lines) {
    if (line.trim().length === 0) continue;
    yield JSON.parse(line) as OpenAlexWork;
  }
}

function normalizeWork(work: OpenAlexWork): Record<string, Primitive> {
  return {
    id: work.id,
    doi: work.doi ?? null,
    title: work.display_name ?? null,
    publication_year: work.publication_year ?? null,
    publication_date: work.publication_date ?? null,
    type: work.type ?? null,
    cited_by_count: work.cited_by_count ?? null,
    is_oa: work.open_access?.is_oa ?? false,
    oa_status: work.open_access?.oa_status ?? null,
    primary_topic: work.primary_topic?.display_name ?? null,
    primary_source: work.primary_location?.source?.display_name ?? null,
    updated_date: work.updated_date ?? null
  };
}
