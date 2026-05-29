import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import parquet from "parquetjs-lite";
import { describe, expect, it } from "vitest";
import {
  buildManifest,
  createDryRunPublishPlan,
  createCompilePlan,
  createOpenAlexProfile,
  openStaticDb,
  runCli
} from "../src/index.js";

const profile = {
  dataset: "openalex",
  version: "1.0.0",
  owner: "DigitalPlatDev",
  repoPrefix: "staticdb-openalex",
  maxShardBytes: 10,
  maxRepoBytes: 25,
  tables: [
    {
      name: "works",
      primaryKey: "id",
      records: [
        {
          id: "a",
          bytes: 8,
          rows: 80,
          partition: { year: 2024 },
          stats: { publication_year: { min: 2024, max: 2024 } }
        },
        {
          id: "b",
          bytes: 8,
          rows: 80,
          partition: { year: 2025 },
          stats: { publication_year: { min: 2025, max: 2025 } }
        },
        {
          id: "c",
          bytes: 18,
          rows: 180,
          partition: { year: 2026 },
          stats: { publication_year: { min: 2026, max: 2026 } }
        }
      ]
    }
  ],
  search: {
    table: "works",
    fields: ["title", "abstract", "authors"],
    tokenShards: [
      { from: "a", to: "m", path: "indexes/search/token-a-m.json" },
      { from: "n", to: "z", path: "indexes/search/token-n-z.json" }
    ],
    facetShards: [
      { field: "publication_year", path: "indexes/facets/publication_year.json" },
      { field: "primary_topic", path: "indexes/facets/primary_topic.json" }
    ]
  }
} as const;

const physicalProfile = {
  ...profile,
  maxShardBytes: 1000,
  maxRepoBytes: 2000,
  tables: [
    {
      name: "works",
      primaryKey: "id",
      records: [
        {
          id: "https://openalex.org/W1",
          bytes: 220,
          rows: 1,
          partition: { year: 2026 },
          stats: { publication_year: { min: 2026, max: 2026 } },
          data: {
            id: "https://openalex.org/W1",
            doi: "10.123/example",
            title: "Neural retrieval for static databases",
            publication_year: 2026,
            primary_topic: "Information retrieval"
          }
        }
      ]
    }
  ]
} as const;

describe("StaticDB compiler planning", () => {
  it("splits oversized records and assigns shards to deterministic repo buckets", () => {
    const plan = createCompilePlan(profile);

    expect(plan.repos.map((repo) => repo.name)).toEqual([
      "staticdb-openalex-data-000001",
      "staticdb-openalex-data-000002"
    ]);
    expect(plan.shards.map((shard) => shard.path)).toEqual([
      "tables/works/year=2024/part-00000.parquet",
      "tables/works/year=2025/part-00001.parquet",
      "tables/works/year=2026/part-00002.parquet",
      "tables/works/year=2026/part-00003.parquet"
    ]);
    expect(plan.shards.every((shard) => shard.bytes <= profile.maxShardBytes)).toBe(
      true
    );
    expect(plan.repos.every((repo) => repo.bytes <= profile.maxRepoBytes)).toBe(
      true
    );
  });

  it("builds immutable jsDelivr manifest URLs and table metadata", () => {
    const manifest = buildManifest(createCompilePlan(profile));

    expect(manifest.baseUrl).toBe(
      "https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-control@1.0.0/data/"
    );
    expect(manifest.tables.works.shards[0]).toMatchObject({
      repo: "staticdb-openalex-data-000001",
      url: "https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-data-000001@1.0.0/tables/works/year=2024/part-00000.parquet",
      rows: 80,
      bytes: 8
    });
    expect(manifest.search?.tokenShards).toHaveLength(2);
  });

  it("produces the same plan when input records arrive in a different order", () => {
    const shuffled = {
      ...profile,
      tables: [
        {
          ...profile.tables[0],
          records: [...profile.tables[0].records].reverse()
        }
      ]
    };

    expect(createCompilePlan(shuffled)).toEqual(createCompilePlan(profile));
  });

  it("rejects duplicate primary keys with a useful error", () => {
    const duplicate = {
      ...profile,
      tables: [
        {
          ...profile.tables[0],
          records: [profile.tables[0].records[0], profile.tables[0].records[0]]
        }
      ]
    };

    expect(() => createCompilePlan(duplicate)).toThrow(
      "Duplicate primary key in works: a"
    );
  });

  it("emits a valid empty manifest for an empty dataset", () => {
    const emptyPlan = createCompilePlan({
      ...profile,
      tables: [{ ...profile.tables[0], records: [] }]
    });

    expect(emptyPlan.repos).toEqual([]);
    expect(buildManifest(emptyPlan).tables.works).toMatchObject({
      rows: 0,
      bytes: 0,
      shards: []
    });
  });

  it("creates a deterministic dry-run publish plan without mutating GitHub", () => {
    const compilePlan = createCompilePlan(profile);
    const publishPlan = createDryRunPublishPlan(compilePlan, {
      mode: "dry-run",
      pagesRepo: "staticdb",
      batchSize: 2
    });

    expect(publishPlan.mode).toBe("dry-run");
    expect(publishPlan.summary).toMatchObject({
      dataset: "openalex",
      version: "1.0.0",
      repoCount: 3,
      dataRepoCount: 2,
      shardCount: 4,
      plannedBytes: 34
    });
    expect(publishPlan.repos.map((repo) => repo.name)).toEqual([
      "staticdb-openalex-control",
      "staticdb-openalex-data-000001",
      "staticdb-openalex-data-000002"
    ]);
    expect(publishPlan.steps.map((step) => step.action)).toEqual([
      "create-repo",
      "write-files",
      "tag",
      "create-repo",
      "write-files",
      "tag",
      "create-repo",
      "write-files",
      "tag",
      "enable-pages"
    ]);
    expect(publishPlan.batches).toEqual([
      ["staticdb-openalex-control", "staticdb-openalex-data-000001"],
      ["staticdb-openalex-data-000002"]
    ]);
    expect(publishPlan.repos[1].files[0].cdnUrl).toBe(
      "https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-data-000001@1.0.0/tables/works/year=2024/part-00000.parquet"
    );
  });
});

describe("StaticDB SDK planning", () => {
  it("plans search and facets without fetching irrelevant shard files", async () => {
    const manifest = buildManifest(createCompilePlan(profile));
    const db = await openStaticDb(manifest);

    const queryPlan = db.planSearch("neural retrieval", {
      facets: ["publication_year"],
      filters: { publication_year: { gte: 2024 } },
      limit: 20
    });

    expect(queryPlan.tokenShardUrls).toEqual([
      "https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-control@1.0.0/data/indexes/search/token-n-z.json"
    ]);
    expect(queryPlan.facetShardUrls).toEqual([
      "https://cdn.jsdelivr.net/gh/DigitalPlatDev/staticdb-openalex-control@1.0.0/data/indexes/facets/publication_year.json"
    ]);
    expect(queryPlan.candidateDataShards).toHaveLength(4);
    expect(queryPlan.estimatedBytes).toBe(34);
  });

  it("routes primary-key lookup to a deterministic shard", async () => {
    const manifest = buildManifest(createCompilePlan(profile));
    const db = await openStaticDb(manifest);

    expect(db.planGet("works", "a")).toMatchObject({
      table: "works",
      key: "a",
      shard: {
        path: "tables/works/year=2024/part-00000.parquet"
      }
    });
  });

  it("rejects unsupported manifest schema versions", async () => {
    const manifest = buildManifest(createCompilePlan(profile));

    await expect(
      openStaticDb({ ...manifest, schemaVersion: 2 as 1 })
    ).rejects.toThrow("Unsupported manifest schemaVersion: 2");
  });

  it("executes search against static token and facet indexes", async () => {
    const manifest = buildManifest(createCompilePlan(physicalProfile));
    const db = await openStaticDb(manifest);
    const response = await db.search(
      "neural retrieval",
      { facets: ["publication_year"], limit: 5 },
      async (url) => {
        if (url.endsWith("indexes/search/token-n-z.json")) {
          return {
            format: "staticdb-token-index",
            field: "token",
            postings: {
              neural: [
                {
                  id: "https://openalex.org/W1",
                  shardPath: "tables/works/year=2026/part-00000.parquet"
                }
              ],
              retrieval: [
                {
                  id: "https://openalex.org/W1",
                  shardPath: "tables/works/year=2026/part-00000.parquet"
                }
              ]
            }
          };
        }
        return {
          format: "staticdb-facet-index",
          field: "publication_year",
          values: { "2026": { count: 1, ids: ["https://openalex.org/W1"] } }
        };
      }
    );

    expect(response.results).toEqual([
      {
        id: "https://openalex.org/W1",
        shardPath: "tables/works/year=2026/part-00000.parquet",
        score: 2
      }
    ]);
    expect(response.facets.publication_year).toMatchObject({
      "2026": { count: 1 }
    });
  });
});

describe("StaticDB CLI", () => {
  it("writes a compile plan from a JSON profile", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const output = join(dir, "plan.json");
      await writeFile(input, JSON.stringify(profile), "utf8");

      await runCli(["plan", input, "--out", output]);

      const written = JSON.parse(await readFile(output, "utf8"));
      expect(written.dataset).toBe("openalex");
      expect(written.shards).toHaveLength(4);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes a dry-run publish plan from a profile", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const output = join(dir, "publish-plan.json");
      await writeFile(input, JSON.stringify(profile), "utf8");

      await runCli(["compile-openalex", input, "--dry-run-publish", "--out", output]);

      const written = JSON.parse(await readFile(output, "utf8"));
      expect(written.mode).toBe("dry-run");
      expect(written.summary.repoCount).toBe(3);
      expect(written.steps.some((step: { action: string }) => step.action === "push")).toBe(
        false
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes a dry-run publish plan from an OpenAlex snapshot manifest", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const output = join(dir, "publish-plan.json");

      await runCli([
        "compile-openalex",
        "--snapshot-manifest",
        "fixtures/openalex-snapshot/data/works/manifest",
        "--owner",
        "StevenBuglione",
        "--version",
        "0.1.0",
        "--dry-run-publish",
        "--out",
        output
      ]);

      const written = JSON.parse(await readFile(output, "utf8"));
      expect(written.input).toMatchObject({
        kind: "snapshot-manifest",
        entryCount: 1,
        source: "fixtures/openalex-snapshot/data/works/manifest"
      });
      expect(written.summary.shardCount).toBe(2);
      expect(written.summary.repoCount).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("builds a manifest and shard files from a JSON profile", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const outDir = join(dir, "dist-data");
      await writeFile(input, JSON.stringify(profile), "utf8");

      await runCli(["build", input, "--out", outDir]);

      const manifest = JSON.parse(
        await readFile(join(outDir, "manifest.json"), "utf8")
      );
      expect(manifest.dataset).toBe("openalex");
      expect(manifest.tables.works.shards).toHaveLength(4);
      await stat(join(outDir, "tables/works/year=2024/part-00000.parquet"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes physical parquet shards that can be read back", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const outDir = join(dir, "dist-data");
      await writeFile(input, JSON.stringify(physicalProfile), "utf8");

      await runCli(["build", input, "--out", outDir]);

      const shardPath = join(outDir, "tables/works/year=2026/part-00000.parquet");
      const bytes = await readFile(shardPath);
      expect(bytes.subarray(0, 4).toString("utf8")).toBe("PAR1");
      expect(bytes.subarray(bytes.length - 4).toString("utf8")).toBe("PAR1");

      const reader = await parquet.ParquetReader.openFile(shardPath);
      try {
        const cursor = reader.getCursor();
        const row = await cursor.next();
        expect(row).toMatchObject({
          id: "https://openalex.org/W1",
          doi: "10.123/example",
          title: "Neural retrieval for static databases",
          publication_year: 2026,
          primary_topic: "Information retrieval"
        });
      } finally {
        await reader.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("materializes token and facet index files from record data", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const outDir = join(dir, "dist-data");
      await writeFile(input, JSON.stringify(physicalProfile), "utf8");

      await runCli(["build", input, "--out", outDir]);

      const tokenIndex = JSON.parse(
        await readFile(join(outDir, "indexes/search/token-n-z.json"), "utf8")
      );
      expect(tokenIndex.postings.neural[0]).toMatchObject({
        id: "https://openalex.org/W1",
        shardPath: "tables/works/year=2026/part-00000.parquet"
      });

      const facetIndex = JSON.parse(
        await readFile(join(outDir, "indexes/facets/publication_year.json"), "utf8")
      );
      expect(facetIndex.values["2026"]).toMatchObject({
        count: 1,
        ids: ["https://openalex.org/W1"]
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("validates a built manifest and reports dataset stats", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const outDir = join(dir, "dist-data");
      await writeFile(input, JSON.stringify(profile), "utf8");

      await runCli(["build", input, "--out", outDir]);
      await expect(
        runCli(["validate", join(outDir, "manifest.json")])
      ).resolves.toBeUndefined();

      const summaryPath = join(dir, "summary.json");
      await runCli(["inspect", join(outDir, "manifest.json"), "--json", "--out", summaryPath]);
      const summary = JSON.parse(await readFile(summaryPath, "utf8"));
      expect(summary).toMatchObject({
        dataset: "openalex",
        version: "1.0.0",
        tableCount: 1,
        shardCount: 4,
        totalRows: 340
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects a manifest with missing declared index files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "staticdb-"));
    try {
      const input = join(dir, "profile.json");
      const outDir = join(dir, "dist-data");
      await writeFile(input, JSON.stringify(profile), "utf8");
      await runCli(["build", input, "--out", outDir]);
      await rm(join(outDir, "indexes/search/token-a-m.json"));

      await expect(runCli(["validate", join(outDir, "manifest.json")])).rejects.toThrow(
        "Missing manifest asset"
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("OpenAlex ingest", () => {
  it("ingests a gzipped OpenAlex snapshot fixture into a deterministic profile", async () => {
    const fixturePath =
      "fixtures/openalex-snapshot/data/works/updated_date=2026-05-28/part_0000.gz";
    const checksum = createHash("sha256")
      .update(await readFile(fixturePath))
      .digest("hex");

    expect(checksum).toBe(
      "c36fb4b5709a09cdfb7934883fb5d5b67ec3a2090a5c8380c63388f52d2b6c14"
    );

    const profile = await createOpenAlexProfile({
      input: fixturePath,
      owner: "StevenBuglione",
      version: "0.1.0",
      repoPrefix: "staticdb-openalex",
      maxShardBytes: 1_000_000,
      maxRepoBytes: 2_000_000
    });

    expect(profile.dataset).toBe("openalex");
    expect(profile.tables[0].name).toBe("works");
    expect(profile.tables[0].records.length).toBe(2);
    expect(profile.tables[0].records[0].data).toMatchObject({
      id: expect.stringContaining("https://openalex.org/W"),
      publication_year: expect.any(Number)
    });
    expect(createCompilePlan(profile).shards).toHaveLength(2);
  });
});
