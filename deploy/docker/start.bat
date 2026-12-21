@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================
echo   景区导览 AI 数字人 - 一键启动
echo ============================================
echo.

echo [1/3] 检查 Docker 环境...
docker --version >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Docker，请先安装并启动 Docker Desktop。
  pause
  exit /b 1
)
docker info >nul 2>&1
if errorlevel 1 (
  echo [错误] Docker 未运行，请打开 Docker Desktop 等待其启动完成后重试。
  pause
  exit /b 1
)

echo [2/3] 导入镜像（首次启动需要 1-3 分钟，请耐心等待）...
if exist "images\app-images.tar" docker load -i "images\app-images.tar"
if exist "images\base-images.tar" docker load -i "images\base-images.tar"

echo [3/3] 启动服务...
docker compose -f docker-compose.yml up -d
if errorlevel 1 (
  echo [错误] 启动失败，请查看上方日志。
  pause
  exit /b 1
)

echo.
echo 正在等待服务就绪（约 30 秒）...
timeout /t 20 >nul

echo.
echo ============================================
echo   启动完成！
echo   电脑浏览器访问：http://localhost
echo   手机访问（同一WiFi）：http://本机局域网IP
echo ============================================
echo   查看状态：docker compose ps
echo   查看日志：docker compose logs -f backend
echo   停止服务：docker compose down
echo ============================================
pause
