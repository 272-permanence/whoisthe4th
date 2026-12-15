# -*- coding: utf-8 -*-
"""按真实代码生成 OpenAPI 3.0 YAML（无外部依赖，手写序列化）。"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
routes = json.load(open(os.path.join(ROOT, 'scripts', 'routes_full.json'), encoding='utf-8'))

def esc(s):
    return str(s).replace('\\','\\\\').replace('"','\\"').replace('\n',' ')

def clean_desc(d):
    d = re.sub(r'\*/', '', d)
    d = re.sub(r'=+', '', d)
    d = re.sub(r'^/?\s*(GET|POST|PUT|DELETE|PATCH)\s+\S+\s*', '', d)
    d = re.sub(r'\s+', ' ', d).strip()
    d = re.sub(r'^[-–—\s]+', '', d)
    return d or '业务接口'

def p2openapi(p):
    return re.sub(r':([A-Za-z_]\w*)', r'{\1}', p)

def status_of(p):
    if p.startswith('/api/v1/search'): return '依赖外部服务：Elasticsearch（未启动时返回 500/503）'
    if p.startswith('/api/v1/asr-tts/asr') or p.startswith('/api/v1/tts') or p.startswith('/api/v1/asr-tts/tts'): return '演示态：ASR/TTS 默认 mock 提供方'
    if '/mock' in p or p.startswith('/sso-platform'): return '演示态：mock 流程'
    if re.search(r'/auth/(email|phone|wechat|sso|cert)', p): return '演示态：默认 mock 认证通道'
    if p.startswith('/api/v1/orders') or p.startswith('/api/v1/payments'): return '演示态：mock 支付链路'
    return '真实可用（已实测）'

AUTH_LABEL = {'requireAuth':'已登录','requireAdmin':'管理员','requireRole':'管理员角色','requireJwt':'已登录','需登录 JWT':'已登录','需管理员':'管理员','需指定角色(admin)':'管理员角色'}
def auth_text(r):
    if not r['a']: return '无需鉴权（公开）'
    parts = []
    for a in r['a']:
        v = AUTH_LABEL.get(a, a)
        if v not in parts: parts.append(v)
    if any('管理员' in x for x in parts):
        return 'Bearer JWT（管理员）'
    return 'Bearer JWT（已登录）'

def body_flag(r):
    return r['m'] in ('POST','PUT','PATCH')

L = []
w = L.append
w('openapi: 3.0.3')
w('info:')
w('  title: 景区导览 AI 数字人 - 真实接口文档')
w('  version: "1.0.0-real"')
w('  description: |')
w('    依据后端源码 + 前端调用 + 运行时实测生成（2026-12-11）。')
w('    与旧版规划稿 openapi.yaml 的差异见 docs/接口文档/接口文档-真实实现版.md 附录 B。')
w('    每个接口的 description 中的【状态】字段说明其可用性。')
w('servers:')
w('  - url: http://localhost:8000')
w('    description: 本地开发')
w('tags:')
tags = ['健康检查','智能问答与语音','数据分析与大屏','知识库','统一身份认证','SSO模拟平台','商品与订单支付','内容管理','全文检索ES','首页聚合','景点POI','游玩攻略路线','失物招领','日志审计','客服工作台','高德导航代理']
for t in tags:
    w(f'  - name: {t}')
w('paths:')

def which_tag(p):
    if p=='/health': return '健康检查'
    if p.startswith('/api/v1/chat') or '/tts' in p or '/asr' in p: return '智能问答与语音'
    if p.startswith('/api/v1/analytics'): return '数据分析与大屏'
    if p.startswith('/api/v1/kb'): return '知识库'
    if p.startswith('/api/v1/auth'): return '统一身份认证'
    if p.startswith('/sso-platform'): return 'SSO模拟平台'
    if p.startswith('/api/v1/search'): return '全文检索ES'
    if p.startswith('/api/v1/admin/content') or p.startswith('/api/v1/admin/users') or p.startswith('/api/v1/admin/upload') or p.startswith('/api/v1/content'): return '内容管理'
    if p.startswith('/api/v1/products') or p.startswith('/api/v1/orders') or p.startswith('/api/v1/payments'): return '商品与订单支付'
    if p.startswith('/api/v1/home'): return '首页聚合'
    if p.startswith('/api/v1/poi'): return '景点POI'
    if p.startswith('/api/v1/routes'): return '游玩攻略路线'
    if p.startswith('/api/v1/lost-found'): return '失物招领'
    if p.startswith('/api/v1/logs'): return '日志审计'
    if p.startswith('/api/v1/cs'): return '客服工作台'
    if p.startswith('/api/v1/navigation'): return '高德导航代理'
    return '其他'

# 按 path 聚合
bypath = {}
for r in routes:
    bypath.setdefault(r['p'], []).append(r)
bypath['/health'] = [{'m':'GET','p':'/health','d':'健康检查','a':[],'q':[],'params':[],'f':'app.ts','data':[]}]

# 稳定排序
for path, rs in sorted(bypath.items(), key=lambda kv: kv[0]):
    w(f'  {p2openapi(path)}:')
    for r in sorted(rs, key=lambda x: x['m']):
        op = r['m'].lower()
        w(f'    {op}:')
        w(f'      tags: [{which_tag(path)}]')
        desc = clean_desc(r['d'])
        w(f'      summary: "{esc(desc[:60])}"')
        w(f'      description: |')
        w(f'        【状态】{status_of(path)}')
        w(f'        【鉴权】{auth_text(r)}')
        w(f'        【源码】{r["f"]}')
        w(f'        {esc(desc)}')
        if r['a']:
            w('      security:')
            w('        - bearerAuth: []')
        # parameters
        pars = []
        for q in r['q']:
            pars.append((q, 'query'))
        for pm in r['params']:
            pars.append((pm, 'path'))
        if pars:
            w('      parameters:')
            for name, loc in pars:
                w(f'        - name: {name}')
                w(f'          in: {loc}')
                w(f'          required: {str(loc=="path").lower()}')
                w('          schema:')
                w('            type: string')
        if body_flag(r):
            w('      requestBody:')
            w('        required: false')
            w('        content:')
            w('          application/json:')
            w('            schema:')
            w('              type: object')
            w('              description: 详见源码或 Markdown 文档附录 A')
        # SSE detection
        sse = 'stream' in path or path=='/api/v1/chat/stream'
        w('      responses:')
        if sse:
            w('        "200":')
            w('          description: SSE 流式响应（text/event-stream）')
            w('          content:')
            w('            text/event-stream:')
            w('              schema:')
            w('                type: string')
        else:
            w('        "200":')
            w('          description: 成功')
            w('          content:')
            w('            application/json:')
            w('              schema:')
            w('                $ref: "#/components/schemas/ApiResult"')
        w('        "400":')
        w('          description: 参数错误')
        w('        "500":')
        w('          description: 服务端错误')
w('components:')
w('  securitySchemes:')
w('    bearerAuth:')
w('      type: http')
w('      scheme: bearer')
w('      bearerFormat: JWT')
w('  schemas:')
w('    ApiResult:')
w('      type: object')
w('      properties:')
w('        code:')
w('          type: integer')
w('          description: 0 表示成功；非 0 为业务错误码')
w('          example: 0')
w('        message:')
w('          type: string')
w('          example: ok')
w('        data:')
w('          description: 业务负载，结构因接口而异（详见 Markdown 文档附录 A）')
w('    Poi:')
w('      type: object')
w('      properties:')
w('        id: { type: integer }')
w('        name: { type: string, example: 雷峰塔 }')
w('        category:')
w('          type: string')
w('          enum: [attraction, facility, landmark, food, other]')
w('          description: 注意不是旧文档写的 nature/culture/entertainment')
w('        description: { type: string, nullable: true }')
w('        location: { type: string, nullable: true }')
w('        longitude: { type: number, nullable: true }')
w('        latitude: { type: number, nullable: true }')
w('    NavigationResult:')
w('      type: object')
w('      properties:')
w('        mode: { type: string, enum: [walking, driving] }')
w('        distance: { type: integer, description: 米 }')
w('        duration: { type: integer, description: 秒 }')
w('        polyline:')
w('          type: array')
w('          items:')
w('            type: object')
w('            properties:')
w('              lng: { type: number }')
w('              lat: { type: number }')

out = os.path.join(ROOT, 'docs', '接口文档', 'openapi.yaml')
open(out, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('written', out, len(L), 'lines')
