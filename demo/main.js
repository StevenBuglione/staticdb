const output = document.querySelector("#output");
const planButton = document.querySelector("#plan");

planButton.addEventListener("click", async () => {
  const manifestUrl = document.querySelector("#manifest-url").value;
  const query = document.querySelector("#query").value;
  const manifest = await fetch(manifestUrl).then((response) => {
    if (!response.ok) throw new Error(`Manifest fetch failed: ${response.status}`);
    return response.json();
  });
  const tokens = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const token = tokens[0]?.[0] ?? "a";
  const tokenShards = manifest.search.tokenShards.filter(
    (shard) => token >= shard.from && token <= shard.to
  );
  const yearFacet = manifest.search.facetShards.filter(
    (shard) => shard.field === "publication_year"
  );
  const dataShards = manifest.tables[manifest.search.table].shards;
  const [tokenIndexes, facetIndexes] = await Promise.all([
    Promise.all(tokenShards.map((shard) => fetch(shard.url).then((response) => response.json()))),
    Promise.all(yearFacet.map((shard) => fetch(shard.url).then((response) => response.json())))
  ]);
  const scored = new Map();
  for (const index of tokenIndexes) {
    for (const queryToken of tokens) {
      for (const posting of index.postings[queryToken] ?? []) {
        const current = scored.get(posting.id) ?? { ...posting, score: 0 };
        current.score += 1;
        scored.set(posting.id, current);
      }
    }
  }

  output.textContent = JSON.stringify(
    {
      query,
      tokenShardUrls: tokenShards.map((shard) => shard.url),
      facetShardUrls: yearFacet.map((shard) => shard.url),
      candidateDataShards: dataShards.map((shard) => shard.url),
      estimatedBytes: dataShards.reduce((sum, shard) => sum + shard.bytes, 0),
      results: [...scored.values()].sort((left, right) => right.score - left.score),
      facets: Object.fromEntries(facetIndexes.map((index) => [index.field, index.values]))
    },
    null,
    2
  );
});
