# 架构方案 v2

> v1 保留在 `j2n-architecture.md`，本文件为迭代版本。
>
> **v2 核心改进**：
> 1. 显式项目配置（`j2n-config.json`），`project-name` 贯穿全流程
> 2. 初始化阶段新增"项目架构分析"，生成 `j2n-{project-name}.md` 作为后续生成的"宪法"
> 3. 单接口追踪完毕后拆分为**工具类库任务**和**业务任务**，先库后业务，避免上下文爆炸
> 4. 代码生成后先编译/测试/启动验证，再进入业务 diff 迭代

---

## 整体架构

```mermaid
flowchart TB
    subgraph Config["配置层"]
        CF[j2n-config.json\nproject-name / 路径 / 端口 / 忽略字段]
    end

    subgraph Init["项目级初始化（首次运行）"]
        I1[构建 CodeGraph 索引]
        I2[分析 Java 项目架构\n→ j2n-{project-name}.md]
        I3[analyzeDependencies\n生成 ReplacementMap]
    end

    subgraph Trace["单接口追踪"]
        TR1[checkRegistry]
        TR2[getApiContext\n调用链追踪 maxNodes=30]
        TR3[splitTasks\n拆分为工具任务 + 业务任务]
    end

    subgraph GenLib["生成阶段 A — 工具类库"]
        GL1[generateLibCode\n每个工具任务独立执行]
        GL2[writeOutput]
        GL3[updateRegistry]
    end

    subgraph GenBiz["生成阶段 B — 业务代码"]
        GB1[generateBizCode\n引用已有库，只生成业务层]
        GB2[writeOutput / appendToFiles]
        GB3[updateRegistry]
    end

    subgraph Validate["验证阶段"]
        V1[buildProject\nnpm run build]
        V2[runTests\nnpm test]
        V3[startService\n启动 NestJS + healthcheck]
        V4[fixBuildErrors\n编译/启动错误修复迭代]
    end

    subgraph Diff["业务 Diff 迭代"]
        D1[diffOutputs\n双服务相同请求对比]
        D2[fixNodeCode\n最小化 diff 修复]
        D3[re-diff → 最多 N 轮]
    end

    CF --> Init
    I1 --> I2 --> I3
    I3 --> Trace
    Trace --> GenLib --> GenBiz --> Validate
    V1 -->|编译失败| V4 --> V1
    V3 -->|启动失败| V4
    V3 -->|启动成功| Diff
    D1 -->|有 diff| D2 --> D3
    D3 -->|仍有 diff| REVIEW[NEEDS_REVIEW]
    D3 -->|diff 清空| DONE[validated ✓]
```

---

## 配置文件 `j2n-config.json`

项目根目录下，**首次运行前手动创建**，后续 Agent 会自动追加 `replacementMap` 等运行时产物。

```jsonc
{
  // ── 必填：项目标识 ──
  "projectName": "user-api",

  // ── Java 侧（分析源码用，不启动服务）──
  "java": {
    "projectPath": "/workspace/taij2n/j2n-java/user-api",
    "basePackage": "com.example.userapi",
    "buildTool": "maven",              // maven | gradle
    "baseUrl": "http://localhost:8080" // Java 服务地址（用户自行启动，diff 时直接调用）
  },

  // ── Node.js 侧（已存在的 NestJS 项目，agent 向其追加代码）──
  "node": {
    "projectPath": "/workspace/taij2n/output/user-api",
    "serverPort": 3000,
    "packageManager": "pnpm"           // npm | pnpm | yarn
  },

  // ── 模型配置（不同任务可使用不同模型）──
  "models": {
    // 通过 Vercel AI SDK generateObject 调用（需 OpenAI 兼容接口）
    "taskSplit":  { "provider": "openai", "modelId": "gpt-4.1" },
    "codeGen":    { "provider": "openai", "modelId": "gpt-4.1" },
    // 通过 OpenCode session.prompt 调用（长上下文、代码修复）
    "archAnalysis": { "providerID": "ada", "modelID": "ada-claude-sonnet-4-6" },
    "fix":          { "providerID": "ada", "modelID": "ada-claude-sonnet-4-6" },
    "diff":         { "providerID": "ada", "modelID": "ada-claude-haiku-4-5" }
  },

  // ── 验证行为 ──
  "diff": {
    "ignoreFields": ["timestamp", "traceId", "requestId", "createdAt", "updatedAt"],
    "maxFixIterations": 5
  },

  // ── 运行时自动生成（勿手动修改）──
  "replacementMap": {},
  "architectureAnalyzed": false
}
```

---

## 执行流程

### 项目级初始化（首次运行，`architectureAnalyzed=false` 时触发）

#### Step 1 · 构建 CodeGraph 索引

```
检查 {java.projectPath}/.codegraph 是否存在
  → 不存在: CodeGraph.open(java.projectPath) + indexAll()
  → 存在:   直接复用
```

#### Step 2 · 项目架构分析 → `j2n-{projectName}.md`

```
analyzeArchitecture(java.projectPath, projectName)

分析维度：
  [目录结构]
    扫描顶层包结构，识别 controller / service / repository / dto / entity /
    config / util / mq / interceptor / filter 等层级及命名规范

  [模块划分]
    识别 Spring @Configuration 类，梳理模块边界
    识别 @RestController 路由前缀，梳理 API 分组

  [上下游调用方式]
    数据库: JPA / MyBatis / JDBC → 对应 TypeORM / Prisma / Drizzle
    缓存:   @Cacheable / RedisTemplate → 对应 cache-manager / ioredis
    消息队列: RabbitMQ / Kafka → 对应 @nestjs/rabbitmq / kafkajs
    外部 HTTP: RestTemplate / Feign → 对应 axios + HttpModule
    定时任务: @Scheduled → 对应 @nestjs/schedule

  [配置读取方式]
    @Value / @ConfigurationProperties → ConfigModule + process.env / config()
    多环境 profile → .env.development / .env.production

  [异常处理方式]
    @ControllerAdvice / @ExceptionHandler → NestJS ExceptionFilter
    自定义异常体系 → 对应 HttpException 扩展类

  [认证鉴权方式]
    Spring Security / JWT Filter → PassportModule / JwtStrategy

→ 输出: j2n-{projectName}.md（Markdown，包含每个维度的发现和对应 NestJS 映射方案）
→ 更新 j2n-config.json: architectureAnalyzed = true
```

`j2n-{projectName}.md` 结构示例：

```markdown
# {projectName} 架构分析报告

## 目录结构 & 命名规范
| Java 层 | 路径 | NestJS 对应 | 备注 |
|---------|------|------------|------|
| Controller | controller/*.java | *.controller.ts | 路由前缀保持一致 |
| Service | service/*.java | *.service.ts | 业务逻辑 |
| ...

## 模块划分
- UserModule: UserController + UserService + UserRepository
- EmailModule: EmailController + EmailConsumer + EmailProducer

## 上下游调用方式
- 数据库: JPA → TypeORM (已确定)
- 缓存: RedisTemplate → ioredis + cache-manager
- MQ: RabbitMQ → @nestjs/rabbitmq

## 配置读取
- Spring Profile → .env + ConfigModule
- @Value("${key}") → process.env.KEY

## 异常处理
- GlobalExceptionHandler → AllExceptionsFilter

## ReplacementMap（运行时依赖）
（由 analyzeDependencies 填充，见 j2n-config.json）
```

#### Step 3 · 依赖分析 → ReplacementMap

```
analyzeDependencies(java.projectPath)
  → 扫描 pom.xml / build.gradle 提取第三方库清单
  → 结合 j2n-{projectName}.md 的上下游识别结果
  → 生成完整 ReplacementMap（参见 v1 的映射表）
  → 持久化到 j2n-config.json.replacementMap
```

---

### 单接口处理流程

> 调用：`tsx src/j2n.ts --api "POST /api/user"`
>
> 共享同一 `j2n-config.json` 和 `generated-registry.json`

#### Phase 1 · 调用链追踪 & 任务拆分

```
// ① 先追踪调用链，拿到节点列表
agent 调用 getApiContext(targetApi)
  → cg.buildContext(`${method} ${path}`, { maxNodes: 30, includeCode: true, format: 'json', traversalDepth: 3 })
  → 返回 CodeGraph 原生 TaskContext：
      taskContext.subgraph.nodes: Map<id, Node>  // 含 filePath / startLine / endLine / kind / signature
      taskContext.codeBlocks: CodeBlock[]        // 关键节点的源码内容
      taskContext.entryPoints: Node[]            // 语义搜索化出的入口节点
  → 对 registry 中已存在的类，从 codeBlocks 中移除其内容（仅保留 Node 元数据）

// ② 用节点列表查询 registry，识别已生成的类
agent 调用 checkRegistry(nodeClassNames: string[])
  → 读取 generated-registry.json
  → 过滤 nodes 中已存在的类
  → 返回: {
      existing: [{ className, filePath, exportedSignature }],
      missing:  [className]   // 需要新生成的
    }

// ③ LLM 拆分任务（用 generateObject 输出结构化 JSON，而非 generateText）
agent 调用 splitTasks(nodes, existingRegistry)
  // 实现: generateObject({ schema: TaskListSchema, prompt: ... })
  // 输入: 节点列表（含 kind / signature / sourceCode）+ 已有 registry
  // LLM 判断每个节点的分类和依赖关系，输出结构化任务列表

  任务类型 A — 工具类库（优先生成）:
    - DTO / interface / enum（无业务逻辑，纯数据结构）
    - util 函数（纯函数，无依赖注入，无副作用）
    - 通用 exception / filter / decorator / guard
    - mapper / transformer（数据转换，无 DB 调用）

  任务类型 B — 业务代码（依赖 A 完成后生成）:
    - Service 方法（含 DB / Cache / MQ 调用，有 @Injectable）
    - Controller 路由方法（引用 Service + DTO）
    - Module 注册（将新 Service/Controller 注册到 NestJS 模块）

  → 每个任务结构 (Task):
    {
      id: "task-001",
      type: "utility" | "business",
      name: "CreateUserDto",
      nodeRef: [{                   // ← 支持多节点合并（强关联小类合为一个任务）
        className: "CreateUserRequest",
        filePath: "src/main/java/.../dto/CreateUserRequest.java",
        startLine: 10, endLine: 35
      }],
      summary: "用户创建请求 DTO，含 email/password/name 字段及 @NotBlank 校验",
      dependencies: ["task-000"], // B 类任务引用的 A 类任务 id
      targetFile: "src/user/dto/create-user.dto.ts",
      mode: "create" | "append",   // 新建 or 追加到已有文件
      // mode=append 时追加位置约定：在目标文件最后一个 } 之前插入
      // 目标文件需包含 // [j2n:append] 占位注释，或使用末尾 } 定位
      skipIfRegistered: true        // already in registry → 跳过生成
    }

  → 返回: { utilityTasks: Task[], businessTasks: Task[] }
  // 已在 registry 中的节点直接 skipIfRegistered=true，不进入后续生成阶段
```

#### Phase 2A · 生成工具类库

```
for each task in utilityTasks.filter(t => !t.skipIfRegistered) (串行):

  // 按需从 CodeGraph 获取源码（不在 Task 结构里内嵌）
  javaSource = getNodeSource(task.nodeRef.className)
  // CodeGraph.getNode(className).sourceCode（已在 getApiContext 时缓存）

  // 用 generateObject 而非 generateText，强制结构化输出
  { code } = await generateObject({
    schema: z.object({ code: z.string() }),
    prompt: `
      将以下 Java 代码转换为 NestJS TypeScript：
      Java 源码: ${javaSource}
      目标文件: ${task.targetFile}
      类型: utility（纯数据结构/纯函数，禁止 @Injectable，禁止 DB/MQ 调用）
      架构约定: [j2n-${projectName}.md → 目录结构 & 命名规范章节]
      替换映射: ${JSON.stringify(task.replacementHints)}
    `
  })

  writeOutput(task.targetFile, code, task.mode)
  // mode=create: fs.writeFileSync
  // mode=append: 在文件末尾 } 之前插入（定位: 读取文件，找最后一个 }，在其前插入）

  updateRegistry(task.name, { filePath: task.targetFile, exportedSignature: extractSignature(code) })
  // 立即写入，后续任务可查到
```

#### Phase 2B · 生成业务代码

```
for each task in businessTasks.filter(t => !t.skipIfRegistered) (串行):

  javaSource = getNodeSource(task.nodeRef.className)

  // 获取依赖任务的 TS 类型签名（只传签名，不传方法体，控制 token）
  depSignatures = task.dependencies.map(depId => {
    const depTask = allTasks.find(t => t.id === depId)
    return registry.get(depTask.name).exportedSignature  // 从 registry 取签名
  })

  { newFiles, appendToFiles } = await generateObject({
    schema: CodeOutputSchema,  // z.object({ newFiles: [...], appendToFiles: [...] })
    prompt: `
      将以下 Java 代码转换为 NestJS TypeScript 业务层：
      Java 源码: ${javaSource}
      已有依赖库（禁止重新生成，只 import）:
        ${depSignatures.map(s => s.filePath + '\n' + s.signature).join('\n---\n')}
      目标文件: ${task.targetFile}  mode: ${task.mode}
      架构约定: [j2n-${projectName}.md → 模块划分章节]
      替换映射: ${JSON.stringify(task.replacementHints)}
      Module 注册: 若生成新 Service/Controller，必须同时输出对应 *.module.ts 的更新
    `
  })

  writeOutput(newFiles, appendToFiles)
  updateRegistry(...)
```

#### Phase 3 · 编译 / 测试 / 启动验证

> **目标**：在进入业务 diff 之前，确保 Node.js 服务能正常编译和启动。
> Phase 3 是 Phase 4 的硬前提，服务起不来 diff 无法执行。

```
// Step 3-0: 扫描生成代码中的 process.env.* 引用，生成 .env（启动前必做）
generateEnvFile(node.projectPath)
  → 递归扫描 output/src/**/*.ts，正则匹配 process\.env\.(\w+)
  → 对每个 ENV_KEY 生成占位值（字符串类型 → "placeholder"，数字类型 → "0"）
  → 写入 node.projectPath/.env（已有同名 key 则不覆盖）
  → 示例: JWT_SECRET=placeholder  APP_PORT=3000  REDIS_HOST=localhost
  // 无 .env 时 ConfigModule validateSchema 会拒绝启动，这是最常见的启动失败原因

// Step 3-1: TypeScript 编译
buildProject(node.projectPath, node.packageManager)
  → 执行: {pm} run build
  → 返回结构化错误列表: BuildError[] = [{ file, line, col, message, code }]
  → 若有错误:
      // 按文件分组，优先修复被多处引用的 root cause 文件
      grouped = groupByFile(errors)  // Map<filePath, BuildError[]>
      for each [filePath, fileErrors] of grouped (最多处理前5个文件/轮):
        fixBuildError(fileErrors, readFile(filePath))
          → 将错误列表 + 文件内容发给 OpenCode
          → OpenCode 输出最小化修复（类型错误 / 导入路径 / 缺少 export 等）
          → 写入修复
      重新 buildProject，最多 5 轮，仍失败则标记 BUILD_FAILED 退出

// Step 3-2: 单元测试（可选，无测试文件则跳过）
runTests(node.projectPath)
  → 检查是否存在 **/*.spec.ts，无则跳过
  → 执行: {pm} test
  → 捕获失败，fixBuildError 处理，最多 3 轮

// Step 3-3: 启动服务
startService(node.projectPath, node.serverPort)
  → 执行: {pm} run start:dev（spawn 子进程，保存 pid）
  → 轮询 GET http://localhost:{node.serverPort}/health，间隔 2s，超时 30s
  → 超时则读取子进程 stderr/stdout（最后 100 行）
  → 若启动失败:
      常见原因分类（按日志关键词匹配）:
        "Cannot resolve dependencies"  → Module 注册缺失，fixBuildError 修复 *.module.ts
        "validation failed"            → .env 缺少必填字段，补充 generateEnvFile
        "EADDRINUSE"                   → 端口冲突，修改 .env APP_PORT 换端口
        其他                           → 将日志发给 OpenCode 分析修复
      修复后重新 startService，最多 5 轮，仍失败则标记 START_FAILED 退出

  → 服务启动成功（/health 返回 200）→ 进入 Phase 4
```

#### Phase 4 · 业务 Diff 迭代

```
// Java 服务由用户自行启动，agent 不管理 Java 进程。
// java.baseUrl 配置具体地址，可以是本地、容器或远程环境。

agent 调用 diffOutputs(targetApi, testCases)
  → 构造测试用例（正常入参 / 边界值 / 异常入参）
  → 并发向 java.baseUrl 和 Node 服务发送相同请求
  → 对比:
      - HTTP 状态码
      - 响应体 JSON 结构和字段值（忽略 diff.ignoreFields 中的动态字段）
      - 错误码和错误信息格式

  → 若存在 diff:
      agent 调用 fixNodeCode(diff, currentCode, apiContext)
        → 分析 diff 定位具体差异点
        → OpenCode 最小化修复（不重写整个文件）
        → 写入修复后文件
      再次 diffOutputs，最多 diff.maxFixIterations 轮

  → 仍有 diff: 标记 NEEDS_REVIEW，写入 j2n-state.json
  → diff 清空: 更新 j2n-state.json 状态为 validated
```

---

## 关键设计决策（v2 新增/变更）

| 决策点 | v1 | v2 | 理由 |
|---|---|---|---|
| 项目配置 | 硬编码路径 | `j2n-config.json` 显式配置 | `project-name` 贯穿全流程，支持多项目 |
| 模型配置 | 无 | `models` 分任务配置不同模型 | 不同阶段对模型能力要求不同，可用小模型降低成本 |
| 架构理解 | ReplacementMap 隐式推断 | 显式生成 `j2n-{projectName}.md` | LLM 生成时有明确架构规范参照，减少幻觉 |
| 任务粒度 | 接口维度整体生成 | 接口内再拆分为工具库/业务任务 | 每个任务上下文 <500 行，避免 context 爆炸 |
| 节点源码获取 | 无 | `readFileLines(filePath, startLine, endLine)` | CodeGraph Node 含源码行号，直接读文件，无需额外 API |
| NestJS 项目 | 未定义 | **已存在**，agent 只追加代码 | 去掉脚手架复杂度，专注于代码转换 |
| 验证顺序 | 直接进 diff | 先编译→测试→启动，再 diff | diff 迭代前确保服务可运行，避免无效 diff |
| Java 服务 | 未定义 | `java.baseUrl` 配置，**用户自行启动** | agent 不管理 Java 进程，可是本地/容器/远程 |

---

## 项目文件结构（v2）

```
mp-agent/src/
├── j2n.ts                      ← 主 Agent 入口
├── types.ts                    ← 共享类型 + Zod schema
│                                  ContextNode / ContextResult / Task / TaskListSchema
│                                  RegistryEntry / BuildError / CodeOutputSchema
├── tools/
│   ├── codegraph.ts            ← getApiContext（返回 ContextResult）
│   │                              getNodeSource（按需拉取 Java 源码）
│   ├── opencode.ts             ← fixWithOpenCode（编译/运行时/diff 错误修复）
│   ├── registry.ts             ← readRegistry / updateRegistry
│   ├── output.ts               ← writeOutput（create/append，append 定位末尾 }）
│   │                              extractSignature（正则提取 export 签名行）
│   ├── runner.ts               ← generateEnvFile / buildProject / runTests
│   │                              startService（spawn + /health 轮询 + 日志分类）
│   └── config.ts               ← loadConfig / saveConfig（读写 j2n-config.json）
├── prompts/
│   ├── java2node.md            ← 系统提示词（Java→NestJS 规范 + splitTasks 分类规则）
│   ├── arch-analysis.md        ← 架构分析提示词
│   └── fix-error.md            ← 编译/运行错误修复提示词

// 运行时产物
output/{projectName}/
├── j2n-{projectName}.md        ← 项目架构分析报告（初始化时生成）
├── generated-registry.json     ← 已生成类/文件注册表
├── j2n-state.json              ← 接口转换状态
└── src/                        ← 生成的 NestJS 项目
```

---

## 核心类型定义（types.ts）

```typescript
// types.ts
import type { TaskContext, Node } from '@colbymchenry/codegraph-linux-arm64/lib/dist/types';
import { z } from 'zod';

// getApiContext 直接返回 CodeGraph 原生 TaskContext，无需自定义 ContextResult
// TaskContext.subgraph.nodes: Map<string, Node>（含 filePath/startLine/endLine/kind/signature）
// TaskContext.codeBlocks: CodeBlock[]（含 content 源码）
export type { TaskContext, Node };

// getNodeSource = readFileLines(path.join(java.projectPath, node.filePath), node.startLine, node.endLine)

export const TaskSchema = z.object({
  id: z.string(),
  type: z.enum(['utility', 'business']),
  name: z.string(),
  nodeRef: z.array(z.object({  // 支持多节点合并
    className: z.string(),
    filePath: z.string(),
    startLine: z.number(),
    endLine: z.number(),
  })),
  summary: z.string(),
  dependencies: z.array(z.string()),
  targetFile: z.string(),
  mode: z.enum(['create', 'append']),
  skipIfRegistered: z.boolean(),
  replacementHints: z.record(z.string()),
});

export const TaskListSchema = z.object({
  utilityTasks: z.array(TaskSchema),
  businessTasks: z.array(TaskSchema),
});

export type Task = z.infer<typeof TaskSchema>;

export interface RegistryEntry {
  filePath: string;
  exportedSignature: string;
  generatedAt: string;
}

export interface BuildError {
  file: string; line: number; col: number; message: string; code: string;
}

export const CodeOutputSchema = z.object({
  newFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
  appendToFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
});
```

---

## 核心 Agent 伪代码（v2）

```typescript
// j2n.ts — 调用: tsx src/j2n.ts --api "POST /api/user"

import { generateText, generateObject } from 'ai';
import { openai } from '@ai-sdk/openai';
import { z } from 'zod';
import { TaskListSchema } from './types';
import { loadConfig, saveConfig } from './tools/config';
import { getNodeSource } from './tools/codegraph';
import { readRegistry, updateRegistry } from './tools/registry';
import { writeOutput } from './tools/output';
import { generateEnvFile, buildProject, runTests, startService } from './tools/runner';

const config = loadConfig('j2n-config.json');
const { projectName, java, node, diff: diffConfig } = config;

// ── 项目级初始化（首次运行）────────────────────────────────────
if (!config.architectureAnalyzed) {
  await generateText({
    model: openai('claude-sonnet-4-6'),
    tools: { buildCodeGraphIndex, analyzeArchitecture, analyzeDependencies },
    maxSteps: 20,
    system: loadPrompt('arch-analysis.md'),
    prompt: `
      项目名: ${projectName}，Java 路径: ${java.projectPath}
      依次执行:
      1. buildCodeGraphIndex
      2. analyzeArchitecture → output/${projectName}/j2n-${projectName}.md
      3. analyzeDependencies → 持久化到 j2n-config.json.replacementMap
    `
  });
  // analyzeArchitecture 工具内部调用 saveConfig({ architectureAnalyzed: true })
}

// ── 单接口：调用链追踪 ─────────────────────────────────────────
const targetApi = parseArgs(process.argv);       // { httpMethod, path }
const architectureDoc = readFile(`output/${projectName}/j2n-${projectName}.md`);

// ① 追踪调用链，format:'json' 返回 TaskContext（CodeGraph 原生类型）
// TaskContext.subgraph.nodes: Map<string, Node>（含 filePath/startLine/endLine）
// TaskContext.codeBlocks: CodeBlock[]（含实际源码 content）
const taskContext: TaskContext = await cg.buildContext(
  `${targetApi.httpMethod} ${targetApi.path}`,
  { maxNodes: 30, includeCode: true, format: 'json', traversalDepth: 3 }
);

// ② 查询 registry，标记已存在的节点
const registry = readRegistry(projectName);
const existingNames = new Set(Object.keys(registry));

// nodeList 来自 TaskContext.subgraph.nodes
const nodeList = [...taskContext.subgraph.nodes.values()];
// 已注册的节点移除 codeBlock，仅保留元数据（节省 token）

// ③ generateObject 拆分任务
// 模型由 config.models.taskSplit 指定，走 Vercel AI SDK（支持 schema 强制输出）
const splitModel = createOpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL })(config.models.taskSplit.modelId);

// Node 类型含 filePath/startLine/endLine，getNodeSource 直接读文件行范围
const nodeList = [...taskContext.subgraph.nodes.values()];

const { object: taskList } = await generateObject({
  model: splitModel,
  schema: TaskListSchema,
  system: loadPrompt('java2node.md'),
  prompt: `
    将以下 Java 调用链节点拆分为工具库任务和业务任务。
    节点列表:
    ${nodeList.map(n =>
      `[${n.kind}] ${n.name}  file:${n.filePath}:${n.startLine}-${n.endLine}
签名: ${n.signature ?? ''}
注解: ${(n.decorators ?? []).join(', ')}`
    ).join('\n---\n')}
    已在 registry 中的类（skipIfRegistered=true）: ${[...existingNames].join(', ')}
    架构约定: ${architectureDoc}
    ReplacementMap: ${JSON.stringify(config.replacementMap)}
    规则:
    - utility: 无副作用、无 @Injectable、无 DB/MQ 调用
    - business: 含 @Injectable 或有 DB/Cache/MQ 依赖
    - Module 注册必须作为独立 business 任务输出（mode=append）
    - targetFile 遵循架构文档中的目录约定
    - 任务粒度: 优先按独立性拆分（互不依赖 → 各自一个任务）；
      强关联的小类（如 DTO + 其内部 enum + validator）可合并为一个任务；
      单个任务合并后源码总行数不超过 1500 行，超出则强制拆分
  `
});

const allTasks = [...taskList.utilityTasks, ...taskList.businessTasks];

// ── Phase 2A: 生成工具类库 ─────────────────────────────────────
for (const task of taskList.utilityTasks.filter(t => !t.skipIfRegistered)) {
  // 合并多个节点的源码，按顺序拼接
  const javaSource = task.nodeRef
    .map(ref => readFileLines(path.join(java.projectPath, ref.filePath), ref.startLine, ref.endLine))
    .join('\n\n');

  const codeGenModel = createOpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL })(config.models.codeGen.modelId);
  const { object: { code } } = await generateObject({
    model: codeGenModel,
    schema: z.object({ code: z.string() }),
    prompt: `
      将 Java 代码转为 NestJS TypeScript（utility 类型）:
      ${javaSource}
      目标文件: ${task.targetFile}
      约束: 纯数据结构/纯函数，禁止 @Injectable，禁止 DB/MQ 调用
      架构约定（目录&命名）: ${extractSection(architectureDoc, '目录结构')}
      替换映射: ${JSON.stringify(task.replacementHints)}
    `
  });

  writeOutput(node.projectPath, task.targetFile, code, task.mode);
  // mode=append: 定位文件末尾最后一个 }，在其前插入 code
  updateRegistry(projectName, task.name, {
    filePath: task.targetFile,
    exportedSignature: extractSignature(code),  // 正则提取 export class/function 签名行
    generatedAt: new Date().toISOString(),
  });
}

// ── Phase 2B: 生成业务代码 ─────────────────────────────────────
for (const task of taskList.businessTasks.filter(t => !t.skipIfRegistered)) {
  const javaSource = task.nodeRef
    .map(ref => readFileLines(path.join(java.projectPath, ref.filePath), ref.startLine, ref.endLine))
    .join('\n\n');

  // 依赖任务的 TS 签名（非方法体，控制 token）
  const depSignatures = task.dependencies
    .map(depId => allTasks.find(t => t.id === depId)!)
    .map(dep => ({ importPath: dep.targetFile, signature: registry[dep.name]?.exportedSignature ?? '' }));

  const { object: output } = await generateObject({
    model: codeGenModel,
    schema: z.object({
      newFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
      appendToFiles: z.array(z.object({ filePath: z.string(), code: z.string() })),
    }),
    prompt: `
      将 Java 代码转为 NestJS TypeScript（business 类型）:
      ${javaSource}
      已有依赖（只需 import，禁止重新生成）:
      ${depSignatures.map(d => `import from '${d.importPath}'\n${d.signature}`).join('\n---\n')}
      目标文件: ${task.targetFile}  mode: ${task.mode}
      架构约定: ${extractSection(architectureDoc, '模块划分')}
      Module 注册: 若生成新 Service/Controller，必须同时输出 *.module.ts 的 appendToFiles 条目
    `
  });

  writeOutput(node.projectPath, output.newFiles, output.appendToFiles);
  output.newFiles.forEach(f => updateRegistry(projectName, task.name, { filePath: f.filePath, ... }));
}

// ── Phase 3: 编译 / 启动 ──────────────────────────────────────
generateEnvFile(node.projectPath);              // 必须在 build 前，避免 ConfigModule 报错

let buildOk = false;
for (let i = 0; i < 5 && !buildOk; i++) {
  const errors = await buildProject(node.projectPath, node.packageManager);
  if (errors.length === 0) { buildOk = true; break; }
  // 按文件分组，优先修复被多处引用的根因文件
  const grouped = groupByFile(errors);
  for (const [filePath, fileErrors] of grouped.slice(0, 5)) {
    const fixed = await fixWithOpenCode(fileErrors, readFile(filePath));
    writeFile(filePath, fixed);
  }
}
if (!buildOk) { updateState(projectName, targetApi, 'BUILD_FAILED'); process.exit(1); }

// runTests 可选，无 *.spec.ts 则跳过
await runTests(node.projectPath, node.packageManager);

const started = await startService(node.projectPath, node.serverPort);
// startService: spawn start:dev，轮询 /health，分类日志关键词，最多5轮修复
if (!started) { updateState(projectName, targetApi, 'START_FAILED'); process.exit(1); }

// ── Phase 4: 业务 Diff 迭代 ────────────────────────────────────
// Java 服务由用户自行启动，从 java.baseUrl 直接发请求，不由 agent 管理进程
await generateText({
  model: createOpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL })(config.models.diff.modelId),
  tools: { diffOutputs, fixNodeCode },
  maxSteps: diffConfig.maxFixIterations * 3,
  prompt: `
    对比: ${targetApi.httpMethod} ${targetApi.path}
    Java:  ${java.baseUrl}  （用户已启动，勿尝试重启）
    Node:  http://localhost:${node.serverPort}
    忽略字段: ${diffConfig.ignoreFields.join(', ')}
    最多修复 ${diffConfig.maxFixIterations} 轮
    diff 清空 → 更新 j2n-state.json validated；超轮 → NEEDS_REVIEW
  `
});
```

---

## 工具职责分工（v2）

| 工具 | 新增/变更 | 职责 |
|---|---|---|
| **CodeGraph** | 不变 | `getApiContext`（返回 `ContextResult`）、`getNodeSource`（按需拉取 Java 源码） |
| **OpenCode Client** | 扩展 | `fixWithOpenCode`（编译错误/运行时错误/diff 修复，最小化输出） |
| **Vercel AI SDK `generateObject`** | **新增用法** | `splitTasks`（输出 `TaskList`）、`generateLibCode`、`generateBizCode`（强制 schema 输出） |
| **Vercel AI SDK `generateText`** | 不变 | 初始化 Agent、diff 迭代 Agent（工具调用循环） |
| **generateEnvFile** | **新增** | 扫描 `process.env.*` 引用，生成 `.env` 占位值，Phase 3 首步执行 |
| **buildProject** | **新增** | 执行 `{pm} run build`，返回 `BuildError[]`（含 file/line/message） |
| **runTests** | **新增** | 检测 `*.spec.ts` 存在则跑 `{pm} test`，否则跳过 |
| **startService** | **新增** | spawn `start:dev`，轮询 `/health`，按日志关键词分类失败原因 |
| **writeOutput** | 扩展 | `mode=append` 时定位文件末尾最后 `}`，在其前插入代码 |
| **updateRegistry** | 扩展 | 存储 `{ filePath, exportedSignature, generatedAt }` |

---

## 补充建议（v2）

- **架构文档 `j2n-{projectName}.md` 是全流程核心参照**：生成每个 DTO / Service / Controller 时都附带相关章节，LLM 生成结果更符合原项目风格
- **任务粒度控制**：由 LLM 根据任务间的独立性判断是否合并（多个强关联的小类可合为一个任务），单个任务源码上限 1500-2000 行，超出则强制拆分
- **startService 健康检查约定**：Node 项目需暴露 `GET /health` 返回 200，可在 NestJS 骨架生成时自动添加
- **多项目支持**：`j2n-config.json` 中 `projectName` 不同即可隔离，各项目独立维护自己的 `output/{projectName}/`
- **避免重复生成**：`generated-registry.json` + `checkRegistry` 机制与 v1 一致，v2 在任务拆分后每个任务执行完立即 `updateRegistry`
- **并发锁**：多接口并发时 `generated-registry.json` 仍需 `proper-lockfile`
