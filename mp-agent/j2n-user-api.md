# user-api 架构分析报告

## 目录结构 & 命名规范

| Java 层 | 路径 | NestJS 对应 | 备注 |
|---------|------|------------|------|
| 入口类 | `UserApiApplication.java` | `src/main.ts` + `src/app.module.ts` | `@SpringBootApplication` → `NestFactory.create()` |
| 配置类 | `config/CacheConfig.java` | `src/config/cache.config.ts` | `@Configuration` → Provider factory |
| 配置类 | `config/RabbitConfig.java` | `src/config/rabbit.config.ts` | Queue/Exchange 声明 → `@nestjs/rabbitmq` 配置 |
| 配置类 | `config/WebConfig.java` | `src/common/middleware/` | `WebMvcConfigurer` → NestJS Middleware/Guard |
| 控制器 | `controller/UserController.java` | `src/user/user.controller.ts` | `@RestController("/users")` → `@Controller('users')` |
| 控制器 | `controller/EmailController.java` | `src/email/email.controller.ts` | `@RestController("/emails")` → `@Controller('emails')` |
| 控制器 | `controller/HealthController.java` | `src/health/health.controller.ts` | 可替换为 `@nestjs/terminus` |
| DTO | `dto/CreateUserRequest.java` | `src/user/dto/create-user.dto.ts` | `*Request` 后缀 → `*.dto.ts`，`class-validator` 装饰器 |
| DTO | `dto/UpdateUserRequest.java` | `src/user/dto/update-user.dto.ts` | 同上 |
| DTO | `dto/SendEmailRequest.java` | `src/email/dto/send-email.dto.ts` | Java record → TypeScript class + `class-validator` |
| 实体 | `entity/User.java` | `src/user/entities/user.entity.ts` | JPA `@Entity` → TypeORM `@Entity` |
| 拦截器 | `interceptor/ApiLoggingInterceptor.java` | `src/common/interceptors/logging.interceptor.ts` | `HandlerInterceptor` → NestJS `NestInterceptor` |
| 消息队列 | `mq/EmailProducer.java` | `src/email/email.producer.ts` | `RabbitTemplate` → `@nestjs/rabbitmq` `AmqpConnection` |
| 消息队列 | `mq/EmailConsumer.java` | `src/email/email.consumer.ts` | `@RabbitListener` → `@RabbitSubscribe` |
| 仓储层 | `repository/UserRepository.java` | `src/user/user.repository.ts` | `JpaRepository` → TypeORM `Repository<User>` |
| 服务层 | `service/UserService.java` | `src/user/user.service.ts` | `@Service` → `@Injectable()` |
| 工具类 | `util/RedisUtil.java` | `src/common/utils/redis.util.ts` | 分布式锁 → `ioredis` 直接操作 |

**命名规范总结：**
- Java 后缀 `*Request` → NestJS 后缀 `*.dto.ts`（`CreateUserDto`）
- Java 后缀 `*Impl` → 本项目未出现（Service 无接口层）
- Java 使用 Lombok `@Data` → TypeScript 原生 class fields
- Java record（`SendEmailRequest`）→ TypeScript `class` + `class-validator`
- 包名全小写 → NestJS 目录全小写 kebab-case（`src/user/`、`src/email/`）

---

## 模块划分

### Java `@Configuration` 类

| 配置类 | 职责 | NestJS 等价 |
|--------|------|------------|
| `CacheConfig` | 注册 `RedisCacheManager`，设置 TTL（`app.cache.ttl`，默认 300s），使用 JDK 序列化 | `CacheModule.registerAsync()` + `cache-manager-ioredis` |
| `RabbitConfig` | 声明 `email.queue`、`email.exchange`（Direct）、`email.send` routing key，注册 `JacksonJsonMessageConverter` | `@nestjs/rabbitmq` 的 `RabbitMQModule.forRootAsync()` |
| `WebConfig` | 注册 `ApiLoggingInterceptor`（全路径），注册 `ContentCachingFilter`（Order=1） | `app.useGlobalInterceptors()` + `app.use()` 中间件 |

### `@RestController` 路由前缀 & API 分组

| 控制器 | 前缀 | 方法 | NestJS Module |
|--------|------|------|---------------|
| `UserController` | `/users` | GET `/`、GET `/{id}`、POST `/`、PUT `/{id}`、DELETE `/{id}` | `UserModule` |
| `EmailController` | `/emails` | POST `/send`（返回 202 ACCEPTED） | `EmailModule` |
| `HealthController` | `/health` | GET `/` | `HealthModule` 或 `@nestjs/terminus` |

### 建议 NestJS Module 划分

```
src/
├── app.module.ts               # 根模块，导入所有子模块
├── user/
│   └── user.module.ts          # UserModule（Controller + Service + Repository + Entity）
├── email/
│   └── email.module.ts         # EmailModule（Controller + Producer + Consumer）
├── health/
│   └── health.module.ts        # HealthModule（或内联到 AppModule）
└── common/
    ├── interceptors/           # LoggingInterceptor
    ├── utils/                  # RedisUtil
    └── filters/                # 全局异常过滤器
```

---

## 上下游调用方式

### 数据库：JPA → TypeORM

| Java | NestJS |
|------|--------|
| `spring-boot-starter-data-jpa` + PostgreSQL | `@nestjs/typeorm` + `pg` |
| `@Entity`, `@Table(name="users")` | TypeORM `@Entity()`, `@Column()` |
| `JpaRepository<User, Long>` | `Repository<User>`（通过 `@InjectRepository(User)` 注入） |
| `findById()`, `save()`, `existsById()`, `deleteById()` | `findOne()`, `save()`, `exists()`, `delete()` |
| `@CreationTimestamp`, `@UpdateTimestamp` | TypeORM `@CreateDateColumn()`, `@UpdateDateColumn()` |
| `@GeneratedValue(strategy = IDENTITY)` | `@PrimaryGeneratedColumn()` |
| 自定义查询：`findByUsername`, `existsByUsername`, `existsByEmail` | TypeORM 命名方式或 `QueryBuilder` |

**推荐配置：**
```typescript
TypeOrmModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    type: 'postgres',
    host: config.get('DB_HOST'),
    port: config.get<number>('DB_PORT'),
    username: config.get('DB_USERNAME'),
    password: config.get('DB_PASSWORD'),
    database: config.get('DB_DATABASE'),
    entities: [User],
    synchronize: false, // 对应 spring.jpa.hibernate.ddl-auto=none
  }),
})
```

### 缓存：Spring Cache + Redis → cache-manager + ioredis

| Java | NestJS |
|------|--------|
| `@EnableCaching` + `RedisCacheManager` | `CacheModule.registerAsync()` + `cache-manager-ioredis-yet` |
| `@Cacheable(value="users", key="#id")` | 手动调用 `cacheManager.get/set`，或使用 `cache-manager` 装饰器方案 |
| `@CachePut(value="users", key="#id")` | `cacheManager.set(key, value, ttl)` |
| `@CacheEvict(value="users", key="#id")` | `cacheManager.del(key)` |
| TTL：`app.cache.ttl=300`（秒） | `ttl: 300000`（毫秒，cache-manager v5+） |
| `RedisUtil`：分布式锁（SETNX + Lua 脚本） | `ioredis` 直接调用 `set(key, val, 'EX', ttl, 'NX')` + `eval()` Lua |

**NestJS cache-manager 示例：**
```typescript
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';

@Injectable()
export class UserService {
  constructor(@Inject(CACHE_MANAGER) private cacheManager: Cache) {}

  async findById(id: number): Promise<User> {
    const cached = await this.cacheManager.get<User>(`users:${id}`);
    if (cached) return cached;
    const user = await this.userRepository.findOne({ where: { id } });
    await this.cacheManager.set(`users:${id}`, user, 300000);
    return user;
  }
}
```

### 消息队列：RabbitMQ → @nestjs/rabbitmq

| Java | NestJS |
|------|--------|
| `spring-boot-starter-amqp` | `@golevelup/nestjs-rabbitmq`（推荐）或 `@nestjs/microservices` |
| `RabbitConfig`：声明 Queue/Exchange/Binding | `RabbitMQModule.forRootAsync()` 的 `exchanges` 配置 |
| `RabbitTemplate.convertAndSend(exchange, routing, obj)` | `AmqpConnection.publish(exchange, routing, obj)` |
| `@RabbitListener(queues = "email.queue")` | `@RabbitSubscribe({ exchange, routingKey, queue })` |
| 消息转换：`JacksonJsonMessageConverter` | 默认 JSON 序列化（`@golevelup/nestjs-rabbitmq` 内置） |

**配置示例：**
```typescript
RabbitMQModule.forRootAsync({
  useFactory: (config: ConfigService) => ({
    exchanges: [{ name: 'email.exchange', type: 'direct' }],
    uri: `amqp://${config.get('RABBITMQ_USER')}:${config.get('RABBITMQ_PASS')}@${config.get('RABBITMQ_HOST')}:5672`,
    connectionInitOptions: { wait: false },
  }),
})
```

### 外部 HTTP
本项目未使用 `RestTemplate` 或 Feign Client，无需迁移。

### 定时任务
本项目未使用 `@Scheduled`，无需迁移。

---

## 配置读取

### Java 配置方式

| Java | 值 | NestJS 对应 |
|------|----|------------|
| `@Value("${app.cache.ttl:300}")` in `CacheConfig` | 默认 300 | `ConfigService.get<number>('APP_CACHE_TTL', 300)` |
| `spring.datasource.url` | `jdbc:postgresql://postgres:5432/devdb` | `DB_HOST`, `DB_PORT`, `DB_DATABASE` |
| `spring.datasource.username/password` | `devuser` / `devpass123` | `DB_USERNAME`, `DB_PASSWORD` |
| `spring.data.redis.host/port` | `redis:6379` | `REDIS_HOST`, `REDIS_PORT` |
| `spring.rabbitmq.*` | `rabbitmq:5672` + `guest/guest` | `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USER`, `RABBITMQ_PASS` |
| `server.port=8081` | 8081 | `PORT=8081` |
| `spring.jpa.show-sql=true` | — | TypeORM `logging: true` |

### 多环境配置策略

Java 使用单一 `application.properties`（无 profile 切换）。NestJS 建议：

```
.env                  # 公共默认值（不含敏感信息）
.env.development      # 本地开发（对应 postgres/redis/rabbitmq Docker 主机名）
.env.production       # 生产环境（实际服务地址）
.env.test             # 测试环境
```

**ConfigModule 配置：**
```typescript
ConfigModule.forRoot({
  isGlobal: true,
  envFilePath: `.env.${process.env.NODE_ENV || 'development'}`,
})
```

**环境变量映射（`.env.development`）：**
```env
PORT=3000
DB_HOST=postgres
DB_PORT=5432
DB_DATABASE=devdb
DB_USERNAME=devuser
DB_PASSWORD=devpass123
REDIS_HOST=redis
REDIS_PORT=6379
RABBITMQ_HOST=rabbitmq
RABBITMQ_PORT=5672
RABBITMQ_USER=guest
RABBITMQ_PASS=guest
APP_CACHE_TTL=300
```

---

## 异常处理

### 当前 Java 方式

本项目**未定义** `@ControllerAdvice` / `@ExceptionHandler`，异常处理直接使用 Spring 内置机制：

| 位置 | 使用方式 | 触发场景 |
|------|---------|---------|
| `UserService.findById()` | `throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在: " + id)` | 用户 ID 不存在 |
| `UserService.create()` | `throw new ResponseStatusException(HttpStatus.CONFLICT, "用户名已存在")` | 唯一键冲突 |
| `UserService.delete()` | `throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在: " + id)` | 删除不存在的用户 |
| 全局 | Spring Boot 默认 `/error` 处理器（`BasicErrorController`） | Bean Validation 失败（400）、未捕获异常（500） |

### NestJS 迁移方案

**1. 全局异常过滤器（对应 Spring Boot 默认行为）：**
```typescript
// src/common/filters/http-exception.filter.ts
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    response.status(status).json({
      statusCode: status,
      message: exception instanceof HttpException
        ? exception.message
        : 'Internal server error',
      timestamp: new Date().toISOString(),
    });
  }
}
```

**2. `ResponseStatusException` → NestJS HttpException 对应关系：**

| Java | NestJS |
|------|--------|
| `new ResponseStatusException(HttpStatus.NOT_FOUND, msg)` | `throw new NotFoundException(msg)` |
| `new ResponseStatusException(HttpStatus.CONFLICT, msg)` | `throw new ConflictException(msg)` |
| `new ResponseStatusException(HttpStatus.BAD_REQUEST, msg)` | `throw new BadRequestException(msg)` |

**3. Bean Validation → class-validator：**
- Java：`@NotBlank`, `@Email`, `@Size`, `@Min`, `@Max` → NestJS：同名装饰器（`class-validator`）
- Java：自动触发 400 → NestJS：需启用 `new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`

```typescript
app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
app.useGlobalFilters(new AllExceptionsFilter());
```

---

## 认证鉴权

**结论：无认证机制。**

本项目所有接口均为公开访问，`pom.xml` 中无 `spring-boot-starter-security` 依赖，代码中无 JWT Filter、`SecurityConfig`、`@PreAuthorize` 等任何鉴权逻辑。

**NestJS 迁移建议（按需添加）：**

若后续需要添加认证，建议使用：

```bash
npm install @nestjs/passport passport passport-jwt @nestjs/jwt
```

```typescript
// JWT 策略
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('JWT_SECRET'),
    });
  }
  async validate(payload: JwtPayload) { return payload; }
}
```

---

## 日志

| Java | NestJS |
|------|--------|
| `ApiLoggingInterceptor`（`HandlerInterceptor.afterCompletion`） | `LoggingInterceptor`（`NestInterceptor`，使用 `rxjs tap`） |
| 记录：method、uri、queryString、requestBody、status、responseBody、耗时 | 同等信息，通过 `ExecutionContext` + `Observable` 获取 |
| `ContentCachingRequestWrapper`/`ResponseWrapper` 读取 body | NestJS 中 body 已由框架解析，可直接从 `request.body` 读取 |
| 日志文件：`temp/logs/app.log`（logback） | `@nestjs/common` Logger + `winston` / `pino` 输出到文件 |
| MQ 消费者日志单独输出（logback logger name 隔离） | `winston` transport 按 label 分流到不同文件 |

**NestJS LoggingInterceptor 示例：**
```typescript
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    const start = Date.now();
    return next.handle().pipe(
      tap((data) => {
        const res = context.switchToHttp().getResponse();
        this.logger.log(
          `${req.method} ${req.url} | body=${JSON.stringify(req.body)} | status=${res.statusCode} | ${Date.now() - start}ms`
        );
      }),
    );
  }
}
```

---

## ReplacementMap

（此节由 analyzeDependencies 自动填充，留空即可）
