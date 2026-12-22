<#
  一键发布 lol-helper 到阿里云 ECS（Windows PowerShell 5.1+）
  目标默认：root@116.62.242.2，域名：https://cc.mwdec25.cn
  与 /opt/lol-ledger（端口 8010 / lol.mwdec25.cn / jg.mwdec25.cn）完全隔离。

  用法：
    powershell -ExecutionPolicy Bypass -File deploy/push.ps1
    powershell -ExecutionPolicy Bypass -File deploy/push.ps1 -UploadExe
    powershell -ExecutionPolicy Bypass -File deploy/push.ps1 -SkipBuild
    powershell -ExecutionPolicy Bypass -File deploy/push.ps1 -SkipEnv
#>
param(
    [string]$Server = "root@116.62.242.2",
    [string]$Key = "$env:USERPROFILE\.ssh\_mw.pem",
    [switch]$SkipBuild,
    [switch]$SkipEnv,
    [switch]$UploadExe
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath $Key)) {
    throw "找不到 SSH 私钥：$Key"
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$tmp = Join-Path $env:TEMP "lol-helper-push-$stamp"
New-Item -ItemType Directory -Path $tmp -Force | Out-Null

# 准备 .env 合并文件（永不覆盖服务器上的 HOST / PORT / DB_PATH / AUTH_SECRET）
$envMerge = Join-Path $tmp "lol-helper-env.merge"
$hasEnvMerge = $false
$localEnv = Join-Path $root ".env"
$protectedKeys = @("HOST", "PORT", "DB_PATH", "AUTH_SECRET")

if (-not $SkipEnv -and (Test-Path -LiteralPath $localEnv)) {
    $kept = foreach ($line in (Get-Content -LiteralPath $localEnv -Encoding UTF8)) {
        $trim = $line.Trim()
        if (-not $trim -or $trim.StartsWith("#")) { continue }
        $eq = $trim.IndexOf("=")
        if ($eq -le 0) { continue }
        $k = $trim.Substring(0, $eq).Trim()
        if ($protectedKeys -contains $k) { continue }
        $trim
    }
    if ($kept) {
        [IO.File]::WriteAllText($envMerge, (($kept -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding($false)))
        $hasEnvMerge = $true
        Write-Host "==> 准备同步 .env（保留服务器 HOST / PORT / DB_PATH / AUTH_SECRET）" -ForegroundColor Cyan
    }
}

try {
    if (-not $SkipBuild) {
        Write-Host "==> 本地构建前端（不占用服务器内存）" -ForegroundColor Cyan
        Push-Location $root
        try {
            npm run build
            if ($LASTEXITCODE -ne 0) { throw "前端构建失败（exit $LASTEXITCODE）" }
        } finally {
            Pop-Location
        }
    }

    Write-Host "==> 打包后端、共享模块、部署脚本与前端产物" -ForegroundColor Cyan
    $appTar = Join-Path $tmp "lol-helper-app.tar.gz"
    $tarExe = Join-Path $env:SystemRoot "System32\tar.exe"
    & $tarExe -czf $appTar -C $root `
        --exclude="server/node_modules" `
        --exclude="web/node_modules" `
        --exclude="web/src" `
        --exclude="data" `
        --exclude=".env" `
        server shared deploy web/dist
    if ($LASTEXITCODE -ne 0) { throw "打包失败" }

    Write-Host "==> 上传到 $Server" -ForegroundColor Cyan
    scp -i $Key -o BatchMode=yes -o StrictHostKeyChecking=accept-new $appTar "${Server}:/tmp/"
    if ($LASTEXITCODE -ne 0) { throw "上传代码包失败" }

    if ($hasEnvMerge) {
        ssh -i $Key -o BatchMode=yes $Server "rm -f /tmp/lol-helper-env.merge"
        scp -i $Key -o BatchMode=yes $envMerge "${Server}:/tmp/lol-helper-env.merge"
        if ($LASTEXITCODE -ne 0) { throw "上传 .env 合并文件失败" }
        ssh -i $Key -o BatchMode=yes $Server "chmod 600 /tmp/lol-helper-env.merge"
    } else {
        ssh -i $Key -o BatchMode=yes $Server "rm -f /tmp/lol-helper-env.merge"
    }

    $exePath = Join-Path $root "lcu-bridge\dist\lcu-bridge.exe"
    if ($UploadExe) {
        if (-not (Test-Path -LiteralPath $exePath)) {
            throw "找不到 $exePath，请先运行 npm run build:exe"
        }
        Write-Host "==> 上传 lcu-bridge.exe 到下载目录" -ForegroundColor Cyan
        ssh -i $Key -o BatchMode=yes $Server "mkdir -p /opt/lol-helper/downloads"
        scp -i $Key -o BatchMode=yes $exePath "${Server}:/opt/lol-helper/downloads/lcu-bridge.exe"
        if ($LASTEXITCODE -ne 0) { throw "上传 lcu-bridge.exe 失败" }
    }

    $remote = @'
set -euo pipefail
APP_DIR="/opt/lol-helper"
APP_USER="lolhelper"
trap 'rm -f /tmp/lol-helper-env.merge /tmp/lol-helper-app.tar.gz 2>/dev/null || true' EXIT

mkdir -p "$APP_DIR"
rm -rf "$APP_DIR/web/dist"
tar -xzf /tmp/lol-helper-app.tar.gz -C "$APP_DIR"
# 确保 shell 脚本为 LF 且可执行
sed -i 's/\r$//' "$APP_DIR/deploy/"*.sh
chmod 755 "$APP_DIR/deploy/"*.sh

if [ ! -f /etc/systemd/system/lol-helper.service ] || [ ! -x /usr/local/bin/node ]; then
  echo "==> 首次部署，执行 install.sh"
  bash "$APP_DIR/deploy/install.sh"
else
  echo "==> 增量升级，更新依赖与 Nginx 配置"
  npm --prefix "$APP_DIR/server" install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com
  cp "$APP_DIR/deploy/nginx-lol-helper.conf" /etc/nginx/conf.d/lol-helper.conf
  nginx -t
  systemctl reload nginx
  cp "$APP_DIR/deploy/lol-helper.service" /etc/systemd/system/lol-helper.service
  systemctl daemon-reload
fi

if [ -f /tmp/lol-helper-env.merge ] && [ -f "$APP_DIR/.env" ]; then
  echo "==> 安全合并 .env"
  mkdir -p "$APP_DIR/data/backups"
  STAMP=$(TZ=Asia/Shanghai date +%Y%m%d-%H%M%S)
  cp "$APP_DIR/.env" "$APP_DIR/data/backups/env-$STAMP.bak"
  python3 - "$APP_DIR/.env" /tmp/lol-helper-env.merge <<'PY'
import sys
dst, src = sys.argv[1], sys.argv[2]
with open(dst, 'r', encoding='utf-8') as f:
    lines = f.read().splitlines()
updates = {}
with open(src, 'r', encoding='utf-8') as f:
    for line in f:
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            updates[k.strip()] = v
out = []
seen = set()
for line in lines:
    s = line.strip()
    if s and not s.startswith('#') and '=' in s:
        k = s.split('=', 1)[0].strip()
        if k in updates:
            out.append(f"{k}={updates[k]}")
            seen.add(k)
            continue
    out.append(line)
for k, v in updates.items():
    if k not in seen:
        out.append(f"{k}={v}")
with open(dst, 'w', encoding='utf-8') as f:
    f.write('\n'.join(out) + '\n')
PY
  chown root:"$APP_USER" "$APP_DIR/.env"
  chmod 640 "$APP_DIR/.env"
fi

echo "==> 重启 lol-helper 服务"
systemctl restart lol-helper.service
sleep 2

echo "==> 本机健康检查"
curl -fsS http://127.0.0.1:3010/api/health
echo ""
echo "==> 公网 HTTPS 健康检查"
curl -fsS https://cc.mwdec25.cn/api/health
echo ""
'@

    Write-Host "==> 执行远端部署步骤" -ForegroundColor Cyan
    $remoteLf = $remote -replace "`r`n", "`n"
    $remoteLf | ssh -i $Key -o BatchMode=yes $Server "bash -s"
    if ($LASTEXITCODE -ne 0) { throw "远端部署失败（exit $LASTEXITCODE）" }

    Write-Host "`n部署完成！访问地址：https://cc.mwdec25.cn" -ForegroundColor Green
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
