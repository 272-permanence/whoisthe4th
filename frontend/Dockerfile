# ===== 前端镜像：Vite 构建 + Nginx 托管 =====
# 构建阶段
FROM node:22-bookworm AS build
WORKDIR /app
ENV npm_config_registry=https://registry.npmmirror.com
COPY package*.json ./
# 用 npm install 而非 npm ci：确保安装 Linux 平台的可选原生依赖（rolldown binding）
RUN npm install
COPY . .

# 高德地图 Key 在构建期内联进产物（前端公开 Key 的正常做法）
ARG VITE_AMAP_KEY=""
ARG VITE_AMAP_SECURITY_CODE=""
ARG VITE_LIVE2D_MODEL_URL=""
# VITE_API_BASE_URL 留空 → 前端走同源相对路径，由 Nginx 反向代理到后端（PC/手机通用）
RUN printf "VITE_API_BASE_URL=\nVITE_AMAP_KEY=%s\nVITE_AMAP_SECURITY_CODE=%s\nVITE_LIVE2D_MODEL_URL=%s\n" \
      "$VITE_AMAP_KEY" "$VITE_AMAP_SECURITY_CODE" "$VITE_LIVE2D_MODEL_URL" \
      > .env.production.local
RUN npm run build

# 运行阶段
FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
