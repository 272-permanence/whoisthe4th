# 成员 D 任务逻辑线 · 答辩文档

> 作者：第八组成员 D
> 日期：2026-12-01
> 一句话定位：**移动端游客侧全流程（前端+后端）+ 日志审计三表 + 全链路追踪 + 在线客服聊天 + 前端地基**

---

## 一、我的这一条线是干嘛的

游客打开手机 App 后，**从首页看到的每一个模块、点进去的每一个功能、每一步操作被自动记录下来、有问题时能找到客服聊天、出了 bug 管理员能追查整条链路** —— 这一整条竖线都是 D 负责，**前后端全包，不和队友只分半边**。

### 完整逻辑线拓扑（文本版）

```
游客手机首页（D 写）
│
├─ 点"景点"         → 景点列表/详情（D poi.ts 6 接口 + 路由挂载到 B 的组件）
├─ 点"路线"         → 游玩攻略列表/详情（D guide.ts 6 接口 + GuideList.vue + GuideDetail.vue）
├─ 点"失物招领"     → 发布/列表/详情/标记解决（D lostFound.ts 6 接口 + LostFoundList.vue + LostFoundPublish.vue）
├─ 点"AI 导航"      → 导航页面（B 组件 + D 路由挂载）
├─ 点"特色商品"     → 商品详情 / 我的收藏（D 收藏状态回显 + FavoritesPage.vue）
├─ 下单支付         → 确认订单 → mock 收银台 → 支付结果 → 我的订单（D order.ts + payment.ts）
├─ 点"在线客服"     → 客服聊天（D cs.ts + ws/index.ts Socket.IO + CustomerService.vue）
├─ 每一步操作       → 自动写 operation_log（D 埋点 utils/track.ts + POST /api/v1/logs/operation 免鉴权）
├─ 前端报错         → 自动写 error_log（POST /api/v1/logs/error）
│
└─ 管理员看大屏日志 → LogCenter.vue（D） / Dashboard.vue 审计 Tab（D 负责日志部分）
│                    └─ 按 traceId 串起 operation + error + login 三表聚合查询
```

### 中间件职责链（D 负责第一段）

```
请求 → traceIdMiddleware（D 生成身份证号） → authMiddleware（C 验 JWT） → operationLogMiddleware（B 自动写操作日志） → 业务路由 → errorHandler
         ↑ 我写的 middleware/traceId.ts                                                                  ↑ 每张日志表我都写了建表脚本
```

---

## 二、后端接口清单（D 负责，共 38 个接口）

### 1. 首页聚合 `routes/home.ts` · 6 个接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/home` | **首页聚合一次返回**：Banner / 快捷入口 / 热门景点 / 推荐路线 / 商品推荐位 / 运营统计 |
| GET | `/api/v1/home/products` | 首页商品列表（按 like_count 排序） |
| GET | `/api/v1/home/products/favorites` | 我的收藏列表（登录用户按 uid / 游客按 X-Client-Id） |
| GET | `/api/v1/home/products/:id` | 首页商品详情 |
| POST | `/api/v1/home/products/:id/like` | 商品点赞（**持久化 + Redis 唯一键去重 + 再点取消**） |
| POST | `/api/v1/home/products/:id/favorite` | 商品收藏（同点赞逻辑） |

> 数据源：`digital_human_config`（配置表，后台可改）+ MySQL 实时聚合（poi / route / product 表）

### 2. 景点模块 `routes/poi.ts` · 6 个接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/poi` | 景点列表（category / status 过滤 + 分页） |
| GET | `/api/v1/poi/list` | 简化版列表（给导航用） |
| GET | `/api/v1/poi/:id` | 景点详情 |
| POST | `/api/v1/poi` | 新建景点（后台） |
| PUT | `/api/v1/poi/:id` | 更新景点 |
| DELETE | `/api/v1/poi/:id` | 删除景点 |

### 3. 游玩攻略（路线）`routes/guide.ts` · 6 个接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/routes` | 路线列表（theme 过滤） |
| GET | `/api/v1/routes/:id` | 路线详情（**包含 route_poi 景点步骤链**） |
| POST | `/api/v1/routes` | 新建路线 |
| PUT | `/api/v1/routes/:id` | 更新路线 |
| DELETE | `/api/v1/routes/:id` | 删除路线 |
| PUT | `/api/v1/routes/:id/steps` | **更新路线景点步骤**（route_poi 表的有序列表） |

### 4. 失物招领 `routes/lostFound.ts` · 6 个接口

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/lost-found` | **发布**（type=lost/found / category / location / description） |
| GET | `/api/v1/lost-found` | 列表（type / status / category 过滤 + 分页） |
| GET | `/api/v1/lost-found/:id` | 详情 |
| PUT | `/api/v1/lost-found/:id` | 更新 |
| PATCH | `/api/v1/lost-found/:id/status` | **标记已解决**（状态机） |
| DELETE | `/api/v1/lost-found/:id` | 删除 |

### 5. 日志审计 `routes/logs.ts` · 6 个接口

| 方法 | 路径 | 鉴权 | 说明 |
|------|------|------|------|
| POST | `/api/v1/logs/operation` | **免鉴权** | 前端埋点上报（resourceId + resourceType + action + pagePath） |
| POST | `/api/v1/logs/error` | **免鉴权** | 前端错误上报（errorMessage + stack） |
| GET | `/api/v1/logs/operation` | requireAuth + requireAdmin | 操作日志查询（分页 + traceId / userId / apiPath / 时间范围） |
| GET | `/api/v1/logs/error` | requireAuth + requireAdmin | 错误日志查询（分页 + traceId / errorType） |
| GET | `/api/v1/logs/login` | requireAuth + requireAdmin | 登录日志查询（分页 + username / loginResult） |
| GET | `/api/v1/logs/trace/:traceId` | requireAuth + requireAdmin | **全链路追踪**：按 traceId 聚合 operation + error + login 三类 |

### 6. 在线客服 `routes/cs.ts` · 2 个接口 + Socket.IO

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/cs/users` | 在线用户列表（Socket.IO 内存里拿） |
| GET | `/api/v1/cs/history/:userId` | 历史消息记录 |

**Socket.IO 事件（namespace `/cs`，全部 D 写）：**

| 客户端事件 | 服务器行为 |
|-----------|-----------|
| `cs:register` | 注册身份（role=user/agent + userId） |
| `cs:user-send` | 游客发消息 → 推给对应客服 |
| `cs:agent-send` | 客服发消息 → 推给指定用户 |
| `cs:agent-join` | 客服接入某个用户 |
| `cs:agent-leave` | 客服完成服务 |

### 7. 订单与 mock 支付（12-01 新增）`routes/order.ts` · 5 个 + `routes/payment.ts` · 1 个

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/v1/orders` | 创建订单（**金额服务端按商品现价重算**，前端只传 productId + quantity） |
| GET | `/api/v1/orders` | 我的订单列表（登录用户 uid / 游客 X-Client-Id） |
| GET | `/api/v1/orders/:orderNo` | 订单详情（校验归属，admin 可查任意订单） |
| POST | `/api/v1/orders/:orderNo/pay` | 发起支付（返回 mock 收银台地址） |
| POST | `/api/v1/orders/:orderNo/close` | 关闭订单 |
| POST | `/api/v1/payments/mock/notify` | mock 支付回调（**支付状态只认回调**，前端改不了） |

> 订单表 `orders` 存在 SQLite（`services/orderStore.ts` 首次访问自动建表）；`services/payment/` 预留 PaymentProvider 接口，换真实渠道只改 provider。

---

## 三、数据库表（D 负责的 3 张日志表 + 4 张业务表）

### 1. 日志三张表（`backend/sql/03_log_schema.sql`）

```
operation_log   → 每次 API 请求自动记一条（path / method / userId / duration / ip）
error_log       → 后端报错自动写一条（traceId / errorType / stack）
login_log       → 每次登录记一条（username / loginResult / ip / token 脱敏）
```

**唯一键约束：D 写的脚本，禁止任何人修改结构**（项目规范里写了）。

### 2. lost_found 表（线上失物招领业务表）

### 3. product 表（MySQL 版，D 额外加的 like_count / favorite_count / sales 持久化字段 + product_like 唯一键去重）

### 4. product_like 表（`backend/sql/04_product_like.sql`，唯一键去重 + toggle）

### 5. orders 表（SQLite，订单 mock 支付闭环持久化，`services/orderStore.ts` 自动建表）

---

## 四、前端页面（D 负责，共 16 个 vue + 2 个 PC 路由挂载）

### 移动端主页面（MobileLayout 嵌套）

| 页面 | 文件 | 功能 |
|------|------|------|
| **首页** | `views/mobile/HomePage.vue` | Banner 轮播 + 统计条 + 6 个快捷入口网格 + 商品推荐横滑 + 路线 + 景点 |
| **AI 导览** | `views/mobile/MobileChat.vue` | 语音采集 → ASR → SSE LLM → TTS 全链路 |
| **我的** | `views/mobile/ProfilePage.vue` | 个人中心 + **后台管理入口**（按规范统一放「我的」页面） |
| **在线客服** | `views/mobile/CustomerService.vue` | Socket.IO 实时聊天 + 消息气泡 |
| **失物招领列表** | `views/mobile/LostFoundList.vue` | 筛选 + 列表 + 分页 |
| **失物招领发布** | `views/mobile/LostFoundPublish.vue` | 表单 + type=lost/found 切换 |
| **游玩攻略列表** | `views/mobile/GuideList.vue` | 路线卡片网格 + theme 标签 |
| **游玩攻略详情** | `views/mobile/GuideDetail.vue` | 路线头图 + 景点步骤链 + 「开始导航」串接按钮 |
| **我的收藏** | `views/mobile/FavoritesPage.vue` | 收藏列表 + 取消收藏 + 跳详情 |
| **确认订单** | `views/mobile/CheckoutPage.vue` | 数量/金额确认 → 创建订单 |
| **模拟收银台** | `views/mobile/MockCashier.vue` | mock 支付页（演示用，不走真实资金） |
| **支付结果** | `views/mobile/PayResult.vue` | 支付结果展示 + 引导查看订单 |
| **我的订单** | `views/mobile/OrderList.vue` | 订单列表 + 状态 + 继续支付/关闭 |

### 独立移动端页面

| 页面 | 文件 | 功能 |
|------|------|------|
| **景点列表** | `views/PoiList.vue`（B 组件） | D 负责挂载到 MobileLayout 路由 |
| **AI 导航** | `views/Navigate.vue`（B 组件） | D 负责挂载到 MobileLayout 路由 |
| **商品详情（改造）** | `views/mobile/ProductDetail.vue`（C 组件） | D 补收藏状态回显 + 分享按钮（系统分享/复制链接兜底） |

### 后台/PC 页面

| 页面 | 文件 | 功能 |
|------|------|------|
| **日志中心** | `views/admin/LogCenter.vue` | 操作/错误/登录/审计/行为/推荐/TraceId 全链路聚合查询（8 个 Tab） |
| **客服工作台** | `views/admin/CsWorkbench.vue` | 在线用户列表 + 会话历史 + 接入/释放 |
| **数据看板（日志 Tab）** | `views/Dashboard.vue` | D 负责日志审计 Tab（3 tab：stats / audit / profile） |

---

## 五、前端地基（D 负责，全组共用）

| 文件 | 作用 |
|------|------|
| `router/index.ts` | **全组 36 条路由**（MobileLayout / AdminLayout / PC 独立页 / 兜底重定向） |
| `layouts/MobileLayout.vue` | 手机端骨架：底部 TabBar + 适配刘海屏手势条 |
| `stores/user.ts` | Pinia 用户状态：登录态 + userId + role + token |
| `common/apiClient.ts` | 统一请求封装：自动加 `X-Trace-Id` 请求头（全链路追踪关键） |
| `utils/track.ts` | 前端埋点：所有可点击元素自动收集 resourceId / action / pagePath → 免鉴权 POST `/logs/operation` |

---

## 六、技术亮点（答辩加分项）

### 1. 全链路 traceId：一次请求从点到到报错能串到底

```
前端 apiClient.ts 生成 UUID → 请求头加 X-Trace-Id
→ 后端 middleware/traceId.ts 读请求头，没值就生成
→ 后端三个中间件链透传
→ operation_log / error_log / login_log 三张表都写 traceId
→ GET /logs/trace/:traceId 聚合查询，返回该请求的完整操作序列
```

**演示方式**：点首页随便点一圈 → 管理员去 LogCenter 输入 traceId 搜 → 能看到该次会话的所有操作日志。

### 2. 日志削峰：Redis Stream 自动降级

```
前端高频埋点 → 后端 enqueueLog() 先塞 Redis Stream（XADD）
→ Consumer 异步 XREADGROUP 消费落库
→ Redis 不可用时自动降级为直写 MySQL
→ 落库失败故意不 ACK，下次重启继续消费（不丢日志）
```

### 3. MySQL 5.5 兼容：双时间戳表不报错

MySQL 5.5 只能一个 TIMESTAMP 自动默认/更新。`product` 表 D 改成 `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP + updated_at DATETIME NULL`，完全兼容，不需要触发器。

### 4. 点赞收藏去重 + toggle + 持久化

```
product_like 表唯一键 (product_id, user_id, action)
→ 第一次 POST /like 触发 INSERT，like_count + 1
→ 同用户同产品同 action 再 POST 触发 DELETE，like_count - 1
→ 状态实时反馈给前端（liked=true/false + count）
```

### 5. 权限分层：免鉴权埋点 + 管理员查询

```
POST /logs/operation /logs/error → requireAuth 之前注册，免鉴权（否则前端请求失败）
GET  /logs/operation /logs/error /logs/login /logs/trace → requireAuth + requireRole('admin')
普通用户调 GET → 403，打歪主意的调 POST（不是自己的 traceId 也查不到别人的数据）
```

### 6. mock 支付闭环：金额服务端重算 + 回调改状态（12-01 新增）

```
前端只传 productId + quantity → 后端按商品现价重算金额
→ 创建 orders（owner_key：登录 u:uid / 游客 c:clientId）
→ 收银台 POST /orders/:orderNo/pay → mock provider 回调 /payments/mock/notify
→ 只有回调能改支付状态，前端无法伪造；换真实渠道只实现 PaymentProvider
```

---

## 七、数据库设计（D 牵头 + 全组共用）

- 读写分离：主库 3306 写（operation_log / error_log / login_log），从库 3308 只读（大屏聚合、日志查询、实时特征回源）；从库 `read_only=1` + `super_read_only=1`，`SHOW REPLICA STATUS` 两个 Yes 才算通
- 14 张业务表 + 4 张 RBAC 表 = 18 张表的 DDL 由 D 牵头写了初稿（`backend/sql/`）
- 全组 ER 图由 D 维护（`docs/db-er-diagram.mermaid`）

---

## 八、实现亮点（代码证据）

### 亮点 1：免鉴权埋点放在 requireAuth 之前

**为什么必须这样？** 如果日志上报放在 `requireAuth` 之后，未登录游客点一下按钮，前端请求先被 C 的 JWT 中间件拦下来，**连错误日志都写不进去**。所以 D 把两条 POST 埋点路由**提前注册**：

```
app.ts 中间件顺序：
  traceIdMiddleware         ← D 写
  authMiddleware            ← C 写（只解析、不拦截）
  ↓↓↓
  /logs/operation POST      ← D 写，直接在这注册，不走下面的 admin 守卫
  /logs/error POST          ← D 写，同上
  ↓↓↓
  requireAuth + requireAdmin ← C 写
  /logs/operation GET       ← D 写，走 admin 守卫
```

### 亮点 2：三张日志表字段设计（含脱敏）

```sql
-- operation_log：存"谁在什么时候通过什么接口做了什么"
CREATE TABLE operation_log (
  id BIGINT PRIMARY KEY,
  trace_id VARCHAR(36),           -- 全链路追踪键
  user_id VARCHAR(100),           -- 可为空（未登录游客）
  api_path VARCHAR(255),          -- /api/v1/routes/1
  http_method VARCHAR(10),        -- GET / POST / PUT / DELETE
  duration INT,                   -- 响应耗时 ms
  response_code INT,              -- 200 / 404 / 500
  ip VARCHAR(64),                 -- client_ip
  request_body MEDIUMTEXT,        -- body + query + params 合并后脱敏
  created_at TIMESTAMP
);
-- authMiddleware 中间件自动写，后端路由里一行代码都不用加
```

### 亮点 3：Socket.IO 客服聊天架构

```typescript
// backend/src/ws/index.ts（D 写）
const namespace = io.of('/cs');
namespace.on('connection', (socket) => {
  socket.on('cs:register', ({ role, userId }) => {
    // 按 user 进 user 房间，按 agent 进 agent 房间
    socket.join(`user:${userId}`);
    if (role === 'agent') socket.join('agents');
  });
  socket.on('cs:agent-send', ({ content, targetId }) => {
    // 客服发消息 → 推给指定用户房间
    namespace.to(`user:${targetId}`).emit('cs:new-message', { ... });
  });
});
```

**为什么 namespace `/cs` 隔离？** 避免 chat.ts（A 负责的 AI 对话）和客服聊天事件互相污染。

### 亮点 4：前端自动埋点（Vue 指令）

```typescript
// frontend/src/utils/track.ts（D 写）
// 给所有 [data-track] 元素自动绑 click 事件
// 不需要每个按钮手动调 API
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-track]');
  if (el) {
    fetch('/api/v1/logs/operation', {
      method: 'POST',
      body: JSON.stringify({
        resourceId: el.dataset.track,
        pagePath: location.pathname,
        traceId: localStorage.getItem('traceId'),
        // ...
      })
    });
  }
});
```

---

## 九、和队友的边界（避免答辩被问"这部分你也做了？"）

| 队友 | 他们负责 | 我负责什么和他们交互 |
|------|---------|---------------------|
| **A** | 语音 ASR/TTS、LLM RAG 问答、大屏统计主体 | 大屏里的**日志审计 Tab**（`/logs/trace/:traceId` 接 A 的 stats 里的行为分析）；聊天埋点进 operation_log |
| **B** | 高德导航代理、请求日志中间件（Pino）、限流、部署 | **路由挂载**：PoiList.vue（B 写的组件）挂到 MobileLayout 下由 D 负责；Navigate.vue 同理；traceId 中间件（D）放在 B 的 operationLog 之前 |
| **C** | 知识库、6 通道登录鉴权、SSO、CMS 内容管理、商品、设计系统 tokens.css | **DB 表结构 D 牵头**建库脚本初稿；商品表 D 额外加了 like_count/favorite_count 持久化字段（不碰 C 的 SQLite product 路由，自己在 MySQL 建一份）；权限守卫是 C 的，D 只负责"什么时候要守卫"的逻辑（日志查询要 admin、埋点不要守卫） |

---

## 十、commit 历史（能看到 D 的成长轨迹）

| 时间 | commit | 做了什么 |
|------|--------|---------|
| 09-13 | 初始化脚手架 | 整个后端骨架 |
| 10-15 | feat(analytics) | 数据洞察与运营大屏 |
| 10-20 | feat(sql) | 全组 8 张表建表脚本 + ER 图 |
| 10-22 | feat(sql) | 补齐 14 张表 |
| 10-20 | refactor(db) | 统一 MySQL 读写分离连接池 |
| 10-29 | feat | 失物招领模块 + 移动端前端地基 |
| 11-03 | feat(D) | 首页聚合 + 游玩攻略 + POI/路线 CRUD + 种子 SQL |
| 11-10 | feat(D) | **日志审计子系统**（3 张表 + 查询/审计/行为/推荐接口 + 看板日志 Tab） |
| 11-10 | feat(D) | Redis 连接 + 日志 Stream 异步落库队列 |
| 11-17 | fix(成员D) | analytics 全切 MySQL executeRead |
| 11-18 | feat(logs) | 日志中心 8 Tab 完整版 + 墨绿主题统一 + admin 后台入口 |
| 12-01 | fix(D/导航) | 解注释 MobileLayout 下的 /pois /navigate 路由（B 忘了补） |
| 12-01 | feat(双端视觉改版) | 游客页收编 MobileLayout + 商品图本地化 + 首页 CLS 优化 |
| 12-01 | feat(D/支付) | **mock 支付闭环**：订单 API + 模拟收银台 + 支付结果 + 我的订单 |
| 12-01 | feat(D/商品) | 我的收藏页 + 详情页收藏状态回显 + 分享按钮 |
| 12-01 | fix(D/失物招领) | 分类/状态/搜索下拉改锚定小面板 + 发布页分类回显修复 |
| 12-01 | fix(D/导航) | 高德 Key 缺失 / 平台不匹配 / 无效三类报错文案明确化 |

---

## 十一、数字汇总（答辩时可以说"我写了 X 个接口、Y 张表"）

| 指标 | 数字 |
|------|------|
| 后端接口数 | **38 个**（8 路由文件） |
| 数据库表（我牵头/我写的） | **7 张**（operation_log / error_log / login_log / lost_found / product / product_like / orders） |
| 前端页面数 | **16 个 vue**（13 移动端 + 2 后台 + 1 PC 挂载，另改造 C 的商品详情页） |
| Socket.IO 事件 | **7 个**（namespace `/cs`） |
| 中间件 | **1 个**（traceId，放在最前置位置） |
| 后端服务层 | **5 个**（logService / logQueue / errorLogger / orderStore / payment provider） |
| 我的 git commit 数 | **50 个**（author=permanence） |
| 总代码行数（估算） | 后端 ~2900 行 / 前端 ~7700 行 = **~10600 行**（按 D 负责文件统计，含 Vue 样式块） |

---

## 十二、答辩口播词（可以直接念）

> 大家好，我是成员 D，我负责的是**移动端游客侧的全流程 + 日志审计三表 + 全链路追踪 + 在线客服 + 商品收藏/mock 支付 + 前端地基**。
>
> 简单说就是，**游客打开手机之后看到的每一个功能、每点一下按钮都被自动记下来、出了问题能找客服、管理员能按一个身份证号追到底**——这一整条竖线都是我的。
>
> 具体来说我做了 **38 个后端接口、7 张数据库表、16 个前端页面、7 个 Socket.IO 客服事件、1 个 traceId 中间件**。整个项目的前端路由表（36 条）、Pinia 用户态、统一请求封装也是我维护的地基。
>
> 技术亮点有四个：第一是**全链路 traceId**——从前端生成 UUID 到透传到后端三张日志表再聚合查询，一次请求从头到尾每一步都能串起来；第二是**日志 Redis Stream 削峰**，Redis 挂了自动降级直写 MySQL，不丢日志；第三是**点赞收藏的去重 + toggle 持久化**，用唯一键避免重复，POST 两次就能撤回；第四是**mock 支付闭环**——金额服务端重算，支付状态只认回调，前端改不了。
>
> 和队友的边界是：A 做语音和 RAG 问答，我做大屏里的日志审计 Tab 和埋点落库；B 写了 PoiList 和 Navigate 组件，我负责把它们挂到 MobileLayout 路由下；C 管鉴权和登录，我只负责"哪条路由需要 admin 守卫"。
>
> 我的 commit 记录从 09-13 建脚手架到 12-01 补齐支付/收藏，一共 50 个，全部在 `permanence` 账号下，没有用 a-ying-w 或其他别名提交。

---

*本文档核对到本地 main 分支 HEAD（2026-12-07，cac1194 之后的本地快照）*
