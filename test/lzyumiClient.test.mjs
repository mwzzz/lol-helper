import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSignParams,
  encodeNicknameForQuery,
  LzyumiClient,
  md5Hex,
} from '../server/src/lzyumiClient.mjs';

describe('lzyumiClient 签名与自动重登', () => {
  it('buildSignParams 严格按 UTC+8 北京时间生成 signStr 与 md5Sign', () => {
    // 2026-01-05T16:07:08Z == 2026-01-06 00:07:08 UTC+8 (crosses day boundary!)
    const date = new Date('2026-01-05T16:07:08Z');
    const { lzyumiSign, signStr } = buildSignParams(date);

    // Unpadded M=1, D=6, h=0, m=7, s=8; each length is 1 -> 1*3=3
    assert.equal(signStr, '1607833333');
    // Zero-padded MM=01, DD=06, hh=00, mm=07, ss=08
    assert.equal(lzyumiSign, md5Hex('d01o06u00d07o08d'));
  });

  it('buildSignParams 支持双位数时间分量长度计算', () => {
    // 2026-12-21T14:22:04Z == 2026-12-21 22:22:04 UTC+8
    const date = new Date('2026-12-21T14:22:04Z');
    const { lzyumiSign, signStr } = buildSignParams(date);

    // Unpadded M=12(len2->6), D=21(6), h=22(6), m=22(6), s=4(3)
    assert.equal(signStr, '12212222466663');
    assert.equal(lzyumiSign, md5Hex('d12o21u22d22o04d'));
  });

  it('encodeNicknameForQuery 将 # 替换为 *~*~* 并做 URL 编码', () => {
    assert.equal(
      encodeNicknameForQuery('做我女友鸭#46403'),
      encodeURIComponent('做我女友鸭*~*~*46403'),
    );
  });

  it('并发请求遇到 code=6 时仅触发一次单飞重登并自动重试成功', async () => {
    let loginCalls = 0;
    let queryCalls = 0;
    const seenUrls = [];

    const mockFetch = async (url) => {
      seenUrls.push(url);
      if (url.includes('/login?')) {
        loginCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return {
          ok: true,
          json: async () => ({ code: 1, data: { token: 'new-token-123', endTime: '2027-01-01' } }),
        };
      }
      queryCalls += 1;
      if (url.includes('lzyumitokenstr=stale-token')) {
        return { ok: true, json: async () => ({ code: 6 }) };
      }
      return {
        ok: true,
        json: async () => ({
          code: 1,
          battleInfo: { nameInfoNew: '测试玩家#111', areaId: 1, level: 100 },
          data: [
            {
              gameId: '100',
              championId: '111',
              title: '新模式(五子登科)- 用时30分00秒',
              titleTime: '12-21 20:00:00 【辅】 胜',
              detail: [{ isme: 1, info: '8.80(2-3-18)' }],
            },
          ],
        }),
      };
    };

    const client = new LzyumiClient({
      user: 'demoUser',
      pass: 'demoPass',
      token: 'stale-token',
      concurrency: 2,
      spacingMs: 0,
      fetchImpl: mockFetch,
    });

    const [r1, r2] = await Promise.all([
      client.queryPlayer({ nickname: '玩家A#111', areaId: 1, allCount: 50 }),
      client.queryPlayer({ nickname: '玩家B#222', areaId: 1, allCount: 50 }),
    ]);

    assert.equal(loginCalls, 1);
    assert.equal(queryCalls, 4); // 2 expired + 2 retried
    assert.equal(r1.status, 'ok');
    assert.equal(r2.status, 'ok');
    assert.equal(r1.stats.wins, 1);
    assert.equal(r2.stats.wins, 1);
    assert.ok(seenUrls.some((u) => u.includes('nickname=%E7%8E%A9%E5%AE%B6A*~*~*111')));
  });

  it('未配置账号时返回 AUTH_NOT_CONFIGURED', async () => {
    const client = new LzyumiClient({ fetchImpl: async () => { throw new Error('should not fetch'); } });
    const res = await client.queryPlayer({ nickname: '玩家A#111' });
    assert.equal(res.status, 'error');
    assert.equal(res.errorCode, 'AUTH_NOT_CONFIGURED');
  });
});
