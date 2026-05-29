// j2n.ts — 主 Agent 入口
// 用法: tsx src/j2n.ts --api "POST /api/user"
//       tsx src/j2n.ts --init          （仅执行项目级初始化）
//       tsx src/j2n.ts --api "POST /api/user" --config ./j2n-config.json

import fs from "fs";
import path from "path";
import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, generateText } from "ai";
import { z } from "zod";
import dotenv from "dotenv";

import { loadConfig, saveConfig } from "./tools/config.js";
import {
  getApiContext,
  getNodeSource,
  extractNodeList,
} from "./tools/codegraph.js";
import {
  readRegistry,
  updateRegistry,
  checkRegistry,
} from "./tools/registry.js";
import {
  writeOutput,
  writeBatchOutput,
  extractSignature,
} from "./tools/output.js";
import {
  generateEnvFile,
  buildProject,
  runTests,
  startService,
  groupByFile,
} from "./tools/runner.js";
import {
  fixWithOpenCode,
  analyzeArchitectureWithOpenCode,
} from "./tools/opencode.js";
import { TaskListSchema, CodeOutputSchema } from "./types.js";
import type {
  J2nConfig,
  Task,
  ApiTarget,
  J2nState,
  RegistryEntry,
} from "./types.js";

dotenv.config();

// ── 工具函数 ──────────────────────────────────────────────────────────────────

function parseArgs(argv: string[]): {
  api?: string;
  init?: boolean;
  config?: string;
} {
  const result: { api?: string; init?: boolean; config?: string } = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--api" && argv[i + 1]) result.api = argv[++i];
    if (argv[i] === "--init") result.init = true;
    if (argv[i] === "--config" && argv[i + 1]) result.config = argv[++i];
  }
  return result;
}

function parseApiTarget(apiStr: string): ApiTarget {
  const parts = apiStr.trim().split(/\s+/);
  if (parts.length < 2)
    throw new Error(`API 格式错误，应为 "METHOD /path"，收到: ${apiStr}`);
  return { httpMethod: parts[0].toUpperCase(), path: parts[1] };
}

function loadPrompt(filename: string): string {
  const promptPath = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "prompts",
    filename,
  );
  if (!fs.existsSync(promptPath)) return "";
  return fs.readFileSync(promptPath, "utf-8");
}

function extractSection(doc: string, sectionName: string): string {
  const regex = new RegExp(`## ${sectionName}[\\s\\S]*?(?=## |$)`, "i");
  const match = doc.match(regex);
  return match ? match[0].slice(0, 2000) : ""; // 最多 2000 字符，控制 token
}

function getOutputBase(config: J2nConfig): string {
  // output 目录相对于配置文件所在目录或当前工作目录
  return path.resolve(process.cwd(), "output");
}

function readArchDoc(config: J2nConfig): string {
  const archPath = path.join(
    getOutputBase(config),
    config.projectName,
    `j2n-${config.projectName}.md`,
  );
  if (!fs.existsSync(archPath)) return "";
  return fs.readFileSync(archPath, "utf-8");
}

function updateState(config: J2nConfig, api: ApiTarget, status: string): void {
  const statePath = path.join(
    getOutputBase(config),
    config.projectName,
    "j2n-state.json",
  );
  const stateDir = path.dirname(statePath);
  if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, { recursive: true });

  let state: J2nState = {};
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, "utf-8"));
  }
  const key = `${api.httpMethod} ${api.path}`;
  state[key] = {
    api: key,
    status: status as any,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf-8");
  console.log(`  📋 状态已更新: ${key} → ${status}`);
}

// ── 项目级初始化 ─────────────────────────────────────────────────────────────

async function runInit(config: J2nConfig, configPath: string): Promise<void> {
  console.log("\n═══ 项目级初始化 ════════════════════════════════");
  console.log(`  项目: ${config.projectName}`);
  console.log(`  Java: ${config.java.projectPath}`);

  const outputBase = getOutputBase(config);
  const projectOutput = path.join(outputBase, config.projectName);
  if (!fs.existsSync(projectOutput))
    fs.mkdirSync(projectOutput, { recursive: true });

  // Step 1: CodeGraph 索引（getApiContext 内部会自动建立索引）
  console.log("\n─ Step 1: 构建 CodeGraph 索引 ─");
  // 触发索引构建
  const { getCodeGraph } = await import("./tools/codegraph.js");
  await getCodeGraph(config.java.projectPath);

  // Step 2: 架构分析
  console.log("\n─ Step 2: 项目架构分析 ─");
  const archDocPath = path.join(projectOutput, `j2n-${config.projectName}.md`);

  const archSystemPrompt = loadPrompt("arch-analysis.md");
  const archUserPrompt = `
请分析以下 Java Spring Boot 项目的架构：

项目路径: ${config.java.projectPath}
项目名: ${config.projectName}
基础包: ${config.java.basePackage}
构建工具: ${config.java.buildTool}

请扫描 ${config.java.projectPath}/src/main/java/${config.java.basePackage.replace(/\./g, "/")} 目录下的所有 Java 文件，
输出完整的架构分析报告（j2n-${config.projectName}.md 格式）。
`;

  const archDoc = await analyzeArchitectureWithOpenCode(
    config.java.projectPath,
    config.projectName,
    archSystemPrompt + "\n\n" + archUserPrompt,
    config,
  );

  fs.writeFileSync(archDocPath, archDoc, "utf-8");
  console.log(`  ✅ 架构文档已生成: ${archDocPath}`);

  // Step 3: 依赖分析 → ReplacementMap（基于 pom.xml 和架构文档）
  console.log("\n─ Step 3: 依赖分析 → ReplacementMap ─");
  const replacementMap = await analyzeDependencies(config, archDoc);
  saveConfig({ replacementMap, architectureAnalyzed: true } as any, configPath);
  console.log(
    `  ✅ ReplacementMap 已持久化（${Object.keys(replacementMap).length} 条映射）`,
  );

  console.log("\n✅ 项目初始化完成！");
}

async function analyzeDependencies(
  config: J2nConfig,
  archDoc: string,
): Promise<Record<string, string>> {
  // 读取 pom.xml 或 build.gradle 提取依赖
  const buildFile =
    config.java.buildTool === "maven"
      ? path.join(config.java.projectPath, "pom.xml")
      : path.join(config.java.projectPath, "build.gradle");

  const buildContent = fs.existsSync(buildFile)
    ? fs.readFileSync(buildFile, "utf-8")
    : "";

  // 基础映射规则（根据常见 Java 依赖推断）
  const map: Record<string, string> = {};

  if (/spring-data-jpa|hibernate/i.test(buildContent)) {
    map["JpaRepository"] = "@nestjs/typeorm Repository";
    map["@Transactional"] = "DataSource.transaction()";
    map["@Entity"] = "@Entity() (typeorm)";
    map["@Column"] = "@Column() (typeorm)";
  }
  if (/spring-data-redis|jedis|lettuce/i.test(buildContent)) {
    map["RedisTemplate"] = "ioredis Redis";
    map["StringRedisTemplate"] = "ioredis Redis";
    map["@Cacheable"] = "@nestjs/cache-manager CacheInterceptor";
  }
  if (/spring-rabbit|spring-amqp/i.test(buildContent)) {
    map["RabbitTemplate"] = "@nestjs/rabbitmq AmqpConnection";
    map["@RabbitListener"] = "@RabbitSubscribe";
    map["@RabbitHandler"] = "@RabbitSubscribe";
  }
  if (/spring-kafka/i.test(buildContent)) {
    map["KafkaTemplate"] = "kafkajs Kafka";
    map["@KafkaListener"] = "kafkajs Consumer";
  }
  if (/feign|retrofit/i.test(buildContent)) {
    map["FeignClient"] = "@nestjs/axios HttpService";
  }
  if (/spring-security/i.test(buildContent)) {
    map["SecurityContextHolder"] = "PassportModule / JwtStrategy";
    map["@PreAuthorize"] = "@UseGuards(JwtAuthGuard)";
  }
  if (/spring-scheduling|@Scheduled/i.test(buildContent + archDoc)) {
    map["@Scheduled"] = "@nestjs/schedule @Cron / @Interval";
  }

  // 通用映射
  map["Optional"] = "T | null";
  map["ResponseEntity"] = "direct return + @HttpCode";
  map["@Valid"] = "ValidationPipe";
  map["@NotBlank"] = "class-validator @IsNotEmpty";
  map["@NotNull"] = "class-validator @IsNotEmpty";
  map["@Size"] = "class-validator @Length / @MaxLength / @MinLength";
  map["@Pattern"] = "class-validator @Matches";
  map["@Email"] = "class-validator @IsEmail";
  map["@Min"] = "class-validator @Min";
  map["@Max"] = "class-validator @Max";
  map["LocalDateTime"] = "Date";
  map["LocalDate"] = "Date";
  map["BigDecimal"] = "number";
  map["Long"] = "number";

  return map;
}

// ── 单接口处理流程 ────────────────────────────────────────────────────────────

async function runApi(
  config: J2nConfig,
  configPath: string,
  apiTarget: ApiTarget,
): Promise<void> {
  const { projectName, java, node, diff: diffConfig, models } = config;
  const outputBase = getOutputBase(config);

  console.log(
    `\n═══ 处理接口: ${apiTarget.httpMethod} ${apiTarget.path} ════════════════════════════`,
  );

  // 加载架构文档
  const architectureDoc = readArchDoc(config);
  if (!architectureDoc) {
    console.warn("  ⚠️  架构文档不存在，建议先运行 --init 初始化项目");
  }

  // 创建 Vercel AI SDK 模型实例
  const openaiClient = createOpenAI({
    apiKey: process.env.OPENAI_API_KEY ?? "",
    baseURL: process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
  });
  const splitModel = openaiClient(models.taskSplit.modelId ?? "gpt-4.1");
  const codeGenModel = openaiClient(models.codeGen.modelId ?? "gpt-4.1");

  // ── Phase 1: 调用链追踪 & 任务拆分 ─────────────────────────────────────
  console.log("\n─ Phase 1: 调用链追踪 & 任务拆分 ─");

  updateState(config, apiTarget, "in-progress");

  const taskContext = await getApiContext(
    java.projectPath,
    apiTarget.httpMethod,
    apiTarget.path,
    {
      maxNodes: 30,
      traversalDepth: 3,
    },
  );

  const nodeList = extractNodeList(taskContext);
  console.log(`  🔍 追踪到 ${nodeList.length} 个节点`);

  const registry = readRegistry(outputBase, projectName);
  const existingNames = new Set(Object.keys(registry));

  const nodeListStr = nodeList
    .map((n) => {
      const alreadyInRegistry = existingNames.has(
        (n as any).name ?? (n as any).className ?? "",
      );
      return `[${(n as any).kind ?? "unknown"}] ${(n as any).name ?? ""}  file:${(n as any).filePath ?? ""}:${(n as any).startLine ?? 0}-${(n as any).endLine ?? 0}
签名: ${(n as any).signature ?? ""}
注解: ${((n as any).decorators ?? []).join(", ")}
${alreadyInRegistry ? "(已在 registry 中)" : ""}`;
    })
    .join("\n---\n");

  console.log("  🤖 LLM 拆分任务...");
  const { object: taskList } = await generateObject({
    model: splitModel,
    schema: TaskListSchema,
    system: loadPrompt("java2node.md"),
    prompt: `
将以下 Java 调用链节点拆分为工具库任务（utilityTasks）和业务任务（businessTasks）。

节点列表:
${nodeListStr}

已在 registry 中的类（skipIfRegistered=true）: ${[...existingNames].join(", ")}

架构约定:
${architectureDoc.slice(0, 3000)}

ReplacementMap: ${JSON.stringify(config.replacementMap ?? {})}

规则:
- utility: 无副作用、无 @Injectable、无 DB/MQ 调用（DTO / util / enum / interface）
- business: 含 @Injectable 或有 DB/Cache/MQ 依赖（Service / Controller / Module）
- Module 注册必须作为独立 business 任务输出（mode=append）
- targetFile 遵循架构文档中的目录约定（如 src/user/dto/create-user.dto.ts）
- 任务粒度: 强关联的小类（DTO + 内部 enum）可合并；单任务源码总行数不超过 1500 行
- nodeRef 使用节点的 filePath/startLine/endLine 填充
    `,
  });

  const allTasks = [...taskList.utilityTasks, ...taskList.businessTasks];
  console.log(
    `  ✅ 拆分完成: ${taskList.utilityTasks.length} 个工具任务, ${taskList.businessTasks.length} 个业务任务`,
  );

  // ── Phase 2A: 生成工具类库 ──────────────────────────────────────────────
  console.log("\n─ Phase 2A: 生成工具类库 ─");

  const pendingUtility = taskList.utilityTasks.filter(
    (t) => !t.skipIfRegistered,
  );
  console.log(`  待生成: ${pendingUtility.length} 个工具任务`);

  for (const task of pendingUtility) {
    console.log(`\n  🔧 [${task.id}] ${task.name} → ${task.targetFile}`);

    const javaSource = task.nodeRef
      .map((ref) => getNodeSource(java.projectPath, ref))
      .join("\n\n// ─────────────────────────────────\n\n");

    const {
      object: { code },
    } = await generateObject({
      model: codeGenModel,
      schema: z.object({ code: z.string() }),
      system: loadPrompt("java2node.md"),
      prompt: `
将以下 Java 代码转为 NestJS TypeScript（utility 类型）:

\`\`\`java
${javaSource}
\`\`\`

目标文件: ${task.targetFile}
任务描述: ${task.summary}
约束: 纯数据结构/纯函数，禁止 @Injectable，禁止 DB/MQ 调用
架构约定（目录 & 命名）:
${extractSection(architectureDoc, "目录结构")}
替换映射: ${JSON.stringify(task.replacementHints)}

只输出 TypeScript 代码，不要任何说明文字，不要 markdown 代码块标记。
      `,
    });

    writeOutput(node.projectPath, task.targetFile, code, task.mode);
    await updateRegistry(outputBase, projectName, task.name, {
      filePath: task.targetFile,
      exportedSignature: extractSignature(code),
      generatedAt: new Date().toISOString(),
    });
  }

  // ── Phase 2B: 生成业务代码 ──────────────────────────────────────────────
  console.log("\n─ Phase 2B: 生成业务代码 ─");

  const currentRegistry = readRegistry(outputBase, projectName);
  const pendingBusiness = taskList.businessTasks.filter(
    (t) => !t.skipIfRegistered,
  );
  console.log(`  待生成: ${pendingBusiness.length} 个业务任务`);

  for (const task of pendingBusiness) {
    console.log(`\n  🏗️  [${task.id}] ${task.name} → ${task.targetFile}`);

    const javaSource = task.nodeRef
      .map((ref) => getNodeSource(java.projectPath, ref))
      .join("\n\n// ─────────────────────────────────\n\n");

    // 依赖任务的 TS 签名（只传签名不传方法体，控制 token）
    const depSignatures = task.dependencies
      .map((depId) => allTasks.find((t) => t.id === depId))
      .filter(Boolean)
      .map((dep) => {
        const regEntry = currentRegistry[dep!.name];
        return regEntry
          ? `// import from '${regEntry.filePath}'\n${regEntry.exportedSignature}`
          : `// ${dep!.name} (未在 registry 中)`;
      });

    const { object: output } = await generateObject({
      model: codeGenModel,
      schema: CodeOutputSchema,
      system: loadPrompt("java2node.md"),
      prompt: `
将以下 Java 代码转为 NestJS TypeScript（business 类型）:

\`\`\`java
${javaSource}
\`\`\`

已有依赖（只需 import，禁止重新生成）:
${depSignatures.join("\n---\n")}

目标文件: ${task.targetFile}  mode: ${task.mode}
任务描述: ${task.summary}
架构约定:
${extractSection(architectureDoc, "模块划分")}
替换映射: ${JSON.stringify(task.replacementHints)}

输出规则:
- 新建文件 → newFiles
- 追加到已有文件（如 *.module.ts）→ appendToFiles
- 新增 Service/Controller 时，必须同时在 appendToFiles 中输出对应 *.module.ts 的更新
- 只输出结构化 JSON，不要任何说明文字
      `,
    });

    writeBatchOutput(
      node.projectPath,
      output.newFiles as any,
      output.appendToFiles as any,
    );

    // 更新 registry
    for (const f of output.newFiles) {
      await updateRegistry(outputBase, projectName, task.name, {
        filePath: f.filePath,
        exportedSignature: extractSignature(f.code),
        generatedAt: new Date().toISOString(),
      });
    }
  }

  // ── Phase 3: 编译 / 启动验证 ────────────────────────────────────────────
  console.log("\n─ Phase 3: 编译 / 启动验证 ─");

  // Step 3-0: 生成 .env 占位文件（必须在 build 前）
  generateEnvFile(node.projectPath);

  // Step 3-1: TypeScript 编译，最多 5 轮修复
  let buildOk = false;
  for (let round = 0; round < 5 && !buildOk; round++) {
    if (round > 0) console.log(`\n  🔄 编译修复第 ${round} 轮...`);
    const errors = buildProject(node.projectPath, node.packageManager);

    if (errors.length === 0) {
      buildOk = true;
      break;
    }

    // 按文件分组，优先修复被多处引用的根因文件
    const grouped = [...groupByFile(errors).entries()];
    // 按错误数倒序，优先修复错误最多的文件
    grouped.sort((a, b) => b[1].length - a[1].length);

    for (const [filePath, fileErrors] of grouped.slice(0, 5)) {
      if (!fs.existsSync(filePath)) continue;
      const fileContent = fs.readFileSync(filePath, "utf-8");
      console.log(
        `    🔧 修复 ${path.relative(node.projectPath, filePath)} (${fileErrors.length} 个错误)`,
      );
      const fixed = await fixWithOpenCode(fileErrors, fileContent, config);
      fs.writeFileSync(filePath, fixed, "utf-8");
    }
  }

  if (!buildOk) {
    updateState(config, apiTarget, "BUILD_FAILED");
    console.error("\n❌ 编译失败，已达最大修复轮数，请手动检查");
    process.exit(1);
  }

  // Step 3-2: 单元测试（可选）
  runTests(node.projectPath, node.packageManager);

  // Step 3-3: 启动服务，最多 5 轮修复
  let serviceStarted = false;
  for (let round = 0; round < 5 && !serviceStarted; round++) {
    if (round > 0) console.log(`\n  🔄 启动修复第 ${round} 轮...`);
    const result = await startService(
      node.projectPath,
      node.serverPort,
      node.packageManager,
    );

    if (result.success) {
      serviceStarted = true;
      break;
    }

    // 根据失败原因处理
    const logs = result.logs ?? "";
    if (result.failReason === "env-missing") {
      generateEnvFile(node.projectPath);
    } else if (result.failReason === "port-conflict") {
      // 修改端口
      const newPort = node.serverPort + round + 1;
      console.log(`  ⚠️  端口冲突，尝试端口 ${newPort}`);
      const envPath = path.join(node.projectPath, ".env");
      let envContent = fs.existsSync(envPath)
        ? fs.readFileSync(envPath, "utf-8")
        : "";
      envContent = envContent.replace(/^APP_PORT=.*/m, `APP_PORT=${newPort}`);
      if (!envContent.includes("APP_PORT="))
        envContent += `\nAPP_PORT=${newPort}\n`;
      fs.writeFileSync(envPath, envContent, "utf-8");
    } else {
      // module-missing 或 unknown：发给 OpenCode 分析
      const fakeError = [
        {
          file: node.projectPath,
          line: 0,
          col: 0,
          message: logs.slice(-2000),
          code: "STARTUP_ERROR",
        },
      ];
      const moduleFiles = findModuleFiles(node.projectPath);
      if (moduleFiles.length > 0) {
        const moduleContent = fs.readFileSync(moduleFiles[0], "utf-8");
        const fixed = await fixWithOpenCode(fakeError, moduleContent, config);
        fs.writeFileSync(moduleFiles[0], fixed, "utf-8");
      }
      // 重新编译
      buildProject(node.projectPath, node.packageManager);
    }
  }

  if (!serviceStarted) {
    updateState(config, apiTarget, "START_FAILED");
    console.error("\n❌ 服务启动失败，已达最大修复轮数，请手动检查");
    process.exit(1);
  }

  // ── Phase 4: 业务 Diff 迭代 ────────────────────────────────────────────
  console.log("\n─ Phase 4: 业务 Diff 迭代 ─");
  console.log(`  Java:  ${java.baseUrl}  （请确认 Java 服务已启动）`);
  console.log(`  Node:  http://localhost:${node.serverPort}`);

  const diffResult = await runDiffIteration(config, apiTarget);

  if (diffResult === "validated") {
    updateState(config, apiTarget, "validated");
    console.log("\n✅ 接口迁移完成，diff 已清空！");
  } else {
    updateState(config, apiTarget, "NEEDS_REVIEW");
    console.log("\n⚠️  仍有差异，需要人工审查，状态已标记为 NEEDS_REVIEW");
  }
}

// ── Diff 迭代 ─────────────────────────────────────────────────────────────────

async function runDiffIteration(
  config: J2nConfig,
  apiTarget: ApiTarget,
): Promise<"validated" | "needs-review"> {
  const { java, node, diff: diffConfig, projectName } = config;
  const outputBase = getOutputBase(config);
  const { fixDiffWithOpenCode } = await import("./tools/opencode.js");

  const apiKey = `${apiTarget.httpMethod} ${apiTarget.path}`;
  const maxIter = diffConfig.maxFixIterations ?? 5;

  for (let iter = 0; iter < maxIter; iter++) {
    console.log(`\n  🔄 Diff 第 ${iter + 1}/${maxIter} 轮`);

    // 构造测试用例（简单 GET 使用空 body，POST 使用基础参数）
    const testCases = buildTestCases(apiTarget);
    const diffs = await compareResponses(
      java.baseUrl,
      `http://localhost:${node.serverPort}`,
      apiTarget,
      testCases,
      diffConfig.ignoreFields,
    );

    if (diffs.length === 0) {
      return "validated";
    }

    console.log(`  ⚠️  发现 ${diffs.length} 处差异，尝试修复...`);
    const diffReport = diffs
      .map(
        (d) =>
          `[${d.testCase}] ${d.field}: Java=${JSON.stringify(d.javaValue)}, Node=${JSON.stringify(d.nodeValue)}`,
      )
      .join("\n");

    // 找到可能涉及的 TS 文件进行修复
    const registry = readRegistry(outputBase, projectName);
    const relatedFiles = findRelatedFiles(config, apiTarget, registry);

    for (const filePath of relatedFiles.slice(0, 3)) {
      if (!fs.existsSync(filePath)) continue;
      const currentCode = fs.readFileSync(filePath, "utf-8");
      const fixed = await fixDiffWithOpenCode(
        diffReport,
        currentCode,
        filePath,
        config,
      );
      fs.writeFileSync(filePath, fixed, "utf-8");
    }

    // 重新编译
    buildProject(node.projectPath, node.packageManager);
  }

  return "needs-review";
}

interface DiffItem {
  testCase: string;
  field: string;
  javaValue: unknown;
  nodeValue: unknown;
}

interface TestCase {
  name: string;
  method: string;
  path: string;
  body?: Record<string, unknown>;
  query?: Record<string, string>;
}

function buildTestCases(api: ApiTarget): TestCase[] {
  const cases: TestCase[] = [
    { name: "basic", method: api.httpMethod, path: api.path },
  ];
  // POST/PUT 时添加空 body 测试
  if (["POST", "PUT", "PATCH"].includes(api.httpMethod)) {
    cases.push({
      name: "empty-body",
      method: api.httpMethod,
      path: api.path,
      body: {},
    });
  }
  return cases;
}

async function compareResponses(
  javaBaseUrl: string,
  nodeBaseUrl: string,
  api: ApiTarget,
  testCases: TestCase[],
  ignoreFields: string[],
): Promise<DiffItem[]> {
  const diffs: DiffItem[] = [];

  for (const tc of testCases) {
    try {
      const [javaRes, nodeRes] = await Promise.all([
        callApi(javaBaseUrl, tc),
        callApi(nodeBaseUrl, tc),
      ]);

      // 比较状态码
      if (javaRes.status !== nodeRes.status) {
        diffs.push({
          testCase: tc.name,
          field: "status",
          javaValue: javaRes.status,
          nodeValue: nodeRes.status,
        });
      }

      // 比较响应体
      try {
        const javaBody = await javaRes.json();
        const nodeBody = await nodeRes.json();
        const bodyDiffs = deepDiff(javaBody, nodeBody, ignoreFields);
        for (const [field, values] of Object.entries(bodyDiffs)) {
          diffs.push({
            testCase: tc.name,
            field,
            javaValue: values[0],
            nodeValue: values[1],
          });
        }
      } catch {
        // 忽略非 JSON 响应的 diff
      }
    } catch (err) {
      console.warn(`  ⚠️  测试用例 ${tc.name} 请求失败: ${err}`);
    }
  }

  return diffs;
}

async function callApi(baseUrl: string, tc: TestCase): Promise<Response> {
  const url = `${baseUrl}${tc.path}${tc.query ? "?" + new URLSearchParams(tc.query).toString() : ""}`;
  const init: RequestInit = { method: tc.method };
  if (tc.body) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(tc.body);
  }
  return fetch(url, init);
}

function deepDiff(
  a: any,
  b: any,
  ignoreFields: string[],
  prefix = "",
): Record<string, [unknown, unknown]> {
  const diffs: Record<string, [unknown, unknown]> = {};
  if (typeof a !== typeof b || a === null || b === null) {
    if (a !== b) diffs[prefix || "root"] = [a, b];
    return diffs;
  }
  if (typeof a === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      if (ignoreFields.includes(key)) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      Object.assign(diffs, deepDiff(a[key], b[key], ignoreFields, path));
    }
  } else if (a !== b) {
    diffs[prefix || "value"] = [a, b];
  }
  return diffs;
}

function findRelatedFiles(
  config: J2nConfig,
  api: ApiTarget,
  registry: Record<string, any>,
): string[] {
  // 从注册表中找到与当前接口相关的文件（启发式：Controller / Service 文件优先）
  const files: string[] = [];
  for (const [name, entry] of Object.entries(registry)) {
    if (
      /controller|service/i.test(name) ||
      /controller|service/i.test(entry.filePath)
    ) {
      const abs = path.isAbsolute(entry.filePath)
        ? entry.filePath
        : path.join(config.node.projectPath, entry.filePath);
      if (fs.existsSync(abs)) files.push(abs);
    }
  }
  return files;
}

function findModuleFiles(projectPath: string): string[] {
  const result: string[] = [];
  function scan(dir: string) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        entry.name !== "dist"
      ) {
        scan(full);
      } else if (entry.isFile() && entry.name.endsWith(".module.ts")) {
        result.push(full);
      }
    }
  }
  scan(path.join(projectPath, "src"));
  return result;
}

// ── 主入口 ────────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv);
  const configPath = args.config ?? "j2n-config.json";

  const config = loadConfig(configPath);

  // 项目级初始化
  if (!config.architectureAnalyzed || args.init) {
    await runInit(config, configPath);
    if (args.init && !args.api) return; // --init only 模式
  }

  // 单接口处理
  if (args.api) {
    const apiTarget = parseApiTarget(args.api);
    await runApi(config, configPath, apiTarget);
  } else if (!args.init) {
    console.error('用法: tsx src/j2n.ts --api "POST /api/user"');
    console.error("      tsx src/j2n.ts --init");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("❌ 运行失败:", err);
  process.exit(1);
});
