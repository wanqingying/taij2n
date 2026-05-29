import { createOpencodeClient } from "@opencode-ai/sdk";
import dayjs from "dayjs";

console.log("Creating Opencode client...");
const client = createOpencodeClient({
  baseUrl: "http://localhost:4096",
  directory: "/workspace/trn-common",
});

async function main() {
  const p = await client.project.current();
  console.log("Testing Opencode client...", p);
  const sessions = await client.session.create({
    // path: "/workspace/trn-common",
    query: {
      directory: "/workspace/trn-common",
    },
    body: {
      // 2605120455
      title: "Auto" + dayjs().format("YYMMDDHHmmss"),
    },
  } as any);
  console.log("Sessions:", sessions.data);
  const session = sessions.data;

  const providers = await client.provider.list();
  const provider = providers.data;
  console.log("connected providers id", providers.data.connected);
  const ada = provider.all.filter((p) => p.id === "ada");
  console.log("Ada provider:", ada);

  //   const result = await client.session.prompt({
  //     path: { id: session.id },
  //     body: {
  //       //ada-claude-sonnet-4-6
  //       model: { providerID: "ada", modelID: "ada-claude-haiku-4-5" },
  //       parts: [{ type: "text", text: "Hello!" }],
  //     },
  //   });
  //   console.log("Prompt result:", result.data);

  const result2 = await client.session.prompt({
    path: { id: session.id },
    body: {
      //ada-claude-sonnet-4-6
      model: { providerID: "ada", modelID: "ada-claude-haiku-4-5" },
      parts: [
        {
          type: "text",
          text: "分析改动BizContext代码的影响范围",
        },
      ],
    },
  });
  console.log("Prompt result :", result2.data);
}

main().catch(console.error);
