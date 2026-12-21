# ============================================================
# 一键打包脚本：构建镜像 -> 导出 tar -> 组装交付包 -> 打 zip
# 在 Windows PowerShell 中运行（需已安装并启动 Docker Desktop）
#   用法： powershell -ExecutionPolicy Bypass -File .\build-pack.ps1
# 产物： deploy\docker\out\scenic-ai-deploy\  以及  scenic-ai-deploy.zip
# ============================================================
$ErrorActionPreference = 'Stop'

# 目录定位：deploy/docker -> 仓库根
$Here       = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot   = Resolve-Path (Join-Path $Here '..\..')
$BackendDir = Join-Path $RepoRoot 'backend'
$FrontDir   = Join-Path $RepoRoot 'frontend'
$OutRoot    = Join-Path $Here 'out'
$PkgDir     = Join-Path $OutRoot 'scenic-ai-deploy'
$ImgDir     = Join-Path $PkgDir 'images'

Write-Host '==> 检查 Docker ...'
docker info | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker 未运行，请先启动 Docker Desktop' }

# ---------- 基础镜像：本地优先，缺失时走华为镜像源 ----------
$script:Mirror = 'swr.cn-north-4.myhuaweicloud.com/ddn-k8s'
function Ensure-Image($localName, $mirrorPath) {
  docker image inspect $localName *> $null
  if ($LASTEXITCODE -eq 0) { return }
  Write-Host "==> 拉取基础镜像 $localName ..."
  docker pull "$script:Mirror/$mirrorPath"
  if ($LASTEXITCODE -ne 0) { throw "基础镜像拉取失败: $mirrorPath" }
  docker tag "$script:Mirror/$mirrorPath" $localName
}
Ensure-Image 'node:22-bookworm' 'docker.io/library/node:22'
Ensure-Image 'nginx:1.27-alpine' 'docker.io/library/nginx:1.27-alpine'
Ensure-Image 'mysql:8.0' 'docker.io/library/mysql:8.0'
Ensure-Image 'redis:7-alpine' 'docker.io/library/redis:7-alpine'
Ensure-Image 'docker.elastic.co/elasticsearch/elasticsearch:8.13.4' 'docker.elastic.co/elasticsearch/elasticsearch:8.13.4'

# ---------- 1. 读取前端高德 Key ----------
$AmapKey = ''
$AmapSec = ''
$FrontEnvLocal = Join-Path $FrontDir '.env.local'
if (Test-Path $FrontEnvLocal) {
  Get-Content $FrontEnvLocal | ForEach-Object {
    if ($_ -match '^\s*VITE_AMAP_KEY\s*=\s*(.+)$')     { $AmapKey = $Matches[1].Trim() }
    if ($_ -match '^\s*VITE_AMAP_SECURITY_CODE\s*=\s*(.+)$') { $AmapSec = $Matches[1].Trim() }
  }
}
if ([string]::IsNullOrEmpty($AmapKey)) { Write-Warning '未在 frontend/.env.local 找到 VITE_AMAP_KEY，地图可能不可用' }

# ---------- 2. 构建后端镜像 ----------
Write-Host '==> 构建后端镜像 scenic-backend:latest ...'
docker build -t scenic-backend:latest $BackendDir
if ($LASTEXITCODE -ne 0) { throw '后端镜像构建失败' }

# ---------- 3. 构建前端镜像（注入高德 Key）----------
Write-Host '==> 构建前端镜像 scenic-frontend:latest ...'
docker build -t scenic-frontend:latest `
  --build-arg "VITE_AMAP_KEY=$AmapKey" `
  --build-arg "VITE_AMAP_SECURITY_CODE=$AmapSec" `
  $FrontDir
if ($LASTEXITCODE -ne 0) { throw '前端镜像构建失败' }

# ---------- 4. 组装交付目录 ----------
Write-Host '==> 组装交付包 ...'
if (Test-Path $PkgDir) { Remove-Item -Recurse -Force $PkgDir }
New-Item -ItemType Directory -Path $ImgDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $PkgDir 'sql') -Force | Out-Null

Copy-Item (Join-Path $Here 'docker-compose.release.yml') (Join-Path $PkgDir 'docker-compose.yml') -Force
Copy-Item (Join-Path $Here 'start.bat')   (Join-Path $PkgDir 'start.bat')   -Force
Copy-Item (Join-Path $Here 'start.sh')    (Join-Path $PkgDir 'start.sh')    -Force
Copy-Item (Join-Path $RepoRoot 'backend\sql\*.sql') (Join-Path $PkgDir 'sql') -Force

# ---------- 6. 生成 env（从 env.example 复制，关键 Key 用 backend/.env 覆盖）----------
Write-Host '==> 生成后端 env 配置 ...'
$BackendEnvPath = Join-Path $BackendDir '.env'
$envMap = @{}
if (Test-Path $BackendEnvPath) {
  Get-Content $BackendEnvPath | ForEach-Object {
    if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') { $envMap[$Matches[1]] = $Matches[2] }
  }
}
# 覆盖为容器内地址与演示需要的真实 Key
$envMap['DB_HOST'] = 'mysql'
$envMap['DB_MASTER_HOST'] = 'mysql'
$envMap['DB_SLAVE_HOST'] = 'mysql'
$envMap['REDIS_URL'] = 'redis://redis:6379'
$envMap['FRONTEND_URL'] = 'http://localhost'

$ExamplePath = Join-Path $Here 'env.example'
$lines = Get-Content $ExamplePath
$outLines = @()
foreach ($line in $lines) {
  if ($line -match '^\s*([A-Z0-9_]+)\s*=') {
    $k = $Matches[1]
    if ($envMap.ContainsKey($k) -and -not [string]::IsNullOrEmpty($envMap[$k])) {
      $outLines += "$k=$($envMap[$k])"
      continue
    }
  }
  $outLines += $line
}
$outLines | Set-Content -Path (Join-Path $PkgDir 'env') -Encoding UTF8

# ---------- 7. 导出镜像 tar ----------
Write-Host '==> 导出应用镜像（约几十秒）...'
docker save -o (Join-Path $ImgDir 'app-images.tar') scenic-backend:latest scenic-frontend:latest
if ($LASTEXITCODE -ne 0) { throw '应用镜像导出失败' }
Write-Host '==> 导出基础镜像 ...'
docker save -o (Join-Path $ImgDir 'base-images.tar') mysql:8.0 redis:7-alpine docker.elastic.co/elasticsearch/elasticsearch:8.13.4
if ($LASTEXITCODE -ne 0) { throw '基础镜像导出失败' }

# ---------- 8. 打 zip ----------
$ZipPath = Join-Path $OutRoot 'scenic-ai-deploy.zip'
if (Test-Path $ZipPath) { Remove-Item -Force $ZipPath }
Write-Host '==> 压缩交付包 ...'
Compress-Archive -Path (Join-Path $PkgDir '*') -DestinationPath $ZipPath -Force

Write-Host ''
Write-Host '============================================'
Write-Host "打包完成：$ZipPath"
Write-Host "交付目录：$PkgDir"
Write-Host '把 zip 发给老师，解压后双击 start.bat 即可运行'
Write-Host '============================================'
