# 景区导览 AI 数字人 · 项目交接文档

> 更新时间：2026-12-01 · HEAD commit：`2bc6c46`
> **读这份文档 30 分钟 ≈ 和老组员聊 2 小时**

---

## 0. 先看完这 5 段再说

| 我想做什么 | 去哪找/怎么弄 |
|-----------|--------------|
| 启动项目演示 | → 第 10 节 环境启动（5 步） |
| 我是新组员/要接手某块 | → 第 5 节 分工表 + 第 6 节 我这条线 |
| 出 bug 查原因 | → 第 9 节 已知坑 + 第 11 节 FAQ |
| 新增一个功能 | → 第 7 节 红线 + 第 8 节 Git 规范 |
| 答辩/写简历 | → 第 12 节 答辩材料索引 |

---

## 1. 项目一句话

**景区导览服务 AI 数字人**：游客打开手机 → 首页看景点/推荐路线/商品 → 和数字人语音对话（ASR → LLM RAG → TTS 全链路）→ 每个操作被自动埋点 → 管理员在大屏看到实时数据和用户行为审计。

### 技术栈

| 层 | 选型 | 版本 |
|----|------|------|
| 前端框架 | Vue 3 + TypeScript | `vue@3.x` / `typescript@5.x` |
| 构建 | Vite | `vite@6.x` |
| UI | Vant 4（移动端）+ Element Plus（后台） | `vant@4.x` |
| 状态 | Pinia | `pinia@4.x` |
| 路由 | Vue Router 4 | |
| 图表 | ECharts 6 | `echarts@6.x` |
| 后端框架 | Node.js + Express | **锁定 `express@4.21.0`，5.x 的 SSE 行为变化会打断大屏/TTS 流式** |
| 后端语言 | TypeScript | |
| 数据库 | MySQL 8.x（主从读写分离）+ Redis（可选，削峰）+ SQLite（成员 C 的商品临时用） | **不要用 MySQL 5.5，InnoDB 被禁用** |
| 向量库 | Qdrant 6333（RAG 知识库） | |
| LLM | DashScope（阿里云百炼） | |
| 语音 | DashScope ASR / TTS | |
| 地图 | 高德 JS API 2.0 | |
| 实时通信 | Socket.IO | |

---

## 2. 目录结构（哪些能碰、哪些别碰）

```
whoisthe4th/
├── backend/
│   ├── src/
│   │   ├── app.ts              ← 入口，中间件注册顺序别动
│   │   ├── config.ts           ← 读 .env 的地方
│   │   ├── middleware/         ← 红线！除了 traceId.ts（D）其他成员不碰
│   │   │   ├── traceId.ts          D 写，生成全链路身份证号
│   │   │   ├── auth.ts             C 写，全局 JWT 解析
│   │   │   └── operationLog.ts     B 写，自动写 operation_log
│   │   ├── routes/             ← 自己负责哪块就加在哪
│   │   │   ├── home.ts             D：首页聚合 + 商品持久化
│   │   │   ├── poi.ts              D：景点 CRUD
│   │   │   ├── guide.ts            D：游玩攻略 + 路线景点步骤
│   │   │   ├── lostFound.ts        D：失物招领
│   │   │   ├── logs.ts             D：日志审计（POST 埋点免鉴权、GET 要 admin）
│   │   │   ├── cs.ts               D：在线客服聊天
│   │   │   ├── analytics/routes.ts A：大屏统计 + chat RAG
│   │   │   ├── chat.ts             A：数字人 SSE 问答
│   │   │   ├── knowledge.ts        C：知识库管理
│   │   │   ├── auth.ts / authGuard C：登录鉴权/SSO
│   │   │   ├── product.ts          C：商品 CRUD（SQLite）
│   │   │   ├── cs.ts + ws/index.ts D：Socket.IO 客服
│   │   │   └── navigate.ts         B：高德导航代理
│   │   ├── services/
│   │   │   ├── logService.ts       D：三张日志表的写入/查询
│   │   │   ├── logQueue.ts         D：Redis Stream 削峰
│   │   │   ├── authService.ts      C：用户登录注册
│   │   │   ├── chatService.ts      A：DashScope 调用 + RAG
│   │   │   └── voiceService.ts     A：ASR/TTS
│   │   ├── sql/
│   │   │   ├── 01_schema.sql              D 牵头写：14 张业务表
│   │   │   ├── 01_schema_mysql55.sql      D：给 MySQL 5.5 兼容版本
│   │   │   ├── 02_poi_route_seed.sql      D：景点/路线种子数据
│   │   │   ├── 02_schema_lost_found.sql   D：失物招领表
│   │   │   ├── 03_seed_home_guide.sql     D：首页/攻略种子
│   │   │   ├── 03_log_schema.sql          D：日志三张表（唯一 D 能改）
│   │   │   ├── 04_product_like.sql        D：MySQL 版 product + product_like
│   │   │   └── rbac.sql                   C：角色权限
│   │   └── ws/index.ts          ← D 写：Socket.IO 客服 namespace /cs
│   └── .env.example             ← 新增环境变量必须同步改这个
│
├── frontend/
│   ├── src/
│   │   ├── router/index.ts      ← D 维护：全组 48 条路由
│   │   ├── layouts/
│   │   │   ├── MobileLayout.vue     D：手机端骨架（TabBar）
│   │   │   └── AdminLayout.vue      C：后台骨架
│   │   ├── views/
│   │   │   ├── mobile/              D 负责：首页/聊天/我的/客服/失物招领/攻略
│   │   │   ├── admin/               各成员的后台页面
│   │   │   │   ├── LogCenter.vue       D：日志中心 8 Tab
│   │   │   │   ├── CsWorkbench.vue     D：客服工作台
│   │   │   │   ├── ContentAdmin.vue    C：CMS 内容
│   │   │   │   ├── ProductAdmin.vue    C：商品管理
│   │   │   │   ├── KnowledgeBaseAdmin  A/C：知识库
│   │   │   │   └── AdminDashboard.vue  C：后台概览
│   │   │   ├── Dashboard.vue        A 负责统计 + D 负责日志 Tab
│   │   │   ├── PoiList.vue          B 写的组件，D 挂到 MobileLayout
│   │   │   ├── Navigate.vue         B 写的组件，D 挂到 MobileLayout
│   │   │   └── QaPanel.vue          A 的 PC 独立问答面板
│   │   ├── api/                  ← 自己后端接口的前端封装放这里
│   │   ├── stores/user.ts           D：Pinia 用户态
│   │   ├── common/apiClient.ts      D：统一请求 + 自动 X-Trace-Id
│   │   ├── utils/track.ts           D：自动埋点（免鉴权 POST /logs/operation）
│   │   └── styles/tokens.css        ← C 维护：西湖墨绿主题 tokens
│   └── .env.development              ← Vite 代理 /api → localhost:8000，**不要提交改端口**
│
└── docs/                         ← 本文档、设计说明书、ER 图等
```

---

## 3. 数据库：哪些表、谁写的、怎么连

### 3.1 MySQL（主从读写分离）

| 库名 | 端口 | 用途 |
|------|------|------|
| `scenic_ai` 主库 | 默认 3307（看 `.env`） | 写：operation_log / error_log / login_log / product / product_like |
| `scenic_ai` 从库 | 同主库本地部署就一样 | 读：大屏聚合查询，避免锁表 |
| 本地没做主从 | 两个端口配一样就行 | |

### 3.2 表清单（18 张）

| 分类 | 表 | 负责人 | DDL 位置 |
|------|----|--------|---------|
| 业务主表 | poi / route / route_poi / admin_user / admin_role / permission / role_permission | D 牵头写初稿 | `sql/01_schema.sql` |
| 失物招领 | lost_found | D | `sql/02_schema_lost_found.sql` |
| 日志 | operation_log / error_log / login_log | D（**唯一能改 DDL 的人**） | `sql/03_log_schema.sql` |
| 商品（MySQL 版） | product / product_like | D | `sql/04_product_like.sql` |
| 内容/认证 | digital_human_config / user / user_role | C | `rbac.sql` + content 模块 |
| 商品（SQLite 版） | product | C | `backend/src/services/authDb.ts` |
| 其他 | chat_session / sentiment_data | A | A 的 routes/chat.ts 启动时自动建 |

### 3.3 ⚠️ MySQL 5.5 踩坑

项目组曾经用过 5.5，**DATETIME DEFAULT CURRENT_TIMESTAMP 不支持、JSON 类型不支持、InnoDB 可能被禁用**。所有 DDL 已按 5.5 兼容改写，另外提供了 `01_schema_mysql55.sql`。**但 InnoDB 被禁用就没得救——直接换 MySQL 8.x**。

### 3.4 SQLite（只有成员 C 在用）

存到系统临时目录 `C:\Users\<user>\AppData\Local\Temp\whoisthe4th-auth.db`。**和 MySQL 完全不互通**，C 写的 `/api/v1/product` 路由读 SQLite，D 写的 `/api/v1/home/products` 读 MySQL。两套商品数据源各玩各的——**不要试图让它们互通，也不要改 authDb.ts**。

---

## 4. 中间件顺序（这个不能乱！）

```
请求 → traceIdMiddleware（D 写）
    → cors()
    → authMiddleware（C 写，全局 JWT 解析，不拦截）
    →
    ├── router.use('/api/v1/logs', router2)    ← D 写的 POST 埋点在这里注册，免鉴权
    ├── router.use('/api/v1/home', ...)
    ├── router.use('/api/v1/poi', ...)
    ├── router.use('/api/v1/routes', ...)
    ├── router.use('/api/v1/lost-found', ...)
    ├── router.use('/api/v1/analytics', ...)
    ├── router.use('/api/v1/auth', ...)
    ├── router.use('/api/v1/cs', ...)          ← Socket.IO 客服 REST 接口
    ├──
    │   └── router.use(requireAuth + requireRole('admin'))
    │       └── GET /api/v1/logs/operation|error|login  ← D 写的查询接口，要 admin
    │
    ├── operationLogMiddleware（B 写，自动记操作日志）  ← 放在业务路由之后，拿得到 userId
    └── errorHandler  ← 最后，兜底写 error_log
```

**为什么 POST 埋点要提前注册？** 如果放在 requireAuth 之后，未登录游客点击按钮 → JWT 中间件先拦下 → **连错误日志都写不进去**。

---

## 5. 分工表（第四版，2026-12-01 对齐代码实锤）

| 成员 | 这条线是什么 | 后端路由文件 | 前端页面 | 数据库表 |
|------|-------------|------------|---------|---------|
| **A** | 语音 + RAG 问答 + 大屏统计主体 | routes/analytics、routes/chat、services/chatService、services/voiceService | QaPanel.vue（PC）、Dashboard.vue（统计部分） | sentiment_data、chat_session |
| **B** | 导航代理 + Pino 日志 + 限流 + 部署 | routes/navigate、middleware/operationLog（Pino 版）、deploy 脚本 | PoiList.vue、Navigate.vue、部署脚本 | — |
| **C** | 6 通道登录/SSO + 知识库 + CMS + 商品 + 设计系统 | routes/auth、routes/knowledge、routes/content、routes/product、authService | Login.vue、后台骨架 AdminLayout、ContentAdmin、ProductAdmin、tokens.css | SQLite product、admin_user/role/permission |
| **D** | 移动端游客全流程 + 日志审计三表 + 全链路追踪 + 客服聊天 + 前端地基 | routes/home、routes/poi、routes/guide、routes/lostFound、routes/logs、routes/cs、ws/index.ts、middleware/traceId | 8 个 mobile/ 页面 + LogCenter + CsWorkbench + MobileLayout + router + apiClient | operation_log、error_log、login_log、lost_found、MySQL product + product_like |

### 兼职杂事

| 只有谁能改 | 内容 |
|-----------|------|
| **只有 D** | `package-lock.json`、日志三张表的 DDL |
| **只有 C** | `frontend/src/styles/tokens.css`（主题色）、会员商品路由 |
| **只有 B** | 部署脚本、Nginx 配置 |
| **只有 A** | LLM / RAG 知识库向量检索链路 |

---

## 6. D 的一条线完整逻辑（答辩/简历直接抄）

```
游客打开手机
│
├─ 首页（D：HomePage.vue + home.ts）
│  ├─ Banner 轮播（digital_human_config.image）
│  ├─ 统计条（聚合查 operation_log / poi 实时数）
│  ├─ 6 个快捷入口网格
│  ├─ 商品横滑（MySQL product 表，按 like_count 排序）
│  └─ 推荐路线 + 热门景点
│
├─ 点"景点" → PoiList.vue（B 组件 + D 挂路由）+ poi.ts 6 接口
├─ 点"路线" → GuideList.vue + GuideDetail.vue + guide.ts 6 接口（含 route_poi 步骤链）
├─ 点"失物招领" → LostFoundList + LostFoundPublish + lostFound.ts 6 接口（含 PATCH 状态机）
├─ 点"AI 导航" → Navigate.vue（B 组件 + D 挂路由）
├─ 点"客服" → CustomerService.vue + cs.ts + Socket.IO namespace /cs 7 个事件
├─ 每一步操作 → track.ts 自动埋点 → POST /logs/operation（免鉴权）→ operation_log
├─ 前端报错 → 自动 POST /logs/error → error_log
│
└─ 管理员看后台 → LogCenter.vue（8 Tab：操作/错误/登录/审计/行为/推荐/TraceId 追踪）
                → 输入 traceId 能串起该次会话的 operation + error + login 三类日志
```

### D 的 32 个后端接口

| 路由文件 | 接口数 | 典型接口 |
|---------|--------|---------|
| home.ts | 5 | GET /（聚合）、POST /products/:id/like（去重+toggle持久化） |
| poi.ts | 6 | GET /（列表）、GET /:id（详情）、POST/PUT/DELETE |
| guide.ts | 6 | GET /:id（含 route_poi 步骤链）、PUT /:id/steps |
| lostFound.ts | 6 | POST /（发布）、PATCH /:id/status（标记已解决） |
| logs.ts | 6 | POST /operation（免鉴权）、GET /trace/:traceId（聚合） |
| cs.ts | 2 | GET /users（在线列表）、GET /history/:userId |

---

## 7. 红线（绝对不能碰，写在 group 规范里的）

| 红线 | 原因 |
|------|------|
| 禁止修改 `backend/src/middleware/` 里 B/C 写的文件 | 各自中间件逻辑冲突会让全站请求挂掉 |
| 禁止修改别人负责的路由（除了你自己那块追加接口） | 合并冲突时容易覆盖别人代码 |
| 禁止整文件覆盖解决冲突 | 必须手动 select 保留双方改动 |
| 禁止修改 `frontend/src/styles/tokens.css`（西湖墨绿主题 tokens） | 只有 C 能改 |
| 禁止修改日志三张表的 DDL | 只有 D 能改 |
| 禁止随意提交 `package-lock.json` | 只有 D 能维护 |
| 禁止硬编码端口/密码/API Key | 必须走 `.env` → `config.ts` |
| 禁止 git add 把 `.env` 加进 commit | 密钥会泄露到 GitHub |
| 禁止在 `middleware/` 写业务逻辑 | 中间件应该只做横切关注（鉴权/日志/限流），业务放 services |

---

## 8. Git 规范（必须遵守，否则会被组里批评）

| 规则 | 做法 |
|------|------|
| **当天可运行代码必须合入 main**，不超过 22:00 | 小改动直接 commit 到 main；大功能开 feature/<成员>-<模块> 分支，存活不超过 1 天 |
| push 前必须 `git fetch origin && git rebase origin/main` | 不是 merge，是 rebase，避免多余 merge commit |
| push 后必须 `git push --delete origin/<你的分支>` | 分支不长期存活 |
| 提交信息格式 | `feat(成员X/模块): xxx` 或 `fix(成员X/模块): xxx` |
| 合并共享文件 | 先在群里说一声，**由原负责人手动合并**，不要自己整文件覆盖 |
| 本地 commit 身份必须是你自己的 | 组里目前 `permanence`（D）、`his-project`（C）、`Yuuuiii`（B）、`a-ying-w`（A 也用过这个）——**如果身份错了 commit 历史会乱** |
| 改表结构 | **新增序号递增的 SQL 文件**到 `backend/sql/`，禁止修改历史已提交的 |
| 仓库统一 LF 换行 | `.gitattributes` 已配好 `* text=auto eol=lf` |

### ⚠️ 踩过的坑

- **2026-11-25**：D 因为 force push 把队友 C 的一个 commit 覆盖了，C 不得不重新 push。**教训：force push 只有在你确定没人基于那个 hash 继续干活时才能用，否则先 fetch 看看你是不是在别人之上**。
- **2026-11-10**：B 把 MobileLayout 下 `/pois` `/navigate` 注释掉说"等 stash pop 加"，结果忘了，手机端景点/导航一直访问不到。**教训：别写这种注释承诺，写了就在当天补上；或者写 TODO 标签让别人能搜到**。

---

## 9. 已知坑（接手的人一启动就可能遇到）

### 9.1 构建层面

| 坑 | 原因 | 临时解决 |
|----|------|---------|
| `npm run build` 有 2 个 vue-tsc 错误 | C 写的 `ProfilePage.vue` 用了不存在的 `.danger` 样式类；`vite.config.ts` 写了 `historyApiFallback`（Vite dev server 不认这个） | 本地 `npm run dev` 正常（Vite dev 模式不强制完整类型校验）；**演示前手动 build 一下确认能过**；真要修请问 C |
| `frontend/node_modules/.vite` 缓存坏了 | Vite 的预构建缓存有时失效，导致 dev 时白屏 | 删 `.vite` 目录 + Ctrl+F5 刷新 |
| 后端 `npm install` 报 JSON 非法 | `backend/package.json` 有残留 Git 冲突标记（曾经发生过） | 删 `backend/package-lock.json` 重新 install 不行就问 B |
| Express 版本升到 5.x 后 SSE 断流 | 5.x 的 SSE 响应头行为变了 | 别升，package.json 锁定 4.21.0 |

### 9.2 运行层面

| 坑 | 原因 | 临时解决 |
|----|------|---------|
| MySQL 5.5 连不上 / InnoDB 被禁用 | 项目规范写了不要用 5.5，但有时候老师禅道自带的就是 5.5 | 自己装一个 MySQL 8.x 改端口；或者让禅道实例的 DBA 启用 InnoDB |
| Redis 没启动也没关系 | `.env.example` 默认 `REDIS_ENABLED=false`，Redis Stream 不可用时自动降级直写 MySQL | 演示 Redis 削峰功能再去装 Memurai/Docker |
| 8000 端口被系统 Manager 进程占了 | Windows 上有些服务会抢 8000 | 临时改到 8020 启动后端 + 同步改 `frontend/.env.development`（**这个文件被 git 跟踪，别提交**） |
| 商品两套数据源（MySQL vs SQLite）不互通 | D 的 MySQL product + C 的 SQLite product 各玩各的 | **不要试图合并它们**，保持现状 |
| `/products` 被 redirect 到 `/shop` | C 把路由重命名了，但 `/products` 保留了兼容重定向 | 直接用 `/shop` 路径 |
| 手机上景点/导航路由被注释（已在 2026-12-01 解开） | B 之前忘了 | 如果哪天又被注释了，去 `router/index.ts` line 98-110 看注释 |

### 9.3 前端已知 vue-tsc 错误（C 写的，接手者别乱改）

```
src/views/mobile/ProfilePage.vue(142,41): error TS2339: Property 'danger' does not exist
vite.config.ts(25,5): error TS2769: No overload matches this call ('historyApiFallback' 不是 Vite config)
```

**D 负责的文件 vue-tsc 是干净的**，其他成员接手前先确保自己那部分也是干净的。

---

## 10. 环境启动（5 步走）

```bash
# ===== 1. 克隆 & 切 main =====
git clone https://github.com/272-permanence/whoisthe4th.git
cd whoisthe4th && git checkout main

# ===== 2. 装依赖 =====
cd backend && npm install
cd ../frontend && npm install

# ===== 3. 配 .env =====
# backend/.env 从 .env.example 复制改数据库密码端口
# frontend/.env.development 如果要改端口，临时改，演示完恢复

# ===== 4. 启动 MySQL 8.x =====
CREATE DATABASE scenic_ai DEFAULT CHARSET utf8mb4;
# 后端启动时会自动 initTables()，所有 SQL 都幂等
# 如果 MySQL 不是 8.x，导入 backend/sql/01_schema_mysql55.sql

# ===== 5. 启动后端 & 前端 =====
cd backend && npm run dev        # 默认 8000
cd frontend && npm run dev       # 默认 5173

# ===== 验证 =====
curl http://localhost:8000/health  # 返回 {"status":"ok", ...}
浏览器打开 http://localhost:5173
```

### 可选：Redis Stream 削峰演示

```env
# backend/.env 加这几行
REDIS_ENABLED=true
REDIS_URL=redis://127.0.0.1:6379
REDIS_LOG_STREAM=scenic:log:stream
REDIS_LOG_GROUP=log-writer
```

### 可选：DashScope LLM 真问答演示

```env
DASHSCOPE_API_KEY=sk-xxx  # 老师给的或者自己百炼账号
# 没配这个 → chat 接口自动降级 mock 逐字返回 SSE，前端正常
```

### 可选：日志演示数据

```bash
cd backend && node scripts/seed-log-demo.mjs
# 会生成 20 operation / 12 error / 5 login 日志
# 同时生成 operation_log 里带 traceId 的演示链路
```

### 默认账号

| 用途 | 账号 | 密码 |
|------|------|------|
| 后台管理员 | admin | admin123 |
| 演示用普通游客 | 任意（埋点免鉴权） | — |

---

## 11. FAQ

**Q：我改的路由被队友的 commit 覆盖了？**
→ 先 `git log --oneline --all -- <文件路径>` 看是谁改的、哪次改的，然后找那个人说清楚边界。**不要整文件覆盖回来**。

**Q：前端埋点为什么带了 traceId，但查询接口没查到？**
→ 两个原因：① 埋点走的是裸 `fetch`（不走 apiClient），需要手动从 `localStorage.traceId` 取值，`track.ts` 已经补了；② Redis 开着但 Redis 连不上，Redis Stream 写失败会降级直写 MySQL，但降级前会重试几次，可能有延迟。

**Q：MySQL 主从读写分离本地没做主从怎么办？**
→ `DB_MASTER_PORT` 和 `DB_SLAVE_PORT` 配成**同一个端口**就行，都是主库。

**Q：我想在前端加一个新的页面，要改什么？**
→ ① 在 `views/mobile/` 下建 `.vue` 文件；② 在 `router/index.ts` 的 MobileLayout children 里加一条；③ 如果你有新的后端接口，在你负责的 `routes/xxx.ts` 里加（D 管 `home.ts`、`poi.ts`、`guide.ts`、`lostFound.ts`、`logs.ts`、`cs.ts`）。

**Q：日志表清空重来？**
```sql
TRUNCATE TABLE operation_log; TRUNCATE TABLE error_log; TRUNCATE TABLE login_log;
```
Redis 开着的话：`redis-cli DEL scenic:log:stream`

**Q：`user_id` 字段一直是 NULL？**
→ 埋点 POST 接口是公开的（游客也没登录），需要前端在 body 里传 `userId`。后端会优先从 JWT 取，没有就用 body 里的。

---

## 12. 答辩/简历材料索引

| 我想看 | 去哪找 |
|--------|--------|
| 完整项目简介（含 26 张表 + 80+ 接口 + 架构图） | `景区导览AI数字人-项目完整简介.md` |
| D 这条线完整逻辑 + 口播词 | `docs/成员D-任务逻辑线-答辩文档.md` |
| 技术分享日志系统 demo | `log-tech-analysis/log-tech-analysis.html` |
| 前端规范（7 大章 + ESLint 配置） | `docs/景区导览AI数字人项目开发规范.md` |
| 日志系统队友须知（含 traceId 约定） | `docs/日志系统-队友须知.md` |
| 数据库 ER 图 | `docs/db-er-diagram.mermaid` + 矢量图 `docs/数据库矢量.svg` |
| 需求规格说明书（Word，老师给的） | `docs/第八组-web应用--景区导览服务AI数字人需求规格说明书.docx` |
| 数据库设计说明书（Word） | `docs/数据库设计说明书.docx` |
| 拓扑图 | `docs/web-topology.mermaid` + `docs/web-topology.drawio` |
| 语音口型同步时序图 | `docs/lip-sync-sequence.mermaid` |

---

## 13. 一个接手者的 30 分钟 Checklist

- [ ] 读完本文档（估计 15 分钟）
- [ ] 克隆仓库 + 切 main + 装前后端依赖（5 分钟）
- [ ] MySQL 启动 + `CREATE DATABASE scenic_ai`（后端启动自动建表，2 分钟）
- [ ] 后端/前端启动 + 浏览器访问首页（3 分钟）
- [ ] `GET /health` 返回 ok + 首页能正常加载（5 分钟）
- [ ] 打开本文档第 12 节，找你的分工对应的口播词念一遍（答辩前）

---

*本文档对齐 2026-12-01 HEAD，任何描述和代码冲突以代码为准。任何队友发现需要更新的地方，直接改本文件 + commit 即可。*
