// tools/codegraph.ts
import fs from "fs";
import path from "path";
// @ts-ignore
import { CodeGraph } from "@colbymchenry/codegraph-linux-arm64/lib/dist/index.js";
import type { TaskContext, Node, NodeRef } from "../types.js";

let _cg: any = null;
let _cgPath: string | null = null;

/**
 * 获取（或初始化）CodeGraph 实例
 * 若索引不存在则自动创建
 */
export async function getCodeGraph(javaProjectPath: string): Promise<any> {
  if (_cg && _cgPath === javaProjectPath) return _cg;

  _cg = await CodeGraph.open(javaProjectPath);
  _cgPath = javaProjectPath;

  const codegraphDir = path.join(javaProjectPath, ".codegraph");
  if (!fs.existsSync(codegraphDir)) {
    console.log("⚙️  CodeGraph 索引不存在，开始构建...");
    await _cg.indexAll({
      onProgress: (p: { phase: string; current: number; total: number }) =>
        process.stdout.write(`\r  ${p.phase}: ${p.current}/${p.total}   `),
    });
    console.log("\n✅ CodeGraph 索引构建完成");
  } else {
    console.log("✅ 复用已有 CodeGraph 索引");
  }

  return _cg;
}

/**
 * 追踪 API 调用链，返回 CodeGraph 原生 TaskContext
 * TaskContext.subgraph.nodes: Map<string, Node>
 * TaskContext.codeBlocks: CodeBlock[]
 */
export async function getApiContext(
  javaProjectPath: string,
  httpMethod: string,
  apiPath: string,
  options: { maxNodes?: number; traversalDepth?: number } = {},
): Promise<TaskContext> {
  const cg = await getCodeGraph(javaProjectPath);
  const query = `${httpMethod.toUpperCase()} ${apiPath}`;

  const taskContext: TaskContext = await cg.buildContext(query, {
    maxNodes: options.maxNodes ?? 30,
    includeCode: true,
    format: "json",
    traversalDepth: options.traversalDepth ?? 3,
  });

  return taskContext;
}

/**
 * 读取 Java 源码行范围（按 CodeGraph Node 的 startLine/endLine）
 * 1-based 行号
 */
export function getNodeSource(javaProjectPath: string, ref: NodeRef): string {
  const absPath = path.isAbsolute(ref.filePath)
    ? ref.filePath
    : path.join(javaProjectPath, ref.filePath);

  if (!fs.existsSync(absPath)) {
    throw new Error(`Java 源码文件不存在: ${absPath}`);
  }

  const lines = fs.readFileSync(absPath, "utf-8").split("\n");
  const start = Math.max(0, ref.startLine - 1); // 转为 0-based
  const end = Math.min(lines.length, ref.endLine); // 包含 endLine
  return lines.slice(start, end).join("\n");
}

/**
 * 读取指定文件的行范围（工具函数）
 */
export function readFileLines(
  filePath: string,
  startLine: number,
  endLine: number,
): string {
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在: ${filePath}`);
  }
  const lines = fs.readFileSync(filePath, "utf-8").split("\n");
  const start = Math.max(0, startLine - 1);
  const end = Math.min(lines.length, endLine);
  return lines.slice(start, end).join("\n");
}

/**
 * 将 TaskContext 中的 nodes 转换为适合 LLM 的列表格式
 */
export function extractNodeList(taskContext: TaskContext): Node[] {
  if (!taskContext?.subgraph?.nodes) return [];
  return [...(taskContext.subgraph.nodes as Map<string, Node>).values()];
}
