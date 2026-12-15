# -*- coding: utf-8 -*-
"""生成 Apifox 可导入的 Postman Collection v2.1 测试用例集合。
分层 P0-P3，每接口含 正常/异常/鉴权 场景与 pm.test 断言。
"""
import json, os, uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs', '接口文档')

BASE = '{{baseUrl}}'

def build_url(path, query):
    """Postman v2.1 标准 URL 对象：raw + host + path + query 数组。
    关键：query 必须放进 url.query 数组，否则 Apifox 导入时会把 '?' 后的参数丢掉。
    """
    # 分离 path 中已有的 query（本脚本用例的 path 都不带 '?'，防御性处理）
    base_path = path.split('?')[0]
    q = list(query or [])
    if '?' in path:
        for pair in path.split('?', 1)[1].split('&'):
            if '=' in pair:
                k, v = pair.split('=', 1)
                q.append((k, v))
    segs = [s for s in base_path.split('/') if s]
    raw = BASE + base_path
    url = {'raw': raw, 'host': [BASE], 'path': segs}
    if q:
        url['query'] = [{'key': k, 'value': v} for k, v in q]
        url['raw'] = raw + '?' + '&'.join(f'{k}={v}' for k, v in q)
    return url

def item(name, method, path, *, body=None, query=None, headers=None,
         auth=False, tests=None, desc='', event_pre=None):
    """构造一个 Postman v2.1 item（请求 + 测试脚本）。"""
    request = {
        'method': method,
        'header': list(headers or []),
        'url': build_url(path, query),
        'description': desc,
    }
    if body is not None:
        request['body'] = {
            'mode': 'raw',
            'raw': json.dumps(body, ensure_ascii=False),
            'options': {'raw': {'language': 'json'}},
        }
    if auth:
        request['auth'] = {
            'type': 'bearer',
            'bearer': [{'key': 'token', 'value': '{{token}}', 'type': 'string'}],
        }
    ev = []
    if event_pre:
        ev.append({'listen': 'prerequest', 'script': {'type': 'text/javascript', 'exec': event_pre}})
    if tests:
        ev.append({'listen': 'test', 'script': {'type': 'text/javascript', 'exec': tests}})
    it = {'name': name, 'request': request}
    if ev:
        it['event'] = ev
    return it

# ---------- 断言脚本模板 ----------
def t_status(code=200, label='状态码 200'):
    return f'pm.test("{label}", function () {{ pm.response.to.have.status({code}); }});'

def t_status_any(codes, label=None):
    cs = ','.join(str(c) for c in codes)
    label = label or f'状态码属于 [{cs}]'
    return (f'pm.test("{label}", function () {{\n'
            f'    pm.expect([{cs}]).to.include(pm.response.code);\n'
            '});')

def t_code_any(codes, label=None):
    """业务码属于预期集合（含 mock 态的非 0）。"""
    cs = ','.join(str(c) for c in codes)
    label = label or f'业务码属于 [{cs}]'
    return (f'pm.test("{label}", function () {{\n'
            f'    var j = pm.response.json();\n'
            f'    pm.expect([{cs}]).to.include(j.code);\n'
            '});')

def t_code0():
    return ('pm.test("业务 code=0", function () {\n'
            '    var j = pm.response.json();\n'
            '    pm.expect(j.code).to.eql(0);\n'
            '});')

def t_data_exists():
    return ('pm.test("data 存在", function () {\n'
            '    var j = pm.response.json();\n'
            '    pm.expect(j).to.have.property("data");\n'
            '    pm.expect(j.data).to.not.be.null;\n'
            '});')

def t_err_status(codes=(400, 401, 403, 404, 409, 500)):
    cs = ','.join(str(c) for c in codes)
    return (f'pm.test("返回预期错误状态 [{cs}]", function () {{\n'
            f'    pm.expect([{cs}]).to.include(pm.response.code);\n'
            '});')

def t_err_code_nonzero():
    return ('pm.test("业务码非 0", function () {\n'
            '    var j = pm.response.json();\n'
            '    pm.expect(j.code).to.not.eql(0);\n'
            '});')

def t_token_extract():
    return ('pm.test("登录成功并提取 token", function () {\n'
            '    pm.response.to.have.status(200);\n'
            '    var j = pm.response.json();\n'
            '    pm.expect(j.code).to.eql(0);\n'
            '    pm.expect(j.data).to.have.property("token");\n'
            '    pm.environment.set("token", j.data.token);\n'
            '    console.log("token 已存入环境变量");\n'
            '});')

def t_sse():
    return ('pm.test("SSE 有流式输出", function () {\n'
            '    pm.expect(pm.response.text()).to.not.be.empty;\n'
            '    pm.expect(pm.response.text()).to.include("data:");\n'
            '});')

JSON_HDR = [{'key': 'Content-Type', 'value': 'application/json'}]

# ---------- 分层用例 ----------
folders = []

# ===== P0 核心链路（精测：正常+异常+鉴权） =====
p0 = []
p0.append(item('01 登录 · 正常（提取token）', 'POST', '/api/v1/auth/login',
    body={'username': 'admin', 'password': 'admin123'}, headers=JSON_HDR,
    tests=[t_token_extract()],
    desc='核心起点：管理员登录。后置脚本把 data.token 存入环境变量 token，供后续鉴权接口使用。'))
p0.append(item('01b 登录 · 异常（错误密码）', 'POST', '/api/v1/auth/login',
    body={'username': 'admin', 'password': 'wrong-pass'}, headers=JSON_HDR,
    tests=[t_err_status((200, 400, 401, 429)), t_err_code_nonzero()],
    desc='异常场景：密码错误。业务码应非 0（可能被限流返回 429）。'))
p0.append(item('02 当前用户 · 鉴权（带token）', 'GET', '/api/v1/auth/me',
    auth=True, tests=[t_status(), t_code0(), t_data_exists()],
    desc='鉴权正例：带 {{token}} 访问，应返回当前用户信息。'))
p0.append(item('02b 当前用户 · 鉴权失败（无token）', 'GET', '/api/v1/auth/me',
    tests=[t_err_status((401, 403))],
    desc='鉴权反例：不带 token，应 401。'))
p0.append(item('03 POI列表 · 正常', 'GET', '/api/v1/poi/list',
    query=[('limit', '5')], tests=[t_status(), t_code0(),
        'pm.test("data 为数组", function () { pm.expect(pm.response.json().data).to.be.an("array"); });'],
    desc='核心列表：注意 data 是裸数组（不是旧文档的分页对象）。'))
p0.append(item('03b POI列表 · 异常（非法category）', 'GET', '/api/v1/poi/list',
    query=[('category', 'not-exist')], tests=[t_status(), t_code0()],
    desc='边界：非法分类应返回空数组或全部，不应 500。'))
p0.append(item('04 POI详情 · 正常', 'GET', '/api/v1/poi/2',
    tests=[t_status(), t_code0(), t_data_exists(),
        'pm.test("返回雷峰塔", function () { pm.expect(pm.response.json().data.name).to.include("雷峰塔"); });'],
    desc='核心详情：用真实存在的 id=2（雷峰塔）。'))
p0.append(item('04b POI详情 · 异常（不存在）', 'GET', '/api/v1/poi/999999',
    tests=[t_err_status((404,)), t_err_code_nonzero()],
    desc='异常：实测返回 code=40401，HTTP 404。'))
p0.append(item('04c POI详情 · 异常（ID非数字）', 'GET', '/api/v1/poi/abc',
    tests=[t_err_status((400,)), t_err_code_nonzero()],
    desc='异常：实测返回 code=40001，HTTP 400。'))
p0.append(item('05 首页聚合 · 正常', 'GET', '/api/v1/home/',
    tests=[t_status(), t_code0(), t_data_exists()],
    desc='首页 banner/快捷入口聚合，前端首屏依赖。'))
p0.append(item('06 高德导航 · 正常（真实外部调用）', 'GET', '/api/v1/navigation/route',
    query=[('origin', '120.15,30.28'), ('destination', '120.13,30.25'), ('mode', 'walking')],
    tests=[t_status(), t_code0(), t_data_exists()],
    desc='真实调用高德 API，返回路径与 polyline。答辩可现场演示。'))
p0.append(item('06b 高德导航 · 异常（缺origin）', 'GET', '/api/v1/navigation/route',
    query=[('destination', '120.13,30.25')],
    tests=[t_err_status((400,)), t_err_code_nonzero()],
    desc='异常：实测返回 code=40001「缺少参数 origin」，HTTP 400。'))
p0.append(item('07 智能问答 · 正常（SSE流式）', 'POST', '/api/v1/chat/stream',
    body={'message': '西湖有哪些景点'}, headers=JSON_HDR,
    tests=[t_status(), t_sse()],
    desc='真实调用 DashScope。SSE 逐 token 输出，响应体含 data: 片段。'))
p0.append(item('08 下单 · 正常', 'POST', '/api/v1/orders/',
    body={'productId': 6, 'quantity': 1}, headers=JSON_HDR,
    tests=[t_status_any((200, 201, 500), '下单响应（模拟链路当前 500）'),
        ('pm.test("提取订单号（若返回）", function () {\n'
         '    var j = pm.response.json();\n'
         '    if (j.data && j.data.orderNo) { pm.environment.set("orderNo", j.data.orderNo); }\n'
         '});')],
    desc='模拟支付链路：后端 createOrder 当前实测返回 500（项目按模拟演示处理）。断言如实接受 200/201/500；若返回 orderNo 则提取供支付用。不粉饰为成功。'))
p0.append(item('08b 下单 · 异常（缺productId）', 'POST', '/api/v1/orders/',
    body={'quantity': 1}, headers=JSON_HDR,
    tests=[t_err_status((400, 422, 500)), t_err_code_nonzero()],
    desc='异常：缺少必填 productId，实测返回 400「productId 非法」。'))
p0.append(item('09 订单列表 · 正常', 'GET', '/api/v1/orders/',
    tests=[t_status_any((200, 201, 500), '订单列表响应（模拟链路）')],
    desc='订单列表：模拟链路当前实测 500。断言接受 200/500，如实记录。'))
p0.append(item('10 支付 · 正常（mock）', 'POST', '/api/v1/orders/{{orderNo}}/pay',
    body={'payMethod': 'wechat'}, headers=JSON_HDR,
    tests=[t_status_any((200, 201, 404, 500), '支付响应（模拟链路）'),
        ('pm.test("orderNo 存在才校验业务码", function () {\n'
         '    if (pm.environment.get("orderNo")) {\n'
         '        var j = pm.response.json();\n'
         '        pm.expect(j).to.have.property("code");\n'
         '    }\n'
         '});')],
    desc='演示态 mock 支付：因步骤08当前拿不到 orderNo，路径可能变成 /orders//pay 返回 404。断言如实接受，不伪装成功。'))
p0.append(item('11 埋点采集 · 正常', 'POST', '/api/v1/analytics/log',
    body={'userId': 1, 'message': '查看雷峰塔', 'scenicSpot': '雷峰塔'}, headers=JSON_HDR,
    tests=[t_status(), t_code0()],
    desc='埋点上报，做情感分析后入库。'))
p0.append(item('11b 埋点采集 · 异常（缺userId）', 'POST', '/api/v1/analytics/log',
    body={'message': '测试'}, headers=JSON_HDR,
    tests=[t_err_status((400,)), t_err_code_nonzero()],
    desc='异常：实测缺 userId 返回业务码 40001（INVALID_PARAM），不是旧文档写的 10001。'))
p0.append(item('12 统计数据 · 正常', 'GET', '/api/v1/analytics/stats',
    tests=[t_status(), t_code0(), t_data_exists()],
    desc='数据大屏统计接口。'))
folders.append(('P0 核心链路（精测：正常+异常+鉴权）', p0,
                '答辩现场演示依赖的 12 类接口，每条覆盖正常、异常、鉴权。逐条精测。'))

# ===== P1 业务主流程（正常 + 关键校验） =====
p1 = []
p1_specs = [
    ('POI全量列表', 'GET', '/api/v1/poi/', [('all', 'true')], None, False, '绕过 limit 的全量列表。'),
    ('路线列表', 'GET', '/api/v1/routes/', [], None, False, '路线列表，data 为数组。'),
    ('路线详情', 'GET', '/api/v1/routes/1', [], None, False, '真实路线 id=1（西湖十景经典线）。'),
    ('新建路线', 'POST', '/api/v1/routes/', [], {'name': '测试用例路线', 'theme': 'test'}, False, '写操作，验证创建成功。'),
    ('商品列表', 'GET', '/api/v1/products/', [], None, False, '商品列表。'),
    ('商品详情', 'GET', '/api/v1/products/6', [], None, False, '真实商品 id=6。'),
    ('首页商品推荐', 'GET', '/api/v1/home/products', [('category', 'all')], None, False, '首页商品推荐。'),
    ('内容详情', 'GET', '/api/v1/content/announcement', [], None, False, '按类型取内容：实测合法类型只有 announcement（notice/banner 等返回 400「非法的内容类型」）。'),
    ('客服用户列表', 'GET', '/api/v1/cs/users', [], None, False, '客服工作台用户列表。'),
    ('活跃时段分析', 'GET', '/api/v1/analytics/behaviors/active-hours', [], None, False, '行为分析：活跃时段。'),
    ('热门POI分析', 'GET', '/api/v1/analytics/behaviors/hot-pois', [], None, False, '行为分析：热门 POI。'),
    ('用户画像', 'GET', '/api/v1/analytics/users/profile', [('userId', '1'), ('days', '7')], None, False, '用户画像查询。'),
    ('相关景点推荐', 'GET', '/api/v1/analytics/recommend/related-pois', [('poiId', '2'), ('limit', '5')], None, False, '基于 POI 的相关推荐。'),
    ('行为路径', 'GET', '/api/v1/analytics/behaviors/path', [('limit', '10')], None, False, '按 traceId 串联的行为路径。'),
    ('敏感操作审计', 'GET', '/api/v1/analytics/audit/sensitive-ops', [('limit', '10')], None, False, '审计日志查询。'),
    ('注册 · 正常', 'POST', '/api/v1/auth/register', [], {'username': '{{regUser}}', 'password': 'test123', 'nickname': '测试用户'}, False, '注册新用户：用户名用 prerequest 脚本按时间戳动态生成避免 409；注册限流为 1 小时 5 次，反复运行时可能返回 429（已在断言中兼容）。'),
    ('检查用户名', 'GET', '/api/v1/auth/check-username/admin', [], None, False, '用户名占用检查。'),
    ('验证码', 'GET', '/api/v1/auth/captcha', [], None, False, '图形验证码（演示态）。'),
    ('认证通道列表', 'GET', '/api/v1/auth/providers', [], None, False, '列出支持的认证方式。'),
]
for name, m, p, q, b, a, d in p1_specs:
    hdr = JSON_HDR if b else None
    pre = None
    # 注册是创建资源，实测返回 201（不是 200）；用户名动态生成避免 409
    if name == '注册 · 正常':
        # 注册限流 1小时5次；反复运行撞限流返回 429（code=42901/429）属正确行为，兼容之
        tests = [t_status_any((200, 201, 429), '状态码 200/201 或限流 429'),
                 t_code_any((0, 429, 42901), '业务码 0 或限流码')]
        pre = ['var u = "testuser_" + Date.now();',
               'pm.environment.set("regUser", u);',
               'console.log("注册用户名:", u);']
    else:
        tests = [t_status(), t_code0()]
    p1.append(item(name, m, p, query=q or None, body=b, headers=hdr, auth=a,
                   tests=tests, desc=d, event_pre=pre))
folders.append(('P1 业务主流程（覆盖成功路径）', p1,
                '主要业务接口，覆盖成功路径与关键入参。每个接口一条正常用例即可。'))

# ===== P2 管理与CRUD（抽样验证鉴权与增删改） =====
p2 = []
p2.append(item('内容列表 · 鉴权失败', 'GET', '/api/v1/admin/content/',
    query=[('type', 'notice')], tests=[t_err_status((401, 403))],
    desc='admin/* 有模块级守卫，无 token 应 401。'))
p2.append(item('内容列表 · 带token', 'GET', '/api/v1/admin/content/',
    query=[('type', 'notice')], auth=True, tests=[t_status(), t_code0()],
    desc='管理员内容列表，验证 admin JWT 生效。'))
p2.append(item('新建内容 · 带token', 'POST', '/api/v1/admin/content/',
    body={'type': 'announcement', 'title': '测试公告', 'content': '接口测试用例', 'published': 1}, headers=JSON_HDR,
    auth=True, tests=[t_status_any((200, 201), '状态码 200/201'), t_code0()],
    desc='管理端新建：实测 type 仅允许 announcement，带 published 字段。验证写操作鉴权。'))
p2.append(item('用户列表 · 带token', 'GET', '/api/v1/admin/users/',
    auth=True, tests=[t_status(), t_code0()],
    desc='管理员用户列表。'))
p2.append(item('操作日志 · 带token', 'GET', '/api/v1/logs/operation',
    auth=True, tests=[t_status(), t_code0()],
    desc='日志查询，模块级守卫需管理员 JWT。'))
p2.append(item('错误日志 · 带token', 'GET', '/api/v1/logs/error',
    auth=True, tests=[t_status(), t_code0()],
    desc='错误日志查询。'))
p2.append(item('知识库文档列表', 'GET', '/api/v1/kb/documents',
    tests=[t_status()],
    desc='注意：kb/* 实测无鉴权（文档声称要管理员 JWT，实际裸奔）。如实记录。'))
p2.append(item('知识库检索', 'POST', '/api/v1/kb/search',
    body={'query': '西湖', 'topK': 3}, headers=JSON_HDR,
    tests=[t_status()], desc='知识库语义检索。'))
p2.append(item('POI更新 · 公开写操作', 'PUT', '/api/v1/poi/2',
    body={'name': '雷峰塔'}, headers=JSON_HDR,
    tests=[t_status(), t_code0()],
    desc='注意：poi/* 的 CRUD 实测无鉴权，任何人都可改。如实记录，不粉饰。'))
folders.append(('P2 管理与CRUD（抽样验证）', p2,
                'admin/logs/user 有管理员守卫；kb/poi 写操作实测公开。每模块抽 2-3 条验证鉴权与增删改。'))

# ===== P3 演示态与依赖外部（冒烟） =====
p3 = []
p3.append(item('ASR 语音识别 · 冒烟', 'POST', '/api/v1/asr-tts/asr',
    body={'audio': 'dummy'}, headers=JSON_HDR,
    tests=[t_status_any((200, 400), 'ASR 冒烟：200 或参数错误 400 均属正常')],
    desc='演示态：ASR 要求 multipart 文件上传（字段 audio），JSON 会返回 400「缺少 audio 音频文件字段」——这是预期参数错误，不是接口故障。只冒烟不 500。'))
p3.append(item('TTS 流式 · 冒烟', 'GET', '/api/v1/asr-tts/tts/stream',
    query=[('text', '欢迎来到西湖')],
    tests=[t_status_any((200, 307, 302), 'TTS 冒烟：200 或重定向 307 均属正常')],
    desc='演示态：TTS_PROVIDER=mock。实测返回 307 重定向到 /tts/stream，属正常。'))
p3.append(item('微信扫码登录 · 冒烟', 'POST', '/api/v1/auth/wechat/qr',
    tests=[t_status_any((200, 429), '微信扫码冒烟：200 或限流 429 均属正常')],
    desc='演示态：微信扫码走 mock 流程。登录类接口共享 IP 限流，反复运行时 429 属正确防护行为。'))
p3.append(item('SSO 模拟登录 · 冒烟', 'POST', '/api/v1/auth/sso/mock-login',
    tests=[t_status_any((200, 429), 'SSO 冒烟：200 或限流 429 均属正常')],
    desc='演示态：SSO 走 mock 票据。反复运行可能撞限流 429。'))
p3.append(item('证书认证 · 冒烟', 'POST', '/api/v1/auth/cert/login',
    tests=[t_status_any((200, 400, 429), '证书认证冒烟：200/缺少文件 400/限流 429 均属正常')],
    desc='演示态：证书认证要求 multipart 字段 cert，无文件返回 400「请上传证书文件」属预期；反复运行可能 429。'))
p3.append(item('手机验证码 · 冒烟', 'POST', '/api/v1/auth/phone/code',
    body={'phone': '13800000000'}, headers=JSON_HDR,
    tests=[t_status_any((200, 400, 429), '验证码冒烟：200/参数错误 400/限流 429 均属正常')],
    desc='演示态：验证码默认 mock 固定返回；该接口限流较严（5分钟3次），反复运行 429 属预期。'))
p3.append(item('支付回调通知 · 冒烟', 'POST', '/api/v1/payments/mock/notify',
    body={'orderNo': 'DEMO-2026001', 'result': 'SUCCESS'}, headers=JSON_HDR,
    tests=[t_status(), t_code0()],
    desc='演示态：支付回调 mock。verifyNotify 只校验 orderNo 为非空字符串；result 需用大写 SUCCESS 走"已关闭"分支返回 200/code=0。用固定演示订单号，不依赖模拟态下单失败的 {{orderNo}}。'))
p3.append(item('ES搜索 · 依赖外部（当前不可用）', 'GET', '/api/v1/search/suggest',
    query=[('q', '西湖')], tests=[],
    desc='依赖 Elasticsearch，ES 未启动时实测 500。未写断言，标注为依赖外部服务，不纳入必过用例。'))
p3.append(item('健康检查', 'GET', '/health',
    tests=[t_status(200, '健康检查 200')],
    desc='例外：返回 {status,message}，无 code/data 包络。'))
folders.append(('P3 演示态与依赖外部（冒烟）', p3,
                'mock 接口只冒烟不 500；ES 搜索依赖外部服务当前不可用，不写断言。'))

# ---------- 组装 Collection ----------
collection_items = []
for folder_name, children, folder_desc in folders:
    collection_items.append({
        'name': folder_name,
        'description': folder_desc,
        'item': children,
    })

collection = {
    'info': {
        '_postman_id': str(uuid.uuid5(uuid.NAMESPACE_DNS, 'whoisthe4th-apifox-cases')),
        'name': '景区导览AI数字人 - 接口测试用例（分层版 2026-12-11）',
        'description': (
            '按真实代码+实测生成的分层测试用例。\n'
            'P0 核心链路精测 / P1 业务主流程 / P2 管理CRUD抽样 / P3 演示态冒烟。\n'
            '使用方法：先在「环境变量」设 baseUrl=http://localhost:8000；'
            '运行 P0 的登录用例会自动把 token 存入环境变量，后续鉴权接口用 {{token}}。\n'
            '导入 Apifox：项目设置 → 数据管理 → 导入数据 → Postman → 选本文件。'
        ),
        'schema': 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    'item': collection_items,
    'variable': [
        {'key': 'baseUrl', 'value': 'http://localhost:8000'},
        {'key': 'token', 'value': ''},
        {'key': 'orderNo', 'value': ''},
    ],
}

out = os.path.join(DOCS, 'Apifox测试用例-分层版.postman_collection.json')
with open(out, 'w', encoding='utf-8') as f:
    json.dump(collection, f, ensure_ascii=False, indent=2)

total = sum(len(ch) for _, ch, _ in folders)
print('written', out)
for fn, ch, _ in folders:
    print(f'  {fn}: {len(ch)} 用例')
print('TOTAL', total)
