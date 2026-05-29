#!/usr/bin/env node
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Command } from "commander";
import { createCompilePlan } from "./compiler.js";
import { buildManifest } from "./manifest.js";
import { createOpenAlexProfile, createOpenAlexProfileFromManifest } from "./openalex.js";
import { writeParquetRows } from "./parquet.js";
import { createDryRunPublishPlan } from "./publish-plan.js";
import type {
  DatasetProfile,
  ManifestShard,
  PublishPlanInput,
  Primitive,
  StaticDbManifest
} from "./types.js";

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command();
  program
    .name("staticdb")
    .description("Compile public datasets into GitHub/jsDelivr static shards")
    .exitOverride();

  program
    .command("plan")
    .argument("<profile>", "dataset profile JSON")
    .requiredOption("--out <path>", "output plan JSON")
    .action(async (profilePath: string, options: { out: string }) => {
      const profile = JSON.parse(await readFile(profilePath, "utf8")) as DatasetProfile;
      const plan = createCompilePlan(profile);
      await writeFile(options.out, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
    });

  program
    .command("ingest-openalex")
    .requiredOption("--input <path>", "gzipped OpenAlex JSONL input")
    .requiredOption("--out <path>", "output StaticDB profile JSON")
    .requiredOption("--owner <owner>", "GitHub owner")
    .option("--version <version>", "dataset version", "0.1.0")
    .option("--repo-prefix <prefix>", "repository prefix", "staticdb-openalex")
    .option("--max-shard-bytes <bytes>", "maximum planned shard bytes", "16777216")
    .option("--max-repo-bytes <bytes>", "maximum planned repo bytes", "157286400")
    .action(
      async (options: {
        input: string;
        out: string;
        owner: string;
        version: string;
        repoPrefix: string;
        maxShardBytes: string;
        maxRepoBytes: string;
      }) => {
        const profile = await createOpenAlexProfile({
          input: options.input,
          owner: options.owner,
          version: options.version,
          repoPrefix: options.repoPrefix,
          maxShardBytes: Number(options.maxShardBytes),
          maxRepoBytes: Number(options.maxRepoBytes)
        });
        await writeFile(options.out, `${JSON.stringify(profile, null, 2)}\n`, "utf8");
      }
    );

  program
    .command("compile-openalex")
    .argument("[profile]", "OpenAlex StaticDB profile JSON")
    .option("--snapshot-manifest <path>", "OpenAlex Redshift-style snapshot manifest")
    .option("--dry-run-publish", "write publish plan without mutating GitHub")
    .requiredOption("--out <path>", "output publish-plan JSON")
    .option("--owner <owner>", "GitHub owner for snapshot manifest mode")
    .option("--version <version>", "dataset version", "0.1.0")
    .option("--repo-prefix <prefix>", "repository prefix", "staticdb-openalex")
    .option("--max-shard-bytes <bytes>", "maximum planned shard bytes", "16777216")
    .option("--max-repo-bytes <bytes>", "maximum planned repo bytes", "157286400")
    .option("--pages-repo <repo>", "GitHub Pages repo", "staticdb")
    .option("--batch-size <count>", "repo publish batch size", "10")
    .action(
      async (
        profilePath: string,
        options: {
          out: string;
          snapshotManifest?: string;
          owner?: string;
          version: string;
          repoPrefix: string;
          maxShardBytes: string;
          maxRepoBytes: string;
          dryRunPublish?: boolean;
          pagesRepo: string;
          batchSize: string;
        }
      ) => {
        if (!options.dryRunPublish) {
          throw new Error("compile-openalex currently requires --dry-run-publish");
        }
        let input: PublishPlanInput = { kind: "profile", source: profilePath };
        let profile: DatasetProfile;
        if (options.snapshotManifest) {
          const result = await createOpenAlexProfileFromManifest({
            manifestPath: options.snapshotManifest,
            owner: options.owner ?? "StevenBuglione",
            version: options.version,
            repoPrefix: options.repoPrefix,
            maxShardBytes: Number(options.maxShardBytes),
            maxRepoBytes: Number(options.maxRepoBytes)
          });
          profile = result.profile;
          input = {
            kind: "snapshot-manifest" as const,
            source: options.snapshotManifest,
            entryCount: result.entryCount
          };
        } else {
          if (!profilePath) {
            throw new Error("compile-openalex requires a profile path or --snapshot-manifest");
          }
          profile = await readProfile(profilePath);
        }
        const plan = createCompilePlan(profile);
        const publishPlan = createDryRunPublishPlan(plan, {
          mode: "dry-run",
          pagesRepo: options.pagesRepo,
          batchSize: Number(options.batchSize),
          input
        });
        await writeFile(options.out, `${JSON.stringify(publishPlan, null, 2)}\n`, "utf8");
      }
    );

  program
    .command("build")
    .argument("<profile>", "dataset profile JSON")
    .requiredOption("--out <dir>", "output data directory")
    .action(async (profilePath: string, options: { out: string }) => {
      const profile = await readProfile(profilePath);
      const plan = createCompilePlan(profile);
      const manifest = buildManifest(plan);
      const recordData = buildRecordDataMap(profile);

      await mkdir(options.out, { recursive: true });
      await cleanGeneratedOutput(options.out);
      for (const shard of plan.shards) {
        const filePath = join(options.out, shard.path);
        await mkdir(dirname(filePath), { recursive: true });
        await writeParquetRows(filePath, rowsForShard(shard.sourceRecordIds, recordData, {
          id: shard.keyRange.from,
          staticdb_dataset: plan.dataset,
          staticdb_table: shard.table,
          staticdb_rows: shard.rows,
          staticdb_planned_bytes: shard.bytes
        }));
      }
      const materializedIndexes = materializeIndexes(profile, manifest);
      for (const indexFile of manifestIndexPaths(manifest)) {
        const filePath = join(options.out, indexFile.path);
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(
          filePath,
          `${JSON.stringify(materializedIndexes.get(indexFile.path), null, 2)}\n`,
          "utf8"
        );
      }
      await writeFile(
        join(options.out, "manifest.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
        "utf8"
      );
    });

  program
    .command("validate")
    .argument("<manifest>", "manifest JSON")
    .action(async (manifestPath: string) => {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      if (manifest.schemaVersion !== 1) {
        throw new Error(`Unsupported manifest schemaVersion: ${manifest.schemaVersion}`);
      }
      const baseDir = dirname(manifestPath);
      const missingAsset = async (assetPath: string): Promise<void> => {
        try {
          await stat(join(baseDir, assetPath));
        } catch (error) {
          throw new Error(`Missing manifest asset: ${assetPath}`);
        }
      };
      for (const table of Object.values(manifest.tables ?? {}) as Array<{
        shards?: Array<{ path: string }>;
      }>) {
        for (const shard of table.shards ?? []) {
          await missingAsset(shard.path);
        }
      }
      for (const indexFile of manifestIndexPaths(manifest)) {
        await missingAsset(indexFile.path);
      }
    });

  program
    .command("inspect")
    .argument("<manifest>", "manifest JSON")
    .option("--json", "write machine-readable JSON")
    .option("--out <path>", "write summary to a file")
    .action(async (manifestPath: string, options: { json?: boolean; out?: string }) => {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      const tables = Object.values(manifest.tables ?? {}) as Array<{
        rows?: number;
        bytes?: number;
        shards?: unknown[];
      }>;
      const summary = {
        dataset: manifest.dataset,
        version: manifest.version,
        tableCount: tables.length,
        shardCount: tables.reduce((sum, table) => sum + (table.shards?.length ?? 0), 0),
        totalRows: tables.reduce((sum, table) => sum + (table.rows ?? 0), 0),
        totalBytes: tables.reduce((sum, table) => sum + (table.bytes ?? 0), 0)
      };
      const output = options.json
        ? `${JSON.stringify(summary, null, 2)}\n`
        : [
            `Dataset: ${summary.dataset}`,
            `Version: ${summary.version}`,
            `Tables: ${summary.tableCount}`,
            `Shards: ${summary.shardCount}`,
            `Rows: ${summary.totalRows}`,
            `Bytes: ${summary.totalBytes}`,
            ""
          ].join("\n");
      if (options.out) {
        await writeFile(options.out, output, "utf8");
      } else {
        process.stdout.write(output);
      }
    });

  await program.parseAsync(argv, { from: "user" });
}

async function readProfile(profilePath: string): Promise<DatasetProfile> {
  return JSON.parse(await readFile(profilePath, "utf8")) as DatasetProfile;
}

async function cleanGeneratedOutput(outDir: string): Promise<void> {
  await Promise.all([
    rm(join(outDir, "manifest.json"), { force: true }),
    rm(join(outDir, "tables"), { recursive: true, force: true }),
    rm(join(outDir, "indexes"), { recursive: true, force: true })
  ]);
}

function manifestIndexPaths(manifest: Pick<StaticDbManifest, "search">): Array<{
  path: string;
  kind: "token" | "facet";
  field: string;
}> {
  return [
    ...(manifest.search?.tokenShards ?? []).map((shard) => ({
      path: shard.path,
      kind: "token" as const,
      field: "token"
    })),
    ...(manifest.search?.facetShards ?? []).map((shard) => ({
      path: shard.path,
      kind: "facet" as const,
      field: shard.field
    }))
  ];
}

function buildRecordDataMap(profile: DatasetProfile): Map<string, Record<string, Primitive>> {
  const rows = new Map<string, Record<string, Primitive>>();
  for (const table of profile.tables) {
    for (const record of table.records) {
      if (record.data) {
        rows.set(record.id, record.data);
      }
    }
  }
  return rows;
}

function rowsForShard(
  sourceRecordIds: string[],
  recordData: Map<string, Record<string, Primitive>>,
  fallback: Record<string, Primitive>
): Array<Record<string, Primitive>> {
  const rows = sourceRecordIds
    .map((id) => recordData.get(id.replace(/#\d+$/, "")))
    .filter((row): row is Record<string, Primitive> => row !== undefined);
  return rows.length > 0 ? rows : [fallback];
}

function materializeIndexes(
  profile: DatasetProfile,
  manifest: StaticDbManifest
): Map<string, Record<string, unknown>> {
  const table = profile.search ? profile.tables.find((candidate) => candidate.name === profile.search?.table) : undefined;
  const manifestTable = profile.search ? manifest.tables[profile.search.table] : undefined;
  const rows = new Map(
    (table?.records ?? [])
      .filter((record) => record.data)
      .map((record) => [record.id, record.data as Record<string, Primitive>])
  );
  const shardByRecord = new Map<string, ManifestShard>();
  for (const shard of manifestTable?.shards ?? []) {
    for (const sourceId of shard.keyRange.from.includes("#")
      ? [shard.keyRange.from.replace(/#\d+$/, "")]
      : [shard.keyRange.from]) {
      shardByRecord.set(sourceId, shard);
    }
  }

  const indexes = new Map<string, Record<string, unknown>>();
  for (const tokenShard of manifest.search?.tokenShards ?? []) {
    indexes.set(tokenShard.path, {
      format: "staticdb-token-index",
      field: "token",
      postings: Object.fromEntries(
        [...buildPostings(rows, shardByRecord).entries()]
          .filter(([token]) => token[0] >= tokenShard.from && token[0] <= tokenShard.to)
          .sort(([left], [right]) => left.localeCompare(right))
      )
    });
  }
  for (const facetShard of manifest.search?.facetShards ?? []) {
    indexes.set(facetShard.path, {
      format: "staticdb-facet-index",
      field: facetShard.field,
      values: Object.fromEntries(
        [...buildFacetValues(facetShard.field, rows).entries()].sort(([left], [right]) =>
          left.localeCompare(right)
        )
      )
    });
  }
  return indexes;
}

function buildPostings(
  rows: Map<string, Record<string, Primitive>>,
  shardByRecord: Map<string, ManifestShard>
): Map<string, Array<{ id: string; shardPath: string }>> {
  const postings = new Map<string, Array<{ id: string; shardPath: string }>>();
  for (const [id, row] of rows) {
    const shard = shardByRecord.get(id);
    if (!shard) continue;
    for (const value of Object.values(row)) {
      if (typeof value !== "string") continue;
      for (const token of tokenize(value)) {
        const list = postings.get(token) ?? [];
        if (!list.some((posting) => posting.id === id)) {
          list.push({ id, shardPath: shard.path });
        }
        postings.set(token, list);
      }
    }
  }
  return postings;
}

function buildFacetValues(
  field: string,
  rows: Map<string, Record<string, Primitive>>
): Map<string, { count: number; ids: string[] }> {
  const values = new Map<string, { count: number; ids: string[] }>();
  for (const [id, row] of rows) {
    const value = row[field];
    if (value === undefined || value === null) continue;
    const key = String(value);
    const entry = values.get(key) ?? { count: 0, ids: [] };
    entry.count += 1;
    entry.ids.push(id);
    values.set(key, entry);
  }
  return values;
}

function tokenize(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
