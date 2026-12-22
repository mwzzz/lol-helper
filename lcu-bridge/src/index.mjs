import { execFile } from 'node:child_process';
import http from 'node:http';
import { discoverLcuCredentials, extractRoomPlayers, lcuRequest } from './lcu.mjs';

const PORT = Number(process.env.LCU_BRIDGE_PORT || 29999);
const HOST = '127.0.0.1';
const DEFAULT_URL = process.env.LOL_HELPER_URL || 'https://cc.mwdec25.cn';

// Parse optional --lockfile=... / --open / --url=... arguments
const lockfileArg = process.argv.find((arg) => arg.startsWith('--lockfile='));
const lockfilePath = lockfileArg ? lockfileArg.slice('--lockfile='.length) : undefined;
const shouldOpen = process.argv.includes('--open');
const urlArg = process.argv.find((arg) => arg.startsWith('--url='));
const openUrl = urlArg ? urlArg.slice('--url='.length) : DEFAULT_URL;

function openDefaultBrowser(targetUrl) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', targetUrl], { windowsHide: true }, () => {});
  }
}

function setCorsAndPnaHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, statusCode, payload) {
  setCorsAndPnaHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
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
      } catch {
        lcuConnected = false;
      }
    }
    sendJson(res, 200, {
      ok: true,
      service: 'lcu-bridge',
      version: '1.0.0',
      lcuConnected,
    });
    return;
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
  console.log('  状态接口: /health   房间接口: /room');
  console.log('  提示: 使用网页「自动识别当前房间」时请保持本窗口开启');
  console.log('  关闭窗口或按 Ctrl+C 即可退出');
  console.log('====================================================');
  if (shouldOpen) {
    openDefaultBrowser(openUrl);
  }
});
