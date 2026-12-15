# -*- coding: utf-8 -*-
"""按真实代码生成接口文档 Markdown。数据源：routes_full.json + 实测结果。"""
import json, io, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
routes = json.load(open(os.path.join(ROOT, 'scripts', 'routes_full.json'), encoding='utf-8'))

# 模块分组（按 app.ts 挂载顺序 + 业务域）
MODULES = [
    ("一、健康检查", ["/health"]),
    ("二、智能问答与语音（成员A）", ["/api/v1/chat/stream", "/api/v1/asr-tts/asr", "/api/v1/asr-tts/tts/stream", "/api/v1/tts/stream"]),
    ("三、数据分析与大屏（成员A）", None),  # prefix analytics
    ("四、知识库（成员C）", None),
    ("五、统一身份认证（成员C，多通道）", None),
    ("六、SSO 模拟平台（成员C）", None),
    ("七、商品与订单支付（成员C/D）", None),
    ("八、内容管理（成员C）", None),
    ("九、全文检索 ES（成员C）", None),
    ("十、首页聚合（成员D）", None),
    ("十一、景点 POI（成员D）", None),
    ("十二、游玩攻略路线（成员D）", None),
    ("十三、失物招领（成员D）", None),
    ("十四、日志审计（成员D）", None),
    ("十五、客服工作台（成员D）", None),
    ("十六、高德导航代理（成员B）", None),
]

def category(p):
    if p == '/health': return 0
    if p.startswith('/api/v1/chat') or p.startswith('/api/v1/asr-tts') or p.startswith('/api/v1/tts'): return 1
    if p.startswith('/api/v1/analytics'): return 2
    if p.startswith('/api/v1/kb'): return 3
    if p.startswith('/api/v1/auth'): return 4
    if p.startswith('/sso-platform'): return 5
    if p.startswith('/api/v1/products') or p.startswith('/api/v1/orders') or p.startswith('/api/v1/payments') or p.startswith('/api/v1/home'): return 6
    if p.startswith('/api/v1/content') or p.startswith('/api/v1/admin/content') or p.startswith('/api/v1/admin/users') or p.startswith('/api/v1/admin/upload'): return 7
    if p.startswith('/api/v1/search'): return 8
    if p.startswith('/api/v1/poi'): return 10
    if p.startswith('/api/v1/routes'): return 11
    if p.startswith('/api/v1/lost-found'): return 12
    if p.startswith('/api/v1/logs'): return 13
    if p.startswith('/api/v1/cs'): return 14
    if p.startswith('/api/v1/navigation'): return 15
    return 6

# 状态标注：实测/依赖/mock
STATUS = {
    '/api/v1/scenic/pois': '未实现',
}
def status_of(p):
    if p.startswith('/api/v1/search'): return '依赖 ES（当前未启动，实测 500）'
    if p.startswith('/api/v1/asr-tts/asr') or p.startswith('/api/v1/tts'): return '演示态（ASR/TTS 默认 mock）'
    if '/mock' in p or p.startswith('/sso-platform'): return '演示态（mock）'
    if p.startswith('/api/v1/auth/email') or p.startswith('/api/v1/auth/phone') or p.startswith('/api/v1/auth/wechat') or p.startswith('/api/v1/auth/sso') or p.startswith('/api/v1/auth/cert'): return '演示态（默认 mock 通道）'
    if p.startswith('/api/v1/orders') or p.startswith('/api/v1/payments'): return '演示态（mock 支付）'
    return '实测可用'

# 响应 data 结构约定（按文件/接口）
DATA_DESC = {
    '/health': '`{ status: "ok", message: string }` —— 注意：本接口不走统一包络，没有 code/data',
    '/api/v1/poi/list': '`Poi[]` 数组，字段 `id / name / category / description / location / longitude / latitude`；category 枚举 `attraction|facility|landmark|food|other`',
    '/api/v1/poi': '`PoiItem[]` 数组（含 `status`），`?all=1` 含禁用项',
    '/api/v1/poi/:id': '`Poi` 单个对象',
    '/api/v1/home': '`{ banners, quickEntries, hotPois, recommendedRoutes, hotProducts, stats:{totalInteractions,todayInteractions,positiveRate,totalProducts} }`',
    '/api/v1/navigation/route': '`NavigationResult`：`{ mode, origin:{lng,lat}, destination:{lng,lat}, distance(米), duration(秒), polyline:[{lng,lat}], steps }`',
    '/api/v1/chat/stream': 'SSE 流：event `token`(data.content) / `done`(data.fullContent) / `error`(data.message) / `sources`',
    '/api/v1/auth/login': '`{ user, token }`（JWT，字段名 `token`，不是 accessToken）',
    '/api/v1/admin/content': '`Content[]` 数组（含未发布）',
    '/api/v1/content/:type': '`Content[]` 数组（仅 published=1）',
    '/api/v1/analytics/stats': '`AnalyticsStats` 统计快照',
    '/api/v1/analytics/stream': 'SSE：`connected` / `stats` 事件',
    '/api/v1/kb/documents': '`KbDocument[]` 数组',
    '/api/v1/cs/history/:userId': '`ChatMessage[]` 数组',
    '/api/v1/orders': '`Order[]` 数组（登录用户按 uid，游客按 X-Client-Id 区分）',
    '/api/v1/orders/': '`Order[]` 数组（登录用户按 uid，游客按 X-Client-Id 区分）',
    '/api/v1/lost-found': '`{ list, total, page, size }` 分页对象',
    '/api/v1/lost-found/': '`{ list, total, page, size }` 分页对象',
    '/api/v1/routes': '`RouteSummary[]` 数组：`id/name/theme/description/estimated_minutes/status/poi_count`',
    '/api/v1/routes/': '`RouteSummary[]` 数组',
    '/api/v1/search': '搜索结果集（依赖 ES）',
    '/api/v1/search/': '搜索结果集（依赖 ES）',
}

# body 字段表（手工核对源码）—— key = "METHOD PATH"
BODY_FIELDS = {
    'POST /api/v1/auth/login': '`{ username, password, captchaId?, captchaCode? }`（CAPTCHA_SKIP=true 时验证码可省）',
    'POST /api/v1/auth/register': '`{ username, password(≥6位), nickname? }`',
    'POST /api/v1/chat/stream': '`{ message: string }` 或 `{ messages: Array }`',
    'POST /api/v1/analytics/log': '`{ userId, message, response?, scenicSpot? }`（userId/message 必填）',
    'POST /api/v1/poi': '`{ name(必填), category?, description?, location?, longitude?, latitude?, status? }`',
    'POST /api/v1/poi/': '`{ name(必填), category?, description?, location?, longitude?, latitude?, status? }`',
    'PUT /api/v1/poi/:id': '`{ name?, category?, description?, location?, longitude?, latitude?, status? }`',
    'POST /api/v1/routes': '`{ name(必填), theme?, description?, estimated_minutes?, status? }`',
    'POST /api/v1/routes/': '`{ name(必填), theme?, description?, estimated_minutes?, status? }`',
    'PUT /api/v1/routes/:id': '`{ name?, theme?, description?, estimated_minutes?, status? }`',
    'PUT /api/v1/routes/:id/steps': '`{ steps: [{ poi_id, stay_minutes? }] }`（全量覆盖）',
    'POST /api/v1/lost-found': '`{ type: lost|found(必填), title(必填), category?, description?, location?, image_url?, contact?, publisher_name?, user_id? }`',
    'POST /api/v1/lost-found/': '`{ type: lost|found(必填), title(必填), category?, description?, location?, image_url?, contact?, publisher_name?, user_id? }`',
    'PUT /api/v1/lost-found/:id': '`{ type?, title?, category?, description?, location?, image_url?, contact? }`',
    'POST /api/v1/orders': '`{ productId(必填), quantity?(1-99,默认1) }`',
    'POST /api/v1/orders/': '`{ productId(必填), quantity?(1-99,默认1) }`',
    'POST /api/v1/products': '`{ name, price, stock(必填), description?, category?, imageUrl? }`',
    'POST /api/v1/products/': '`{ name, price, stock(必填), description?, category?, imageUrl? }`',
    'PUT /api/v1/products/:id': '`{ name?, price?, stock?, description?, category?, imageUrl? }`',
    'POST /api/v1/kb/search': '`{ query, topK? }`',
    'POST /api/v1/logs/operation': '`{ resourceId, resourceType(必填), action?, pagePath?, userId?, ... }`',
    'POST /api/v1/logs/error': '`{ message?, stack?, url?, ... }`',
}
def data_desc(r):
    p = r['p']
    p2 = p[:-1] if p.endswith('/') and len(p) > 1 else p
    if p in DATA_DESC: return DATA_DESC[p]
    if p2 in DATA_DESC: return DATA_DESC[p2]
    d = r['data']
    if d:
        s = ' / '.join(x for x in d if x and x not in ('rows','stats','result'))
        if s: return '`data` = ' + s
    return '`data` 为业务负载（详见源码）'

AUTH_LABEL = {'requireAuth':'需登录 JWT','requireAdmin':'需管理员','requireRole':'需管理员角色','requireJwt':'需 JWT','需登录 JWT':'需登录 JWT','需管理员':'需管理员','需指定角色(admin)':'需管理员角色'}

def auth_text(r):
    if not r['a']: return '公开'
    parts = []
    for a in r['a']:
        v = AUTH_LABEL.get(a, a)
        if v not in parts: parts.append(v)
    if any('管理员' in x for x in parts): return 'JWT·管理员'
    return 'JWT·登录'

lines = []
w = lines.append
w('# 景区导览 AI 数字人 —— 接口文档（真实实现版）')
w('')
w('> 本文档依据 **后端源码 + 前端实际调用 + 运行时实测** 生成，2026-12-11。')
w('> 与旧版 `openapi.yaml`（规划稿）的差异见文末「附录 B」。')
w('')
w('## 基础信息')
w('')
w('- **基础地址**：`http://localhost:8000`，所有业务接口前缀 `/api/v1`')
w('- **统一响应包络**：`{ "code": 0, "message": "ok", "data": <负载> }`，`code=0` 成功')
w('  - 例外：`/health` 返回 `{ status, message }`，**无 code/data**')
w('  - 例外：SSE 流式接口返回 `text/event-stream`，无包络')
w('- **鉴权**：`Authorization: Bearer <token>`；登录由 `POST /api/v1/auth/login` 签发，字段名为 `token`')
w('- **追踪**：所有响应带 `X-Trace-Id`；请求可带 `X-Trace-Id` 串联日志')
w('- **统一错误码**：`40001` 参数错误 / `40101` 未登录 / `40301` 无权限 / `40401` 不存在 / `40901` 冲突 / `42301` 锁定 / `42901` 限流 / `50000` 内部错误')
w('')
w('### 状态图例')
w('')
w('| 标记 | 含义 |')
w('|---|---|')
w('| ✅ 实测可用 | 已运行实例验证通过，前端在用 |')
w('| ⚙️ 演示态 | 代码存在且能调通，但依赖 mock 提供方（ASR/TTS/支付/验证码/SSO/微信） |')
w('| ⚠️ 依赖外部 | 代码存在，但外部服务未启动则失败（如 ES 搜索） |')
w('| 🔧 管理接口 | 后台管理用，需对应角色 |')
w('')

# group
groups = {}
for r in routes:
    groups.setdefault(category(r['p']), []).append(r)
groups.setdefault(0, [{'m':'GET','p':'/health','f':'app.ts','d':'健康检查','a':[],'q':[],'params':[],'hdr':[],'data':[]}])

for idx, (title, _) in enumerate(MODULES):
    rs = groups.get(idx, [])
    if not rs: continue
    w('## ' + title)
    w('')
    w('| 方法 | 路径 | 鉴权 | 状态 | 说明 |')
    w('|---|---|---|---|---|')
    for r in sorted(rs, key=lambda x:(x['p'],x['m'])):
        st = status_of(r['p'])
        mark = '⚙️' if st.startswith('演示态') else ('⚠️' if st.startswith('依赖') else ('🔧' if '/admin/' in r['p'] else '✅'))
        import re as _re
        desc = r['d']
        desc = _re.sub(r'\*/', '', desc)           # 去注释结尾噪声
        desc = _re.sub(r'=+', '', desc)            # 去分隔线噪声
        desc = _re.sub(r'^/?\s*(GET|POST|PUT|DELETE|PATCH)\s+\S+\s*', '', desc)  # 去方法+路径前缀
        desc = _re.sub(r'\s+', ' ', desc).strip()
        desc = _re.sub(r'^[-–—\s]+', '', desc)
        desc = desc.replace('|','\\|')[:70] or '—'
        w(f"| `{r['m']}` | `{r['p']}` | {auth_text(r)} | {mark} | {desc} |")
    w('')

# 附录 A：关键接口详解
w('## 附录 A：核心接口详解（前端高频调用）')
w('')
detailed = [
    '/api/v1/auth/login','/api/v1/auth/register','/api/v1/auth/me',
    '/api/v1/chat/stream','/api/v1/analytics/log',
    '/api/v1/poi/list','/api/v1/poi','/api/v1/poi/:id',
    '/api/v1/home','/api/v1/home/products','/api/v1/home/products/favorites',
    '/api/v1/navigation/route',
    '/api/v1/routes','/api/v1/routes/:id','/api/v1/routes/:id/steps',
    '/api/v1/orders','/api/v1/orders/:orderNo/pay',
    '/api/v1/products','/api/v1/products/:id',
    '/api/v1/lost-found','/api/v1/lost-found/:id',
    '/api/v1/search','/api/v1/search/suggest',
    '/api/v1/kb/documents','/api/v1/kb/search',
    '/api/v1/logs/operation','/api/v1/logs/error',
    '/api/v1/admin/content','/api/v1/cs/history/:userId',
]
w('这部分给出前端实际消费的字段结构，对接优先看这里。')
w('')
def emit_detail(r):
    p = r['p']
    w('### `' + r['m'] + ' ' + p + '`')
    w('')
    w('- **鉴权**：' + auth_text(r))
    if r['q']: w('- **Query 参数**：' + '、'.join('`'+q+'`' for q in r['q']))
    if r['params']: w('- **路径参数**：' + '、'.join('`'+x+'`' for x in r['params']))
    key = r['m'] + ' ' + p
    if key in BODY_FIELDS: w('- **Body 字段**：' + BODY_FIELDS[key])
    elif p.endswith('/') and (r['m'] + ' ' + p[:-1]) in BODY_FIELDS: w('- **Body 字段**：' + BODY_FIELDS[r['m'] + ' ' + p[:-1]])
    w('- **返回 data**：' + data_desc(r))
    w('- **源码**：`' + r['f'] + '`')
    w('')

for p in detailed:
    matches = [r for r in routes if r['p'] == p or (p.endswith('/') and r['p'] == p[:-1])]
    if not matches: continue
    # 每个方法只取一条
    seen = set()
    for r in matches:
        if r['m'] in seen: continue
        seen.add(r['m'])
        emit_detail(r)

# 附录 B：状态汇总
w('## 附录 B：不能写进「可用接口」清单的部分')
w('')
w('| 类别 | 接口 | 原因 |')
w('|---|---|---|')
w('| 文档里的规划接口（代码不存在） | `GET /api/v1/scenic/pois`、`GET /api/v1/scenic/routes/recommend`、`POST /api/v1/chat/stop`、`POST /api/v1/digital-human/*`、`POST /api/v1/admin/auth/*`、`GET/PUT /api/v1/admin/config`、`GET /api/v1/admin/logs` | 实测 404，仅存在于旧 openapi.yaml |')
w('| 依赖外部服务 | `/api/v1/search/*`（全文检索） | 需 Elasticsearch；未启动时返回 500 |')
w('| 演示态 mock | ASR `/asr`、TTS `/tts/stream`、`/orders/*`+`/payments/*`、验证码登录、微信扫码、SSO、证书登录 | 使用固定文本/本地票据，不代表真实第三方接入 |')
w('')

out = os.path.join(ROOT, 'docs', '接口文档', '接口文档-真实实现版.md')
open(out, 'w', encoding='utf-8').write('\n'.join(lines))
print('written', out, len(lines), 'lines')
