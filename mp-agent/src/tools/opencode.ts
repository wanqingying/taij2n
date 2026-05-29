// tools/opencode.ts
import fs from "fs";
import { createOpencodeClient } from "@opencode-ai/sdk";
import dayjs from "dayjs";
import type { BuildError, J2nConfig } from "../types.js";

let _client: ReturnType<typeof createOpencodeClient> | null = null;

function getClient(): ReturnType<typeof createOpencodeClient> {
  if (_client) return _client;
  const baseUrl = process.env.OPENCODE_BASE_URL ?? "http://localhost:4096";
  const directory = process.env.OPENCODE_DIRECTORY ?? process.cwd();
  _client = createOpencodeClient({ baseUrl, directory });
  return _client;
}

/**
 * 使用 OpenCode session 修复编译/运行时错误
 * 将错误信息 + 文件内容发送给模型，获取修复后的完整文件内容
 */
export async function fixWithOpenCode(
  errors: BuildError[],
  fileContent: string,
  config: J2nConfig,
): Promise<string> {
  const client = getClient();

  const session = await client.session.create({
    query: { directory: config.node.projectPath },
    body: { title: `j2n-fix-${dayjs().format("YYMMDDHHmmss")}` },
  } as any);
  const sessionId = (session.data as any).id;

  const errorSummary = errors
    .map((e) => `  ${e.file}:${e.line}:${e.col} [${e.code}] ${e.message}`)
    .join("\n");

  const prompt = `以下 TypeScript 代码存在编译/运行时错误，请输出修复后的完整文件内容（只输出代码，不要任何说明）:

## 错误列表
\`\`\`
${errorSummary}
\`\`\`

## 当前文件内容
\`\`\`typescript
${fileContent}
\`\`\`

要求：
- 最小化修改，只修复错误，不重写逻辑
- 输出完整文件内容，不要省略任何部分
- 不要包含 markdown 代码块标记`;

  const result = await client.session.prompt({
    path: { id: sessionId },
    body: {
      model: {
        providerID: config.models.fix.providerID!,
        modelID: config.models.fix.modelID!,
      },
      parts: [{ type: "text", text: prompt }],
    },
  });

  const responseText = extractTextFromParts((result.data as any)?.parts ?? []);

  // 清理可能的 markdown 代码块标记
  return cleanCodeFences(responseText);
}

/**
 * 使用 OpenCode session 进行 diff 修复
 * 分析 Java vs Node 响应差异，最小化修复 Node 代码
 */
export async function fixDiffWithOpenCode(
  diffReport: string,
  currentCode: string,
  filePath: string,
  config: J2nConfig,
): Promise<string> {
  const client = getClient();

  const session = await client.session.create({
    query: { directory: config.node.projectPath },
    body: { title: `j2n-diff-fix-${dayjs().format("YYMMDDHHmmss")}` },
  } as any);
  const sessionId = (session.data as any).id;

  const prompt = `Java 服务与 Node.js 服务的响应存在差异，请修复 Node.js 代码使其与 Java 服务行为一致。

## 差异报告
\`\`\`
${diffReport}
\`\`\`

## 当前 Node.js 文件 (${filePath})
\`\`\`typescript
${currentCode}
\`\`\`

要求：
- 最小化修改，只修复导致差异的部分
- 输出修复后的完整文件内容
- 不要包含 markdown 代码块标记`;

  const result = await client.session.prompt({
    path: { id: sessionId },
    body: {
      model: {
        providerID: config.models.diff.providerID!,
        modelID: config.models.diff.modelID!,
      },
      parts: [{ type: "text", text: prompt }],
    },
  });

  const responseText = extractTextFromParts((result.data as any)?.parts ?? []);
  return cleanCodeFences(responseText);
}

/**
 * 使用 OpenCode 分析 Java 项目架构，生成 j2n-{projectName}.md
 */
export async function analyzeArchitectureWithOpenCode(
  javaProjectPath: string,
  projectName: string,
  archPrompt: string,
  config: J2nConfig,
): Promise<string> {
  const client = getClient();

  const session = await client.session.create({
    query: { directory: javaProjectPath },
    body: { title: `j2n-arch-${dayjs().format("YYMMDDHHmmss")}` },
  } as any);
  const sessionId = (session.data as any).id;

  const result = await client.session.prompt({
    path: { id: sessionId },
    body: {
      model: {
        providerID: config.models.archAnalysis.providerID!,
        modelID: config.models.archAnalysis.modelID!,
      },
      parts: [{ type: "text", text: archPrompt }],
    },
  });

  return extractTextFromParts((result.data as any)?.parts ?? []);
}

function extractTextFromParts(parts: any[]): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((p: any) => p.type === "text")
    .map((p: any) => p.text ?? "")
    .join("");
}

function cleanCodeFences(text: string): string {
  // 移除 ```typescript、```ts、``` 代码块标记
  return text
    .replace(/^```(?:typescript|ts|javascript|js)?\n/m, "")
    .replace(/\n```\s*$/m, "")
    .trim();
}
