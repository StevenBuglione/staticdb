import { createGunzip } from "node:zlib";
import { createReadStream } from "node:fs";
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
    records.push({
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
    });
  }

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
