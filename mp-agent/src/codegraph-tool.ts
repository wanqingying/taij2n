//@ts-ignore
import { CodeGraph } from "@colbymchenry/codegraph-linux-arm64/lib/dist/index.js";

async function main() {
  const cg = await CodeGraph.open("/workspace/taij2n/j2n-java/user-api");
  // Or open an existing index:
  // const cg = await CodeGraph.open('/workspace/apps/j2n-agent/j2n-java/user-api');

  try {
    await cg.indexAll({
      onProgress: (p) => console.log(`${p.phase}: ${p.current}/${p.total}`),
    });
  } catch (e) {
    console.error("Indexing failed:", e);
  }

  const results = cg.searchNodes("Redis");
  const callers = cg.getCallers(results[0].node.id);
  const context = await cg.buildContext("change cache delay", {
    maxNodes: 20,
    includeCode: true,
    format: "markdown",
  });
  const impact = cg.getImpactRadius(results[0].node.id, 2);
  console.log("Search results:", results);
  console.log("Callers:", callers);
  console.log("Context:", context);
  console.log("Impact radius:", impact);

  /* cg.watch();   // auto-sync on file changes
	cg.unwatch(); // stop watching
	cg.close(); */
}

main().catch(console.error);
