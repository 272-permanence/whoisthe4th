# ===== 后端生产镜像：Node 20 + Python(edge-tts) =====
# 构建阶段：安装全部依赖并编译 TypeScript
FROM node:22-bookworm AS build
WORKDIR /app
# 国内镜像源：npm 依赖与 ffmpeg 二进制；better-sqlite3 无预编译时源码编译
ENV npm_config_registry=https://registry.npmmirror.com \
    FFMPEG_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffmpeg-static \
    npm_config_build_from_source=true
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# 运行阶段：仅保留生产依赖 + 编译产物
FROM node:22-bookworm
ENV NODE_ENV=production
WORKDIR /app

# 系统依赖：python3（edge-tts 语音合成）、curl（健康检查）、tini（优雅处理信号）
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip curl tini \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages -i https://pypi.tuna.tsinghua.edu.cn/simple edge-tts

# 生产依赖（国内镜像源 + ffmpeg 二进制镜像）
ENV npm_config_registry=https://registry.npmmirror.com \
    FFMPEG_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffmpeg-static \
    npm_config_build_from_source=true
COPY package*.json ./
RUN npm ci --omit=dev

# 编译产物与非 TS 资源
COPY --from=build /app/dist ./dist
COPY scripts ./scripts
# 随仓库分发的首页/景点图片（运行时 uploads 由数据卷覆盖）
COPY --from=build /app/uploads ./uploads

# 运行时目录（数据库文件、上传文件）
RUN mkdir -p data uploads

EXPOSE 8000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/app.js"]
