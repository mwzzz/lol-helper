import crypto from 'node:crypto';
import { DEFAULT_AREA_ID, DEFAULT_COUNT, getAreaById } from '../../shared/areas.mjs';
import {
  parseMatchDetail,
  parseMatchListForSettle,
  parsePlayerMatches,
  parseSoloRankHistory,
  stripHtml,
} from '../../shared/parser.mjs';

const USER_ICON_BASE =
  'https://wegame.gtimg.com/g.26-r.c2d3c/helper/lol/assis/images/resources/usericon/';

export function md5Hex(input) {
  return crypto.createHash('md5').update(String(input), 'utf8').digest('hex').toLowerCase();
}

/**
 * Compute l.lzyumi.top signing params strictly in Asia/Shanghai (UTC+8)
 * so UTC cloud servers produce identical signatures to local China machines.
 */
export function buildSignParams(nowDate = new Date()) {
  const bj = new Date(nowDate.getTime() + 8 * 3600 * 1000);
  const M = String(bj.getUTCMonth() + 1);
  const D = String(bj.getUTCDate());
  const h = String(bj.getUTCHours());
  const m = String(bj.getUTCMinutes());
  const s = String(bj.getUTCSeconds());

  const MM = M.padStart(2, '0');
  const DD = D.padStart(2, '0');
  const hh = h.padStart(2, '0');
  const mm = m.padStart(2, '0');
  const ss = s.padStart(2, '0');

  const lzyumiSign = md5Hex(`d${MM}o${DD}u${hh}d${mm}o${ss}d`);
  const signStr = `${M}${D}${h}${m}${s}${M.length * 3}${D.length * 3}${h.length * 3}${m.length * 3}${s.length * 3}`;

  return { lzyumiSign, signStr };
}

export function encodeNicknameForQuery(nickname) {
  const cleaned = String(nickname || '').trim().replace(/#/g, '*~*~*');
  return encodeURIComponent(cleaned);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class ConcurrencyQueue {
  constructor(maxConcurrency = 2, spacingMs = 250) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
    this.spacingMs = Math.max(0, spacingMs);
    this.activeCount = 0;
    this.lastStartAt = 0;
    this.queue = [];
  }

  run(fn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, resolve, reject });
      this.drain();
    });
  }

  async drain() {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const task = this.queue.shift();
      this.activeCount += 1;

      (async () => {
        try {
          if (this.spacingMs > 0) {
            const now = Date.now();
            const wait = Math.max(0, this.lastStartAt + this.spacingMs - now);
            this.lastStartAt = now + wait;
            if (wait > 0) await sleep(wait);
          }
          const result = await task.fn();
          task.resolve(result);
        } catch (err) {
          task.reject(err);
        } finally {
          this.activeCount -= 1;
          this.drain();
        }
      })();
    }
  }
}

export class LzyumiClient {
  constructor(options = {}) {
    this.baseUrl = (options.baseUrl || 'https://l.lzyumi.top/lzyumi/lol/info').replace(/\/+$/, '');
    this.user = (options.user || '').trim();
    this.pass = (options.pass || '').trim();
    this.token = (options.token || '').trim();
    this.tokenExpireTime = null;
    this.cacheTtlMs = options.cacheTtlMs ?? 180000;
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.nowFn = options.nowFn || (() => new Date());
    this.retryBackoffMs = options.retryBackoffMs ?? 800;

    this.loginInFlight = null;
    this.cache = new Map();
    this.queue = new ConcurrencyQueue(options.concurrency ?? 2, options.spacingMs ?? 250);
  }

  isAuthConfigured() {
    return Boolean(this.token || (this.user && this.pass));
  }

  getAuthStatus() {
    return {
      authConfigured: this.isAuthConfigured(),
      tokenReady: Boolean(this.token),
      tokenExpireTime: this.tokenExpireTime,
    };
  }

  async fetchJson(url) {
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return res.json();
  }

  async login(force = false) {
    if (!force && this.token) {
      return this.token;
    }
    if (!this.user || !this.pass) {
      const err = new Error('未在环境变量 .env 中配置 LZYUMI_USER / LZYUMI_PASS 或 LZYUMI_TOKEN');
      err.errorCode = 'AUTH_NOT_CONFIGURED';
      throw err;
    }
    if (this.loginInFlight) {
      return this.loginInFlight;
    }

    this.loginInFlight = (async () => {
      try {
        const pwdHash = md5Hex(`dou${this.user}${this.pass}dou`);
        const url = `${this.baseUrl}/login?name=${encodeURIComponent(this.user)}&pwd=${pwdHash}&type=2`;
        const resp = await this.fetchJson(url);
        if ((resp?.code === 1 || resp?.code === 3) && resp?.data?.token) {
          this.token = resp.data.token;
          this.tokenExpireTime = resp.data.endTime || null;
          return this.token;
        }
        if (resp?.code === 2) {
          const err = new Error('lzyumi 账号或密码错误');
          err.errorCode = 'AUTH_INVALID_CREDENTIALS';
          throw err;
        }
        const err = new Error(`登录失败（code=${resp?.code ?? 'unknown'}）`);
        err.errorCode = 'AUTH_LOGIN_FAILED';
        throw err;
      } finally {
        this.loginInFlight = null;
      }
    })();

    return this.loginInFlight;
  }

  async ensureToken() {
    if (this.token) return this.token;
    if (!this.user || !this.pass) {
      const err = new Error('未在环境变量 .env 中配置 LZYUMI_USER / LZYUMI_PASS 或 LZYUMI_TOKEN');
      err.errorCode = 'AUTH_NOT_CONFIGURED';
      throw err;
    }
    return this.login(true);
  }

  async tokenIsSucc() {
    if (!this.token) return false;
    try {
      const url = `${this.baseUrl}/tokenIsSucc?lzyumitokenstrinfo=${encodeURIComponent(this.token)}`;
      const resp = await this.fetchJson(url);
      if (resp?.code === 1 || resp?.code === 2) {
        this.tokenExpireTime = resp.data?.endTime || this.tokenExpireTime;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  getCacheKey(nickname, areaId, allCount) {
    return `${String(nickname || '').trim().toLowerCase()}|${areaId}|${allCount}`;
  }

  async queryPlayer({ nickname, areaId = DEFAULT_AREA_ID, allCount = DEFAULT_COUNT, forceRefresh = false }) {
    const cleanName = String(nickname || '').trim();
    if (!cleanName) {
      return {
        status: 'error',
        nickname: '',
        errorCode: 'INVALID_NICKNAME',
        message: '请输入玩家游戏 ID',
      };
    }

    const area = getAreaById(areaId);
    const parsedCount = Number(allCount);
    const clampedCount = Number.isFinite(parsedCount)
      ? Math.min(100, Math.max(1, Math.round(parsedCount)))
      : DEFAULT_COUNT;

    const cacheKey = this.getCacheKey(cleanName, area.id, clampedCount);
    if (!forceRefresh && this.cacheTtlMs > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    if (!this.isAuthConfigured()) {
      return {
        status: 'error',
        nickname: cleanName,
        areaId: area.id,
        areaName: area.name,
        errorCode: 'AUTH_NOT_CONFIGURED',
        message: '服务端尚未配置查询账号（请在 .env 中填写 LZYUMI_USER 和 LZYUMI_PASS）',
      };
    }

    return this.queue.run(async () => {
      const result = await this._queryWithRetry(cleanName, area, clampedCount);
      if (result.status === 'ok' || result.status === 'not_found_or_private') {
        if (this.cacheTtlMs > 0) {
          this.cache.set(cacheKey, { ts: Date.now(), data: result });
        }
      }
      return result;
    });
  }

  async queryPlayerMatchesRaw({
    nickname,
    areaId = DEFAULT_AREA_ID,
    allCount = 10,
    forceRefresh = false,
  }) {
    const cleanName = String(nickname || '').trim();
    if (!cleanName) {
      return {
        status: 'error',
        nickname: '',
        errorCode: 'INVALID_NICKNAME',
        message: '请输入玩家游戏 ID',
      };
    }

    const area = getAreaById(areaId);
    const parsedCount = Number(allCount);
    const clampedCount = Number.isFinite(parsedCount)
      ? Math.min(50, Math.max(1, Math.round(parsedCount)))
      : 10;

    const cacheKey = `raw|${this.getCacheKey(cleanName, area.id, clampedCount)}`;
    if (!forceRefresh && this.cacheTtlMs > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    if (!this.isAuthConfigured()) {
      return {
        status: 'error',
        nickname: cleanName,
        areaId: area.id,
        areaName: area.name,
        errorCode: 'AUTH_NOT_CONFIGURED',
        message: '战绩查询服务尚未配置上游账号',
      };
    }

    return this.queue.run(async () => {
      const result = await this._queryRawListWithRetry(cleanName, area, clampedCount);
      if (result.status === 'ok' || result.status === 'not_found_or_private') {
        if (this.cacheTtlMs > 0) {
          this.cache.set(cacheKey, { ts: Date.now(), data: result });
        }
      }
      return result;
    });
  }

  async queryMatchDetail({ openId, gameId, areaId = DEFAULT_AREA_ID, forceRefresh = false }) {
    const cleanOpenId = String(openId || '').trim();
    const cleanGameId = String(gameId || '').trim();
    const area = getAreaById(areaId);

    if (!cleanOpenId || !cleanGameId) {
      return {
        status: 'error',
        errorCode: 'INVALID_PARAMS',
        message: '缺少 openId 或 gameId',
      };
    }
    if (cleanGameId.includes('0123456789')) {
      return {
        status: 'error',
        errorCode: 'UNSUPPORTED_GAME_ID',
        message: '该对局暂不支持拉取 10 人结算详情',
      };
    }

    const cacheKey = `detail|${area.id}|${cleanGameId}`;
    if (!forceRefresh && this.cacheTtlMs > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
        return { ...cached.data, cached: true };
      }
    }

    if (!this.isAuthConfigured()) {
      return {
        status: 'error',
        errorCode: 'AUTH_NOT_CONFIGURED',
        message: '战绩查询服务尚未配置上游账号',
      };
    }

    return this.queue.run(async () => {
      const result = await this._queryDetailWithRetry(cleanOpenId, cleanGameId, area);
      if (result.status === 'ok') {
        if (this.cacheTtlMs > 0) {
          this.cache.set(cacheKey, { ts: Date.now(), data: result });
        }
      }
      return result;
    });
  }

  async _queryRawListWithRetry(cleanName, area, allCount) {
    let reloginUsed = false;
    let transientRetryUsed = false;

    while (true) {
      let token;
      try {
        token = await this.ensureToken();
      } catch (err) {
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: err.errorCode || 'AUTH_ERROR',
          message: err.message || '查询账号认证失败',
        };
      }

      const { lzyumiSign, signStr } = buildSignParams(this.nowFn());
      const url =
        `${this.baseUrl}?nickname=${encodeNicknameForQuery(cleanName)}` +
        `&allCount=${allCount}` +
        `&areaId=${area.id}` +
        `&areaName=${encodeURIComponent(area.name)}` +
        `&seleMe=1&filter=1&openId=&modelId=1` +
        `&lzyumiSign=${lzyumiSign}` +
        `&signStr=${signStr}` +
        `&lzyumitokenstr=${encodeURIComponent(token)}`;

      let resp;
      try {
        resp = await this.fetchJson(url);
      } catch (err) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'NETWORK_ERROR',
          message: err?.name === 'TimeoutError' ? '查询超时，请稍后重试' : '网络请求失败，请稍后重试',
        };
      }

      const code = Number(resp?.code);

      if (code === 1) {
        const battleInfo = resp.battleInfo || {};
        const actualArea = getAreaById(battleInfo.areaId || area.id);
        const iconId = battleInfo.iconId;
        const matches = parseMatchListForSettle(resp.data);

        return {
          status: 'ok',
          nickname: cleanName,
          openId: String(battleInfo.openId || ''),
          areaId: actualArea.id,
          areaName: actualArea.name,
          queriedCount: allCount,
          queriedAt: this.nowFn().toISOString(),
          profile: {
            name: battleInfo.nameInfoNew || cleanName,
            areaId: actualArea.id,
            areaName: actualArea.name,
            level: battleInfo.level ?? null,
            iconUrl: iconId != null ? `${USER_ICON_BASE}${iconId}.png` : '',
            publicInfo: resp.publicInfo || '',
          },
          matches,
        };
      }

      if (code === 6) {
        if (!reloginUsed && this.user && this.pass) {
          reloginUsed = true;
          try {
            await this.login(true);
            continue;
          } catch (err) {
            return {
              status: 'error',
              nickname: cleanName,
              areaId: area.id,
              areaName: area.name,
              errorCode: err.errorCode || 'AUTH_RELOGIN_FAILED',
              message: err.message || '登录态已失效且自动重登失败',
            };
          }
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'AUTH_EXPIRED',
          message: '查询凭证已失效，请检查账号配置或重新登录',
        };
      }

      if (code === 2) {
        const msg = stripHtml(resp?.data?.[0]?.titleTime || '');
        return {
          status: 'not_found_or_private',
          nickname: cleanName,
          openId: '',
          areaId: area.id,
          areaName: area.name,
          message: msg || '未查到该玩家战绩或已隐藏战绩',
          matches: [],
        };
      }

      if (code === 5) {
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'VIP_EXPIRED',
          message: '查询账号时长不足，请续费',
        };
      }

      if (code === 7 || code === 8) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'UPSTREAM_BUSY',
          message: '战绩服务器繁忙，请稍后重试',
        };
      }

      return {
        status: 'error',
        nickname: cleanName,
        areaId: area.id,
        areaName: area.name,
        errorCode: `UPSTREAM_CODE_${code}`,
        message: stripHtml(resp?.message || '') || `查询失败（code=${resp?.code ?? 'unknown'}）`,
      };
    }
  }

  async _queryDetailWithRetry(cleanOpenId, cleanGameId, area) {
    let reloginUsed = false;
    let transientRetryUsed = false;

    while (true) {
      let token;
      try {
        token = await this.ensureToken();
      } catch (err) {
        return {
          status: 'error',
          errorCode: err.errorCode || 'AUTH_ERROR',
          message: err.message || '查询账号认证失败',
        };
      }

      const { lzyumiSign, signStr } = buildSignParams(this.nowFn());
      const url =
        `${this.baseUrl}/findOrderDetailInfoAll` +
        `?openId=${encodeURIComponent(cleanOpenId)}` +
        `&gameId=${encodeURIComponent(cleanGameId)}` +
        `&areaId=${area.id}` +
        `&lzyumiSign=${lzyumiSign}` +
        `&signStr=${signStr}` +
        `&lzyumitokenstr=${encodeURIComponent(token)}`;

      let resp;
      try {
        resp = await this.fetchJson(url);
      } catch (err) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          errorCode: 'NETWORK_ERROR',
          message: err?.name === 'TimeoutError' ? '拉取对局详情超时，请重试' : '网络请求失败，请重试',
        };
      }

      const code = Number(resp?.code);

      if (code === 1) {
        const parsed = parseMatchDetail(resp.data, area.id);
        return {
          status: 'ok',
          gameId: cleanGameId,
          areaId: area.id,
          areaName: area.name,
          queriedAt: this.nowFn().toISOString(),
          ...parsed,
        };
      }

      if (code === 6) {
        if (!reloginUsed && this.user && this.pass) {
          reloginUsed = true;
          try {
            await this.login(true);
            continue;
          } catch (err) {
            return {
              status: 'error',
              errorCode: err.errorCode || 'AUTH_RELOGIN_FAILED',
              message: err.message || '登录态已失效且自动重登失败',
            };
          }
        }
        return {
          status: 'error',
          errorCode: 'AUTH_EXPIRED',
          message: '查询凭证已失效，请检查账号配置或重新登录',
        };
      }

      if (code === 5) {
        return {
          status: 'error',
          errorCode: 'VIP_EXPIRED',
          message: '查询账号时长不足，请续费',
        };
      }

      if (code === 7 || code === 8) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          errorCode: 'UPSTREAM_BUSY',
          message: '战绩服务器繁忙，请稍后重试',
        };
      }

      return {
        status: 'error',
        errorCode: `UPSTREAM_CODE_${code}`,
        message: stripHtml(resp?.message || '') || `拉取对局详情失败（code=${resp?.code ?? 'unknown'}）`,
      };
    }
  }

  async _queryWithRetry(cleanName, area, allCount) {
    let reloginUsed = false;
    let transientRetryUsed = false;

    while (true) {
      let token;
      try {
        token = await this.ensureToken();
      } catch (err) {
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: err.errorCode || 'AUTH_ERROR',
          message: err.message || '查询账号认证失败',
        };
      }

      const { lzyumiSign, signStr } = buildSignParams(this.nowFn());
      const url =
        `${this.baseUrl}?nickname=${encodeNicknameForQuery(cleanName)}` +
        `&allCount=${allCount}` +
        `&areaId=${area.id}` +
        `&areaName=${encodeURIComponent(area.name)}` +
        `&seleMe=1&filter=1&openId=&modelId=1` +
        `&lzyumiSign=${lzyumiSign}` +
        `&signStr=${signStr}` +
        `&lzyumitokenstr=${encodeURIComponent(token)}`;

      let resp;
      try {
        resp = await this.fetchJson(url);
      } catch (err) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'NETWORK_ERROR',
          message: err?.name === 'TimeoutError' ? '查询超时，请点击重试' : '网络请求失败，请点击重试',
        };
      }

      const code = Number(resp?.code);

      if (code === 1) {
        const battleInfo = resp.battleInfo || {};
        const actualArea = getAreaById(battleInfo.areaId || area.id);
        const iconId = battleInfo.iconId;
        const stats = parsePlayerMatches(resp.data);

        return {
          status: 'ok',
          nickname: cleanName,
          queriedCount: allCount,
          queriedAt: this.nowFn().toISOString(),
          profile: {
            name: battleInfo.nameInfoNew || cleanName,
            areaId: actualArea.id,
            areaName: actualArea.name,
            level: battleInfo.level ?? null,
            iconUrl: iconId != null ? `${USER_ICON_BASE}${iconId}.png` : '',
            publicInfo: resp.publicInfo || '',
            onlineInfo: resp.onlineInfo || '',
            soloRank: parseSoloRankHistory(battleInfo),
          },
          stats,
        };
      }

      if (code === 6) {
        if (!reloginUsed && this.user && this.pass) {
          reloginUsed = true;
          try {
            await this.login(true);
            continue;
          } catch (err) {
            return {
              status: 'error',
              nickname: cleanName,
              areaId: area.id,
              areaName: area.name,
              errorCode: err.errorCode || 'AUTH_RELOGIN_FAILED',
              message: err.message || '登录态已失效且自动重登失败',
            };
          }
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'AUTH_EXPIRED',
          message: '查询凭证已失效，请检查账号配置或重新登录',
        };
      }

      if (code === 2) {
        const msg = stripHtml(resp?.data?.[0]?.titleTime || '');
        return {
          status: 'not_found_or_private',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          message: msg || '未查到该玩家战绩或已隐藏战绩',
        };
      }

      if (code === 5) {
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'VIP_EXPIRED',
          message: '查询账号时长不足，请续费',
        };
      }

      if (code === 7 || code === 8) {
        if (!transientRetryUsed) {
          transientRetryUsed = true;
          await sleep(this.retryBackoffMs);
          continue;
        }
        return {
          status: 'error',
          nickname: cleanName,
          areaId: area.id,
          areaName: area.name,
          errorCode: 'UPSTREAM_BUSY',
          message: '战绩服务器繁忙，请点击重试',
        };
      }

      return {
        status: 'error',
        nickname: cleanName,
        areaId: area.id,
        areaName: area.name,
        errorCode: `UPSTREAM_CODE_${code}`,
        message: stripHtml(resp?.message || '') || `查询失败（code=${resp?.code ?? 'unknown'}）`,
      };
    }
  }
}
