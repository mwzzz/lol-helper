# LoL 自定义战绩助手 (`lol-helper`)

基于 Node.js 的三端解耦英雄联盟「自定义」10 人房间战绩查询系统（上游数据接口对应关键词为「新模式」）：

- **`web/`**：现代浅色清爽风（类 OP.GG）React + Vite 网页看板，默认 **艾欧尼亚**、**50 场**，并展示玩家 **单双排历史最高段位**（点击查看历赛季单双排段位）。
- **`server/`**：可部署到云服务器的 Express 查询后端，托管 `.env` 中的 `lzyumi` 账号、自动登录与失效重登、并发控制与缓存，并严格按规则筛选统计「自定义」（上游字段名「新模式」）。
- **`lcu-bridge/`**：零运行时依赖的本地 LCU 小助手（支持一键打包单文件 Windows `.exe`），监听 `http://127.0.0.1:29999`，带 CORS 与 Chrome Private Network Access 响应头，供远程 HTTPS 网页读取本机 LoL 房间 10 人 ID。

## 战绩判定规则

1. **仅保留「自定义」**（匹配上游关键词 `新模式`）：过滤匹配、排位、灵活、大乱斗等其他模式。
2. **胜负判定**：括号内包含 **「五子登科」** 判定为 **胜**；包含 **「满载SUV」** 判定为 **负**。
3. **排除重开局**：备注包含 **「重开局」** 的对局不计入胜负与场次统计。

---

## 一、本地快速启动

### 1. 安装依赖

```bash
npm run install:all
```

### 2. 配置查询账号（`.env`）

复制 `.env.example` 为 `.env` 并填写你的 `l.lzyumi.top` 账号信息（`.env` 已被 `.gitignore` 忽略，切勿提交到仓库）：

```bash
cp .env.example .env
```

```env
PORT=3000
LZYUMI_USER=你的lzID
LZYUMI_PASS=你的密码
LZYUMI_TOKEN=
LZYUMI_CONCURRENCY=2
LZYUMI_CACHE_TTL_MS=180000

# 账号与收费系统配置（P1）
AUTH_SECRET=随机长字符串（留空则自动生成并保存到 data/.auth_secret）
ADMIN_USER=admin
ADMIN_PASS=你的后台管理员密码
NEW_USER_CREDITS=10
MAX_REG_PER_IP_24H=3
DB_PATH=
```

### 3. 账号、按整房扣费与卡密兑换说明

- 后端使用 Node.js 24 内置 `node:sqlite`，数据默认保存在 `data/lol-helper.sqlite`（已加入 `.gitignore`，部署时请定期备份 `data/` 目录）。
- **新用户注册**：默认赠送 **10 次**整房查询（同一 IP 24 小时内最多注册 3 个账号）。
- **计费规则**：点击 **「开始查询」** 按整房原子扣费 **1 次**；5 分钟内相同大区+场次+玩家列表免重复扣费；若整房查询全部异常会自动退还 1 次。
- **卡密充值与管理后台**：使用 `.env` 中配置的 `ADMIN_USER` / `ADMIN_PASS` 登录后，顶栏会出现 **「管理后台」** 按钮，可批量生成/复制/作废卡密、搜索用户并手动调整次数、查看概览数据。

### 3. 一键启动三端（后端 + 本地 LCU 小助手 + 前端）

```bash
npm run dev
```

打开浏览器访问 `http://127.0.0.1:5173`，即可按两步操作：
1. 点击 **「自动识别当前房间」**（支持自定义房间 / 组队房间 / 选人阶段 / 加载与对局中）
2. 点击 **「开始查询」**

> 也可以在任意栏位手动编辑 ID，或点 **「手动导入」** 一次性粘贴最多 10 个 ID。

---

## 二、打包本地 LCU 小助手（`.exe`）

在 Windows 电脑上运行：

```bash
npm run build:exe
```

产物位于 `lcu-bridge/dist/lcu-bridge.exe`（基于 Node.js SEA 单文件可执行程序）。在打游戏的电脑上双击运行并保持窗口开启，即可从你的域名网页点击「自动识别当前房间」。

如需手动指定 LoL `lockfile` 路径：

```bash
lcu-bridge.exe --lockfile="D:\WeGameApps\英雄联盟\LeagueClient\lockfile"
```

---

## 三、部署到你的云端服务器与域名

### 方式 A：Docker Compose（推荐）

```bash
# 1. 在服务器克隆仓库并创建 .env
cp .env.example .env
# 编辑 .env 填入 LZYUMI_USER / LZYUMI_PASS

# 2. 启动容器
docker compose -f deploy/docker-compose.yml up -d --build
```

### 方式 B：PM2 直接运行

```bash
npm run install:all
npm run build
pm2 start deploy/ecosystem.config.cjs
pm2 save
```

### Nginx HTTPS 反向代理

参考 [`deploy/nginx.conf.example`](deploy/nginx.conf.example)，将你的域名反向代理到 `http://127.0.0.1:3000`。

---

## 四、常用命令 & 测试

```bash
npm test            # 运行单元测试
npm run build       # 构建前端生产产物到 web/dist
npm start           # 启动生产后端并托管 web/dist
npm run start:bridge # 仅启动本地 LCU 小助手
npm run build:exe   # 打包 lcu-bridge/dist/lcu-bridge.exe
```

## 五、推送到 GitHub

仓库已配置 `origin` 为 `https://github.com/mwzzz/lol-helper.git`（未自动 push）。确认 `.env` 未被跟踪后，可手动执行：

```bash
git add .
git commit -m "feat: initial lol-helper web, server, and lcu-bridge"
git branch -M main
git push -u origin main
```
