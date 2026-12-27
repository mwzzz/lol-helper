import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { createHonorsService, normalizeHonorKey } from '../server/src/honorsService.mjs';

const require = createRequire(import.meta.url);

describe('honorsService - 极光电竞荣誉榜联动匹配', () => {
  it('normalizeHonorKey 正确去 #tag、去零宽字符、规范大小写与空格', () => {
    assert.equal(normalizeHonorKey('猎人与野猪#76751'), '猎人与野猪');
    assert.equal(normalizeHonorKey('  Sad\u200b #12345  '), 'sad');
    assert.equal(normalizeHonorKey('ＡＢＣ  Player#999'), 'abc player');
  });

  it('同时匹配已定级与定级中玩家，走 60 秒内存缓存并正确补全图标域名', async () => {
    let calls = 0;
    let fakeNow = 1000;
    const service = createHonorsService({
      honorsUrl: 'https://lol.mwdec25.cn/api/v1/public/honors',
      iconBaseUrl: 'https://jg.mwdec25.cn',
      cacheTtlMs: 60_000,
      nowFn: () => fakeNow,
      fetchImpl: async () => {
        calls += 1;
        return {
          ok: true,
          json: async () => ({
            enabled: true,
            public_enabled: true,
            merchant_name: '极光电竞',
            score_name: '极光分',
            period_label: '本赛季',
            total_ranked: 1,
            total_unranked: 1,
            total_sessions: 50,
            items: [
              {
                rank: 1,
                game_id: '猎人与野猪',
                score: 1585,
                wins: 45,
                losses: 27,
                games: 72,
                net_wins: 18,
                win_rate: 62.5,
                is_ranked: true,
                min_games: 5,
                tier: 'unicorn',
                tier_label: '独角马',
                tier_icon: '/horse-icons/unicorn.png',
                tier_color: '#a855f7',
                current_streak: 9,
                max_win_streak: 9,
              },
            ],
            unranked_items: [
              {
                rank: null,
                game_id: '新玩家',
                score: 1025,
                wins: 1,
                losses: 0,
                games: 1,
                net_wins: 1,
                win_rate: 100,
                is_ranked: false,
                min_games: 5,
                tier: 'unranked',
                tier_label: '定级中',
                tier_icon: '',
                tier_color: '#94a3b8',
                provisional_tier: 'middle',
                provisional_tier_label: '中等马',
                current_streak: 1,
                max_win_streak: 1,
              },
            ],
          }),
        };
      },
    });

    const r1 = await service.matchPlayers(['猎人与野猪#76751', '新玩家#11111', '路人#00000']);
    assert.equal(r1.ok, true);
    assert.equal(r1.enabled, true);
    assert.equal(calls, 1);

    const h1 = r1.matches['猎人与野猪'];
    assert.equal(h1.rank, 1);
    assert.equal(h1.score, 1585);
    assert.equal(h1.tierIcon, 'https://jg.mwdec25.cn/horse-icons/unicorn.png');
    assert.equal(h1.winRate, 62.5);
    assert.equal(h1.currentStreak, 9);

    const h2 = r1.matches['新玩家'];
    assert.equal(h2.isRanked, false);
    assert.equal(h2.games, 1);
    assert.equal(h2.minGames, 5);

    assert.equal(r1.matches['路人'], null);

    // 30 秒内命中缓存
    fakeNow += 30_000;
    await service.matchPlayers(['猎人与野猪#76751']);
    assert.equal(calls, 1);

    // 超过 60 秒重新拉取
    fakeNow += 40_000;
    await service.matchPlayers(['猎人与野猪#76751']);
    assert.equal(calls, 2);
  });

  it('上游不可达时优雅降级返回 ok=false，不抛异常阻断战绩查询', async () => {
    const service = createHonorsService({
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const res = await service.matchPlayers(['甲#1']);
    assert.equal(res.ok, false);
    assert.equal(res.enabled, false);
    assert.deepEqual(res.matches, {});
  });
});

describe('POST /api/honors/match 权限控制', () => {
  it('未登录返回 401，普通用户返回 403，仅管理员返回 200', async () => {
    const express = require('../server/node_modules/express');
    const { createApiRouter } = await import('../server/src/routes.mjs');
    const { signToken } = await import('../server/src/auth.mjs');

    const secret = 'test-honors-auth-secret';
    const fakeUsers = new Map([
      [1, { id: 1, username: 'admin', role: 'admin', credits: 100, status: 'active', created_at: '2026-12-01' }],
      [2, { id: 2, username: 'player1', role: 'user', credits: 10, status: 'active', created_at: '2026-12-01' }],
    ]);
    const fakeDb = {
      prepare: () => ({
        get: (id) => fakeUsers.get(Number(id)) || null,
      }),
    };
    const fakeHonors = {
      matchPlayers: async (names) => ({
        ok: true,
        enabled: true,
        matches: Object.fromEntries((names || []).map((n) => [normalizeHonorKey(n), null])),
      }),
    };
    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createApiRouter({
        lzyumiClient: { getAuthStatus: () => ({ authConfigured: true }) },
        honorsService: fakeHonors,
        db: fakeDb,
        billingService: {},
        authSecret: secret,
      }),
    );

    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const { port } = server.address();
      const url = `http://127.0.0.1:${port}/api/honors/match`;
      const body = JSON.stringify({ nicknames: ['猎人与野猪#76751'] });

      const rAnon = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      assert.equal(rAnon.status, 401);

      const userToken = signToken({ sub: 2, role: 'user' }, secret);
      const rUser = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
        body,
      });
      assert.equal(rUser.status, 403);

      const adminToken = signToken({ sub: 1, role: 'admin' }, secret);
      const rAdmin = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body,
      });
      assert.equal(rAdmin.status, 200);
      const json = await rAdmin.json();
      assert.equal(json.ok, true);
      assert.equal(json.enabled, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
