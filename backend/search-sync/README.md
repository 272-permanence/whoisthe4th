# 搜索数据同步与本地 Elasticsearch

搜索能力由 Elasticsearch 8.x 提供，索引与检索逻辑在 `backend/src/search/`。本目录用于说明
「业务库 → ES」的两种同步方案，并提供可选的 Canal 编排文件。

## 一、本地启动 Elasticsearch

项目不强制 Docker，Windows 上直接跑官方 zip 最省事（Docker Hub 在部分网络下不可达）：

```powershell
# 1. 下载并解压（约 400MB，内含 JDK，无需另装 Java）
Invoke-WebRequest -Uri https://mirrors.huaweicloud.com/elasticsearch/8.9.2/elasticsearch-8.9.2-windows-x86_64.zip -OutFile es.zip
Expand-Archive es.zip -DestinationPath .

# 2. 修改 config/elasticsearch.yml（关闭安全认证，单节点）
#    cluster.name: scenic-search
#    network.host: 127.0.0.1
#    http.port: 9200
#    discovery.type: single-node
#    xpack.security.enabled: false

# 3. 可选：config/jvm.options.d/heap.options 写入 -Xms1g / -Xmx2g

# 4. 启动（首次约 40 秒）
.\elasticsearch-8.9.2\bin\elasticsearch.bat
```

启动后在 `backend/.env` 确认配置（默认值即可直接跑）：

```
ES_ENABLED=true
ES_URL=http://127.0.0.1:9200
ES_INDEX=scenic_search_v1
ES_BIG_INDEX=scenic_docs_v1
ES_SYNC_ENABLED=true
ES_SYNC_INTERVAL=5000
```

然后初始化数据：

```bash
cd backend
node dist/search/cli.js health                 # 检查 ES 与索引
node dist/search/cli.js reindex --recreate=true # 全量重建业务索引（商品）
node dist/search/cli.js seed --count=10000000  # 灌入一千万条（深分页演示，约 20~30 分钟）
```

## 二、同步方案一：双写

商品新增 / 修改 / 删除接口在数据库操作成功后立即调用 ES：

```ts
// backend/src/routes/product.ts
const created = findProductById(id);
enqueueChange('product', id, 'upsert', productToDoc(created)); // 方案二：登记变更
void pushProductNow(productToDoc(created));                    // 方案一：立即双写
```

- 优点：实时性最好，实现最简单。
- 缺点：ES 抖动会影响写入链路，双写失败会丢数据。因此双写只作为「快路径」，
  失败时由方案二的 worker 兜底补偿。

## 三、同步方案二：变更日志（Outbox）+ 后台 worker

对应 Canal 的「订阅 binlog → 投递消息 → 写入 ES」三段式，只是把 binlog 换成了业务库中的
`search_change_log` 表，不依赖 MySQL 的 binlog 权限，SQLite 业务库同样适用。

```
业务写库 ──同一事务──> search_change_log(entity, entity_id, op, payload, status)
                                  │
                    worker 每 5s 轮询 status='pending'
                                  │
                            upsert / delete → ES
                                  │
                    status 置 done（失败置 failed 并下一轮重试）
```

关键函数：

- `enqueueChange()`：登记一条变更（与业务写库放在同一段逻辑里）。
- `syncPendingChanges(batch)`：消费一批变更写入 ES，成功 `done`、失败 `failed`。
- `fullReindex(recreate)`：全量重建业务索引（先按 `kind=product` 清空再灌入）；
  `recreate=true` 只重建业务索引，不会连带动压测索引。
- `startSyncWorker()`：应用启动时自动轮询（`ES_SYNC_INTERVAL` 默认 5000ms）。

运维接口（需管理员 Token）：

| 接口 | 作用 |
| --- | --- |
| `POST /api/v1/search/admin/reindex?recreate=true` | 全量重建业务索引 |
| `POST /api/v1/search/admin/sync` | 手动触发一次增量消费 |
| `POST /api/v1/search/admin/seed?count=10000000` | 后台灌入千万级数据 |
| `GET /api/v1/search/admin/seed/status` | 查看灌数进度 |
| `GET /api/v1/search/health` | ES 版本 / 索引文档数 / 同步状态 / 灌数进度 |

命令行等价入口：

```bash
node dist/search/cli.js health
node dist/search/cli.js reindex --recreate=true
node dist/search/cli.js sync
node dist/search/cli.js seed --count=10000000 --batch=2000 [--reset=true]
```

> `seed` 默认按索引已有条数断点续传；`--reset=true` 会先清空 `scenic_docs_v1` 再从头灌。

## 四、可选：真实 Canal + canal-adapter

如果业务库是 MySQL 且允许开启 binlog，可直接用官方 Canal 替代自研 worker。本目录已给出
可运行的编排与配置：

```
canal/
├── docker-compose.yml              # canal-server + canal-adapter + ES
└── conf/
    ├── example/instance.properties # 订阅 scenic_ai.product
    ├── application.yml             # adapter 主配置
    └── es7/scenic.yml              # 表字段 → ES 字段映射
```

启动步骤：

1. MySQL 打开 binlog（`log_bin=ON`、`binlog_format=ROW`、`binlog_row_image=FULL`），
   并给账号授予 `REPLICATION SLAVE`、`REPLICATION CLIENT`。
2. 修改 `conf/example/instance.properties` 与 `conf/application.yml` 里的库地址、账号。
3. 在 `canal/` 目录执行 `docker compose up -d`，`docker logs scenic-canal-adapter` 应无表映射报错。
4. 业务库任意改一条 `product` 记录，1~3 秒后 `GET /scenic_search_v1/_doc/{id}` 应能看到新值。

字段口径与 `backend/src/search/searchService.ts` 的 `productToDoc()` 保持一致，
因此两种同步方式可以随时切换，ES 侧无需改动。

> 说明：本机演示环境未部署 Canal（Docker Hub 不可达、MySQL 3307 未启动），默认走自研 worker；
> `canal/docker-compose.yml` 用于在具备条件的机器上一键复现 Canal 方案。
