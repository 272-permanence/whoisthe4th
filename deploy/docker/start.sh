#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "============================================"
echo "  景区导览 AI 数字人 - 一键启动"
echo "============================================"

echo "[1/3] 检查 Docker 环境..."
if ! command -v docker >/dev/null 2>&1; then
  echo "[错误] 未检测到 Docker，请先安装并启动 Docker Desktop。"
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "[错误] Docker 未运行，请启动 Docker Desktop 后重试。"
  exit 1
fi

echo "[2/3] 导入镜像（首次启动需要 1-3 分钟）..."
[ -f images/app-images.tar ] && docker load -i images/app-images.tar
[ -f images/base-images.tar ] && docker load -i images/base-images.tar

echo "[3/3] 启动服务..."
docker compose -f docker-compose.yml up -d

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
[ -z "$IP" ] && IP="本机局域网IP"

echo ""
echo "============================================"
echo "  启动完成！"
echo "  电脑浏览器访问：http://localhost"
echo "  手机访问（同一WiFi）：http://$IP"
echo "============================================"
echo "  查看状态：docker compose ps"
echo "  查看日志：docker compose logs -f backend"
echo "  停止服务：docker compose down"
echo "============================================"
