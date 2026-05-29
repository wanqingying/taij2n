# 解决方案

## 一、代码理解层

**问题1：上下文边界爆炸**
- 用 CodeGraph `getCallers` / `getCallees` 构建调用图，按深度截断（Controller=0，Service=1，Repo=2，工具类=3）
- 超出 maxNodes 的节点只传递方法签名（不含方法体），让 LLM 知道"有什么"但不撑爆 context
- 分两轮生成：第一轮生成接口骨架 + 类型，第二轮填充业务逻辑

**问题2：隐式行为难识别**
- 在 `discoverApis` 阶段额外执行：`searchNodes('@Aspect')` → 建立切面-目标方法映射表
- `searchNodes('ApplicationEvent')` → 建立事件发布-订阅映射表
- 将映射表注入每个接口的上下文，告知 LLM "该接口被哪些切面拦截、会触发哪些事件"

**问题3：注解语义转换**
- 预构建一份**注解映射规则表**（`prompts/annotation-mapping.md`），作为系统 prompt 的固定部分
- 对 `@Cacheable` / `@Transactional` 等复杂注解，用专门的解析工具提取属性值，转为结构化描述再传给 LLM

---

## 二、依赖处理层

**问题4：第三方 JAR**
```
开源 JAR       →  查预置映射表（java包名 → npm包名），直接替换，不转代码
内部 JAR 有源码 →  mvn dependency:sources → CodeGraph 索引 → 只转被实际 import 的类
内部 JAR 无源码 →  fernflower 反编译 → 人工确认关键类后转换（不自动处理，标记为 MANUAL）
```

**问题5：上游服务接口契约**
- 解析 `@FeignClient` 注解提取 `url` / `path`，解析接口方法提取完整 DTO
- 生成 Node.js 端对应的 `HttpModule` + 请求/响应类型定义
- fallback 类 → 转为 axios interceptor 中的降级逻辑

**问题6：数据库方言差异**
- MyBatis XML SQL → 直接复用，外层换成 TypeORM `query()` 执行原生 SQL（最安全）
- JPA 方法名推导（`findByXxxAndYyy`）→ 用规则引擎解析方法名 → 转 TypeORM `find({ where: {...} })`
- JPQL → 传给 LLM 逐句翻译为 TypeORM QueryBuilder，并标记为需人工复核

---

## 三、运行时语义层

**问题7：并发模型差异（最高风险）**
```
ThreadLocal（存 userId、traceId）
  → 用 AsyncLocalStorage 封装为 RequestContext 单例
  → 在 NestJS 中间件入口初始化，全链路可访问

synchronized 代码块
  → 分析保护的是什么资源：
    内存状态（Node.js 单线程天然无需）
    外部资源竞争（用 async-mutex）

线程池 CPU 密集任务
  → 识别特征：纯计算、无 IO → 转为 Worker Threads
  → 识别特征：有 IO → 直接 async/await，无需改动
```

**问题8：事务边界管理**
- Phase 2 阶段专门提取所有 `@Transactional` 方法，分析传播级别和 rollbackFor 条件
- 生成代码时，`REQUIRED`（默认）→ 单个 `dataSource.transaction()` 包裹
- `REQUIRES_NEW` → 独立 `dataSource.transaction()` 嵌套（使用新连接）
- 跨方法传播问题：统一改为显式传递 `EntityManager` 参数（函数签名加 `em?: EntityManager`）

**问题9：异常处理**
- 建立 Java 异常类 → NestJS HttpException 子类的映射表（`BusinessException → BadRequestException`）
- `@ControllerAdvice` → 转为 NestJS `@Catch()` ExceptionFilter，全局注册
- Checked Exception 的 catch 块 → 转为 TypeScript 的显式 try/catch + 类型断言

---

## 四、工程规模层

**问题10：增量转换与双轨并行**

`j2n-state.json` 结构：
```json
{
  "apis": {
    "POST /api/user": { "status": "validated", "nodeFile": "src/user/user.controller.ts" },
    "GET /api/user/:id": { "status": "converted", "nodeFile": "...", "retries": 1 },
    "DELETE /api/user/:id": { "status": "pending" }
  }
}
```
- Agent 启动时读取 state，跳过已完成接口，支持断点续跑
- API Gateway（Nginx / Kong）配置：已部署的接口路由到 Node.js，其余路由到 Java，按比例灰度

**问题11：上下文窗口 vs 项目规模**
- 按 Maven module / Spring `@Configuration` 包隔离，每批处理一个模块
- Entity / DTO 类只生成一次，后续接口引用时只传类型签名（不重复传完整代码）
- 建立"已生成类型索引"（`generated-types.json`），避免重复生成、保证同名类一致

**问题12：代码生成一致性**
- 统一系统 prompt，强制约定：命名规范、错误码格式、响应体结构、日志格式
- 每次生成后执行 `tsc --noEmit` + `eslint`，编译/lint 失败自动重试（最多3次）
- DTO / Entity 生成前先查"已生成类型索引"，有则复用，无则新建

---

## 五、验证层

**问题13：接口等价性验证**

自动化验证流水线：
```
1. 静态验证：对比 OpenAPI spec（路由/参数/响应 schema 是否一致）
2. 快照验证：用 GoReplay 录制 Java 服务真实流量 → 回放到 Node.js → diff HTTP 响应
3. 生成测试：Agent 额外生成 Jest 集成测试（覆盖正常/边界/异常三种入参）
```

**问题14：有状态副作用验证**
- 搭建镜像测试环境（独立 DB + Redis + MQ），Java 和 Node.js 服务各连一套
- 编写"状态断言"测试：调用接口前后查询 DB / Redis，对比两侧数据变更是否一致
- 消息队列验证：断言 MQ 消息的 exchange / routingKey / payload 结构是否等价

---

## 整体优先级建议

先解决高风险的运行时语义问题（7、8、9），这些最容易在测试中遗漏却在生产中出现故障。工程规模问题（10、11、12）在项目初期就要设计好基础设施，否则后期改造成本极高。验证层（13、14）应该与生成同步建设，不要等全部转完再补测试。
