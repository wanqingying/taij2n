# 架构方案

## 整体架构

```mermaid
flowchart TB
    subgraph Input["输入层"]
        JP[Java 项目目录]
        API[目标接口 httpMethod + path]
    end

    subgraph Init["项目级初始化（首次运行）"]
        I1[自动检测/构建 CodeGraph 索引]
        I2[analyzeDependencies
分析依赖 + 构建 ReplacementMap]
    end

    subgraph Orchestrator["编排层 — Vercel AI SDK Agent (j2n.ts)"]
        direction LR
        AG[agentic loop\nmaxSteps=30]
    end

    subgraph Tools["单接口工具层"]
        T3[getApiContext\n追踪单接口调用链路\ncontroller+service+dto]
        T4[generateNodeCode\nOpenCode 生成 TS 代码]
        T5[writeOutput\n写入/追加 NestJS 文件]
        T6[validateInterface\n对比接口签名一致性]
        T7[diffOutputs\n相同输入双服务响应对比]
        T8[fixNodeCode\ndiff驱动最小化修复]
        T9[checkRegistry\n查询已生成代码注册表]
    end

    subgraph Output["输出层"]
        NP[NestJS 项目骨架\ncontroller / service / dto]
    end

    JP & API --> AG
    JP --> I1 --> I2
    I1 --> CG[CodeGraph 索引]
    I2 --> RM[ReplacementMap]
    AG -- 调用工具 --> T3 & T4 & T5 & T6 & T7 & T8 & T9
    T3 --> CG
    T4 -- opencode-client --> OC[OpenCode 本地服务]
    T5 --> NP
```

---

## 执行流程

> **运行模式**：**项目级初始化**只运行一次（构建 CodeGraph 索引 + ReplacementMap）。此后每次重构仅指定一个接口，**单接口 Agent** 直接追踪该接口的调用链路进行重构。

### 项目级初始化（首次运行）

```
自动检测是否已有 CodeGraph 索引，没有则构建（后续每次调用直接复用）
  → CodeGraph.open(javaProjectPath) + indexAll()

analyze(javaProjectPath)
  → 扫描 pom.xml / build.gradle 提取第三方库清单
  → CodeGraph.searchNodes 识别以下依赖类型：

  [上游服务] RestTemplate / FeignClient / WebClient / Dubbo / gRPC
  [第三方库] S3 / OSS / Guava / Apache Commons / MapStruct 等
  [内部 JAR]
    - 有源码: mvn dependency:sources → CodeGraph 索引 → 按需转换
    - 无源码: fernflower 反编译 → 标记为 MANUAL 人工处理

  → 逐项生成 ReplacementMap：

  Java                        →  Node.js 替换方案
  ────────────────────────────────────────────────────────
  FeignClient / RestTemplate  →  axios / got + 自定义 HttpModule
  @Scheduled                  →  @nestjs/schedule + @Cron
  Spring Security / JWT       →  passport-jwt / @nestjs/passport
  S3 / OSS                    →  @aws-sdk/client-s3 / ali-oss
  Slf4j / Logback             →  winston / pino
  Guava / Commons             →  lodash / dayjs / 原生 ES 替代
  MapStruct                   →  class-transformer / 手写 mapper
  ────────────────────────────────────────────────────────

  → 若目标 Node 项目已有实现，优先记录复用路径
  → 持久化到 j2n-config.json，单接口处理时直接加载，不重复执行
```

### Phase 1 · Single-Interface Context Build（单接口调用链路追踪）

```
输入: targetApi = { httpMethod, path }  // 本次处理的单个接口

agent 调用 checkRegistry(targetApi)
  → 读取 generated-registry.json
  → 找出该接口依赖的 DTO / Service / Model 中哪些已存在
  → 返回: { existing: [{ className, filePath }], missing: [className] }

agent 调用 getApiContext(targetApi, replacementMap)
  → CodeGraph.buildContext(`${targetApi.method} implementation`, { maxNodes:30, includeCode:true })
  → 包含: Controller 方法体 + 调用的 Service + DTO/Model 定义
         + 上游服务调用（结合 ReplacementMap 注入对应 Node.js 替代方案说明）
  → 对 registry 中已存在的类，只传类型签名（不含方法体），节省 token
  → 返回 markdown 格式上下文 (受 maxNodes 控制，不超 context window)
```

### Phase 2 · Code Generation（单接口代码生成）

```
agent 调用 generateNodeCode(apiContext, registryContext, systemPrompt)
  → opencode-client.session.prompt() 携带结构化 prompt:
      - 原始 Java 代码上下文
      - NestJS 规范要求 (装饰器/DTO/Service 分层)
      - 接口契约约束 (路由/参数/响应结构必须一致)
      - ReplacementMap 中对应的 npm 包用法示例
      - registryContext: 已存在的类列表 + 文件路径（明确告知 LLM 不要重复生成）
  → LLM 只输出需要新增的内容:
      - 新 DTO 类 → 新建文件
      - 已有 Service 类新增方法 → 只输出方法体（追加模式）
      - Controller 路由方法 → 追加到已有 Controller 文件
  → 返回: { newFiles: [...], appendToFiles: [{ filePath, appendContent }] }

agent 调用 validateInterface(javaApi, generatedCode)
  → 用 LLM 静态比对 HTTP method/path/请求体/响应体结构是否等价
  → 不通过则重新触发 generateNodeCode (最多3次)

agent 调用 writeOutput(newFiles, appendToFiles)
  → newFiles: 直接写入
  → appendToFiles: 在已有文件指定位置追加方法，不覆盖已有内容

agent 更新 checkRegistry → 将本次新生成的类/文件写入 generated-registry.json
```

### Phase 3 · Output Diff & Iteration（双服务输出对比迭代）

```
同时启动 Java 服务和 Node.js 服务，针对已转换的每个接口执行对比验证：

agent 调用 diffOutputs(api, testCases)
  → 构造测试用例集（正常入参 / 边界值 / 异常入参）
  → 并发向 Java 服务和 Node.js 服务发送相同请求
  → 对比响应:
      - HTTP 状态码是否一致
      - 响应体 JSON 结构和字段值是否一致（忽略时间戳/traceId 等动态字段）
      - 错误码和错误信息格式是否一致

  → 若存在 diff:
      agent 调用 fixNodeCode(diff, currentCode, apiContext)
        → 分析 diff 定位具体差异点（字段缺失 / 值转换错误 / 状态码映射错误 / 逻辑分支缺失）
        → 将 diff + 当前 Node.js 代码 + 原始 Java 上下文传给 OpenCode
        → OpenCode 只针对 diff 涉及的代码段进行最小化修复（不重写整个文件）
        → 写入修复后的文件
      再次调用 diffOutputs → 验证修复结果
      最多迭代 N 轮（默认5轮）直到 diff 为空

  → 若迭代后仍有 diff:
      标记为 NEEDS_REVIEW，记录到 j2n-state.json，人工介入

  → 全部通过后更新 j2n-state.json 状态为 validated
```

---

## 关键设计决策

| 决策点 | 方案 | 理由 |
|---|---|---|
| 粒度 | **接口维度**（非文件/类） | 可并发、可断点续传、错误隔离 |
| 输出框架 | **NestJS** | 与 Spring Boot 结构最接近（模块/控制器/服务/装饰器） |
| 正确性保证 | **双服务 diff 迭代** | 相同输入对比输出，自动驱动修正，替代人工验证 |
| LLM 调用 | **OpenCode**（长上下文任务） | 支持多文件上下文、有 workspace 感知 |
| Agent 框架 | **Vercel AI SDK** | 工具调用循环、步骤追踪、流式输出 |
| 大项目适配 | CodeGraph `maxNodes` 分批 + 按模块分批处理 | 避免上下文溢出 |

---

## 项目文件结构

```
mp-agent/src/
├── j2n.ts                  ← 主 Agent 入口（单接口模式，接收 targetApi 参数）
├── tools/
│   ├── codegraph.ts        ← 封装 CodeGraph 工具（index/search/context）
│   ├── opencode.ts         ← 封装 OpenCode 工具（generateNodeCode / fixNodeCode）
│   ├── registry.ts         ← 读写 generated-registry.json（checkRegistry / updateRegistry）
│   └── output.ts           ← 文件写入 / 追加写入（writeOutput / appendToFile）
├── prompts/
│   └── java2node.md        ← 系统提示词模板（Java→NestJS 转换规范）
└── types.ts                ← 共享类型（ApiDescriptor, ConversionResult, RegistryEntry）

// 运行时产物（output 目录）
output/
├── generated-registry.json ← 已生成类/文件注册表 { className → { filePath, exportName } }
├── j2n-state.json          ← 接口级转换状态 { "POST /api/user" → "validated" }
└── src/                    ← 生成的 NestJS 项目代码
```

---

## 核心 Agent 伪代码

```typescript
// j2n.ts — 单接口模式，每次处理一个接口
// 外部调用: tsx src/j2n.ts --api "POST /api/user"

const targetApi = parseArgs(process.argv); // { httpMethod, path }

const agent = generateText({
  model: openai('claude-sonnet-4-6'),
  tools: {
    // 项目级初始化（首次运行，已有索引和 ReplacementMap 则自动跳过）
    analyzeDependencies,
    // 单接口处理
    checkRegistry, getApiContext, generateNodeCode, writeOutput,
    validateInterface, diffOutputs, fixNodeCode,
  },
  maxSteps: 30,
  system: loadPrompt('java2node.md'),
  prompt: `处理单个接口: ${targetApi.httpMethod} ${targetApi.path}
           Java 项目: ${javaProjectPath}（CodeGraph 索引已就绪）
           ReplacementMap: ${replacementMapPath}（首次运行时自动生成）
           输出目录: ${outputPath}
           要求：
           1. 直接追踪该接口的调用链路，不需搜索全量接口
           2. 先查询 generated-registry.json，复用已有 DTO/Service，不重复生成
           3. 只生成本接口新增的代码，已有 Service/Controller 文件用追加模式
           4. 生成完成后执行 diff 验证，修复后更新 registry`
});

// 批量处理时的外部驱动（非 agent 内部循环）
// const apis = await discoverAllApis(javaProjectPath);
// for (const api of apis) {
//   await runAgent(api); // 顺序执行，共享 generated-registry.json
// }
```

---

## 补充建议

- **避免重复生成**：`generated-registry.json` 是核心防重机制，记录 `{ 类名 → 文件路径 }`；每次生成前 `checkRegistry`，生成后立即 `updateRegistry`
- **追加而非覆盖**：同一 Controller / Service 类的多个方法分次生成时，使用 `appendToFile` 而非覆盖写入，防止丢失已有方法
- **批量模式**：批量转换通过外部脚本顺序调用单接口 agent，共享同一个 `generated-registry.json`，不在 agent 内部循环
- **并发注意**：多个接口并发运行时，`generated-registry.json` 需加文件锁（`proper-lockfile`），防止竞态写入
- **动态字段忽略**：diff 时可配置忽略字段列表（如 `timestamp`、`traceId`、`requestId`），避免误判
- **不依赖 OpenCode 的降级**：若 OpenCode 不可用，`generateNodeCode` 可回退到直接调用 Vercel AI SDK 的 `generateText`

---

## 工具职责分工

| 工具 | 职责 |
|---|---|
| **CodeGraph** | 读懂 Java：索引、搜索、构建接口上下文调用链 |
| **OpenCode Client** | 写出 Node.js：携带完整上下文调用 LLM 生成代码 |
| **Vercel AI SDK** | 编排流程：agentic loop、工具调用、步骤追踪 |
