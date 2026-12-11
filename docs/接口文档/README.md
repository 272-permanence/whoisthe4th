# 接口文档说明

本目录的接口文档已于 2026-12-11 按**真实代码实现**重做。请以「真实实现版」为准。

## 当前有效文档

| 文件 | 用途 | 说明 |
|---|---|---|
| `接口文档-真实实现版.md` | **主文档，优先看** | 按模块列出全部 108 个实际接口，标注鉴权/状态；附录 A 给出前端高频接口的参数与响应结构 |
| `api-docs-真实实现版.html` | 浏览器查阅 | 双击打开，Redoc 渲染的交互式接口文档（需联网加载 Redoc CDN） |
| `openapi-真实实现版.yaml` | 机器可读源文件 | OpenAPI 3.0.3，89 个路径 / 109 个操作，可用于生成客户端、导入 Postman/Apifox |

## 旧版（已归档，仅供参考）

`_旧版规划稿/` 下是 2026-11-17 的规划稿：`openapi.yaml`、`api-docs.html`、`景区导览AI数字人_接口设计文档.docx`。

**不要再用旧版对接**：它描述了 10 个代码里根本不存在的接口（如 `GET /api/v1/scenic/pois`，实测 404），且响应结构与实际不符（旧版说 POI 列表 data 是分页对象，实际是裸数组）。差异清单见主文档附录 B。

## 关键结论（答辩速记）

1. **统一响应包络** `{ code, message, data }`，`code=0` 成功；**例外**：`/health` 无包络，SSE 接口无包络。
2. **景点 POI 列表**是 `GET /api/v1/poi/list`，`data` 是**数组**，分类枚举 `attraction/facility/landmark/food/other`。
3. **登录**是 `POST /api/v1/auth/login`（不是旧文档的 `/admin/auth/login`），返回的 JWT 字段叫 `token`。
4. **鉴权真实情况**：`admin/content`、`admin/users`、`admin/upload`、`logs` 查询类需管理员 JWT；`products` 写操作需管理员；`kb/*`、`poi/*` 写操作、导航等为公开。
5. **搜索 `/api/v1/search/*` 依赖 Elasticsearch**，未启动时返回 500/503，不能当「可用接口」演示。
6. **ASR/TTS/支付/验证码/微信/SSO/证书**默认 mock 模式，属演示链路，不代表真实第三方接入。真实外部调用只有 chat（DashScope）和高德导航。

## 如何再生成

生成脚本在 `.workbuddy/gen_*.py`，数据源是 `.workbuddy/routes_full.json`（由后端 `src/` 解析得到）。若后端接口有变更，重新解析并运行脚本即可。
