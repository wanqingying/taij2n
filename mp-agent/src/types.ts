// types.ts
// @ts-ignore
import type {
  TaskContext,
  Node,
} from "@colbymchenry/codegraph-linux-arm64/lib/dist/types.js";
import { z } from "zod";

// getApiContext 直接返回 CodeGraph 原生 TaskContext，无需自定义 ContextResult
// TaskContext.subgraph.nodes: Map<string, Node>（含 filePath/startLine/endLine/kind/signature）
// TaskContext.codeBlocks: CodeBlock[]（含 content 源码）
export type { TaskContext, Node };

// getNodeSource = readFileLines(path.join(java.projectPath, node.filePath), node.startLine, node.endLine)

export const NodeRefSchema = z.object({
  className: z.string(),
  filePath: z.string(), // 相对 java.projectPath
  startLine: z.number(), // 来自 CodeGraph Node.startLine
  endLine: z.number(),
});

export const TaskSchema = z.object({
  id: z.string(),
  type: z.enum(["utility", "business"]),
  name: z.string(),
  nodeRef: z.array(NodeRefSchema), // 支持多节点合并
  summary: z.string(),
  dependencies: z.array(z.string()),
  targetFile: z.string(),
  mode: z.enum(["create", "append"]),
  skipIfRegistered: z.boolean(),
  replacementHints: z.record(z.string()),
});

export const TaskListSchema = z.object({
  utilityTasks: z.array(TaskSchema),
  businessTasks: z.array(TaskSchema),
});

export type Task = z.infer<typeof TaskSchema>;
export type NodeRef = z.infer<typeof NodeRefSchema>;

export interface RegistryEntry {
  filePath: string;
  exportedSignature: string;
  generatedAt: string;
}

export type Registry = Record<string, RegistryEntry>;

export interface BuildError {
  file: string;
  line: number;
  col: number;
  message: string;
  code: string;
}

export const CodeOutputSchema = z.object({
  newFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
  appendToFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
});

export type CodeOutput = z.infer<typeof CodeOutputSchema>;

export interface ModelConfig {
  provider?: string;
  modelId?: string;
  providerID?: string;
  modelID?: string;
}

export interface J2nConfig {
  projectName: string;
  java: {
    projectPath: string;
    basePackage: string;
    buildTool: "maven" | "gradle";
    baseUrl: string;
  };
  node: {
    projectPath: string;
    serverPort: number;
    packageManager: "npm" | "pnpm" | "yarn";
  };
  models: {
    taskSplit: ModelConfig;
    codeGen: ModelConfig;
    archAnalysis: ModelConfig;
    fix: ModelConfig;
    diff: ModelConfig;
  };
  diff: {
    ignoreFields: string[];
    maxFixIterations: number;
  };
  replacementMap: Record<string, string>;
  architectureAnalyzed: boolean;
}

export interface ApiTarget {
  httpMethod: string;
  path: string;
}

export type ApiStatus =
  | "pending"
  | "in-progress"
  | "validated"
  | "BUILD_FAILED"
  | "START_FAILED"
  | "NEEDS_REVIEW";

export interface ApiState {
  api: string;
  status: ApiStatus;
  updatedAt: string;
}

export type J2nState = Record<string, ApiState>;
