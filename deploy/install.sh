#!/usr/bin/env bash
set -euo pipefail

# /opt/lol-helper/deploy/install.sh
# 首次部署初始化脚本（Alibaba Cloud Linux 4 / RHEL 系，适配 116.62.242.2）
# 与 /opt/lol-ledger 完全隔离：独立用户 lolhelper、独立目录 /opt/lol-helper、独立端口 3010、独立域名 cc.mwdec25.cn

APP_DIR="/opt/lol-helper"
APP_USER="lolhelper"
DOMAIN="cc.mwdec25.cn"
PORT="3010"
NODE_MAJOR="24"
NODE_VERSION="v24.19.0"

echo "==> [1/7] 检查并安装 Node.js ${NODE_MAJOR} (目标 /usr/local/node24)"
NEED_NODE=1
if [ -x /usr/local/bin/node ]; then
  CUR_VER=$(/usr/local/bin/node -v 2>/dev/null || echo "")
  if [[ "$CUR_VER" == v${NODE_MAJOR}.* ]]; then
    echo "    已存在 Node.js $CUR_VER，跳过下载"
    NEED_NODE=0
  fi
fi

if [ "$NEED_NODE" -eq 1 ]; then
  ARCH=$(uname -m)
  case "$ARCH" in
    x86_64)  NODE_ARCH="x64" ;;
    aarch64) NODE_ARCH="arm64" ;;
    *) echo "不支持的 CPU 架构: $ARCH"; exit 1 ;;
  esac
  TAR_NAME="node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  TMP_TAR="/tmp/${TAR_NAME}"
  rm -f "$TMP_TAR"
  echo "    下载 ${TAR_NAME} ..."
  if ! curl -fsSL --connect-timeout 10 --max-time 180 "https://npmmirror.com/mirrors/node/${NODE_VERSION}/${TAR_NAME}" -o "$TMP_TAR"; then
    echo "    npmmirror 下载失败，回退 nodejs.org ..."
    curl -fsSL --connect-timeout 10 --max-time 180 "https://nodejs.org/dist/${NODE_VERSION}/${TAR_NAME}" -o "$TMP_TAR"
  fi
  rm -rf /usr/local/node24
  mkdir -p /usr/local/node24
  tar -xJf "$TMP_TAR" -C /usr/local/node24 --strip-components=1
  rm -f "$TMP_TAR"
  ln -sf /usr/local/node24/bin/node /usr/local/bin/node
  ln -sf /usr/local/node24/bin/npm /usr/local/bin/npm
  ln -sf /usr/local/node24/bin/npx /usr/local/bin/npx
  echo "    已安装 Node.js $(/usr/local/bin/node -v)"
fi

echo "==> [2/7] 创建独立运行用户 ${APP_USER} 与目录结构"
if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$APP_DIR" --shell /sbin/nologin "$APP_USER"
fi
mkdir -p "$APP_DIR/data/backups" "$APP_DIR/downloads" /var/www/certbot
chown -R "$APP_USER:$APP_USER" "$APP_DIR/data"
chmod 750 "$APP_DIR/data"
chmod 755 "$APP_DIR/deploy/"*.sh

echo "==> [3/7] 初始化 .env（仅在首次不存在时生成，不覆盖现有配置）"
if [ ! -f "$APP_DIR/.env" ]; then
  RAND_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  cat > "$APP_DIR/.env" <<EOF
HOST=127.0.0.1
PORT=${PORT}
DB_PATH=${APP_DIR}/data/lol-helper.sqlite
AUTH_SECRET=${RAND_SECRET}
LZYUMI_USER=
LZYUMI_PASS=
LZYUMI_TOKEN=
LZYUMI_CONCURRENCY=2
LZYUMI_CACHE_TTL_MS=180000
ADMIN_USER=admin
ADMIN_PASS=
NEW_USER_CREDITS=10
REFERRAL_REWARD_CREDITS=10
REFERRAL_DAILY_CAP=0
MAX_REG_PER_IP_24H=3
EOF
  chown root:"$APP_USER" "$APP_DIR/.env"
  chmod 640 "$APP_DIR/.env"
  echo "    已生成默认 .env（请随后填写 LZYUMI_USER / LZYUMI_PASS / ADMIN_PASS）"
else
  chown root:"$APP_USER" "$APP_DIR/.env"
  chmod 640 "$APP_DIR/.env"
fi

echo "==> [4/7] 安装 server 生产依赖"
npm --prefix "$APP_DIR/server" install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com

echo "==> [5/7] 签发或复用 ${DOMAIN} HTTPS 证书（acme.sh）"
SSL_DIR="/etc/nginx/ssl/${DOMAIN}"
ACME_BIN="/root/.acme.sh/acme.sh"
mkdir -p "$SSL_DIR"

if [ ! -f "$SSL_DIR/fullchain.pem" ] || [ ! -f "$SSL_DIR/privkey.pem" ]; then
  # 临时放置纯 HTTP 80 server 块用于通过 ACME webroot 验证
  cat > /etc/nginx/conf.d/lol-helper.conf <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type text/plain;
    }

    location / {
        return 200 "ACME challenge ready";
    }
}
EOF
  nginx -t
  systemctl reload nginx

  "$ACME_BIN" --issue -d "$DOMAIN" -w /var/www/certbot --keylength ec-256
  "$ACME_BIN" --install-cert -d "$DOMAIN" --ecc \
    --fullchain-file "$SSL_DIR/fullchain.pem" \
    --key-file       "$SSL_DIR/privkey.pem" \
    --reloadcmd      "systemctl reload nginx"
fi

echo "==> [6/7] 安装 Nginx 独立配置（不修改 lol-ledger.conf）"
cp "$APP_DIR/deploy/nginx-lol-helper.conf" /etc/nginx/conf.d/lol-helper.conf
nginx -t
systemctl reload nginx

echo "==> [7/7] 注册并启动 systemd 服务与每日备份定时器"
cp "$APP_DIR/deploy/lol-helper.service" /etc/systemd/system/lol-helper.service
cp "$APP_DIR/deploy/lol-helper-backup.service" /etc/systemd/system/lol-helper-backup.service
cp "$APP_DIR/deploy/lol-helper-backup.timer" /etc/systemd/system/lol-helper-backup.timer
systemctl daemon-reload
systemctl enable --now lol-helper.service
systemctl enable --now lol-helper-backup.timer

echo "==> 初始化完成！"
systemctl --no-pager --full status lol-helper.service | head -n 12 || true
