# 自驱战略 · 定三责 — NocoBase 3 升级说明

> 本分支 (`feat/nocobase-v3`) 将企业战略咨询平台「自驱战略 · 定三责」从 **NocoBase 2.x（独立 AI 门户 + 外部服务端插件 `@ziqu/plugin-dingze`）** 全面升级为 **NocoBase 3 Core 全栈代码所有权应用（`@nocobase/app-server` + `@nocobase/app-client`）**。
>
> 参考官方文档：[从 NocoBase 2 升级到 NocoBase 3](https://docs.nocobase.com/faq/from-v2/)。

## 1. 架构变化总览（V2 → V3）

| 维度                       | NocoBase 2（`main` 分支）                                                 | NocoBase 3 Core（`feat/nocobase-v3` 分支）                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 运行形态                   | 外部插件 `server-plugins/plugin-dingze` + AI 门户前端 `src/` 分体部署     | 单仓全栈源码所有权应用：`server/` + `client/` + `database/` + `cli/` + `packages/dingze-shared`                                                                                                                                                                                                                                                                |
| 共享领域包                 | `server-plugins/plugin-dingze/src/shared` 通过路径别名引用                | 独立内部工作区包 `packages/dingze-shared`（`@dingze/shared`），独立 `typecheck`/`build` 并通过 `pnpm check:packages` 校验                                                                                                                                                                                                                                      |
| 数据库与 ORM               | Sequelize Collection 声明 + 插件启动时 `sync`                             | `@nocobase/db`（Kysely 强类型查询构造器）+ 显式版本化迁移 `database/main/migrations/202612020001_create_dingze_core.ts`（覆盖 22 张 `dz_*` 表 + 4 张 `@nocobase/lifecycle` 表）+ 幂等种子 `202612020002_dingze_permission_sets.ts`，同时支持 SQLite（开发/单机）与 PostgreSQL（生产）                                                                          |
| 企业隔离（替代 V2 多空间） | V2 商业插件 `multi-space`（`spaces` / `spaces.users` + `X-Space` 请求头） | 原生 `dz_enterprise_members` 表 + `dz_enterprises` + `server/services/dingze/access.ts` 统一访问控制与跨企业 404 防枚举隔离                                                                                                                                                                                                                                    |
| 认证与用户模型             | NocoBase 2 JWT + 自增整数 `users.id`                                      | `@nocobase/app-plugin-authentication`（Better Auth 会话 Cookie + `username` 插件）+ 字符串 `user.id`，`@dingze/shared` 已将 `UserId` 泛化为 `string \| number`                                                                                                                                                                                                 |
| 权限与角色治理             | V2 角色（`roles`）+ 门户入口授权                                          | `@nocobase/app-plugin-authorization` Permission Sets（5 套业务权限集：`dz_consult_admin` / `dz_ops` / `dz_consultant` / `dz_ent_admin` / `dz_ent_member`），按 `page:` / `collection:` / `settings:` 精确授权，不修改内置 `root` / `member`，全量纳入系统设置「角色与权限」与页面权限映射                                                                      |
| 业务工作流与审批           | 手写 `transition` 状态校验，无可视化流程视图或动态规则开关                | `@nocobase/lifecycle` 定义两条受管生命周期（`dingzeArtifacts` 成果审批定版流程、`dingzeExpertRequests` 专家咨询受理流程），持久化状态转移历史 `lifecycleTransitions` 与运行时参数 `lifecycleDefinitionParameters`，并在 `/settings/workflows/definitions` 与 `/settings/workflows/executions` 提供 `LifecycleDiagram` 可视化流程图、参数开关编辑与执行轨迹审计 |
| 数字咨询师（AI）           | V2 `ai-employees` 插件 + `registry/nocobase-ai`                           | `@nocobase/app-plugin-agents`（`OnlineAgentService`），启动时幂等注册 3 位分阶段数字咨询师（定战略责 / 定目标责 / 定行动责）与 3 个版本化服务端工具（`dingzeGetArtifact` / `dingzeSearchMaterials` / `dingzeProposeChanges`），前端 `coach-panel.tsx` 通过原生 SSE 流实时对话与修改卡预览确认                                                                  |
| 资料文件存储               | V2 `attachments` + `storages`                                             | `@nocobase/app-plugin-file` + `@nocobase/drive`，`dz_material_files` 遵循 V3 文件集合标准列并通过 `ServerFileRepositoryManager` 进行受控流式上传/下载与项目隔离                                                                                                                                                                                                |
| 站内通知                   | 仅写 `dz_notifications` 表                                                | 保留 `dz_notifications`（含前端右上角铃铛）并同步桥接 `@nocobase/app-plugin-notification` 站内通知中心                                                                                                                                                                                                                                                         |
| HTTP API 层                | V2 `resourcer`（`/api/dingze:action`）                                    | Hono + `hono-openapi`（`/api/dingze/*` 与 `/api/workflows/*`），带完整 OpenAPI 元数据与标准化 `ApiError`                                                                                                                                                                                                                                                       |
| 前端框架                   | React 19 + Refine + `@nocobase/portal-sdk`                                | `@nocobase/app-client` 原生 React 19 + React Router 7 + TanStack Query + shadcn/Base UI + Tailwind CSS v4（已彻底移除 `@nocobase/portal-sdk` 与 `@refinedev/core`）                                                                                                                                                                                            |

## 2. 架构与性能优化亮点

1. **消除 N+1 查询**：
   - `server/services/dingze/board.ts`、`ops.ts`、`camps.ts`、`enterprises.ts`、`members.ts` 将原本逐企业/逐项目的循环查询重构为批量 `IN` 查询与内存索引聚合。
   - `server/services/dingze/users-lookup.ts` 提供统一批量用户查询（合并 `user` 与 `dz_accounts` 表）。
2. **原子事务与乐观锁并发安全**：
   - `saveArtifact` 与 `transition` 在数据库事务中通过 `WHERE id = ? AND currentRev = ?` 执行原子乐观锁更新，防止并发覆盖并稳定返回 `409 CONFLICT`。
3. **统一组合索引与外键清理**：
   - 迁移脚本为高频查询路径添加了 `(projectId, code)`、`(enterpriseId, userId)`、`(projectId, userId)`、`(userId, readAt)`、`(projectId, status)` 等复合索引。
4. **移除重依赖与冗余适配层**：
   - 移除了 V2 门户的 Refine / Portal SDK / 冗余 Registry 副本，直接消费 `@nocobase/app-client` 与项目自带的 shadcn/ui 源码组件。
5. **零侵入兼容工作台全屏体验**：
   - `client/layouts/app-layout.tsx` 对 `/projects/:projectId/*` 自动切换为全屏项目工作台模式，保留顶栏、三阶段导航 rail、思维导图/表格/批注/数字咨询师四栏交互，同时其他业务页与系统设置页共享标准 NocoBase 3 应用壳层。

## 3. 从 NocoBase 2 迁移现有数据

本应用提供与 V2 `exportSnapshot` JSON 备份完全兼容的迁移能力，支持两种方式：

### 方式 A：CLI 迁移命令（推荐）

```bash
# 先试跑校验（不写入数据库）
pnpm nocobase migrate-v2 ./path/to/v2-snapshot.json --dry-run

# 执行正式导入（自动完成数字 user.id → Better Auth 字符串 ID 映射、
# spaces → dz_enterprise_members 转换、以及嵌入原件写入 V3 文件存储）
pnpm nocobase migrate-v2 ./path/to/v2-snapshot.json
```

### 方式 B：通过管理接口导入

管理员登录后向 `POST /api/dingze/importSnapshot` 提交 `{ snapshot, dryRun?: boolean }`（与 V2 格式兼容，响应会返回新创建用户的初始随机密码清单，且强制首次登录修改密码）。

## 4. 本地开发与验证命令

要求 **Node.js `>= 24.0.0`** 与 **pnpm `10.x`**。

```bash
# 1. 初始化本地 SQLite 配置（生产环境可改为 --dialect postgres）
pnpm nocobase config init --dialect sqlite
pnpm nocobase config check

# 2. 执行数据库迁移与权限集种子
pnpm nocobase db apply --connection main

# 3. 启动本地全栈开发服务器（前后端联动）
pnpm dev

# 4. 完整质量门禁（内部包构建 + oxlint 类型感知检查 + Prettier + TypeScript + 全量 Vitest + 生产构建）
pnpm check
```

## 5. 配置数字咨询师（AI 模型）

启动后，使用管理员账号登录，进入 **系统设置 › AI › 模型服务**（`/settings/agents`），配置并启用任意 OpenAI / Anthropic / 兼容对话模型服务即可激活三位分阶段数字咨询师（定战略责 / 定目标责 / 定行动责）。
