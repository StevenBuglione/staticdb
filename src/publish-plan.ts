import { jsDelivrFile } from "./manifest.js";
import type {
  CompilePlan,
  DryRunPublishOptions,
  PublishFilePlan,
  PublishPlan,
  PublishRepoPlan,
  PublishStep
} from "./types.js";

export function createDryRunPublishPlan(
  plan: CompilePlan,
  options: DryRunPublishOptions & { input?: PublishPlan["input"] }
): PublishPlan {
  const repos = [
    controlRepoPlan(plan),
    ...plan.repos.map((repo): PublishRepoPlan => ({
      name: repo.name,
      role: "data",
      bytes: repo.bytes,
      shardCount: repo.shardCount,
      tag: plan.version,
      repoUrl: `https://github.com/${plan.owner}/${repo.name}`,
      files: plan.shards
        .filter((shard) => shard.repo === repo.name)
        .map(
          (shard): PublishFilePlan => ({
            path: shard.path,
            source: `build/${repo.name}/${shard.path}`,
            bytes: shard.bytes,
            cdnUrl: jsDelivrFile(plan.owner, repo.name, plan.version, shard.path)
          })
        )
    }))
  ];

  return {
    schemaVersion: 1,
    mode: options.mode,
    input: options.input,
    summary: {
      dataset: plan.dataset,
      version: plan.version,
      owner: plan.owner,
      repoCount: repos.length,
      dataRepoCount: plan.repos.length,
      shardCount: plan.shards.length,
      plannedBytes: plan.shards.reduce((sum, shard) => sum + shard.bytes, 0),
      maxShardBytes: plan.maxShardBytes,
      maxRepoBytes: plan.maxRepoBytes
    },
    repos,
    batches: chunk(repos.map((repo) => repo.name), options.batchSize ?? 10),
    steps: [
      ...repos.flatMap((repo) => repoSteps(repo, plan.version, plan.owner)),
      {
        action: "enable-pages",
        repo: options.pagesRepo,
        description: `Enable GitHub Pages for ${plan.owner}/${options.pagesRepo}`
      }
    ]
  };
}

function controlRepoPlan(plan: CompilePlan): PublishRepoPlan {
  return {
    name: plan.controlRepo,
    role: "control",
    bytes: 0,
    shardCount: 0,
    tag: plan.version,
    repoUrl: `https://github.com/${plan.owner}/${plan.controlRepo}`,
    files: [
      {
        path: "data/manifest.json",
        source: "build/control/data/manifest.json",
        bytes: 0,
        cdnUrl: jsDelivrFile(plan.owner, plan.controlRepo, plan.version, "data/manifest.json")
      },
      ...(plan.search?.tokenShards ?? []).map(
        (shard): PublishFilePlan => ({
          path: `data/${shard.path}`,
          source: `build/control/data/${shard.path}`,
          bytes: 0,
          cdnUrl: jsDelivrFile(plan.owner, plan.controlRepo, plan.version, `data/${shard.path}`)
        })
      ),
      ...(plan.search?.facetShards ?? []).map(
        (shard): PublishFilePlan => ({
          path: `data/${shard.path}`,
          source: `build/control/data/${shard.path}`,
          bytes: 0,
          cdnUrl: jsDelivrFile(plan.owner, plan.controlRepo, plan.version, `data/${shard.path}`)
        })
      )
    ]
  };
}

function repoSteps(repo: PublishRepoPlan, version: string, owner: string): PublishStep[] {
  return [
    {
      action: "create-repo",
      repo: repo.name,
      description: `Create ${repo.role} repository ${owner}/${repo.name}`
    },
    {
      action: "write-files",
      repo: repo.name,
      description: `Write ${repo.files.length} planned files`
    },
    {
      action: "tag",
      repo: repo.name,
      description: `Tag immutable release ${version}`
    }
  ];
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}
