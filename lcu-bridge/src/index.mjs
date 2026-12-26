import { execFile } from 'node:child_process';
import http from 'node:http';
import {
  discoverLcuCredentials,
  extractRoomPlayers,
  lcuRequest,
  shouldAcceptReadyCheck,
} from './lcu.mjs';

const PORT = Number(process.env.LCU_BRIDGE_PORT || 29999);
const HOST = '127.0.0.1';
const DEFAULT_URL = process.env.LOL_HELPER_URL || 'https://cc.mwdec25.cn';

// Parse optional --lockfile=... / --open / --url=... arguments
const lockfileArg = process.argv.find((arg) => arg.startsWith('--lockfile='));
const lockfilePath = lockfileArg ? lockfileArg.slice('--lockfile='.length) : undefined;
const shouldOpen = process.argv.includes('--open');
const urlArg = process.argv.find((arg) => arg.startsWith('--url='));
const openUrl = urlArg ? urlArg.slice('--url='.length) : DEFAULT_URL;

let autoAccept = false;
let acceptedCount = 0;
let lastAcceptedAt = '';
let cachedCreds = null;
let loopRunning = false;

function formatTimeNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getAutoAcceptState() {
  return {
    ok: true,
    autoAcceptSupported: true,
    autoAccept,
    acceptedCount,
    lastAcceptedAt,
  };
}

function setAutoAcceptEnabled(enabled) {
  const next = Boolean(enabled);
  if (autoAccept !== next) {
    autoAccept = next;
    console.log(
      `[自动接受] ${formatTimeNow()} ${next ? '已开启（找到对局后立即自动接受）' : '已关闭'}`,
    );
  }
}

async function autoAcceptTick() {
  if (!autoAccept || loopRunning) return;
  loopRunning = true;
  try {
    let creds = cachedCreds;
    if (!creds) {
      creds = await discoverLcuCredentials({ lockfilePath });
      cachedCreds = creds;
    }
    if (!creds) return;

    let phase;
    try {
      phase = await lcuRequest(creds, '/lol-gameflow/v1/gameflow-phase', 2000);
    } catch {
      cachedCreds = null;
      return;
    }

    if (String(phase || '').replace(/^"|"$/g, '').trim().toLowerCase() !== 'readycheck') {
      return;
    }

    let readyCheck = null;
    try {
      readyCheck = await lcuRequest(creds, '/lol-matchmaking/v1/ready-check', 2000);
    } catch {
      readyCheck = null;
    }

    if (shouldAcceptReadyCheck(phase, readyCheck) && autoAccept) {
      try {
        await lcuRequest(creds, '/lol-matchmaking/v1/ready-check/accept', 3000, 'POST');
        acceptedCount += 1;
        lastAcceptedAt = formatTimeNow();
        console.log(`[自动接受] ${lastAcceptedAt} 已自动接受对局（本次运行第 ${acceptedCount} 次）`);
      } catch {
        // ReadyCheck may have ended already
      }
    }
  } finally {
    loopRunning = false;
  }
}

setInterval(autoAcceptTick, 800).unref();

function openDefaultBrowser(targetUrl) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', targetUrl], { windowsHide: true }, () => {});
  }
}

function setCorsAndPnaHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, statusCode, payload) {
  setCorsAndPnaHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        return resolve(JSON.parse(raw));
      } catch {
        return resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  setCorsAndPnaHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && reqUrl.pathname === '/health') {
    const creds = await discoverLcuCredentials({ lockfilePath });
    let lcuConnected = false;
    if (creds) {
      try {
        await lcuRequest(creds, '/lol-gameflow/v1/gameflow-phase', 2000);
        lcuConnected = true;
        cachedCreds = creds;
      } catch {
        lcuConnected = false;
        cachedCreds = null;
      }
    } else {
      cachedCreds = null;
    }
    sendJson(res, 200, {
      ...getAutoAcceptState(),
      service: 'lcu-bridge',
      version: '1.1.0',
      lcuConnected,
    });
    return;
  }

  if (reqUrl.pathname === '/auto-accept') {
    if (req.method === 'GET') {
      const param = reqUrl.searchParams.get('enabled');
      if (param === '1' || param === 'true') setAutoAcceptEnabled(true);
      else if (param === '0' || param === 'false') setAutoAcceptEnabled(false);
      sendJson(res, 200, getAutoAcceptState());
      return;
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      if (typeof body?.enabled === 'boolean') {
        setAutoAcceptEnabled(body.enabled);
      }
      sendJson(res, 200, getAutoAcceptState());
      return;
    }
  }

  if (req.method === 'GET' && reqUrl.pathname === '/room') {
    const creds = await discoverLcuCredentials({ lockfilePath });
    if (!creds) {
      sendJson(res, 200, {
        ok: false,
        connected: false,
        errorCode: 'CLIENT_NOT_FOUND',
        message: '未检测到运行中的英雄联盟客户端，请先启动 LoL 客户端',
      });
      return;
    }

    try {
      const room = await extractRoomPlayers(creds);
      sendJson(res, 200, room);
    } catch (err) {
      sendJson(res, 200, {
        ok: false,
        connected: false,
        errorCode: 'LCU_REQUEST_FAILED',
        message: `读取 LoL 客户端数据失败（请确认客户端已完全登录）：${err?.message || '未知错误'}`,
      });
    }
    return;
  }

  sendJson(res, 404, {
    ok: false,
    message: 'Not found',
  });
});

server.on('error', (err) => {
  if (err?.code === 'EADDRINUSE') {
    console.error(`[LCU 小助手] 端口 ${PORT} 已被占用，请检查是否已运行另一个小助手实例。`);
  } else {
    console.error('[LCU 小助手] 启动失败：', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('====================================================');
  console.log('  LoL 自定义战绩助手 - 本地 LCU 小助手已启动');
  console.log(`  监听地址: http://${HOST}:${PORT}`);
  console.log('  接口: /health   /room   /auto-accept');
  console.log('  功能: 房间 10 人识别 / 自动接受对局（网页开关控制）');
  console.log('  提示: 查战绩或自动接受期间请保持本窗口开启');
  console.log('  关闭窗口或按 Ctrl+C 即可退出');
  console.log('====================================================');
  if (shouldOpen) {
    openDefaultBrowser(openUrl);
  }
});
