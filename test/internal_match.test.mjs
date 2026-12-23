import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMatchDetail, parseMatchListForSettle } from '../shared/parser.mjs';
import { LzyumiClient } from '../server/src/lzyumiClient.mjs';

describe('parseMatchListForSettle - 结算选局列表解析', () => {
  it('保留新模式与全部模式，并准确标记 isCustom / isRemake / supportsDetail / result', () => {
    const raw = [
      {
        gameId: '987654321',
        title: '新模式(满载SUV)- 用时32分34秒<br>3.23(0-11-13)',
        titleTime: '12-23 19:00:45 【辅】 败',
        wasSurrenderStr: '破晶',
        championId: 201,
        isWin: 2,
      },
      {
        gameId: '987654322',
        title: '新模式(五子登科)- 用时27分51秒<br>9.50(8-2-10)',
        titleTime: '12-23 05:03:58 【中】 胜',
        wasSurrenderStr: '破晶',
        championId: 64,
        isWin: 1,
      },
      {
        gameId: '987654323',
        title: '新模式(五子登科)- 用时3分10秒<br>0.00(0-0-0)',
        titleTime: '12-23 04:00:00 重开局',
        wasSurrenderStr: '重开局',
        championId: 103,
        isWin: 1,
      },
      {
        gameId: '0123456789111',
        title: '单双排- 用时25分10秒<br>kda:1.5 (3-2-0)',
        titleTime: '12-22 20:00:00 【上】 胜',
        wasSurrenderStr: '破晶',
        championId: 86,
        isWin: 1,
      },
    ];

    const list = parseMatchListForSettle(raw);
    assert.equal(list.length, 4);

    assert.equal(list[0].isCustom, true);
    assert.equal(list[0].isRemake, false);
    assert.equal(list[0].result, 'loss');
    assert.equal(list[0].modeLabel, '满载SUV');
    assert.equal(list[0].timeText, '12-23 19:00:45');
    assert.equal(list[0].durationText, '32分34秒');
    assert.equal(list[0].roleLabel, '辅助');
    assert.equal(list[0].supportsDetail, true);

    assert.equal(list[1].isCustom, true);
    assert.equal(list[1].result, 'win');
    assert.equal(list[1].modeLabel, '五子登科');

    assert.equal(list[2].isCustom, true);
    assert.equal(list[2].isRemake, true);

    assert.equal(list[3].isCustom, false);
    assert.equal(list[3].result, 'win');
    assert.equal(list[3].supportsDetail, false);
  });
});

describe('parseMatchDetail - 10 人结算详情解析', () => {
  it('按 Win/LeaverWin 与 Fail/LeaverFail 分组，优先使用 nickNameStr', () => {
    const respData = {
      gameMode: 'CLASSIC',
      teamDetails: [
        { win: 'Fail', totalKills: 26, totalDeaths: 47, totalAssists: 33, totalGoldEarned: 63350, isSurrender: 0 },
        { win: 'Win', totalKills: 47, totalDeaths: 26, totalAssists: 84, totalGoldEarned: 72520, isSurrender: 0 },
      ],
      wgBattleDetailInfo: {
        0: { win: 'Fail', nickNameStr: '做我女友鸭#46403', nickName: '做我女友鸭', detailChampionId: 201, scoreInfo: '0/11/13', scoreInfoNum: 3.3, openIdNow: 'oid1', translateAreaId: 1 },
        1: { win: 'LeaverFail', nickNameStr: '赔xiaolezz3#17591', detailChampionId: 55, scoreInfo: '5/7/5', scoreInfoNum: 6.9, openIdNow: 'oid2', translateAreaId: 1 },
        2: { win: 'Win', nickNameStr: '猎人与野猪#76751', detailChampionId: 51, scoreInfo: '12/6/15', scoreInfoNum: 12, openIdNow: 'oid3', translateAreaId: 1, wasMvp: '1' },
        3: { win: 'LeaverWin', nickNameStr: '吃了自己袋盐#29678', detailChampionId: 64, scoreInfo: '7/7/11', scoreInfoNum: 7.5, openIdNow: 'oid4', translateAreaId: 1 },
      },
    };

    const parsed = parseMatchDetail(respData, 1);
    assert.equal(parsed.gameMode, 'CLASSIC');
    assert.equal(parsed.winners.length, 2);
    assert.equal(parsed.losers.length, 2);
    assert.equal(parsed.winners[0].name, '猎人与野猪#76751');
    assert.equal(parsed.winners[0].isMvp, true);
    assert.equal(parsed.winners[1].isLeaver, true);
    assert.equal(parsed.losers[0].name, '做我女友鸭#46403');
    assert.equal(parsed.losers[1].isLeaver, true);
    assert.equal(parsed.teamSummary.win.kills, 47);
    assert.equal(parsed.teamSummary.loss.kills, 26);
  });
});

describe('LzyumiClient internal match methods', () => {
  it('queryPlayerMatchesRaw 与 queryMatchDetail 正确编码 + 号、走独立缓存且遇到 code=6 单飞重登', async () => {
    const calledUrls = [];
    let relogins = 0;
    let firstDetail = true;

    const fakeFetch = async (url) => {
      calledUrls.push(url);
      if (url.includes('/login')) {
        relogins += 1;
        return {
          ok: true,
          json: async () => ({ code: 1, data: { token: `tok-${relogins}`, endTime: '2027-01-01' } }),
        };
      }
      if (url.includes('/findOrderDetailInfoAll')) {
        if (firstDetail) {
          firstDetail = false;
          return { ok: true, json: async () => ({ code: 6 }) };
        }
        return {
          ok: true,
          json: async () => ({
            code: 1,
            data: {
              gameMode: 'CLASSIC',
              teamDetails: [],
              wgBattleDetailInfo: [
                { win: 'Win', nickNameStr: '甲#11111', detailChampionId: 1, openIdNow: 'a+b' },
                { win: 'Fail', nickNameStr: '乙#22222', detailChampionId: 2, openIdNow: 'c+d' },
              ],
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          code: 1,
          battleInfo: { openId: 'abc+def/1', areaId: 1, nameInfoNew: '甲#11111', level: 100 },
          data: [
            {
              gameId: 'gid+999',
              title: '新模式(五子登科)- 用时20分00秒<br>8.0(5-1-6)',
              titleTime: '12-23 19:00:00 【中】 胜',
              championId: 1,
              isWin: 1,
            },
          ],
        }),
      };
    };

    const client = new LzyumiClient({
      user: 'u',
      pass: 'p',
      token: 'tok-init',
      fetchImpl: fakeFetch,
      spacingMs: 0,
      retryBackoffMs: 0,
    });

    const listRes = await client.queryPlayerMatchesRaw({ nickname: '甲#11111', areaId: 1, allCount: 10 });
    assert.equal(listRes.status, 'ok');
    assert.equal(listRes.openId, 'abc+def/1');
    assert.equal(listRes.matches.length, 1);

    const detailRes = await client.queryMatchDetail({ openId: 'abc+def/1', gameId: 'gid+999', areaId: 1 });
    assert.equal(detailRes.status, 'ok');
    assert.equal(relogins, 1);
    assert.equal(detailRes.winners[0].name, '甲#11111');
    assert.equal(detailRes.losers[0].name, '乙#22222');

    const detailCall = calledUrls.find((u) => u.includes('/findOrderDetailInfoAll'));
    assert.ok(detailCall.includes('openId=abc%2Bdef%2F1'));
    assert.ok(detailCall.includes('gameId=gid%2B999'));
  });
});
