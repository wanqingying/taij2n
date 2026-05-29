# 大型线上 Java 项目转 Node.js 核心问题分析

## 一、代码理解层

**1. 上下文边界爆炸**
大型项目一个接口的调用链可能跨越 20+ 个类，远超 LLM 单次 context window。需要分层裁剪：Controller → Service（必须）→ Repository（必须）→ 工具类（按需）→ 第三方 SDK（仅被调用方法）。

**2. 隐式行为难识别**
- Spring AOP 切面（日志、权限、事务）不在业务代码里，CodeGraph 搜索 `@Aspect` 节点才能发现
- `@Transactional` 传播级别（REQUIRED / REQUIRES_NEW）影响数据一致性，转换时必须显式还原
- `@EventListener` / ApplicationEvent 解耦了调用链，CodeGraph 无法通过 callers 直接追踪

**3. 注解语义转换**
Spring 注解携带大量隐含逻辑，纯文本转换会丢失：
```
@Cacheable(key="#id", unless="#result==null")  →  需还原 key 生成逻辑 + 条件判断
@Validated + @NotNull                           →  需转为 class-validator 装饰器
@Scheduled(cron="0 0 * * * ?")                →  需转为 @nestjs/schedule
```

---

## 二、依赖处理层

**4. 第三方 JAR 的三种情况**
- 开源库 → 找 Node.js 对应库
- 内部 JAR 有源码 → `mvn dependency:sources` + CodeGraph 索引 + 按需转换
- 内部 JAR 无源码 → 字节码反编译（cfr/fernflower）得伪源码，质量有损

**5. 上游服务接口契约**
FeignClient 定义了对外部服务的调用契约，转换时需要：
- 保留完整的请求/响应 DTO 结构
- 还原 fallback / retry / timeout 配置
- 在 Node.js 端生成对应的 HttpModule + DTO 类型定义

**6. 数据库方言差异**
MyBatis XML 中的原生 SQL 可直接复用，但 JPA JPQL / Criteria API 需要翻译：
```
JPA:  findByUsernameAndStatusOrderByCreatedAtDesc  →  TypeORM QueryBuilder
JPQL: SELECT u FROM User u WHERE u.role IN :roles  →  需逐句翻译
N+1 问题: @OneToMany(fetch=LAZY)                   →  需在 TypeORM 中显式 relations
```

---

## 三、运行时语义层

**7. 并发模型根本差异（最高风险）**
Java 多线程 vs Node.js 单线程事件循环，以下模式转换时会引入 bug：
- `ThreadLocal` 存储请求上下文（如用户信息、TraceId）→ Node.js 需用 `AsyncLocalStorage` 替代
- `synchronized` / `ReentrantLock` → Node.js 通常不需要，但涉及外部资源竞争时需用异步锁（`async-mutex`）
- 线程池执行 CPU 密集任务 → Node.js 需转为 Worker Threads，否则阻塞事件循环

**8. 事务边界管理**
Node.js ORM 的事务写法与 Spring 声明式事务差异大：
```java
@Transactional  // Spring 自动管理，跨方法传播
public void transfer() { debit(); credit(); }
```
```typescript
// TypeORM 必须显式传递 EntityManager
await dataSource.transaction(async (em) => {
  await debit(em); await credit(em);
});
```
嵌套事务传播语义（REQUIRES_NEW 需要独立连接）需要逐一分析还原。

**9. 异常处理语义**
- Java Checked Exception 强制处理，转 TypeScript 后异常变隐式，需补充 try/catch
- Spring `@ExceptionHandler` / `@ControllerAdvice` → NestJS `ExceptionFilter`，映射关系需逐一建立
- 事务回滚条件：`@Transactional(rollbackFor=BusinessException.class)` → TypeORM 需手动 `queryRunner.rollbackTransaction()`

---

## 四、工程规模层

**10. 增量转换与双轨并行**
大型线上项目不能一次性切换，需要：
- 接口粒度状态追踪（`j2n-state.json`：pending / converted / validated / deployed）
- 支持 Java 与 Node.js 服务同时运行，通过 API Gateway 按路由灰度切流
- 已转换接口的回滚机制

**11. 上下文窗口 vs 项目规模**
万级文件的项目无法全量索引后一次处理：
- CodeGraph 按模块（Maven module / package）分批索引
- 每次只激活当前接口相关的子图（`maxNodes` 控制）
- 跨模块依赖通过接口签名（非实现）传递上下文，减少 token 消耗

**12. 代码生成一致性**
多次 LLM 调用生成的代码风格、命名约定、错误处理方式可能不一致：
- 需要一份统一的系统提示词（`prompts/java2node.md`）作为约束
- 生成后做静态分析（ESLint + TypeScript 编译）做基础质量门禁
- 相同的 DTO / Entity 可能被多个接口共用，需去重合并，不能重复生成

---

## 五、验证层

**13. 接口等价性验证**
转换后无法人工逐一验证，需要自动化：
- 对比 Java 和 Node.js 接口的 OpenAPI spec（路由/参数/响应结构）
- 录制 Java 服务的真实流量（如用 GoReplay），回放到 Node.js 服务做 diff 对比
- 生成针对每个接口的集成测试（输入 → 预期输出），两侧均可运行

**14. 有状态副作用的验证**
写接口（POST/PUT/DELETE）涉及数据库、缓存、消息队列变更，验证需要：
- 隔离测试环境（独立 DB + Redis + MQ）
- 对比操作前后的数据状态，而非仅对比 HTTP 响应

---

## 问题优先级矩阵

| 问题 | 风险 | 自动化难度 |
|---|---|---|
| ThreadLocal → AsyncLocalStorage | 🔴 高 | 高（需识别所有注入点） |
| 事务传播语义还原 | 🔴 高 | 高（需理解业务逻辑） |
| AOP 切面隐式行为 | 🔴 高 | 中（可搜索 @Aspect） |
| 内部 JAR 无源码 | 🟠 中 | 高（反编译质量有损） |
| JPA JPQL 翻译 | 🟠 中 | 中（规律性强） |
| 注解语义转换 | 🟠 中 | 低（规则可穷举） |
| 代码生成一致性 | 🟡 低 | 低（靠 prompt 约束） |
| 开源库替换映射 | 🟡 低 | 低（规则固定） |
