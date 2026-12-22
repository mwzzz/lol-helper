import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getTierRankScore,
  parsePlayerMatches,
  parseSoloRankHistory,
} from '../shared/parser.mjs';

describe('parsePlayerMatches - 新模式筛选与统计', () => {
  it('按五子登科=胜、满载SUV=负判定，排除重开局和其他模式', () => {
    const sample = [
      // Remake win - must be excluded
      {
        gameId: '1',
        championId: '56',
        isWin: 1,
        title: '新模式(五子登科)- 用时1分10秒(重开局)',
        titleTime: '12-21 21:34:14 【中】 胜',
        wasSurrenderStr: '投票',
        detail: [{ isme: 1, info: '<span>7.99(0-0-1)</span>' }],
      },
      // Valid win
      {
        gameId: '2',
        championId: '111',
        isWin: 1,
        title: '新模式(五子登科)- 用时36分38秒',
        titleTime: '12-21 20:46:18 【辅】 胜',
        wasSurrenderStr: '破晶',
        detail: [{ isme: 1, info: '3.95(1-8-16)' }],
      },
      // Valid loss
      {
        gameId: '3',
        championId: '412',
        isWin: 2,
        title: '新模式(满载SUV)- 用时27分43秒',
        titleTime: '12-21 20:05:36 【辅】 败',
        wasSurrenderStr: '投票',
        detail: [
          { isme: 0, info: '9.00(5-2-5)' },
          { isme: 1, info: '<b>3.97(1-8-4)</b>' },
        ],
      },
      // Valid win (same champ 111 for top champion sorting)
      {
        gameId: '4',
        championId: '111',
        isWin: 1,
        title: '新模式(五子登科)- 用时29分2秒',
        titleTime: '12-21 18:31:54 【野】 胜',
        wasSurrenderStr: '投票',
        detail: [{ isme: 1, info: '10.44(4-5-16)' }],
      },
      // Remake loss - must be excluded
      {
        gameId: '5',
        championId: '3',
        isWin: 2,
        title: '新模式(满载SUV)- 用时2分9秒(重开局)',
        titleTime: '12-21 17:37:01 【中】 败',
        wasSurrenderStr: '投票',
        detail: [{ isme: 1, info: '11.77(4-1-0)' }],
      },
      // Other modes - must be excluded
      {
        gameId: '6',
        championId: '1',
        isWin: 1,
        title: '单双排- 用时30分00秒',
        titleTime: '12-21 15:00:00 【中】 胜',
        detail: [{ isme: 1, info: '8.50(5-3-7)' }],
      },
      {
        gameId: '7',
        championId: '2',
        isWin: 2,
        title: '大乱斗- 用时18分10秒',
        titleTime: '12-21 14:00:00 败',
        detail: [{ isme: 1, info: '6.00(2-5-10)' }],
      },
      {
        gameId: '8',
        championId: '3',
        isWin: 1,
        title: '匹配- 用时25分00秒',
        titleTime: '12-21 13:00:00 胜',
        detail: [{ isme: 1, info: '7.00(3-2-6)' }],
      },
      // Ambiguous 新模式 without 五子登科 or 满载SUV - must be skipped instead of guessing from isWin
      {
        gameId: '9',
        championId: '4',
        isWin: 1,
        title: '新模式- 用时20分00秒',
        titleTime: '12-21 12:00:00 胜',
        detail: [{ isme: 1, info: '5.00(1-1-1)' }],
      },
    ];

    const stats = parsePlayerMatches(sample);

    assert.equal(stats.fetchedCount, 9);
    assert.equal(stats.validCount, 3);
    assert.equal(stats.wins, 2);
    assert.equal(stats.losses, 1);
    assert.equal(stats.winRate, 66.7);
    assert.equal(stats.excludedRemakeCount, 2);
    assert.equal(stats.excludedOtherModeCount, 3);
    assert.equal(stats.excludedUnknownCount, 1);

    assert.deepEqual(stats.recentForm, ['W', 'L', 'W']);
    assert.deepEqual(stats.streak, { type: 'win', count: 1 });

    // Avg score: (3.95 + 3.97 + 10.44) / 3 = 6.12
    assert.equal(stats.avgScore, 6.12);
    // KDA: K=6, D=21, A=36 -> (6+36)/21 = 2.0
    assert.equal(stats.avgKills, 2);
    assert.equal(stats.avgDeaths, 7);
    assert.equal(stats.avgAssists, 12);
    assert.equal(stats.kdaRatio, 2);

    // Top champions: 111 has 2 games (100%), 412 has 1 game (0%)
    assert.equal(stats.topChampions.length, 2);
    assert.equal(stats.topChampions[0].championId, '111');
    assert.equal(stats.topChampions[0].games, 2);
    assert.equal(stats.topChampions[0].winRate, 100);
    assert.equal(stats.topChampions[1].championId, '412');
    assert.equal(stats.topChampions[1].games, 1);
    assert.equal(stats.topChampions[1].winRate, 0);

    // Field extraction check on first valid match
    assert.equal(stats.matches[0].role, '辅');
    assert.equal(stats.matches[0].endType, '破晶');
    assert.equal(stats.matches[0].durationText, '36分38秒');
    assert.equal(stats.matches[0].modeLabel, '五子登科');
  });

  it('无有效新模式对局时返回空统计且不报错', () => {
    const stats = parsePlayerMatches([
      {
        gameId: '1',
        title: '灵活排位',
        titleTime: '12-21 10:00:00',
        detail: [],
      },
      {
        gameId: '2',
        title: '新模式(五子登科)- 用时1分0秒(重开局)',
        titleTime: '12-21 09:00:00',
        detail: [],
      },
    ]);
    assert.equal(stats.validCount, 0);
    assert.equal(stats.winRate, null);
    assert.equal(stats.avgScore, null);
    assert.equal(stats.kdaRatio, null);
    assert.equal(stats.excludedRemakeCount, 1);
    assert.equal(stats.excludedOtherModeCount, 1);
    assert.deepEqual(stats.streak, { type: null, count: 0 });
    assert.deepEqual(stats.matches, []);
  });

  it('正确计算连胜与连败', () => {
    const matches = [
      { gameId: '1', championId: '1', title: '新模式(满载SUV)- 用时20分', titleTime: '12-21', detail: [] },
      { gameId: '2', championId: '1', title: '新模式(满载SUV)- 用时21分', titleTime: '12-21', detail: [] },
      { gameId: '3', championId: '1', title: '新模式(满载SUV)- 用时22分', titleTime: '12-21', detail: [] },
      { gameId: '4', championId: '1', title: '新模式(五子登科)- 用时23分', titleTime: '12-21', detail: [] },
    ];
    const stats = parsePlayerMatches(matches);
    assert.deepEqual(stats.streak, { type: 'loss', count: 3 });
  });

  it('从 title 的 <br> 后正确提取评分与 KDA，并统计玩得最多的 3 个位置', () => {
    const matches = [
      {
        gameId: '1',
        championId: '14',
        isWin: 2,
        title: '新模式(满载SUV)- 用时29分55秒<br>4.56(5-15-9)',
        titleTime: '12-21 23:21:03【辅】   败',
      },
      {
        gameId: '2',
        championId: '14',
        isWin: 1,
        title: '新模式(五子登科)- 用时24分59秒<br>9.95(3-3-11)',
        titleTime: '12-21 03:37:57【辅】   胜',
      },
      {
        gameId: '3',
        championId: '3',
        isWin: 1,
        title: '新模式(五子登科)- 用时28分36秒<br>10.00(10-2-8)',
        titleTime: '12-20 05:10:52【中】   胜',
      },
      {
        gameId: '4',
        championId: '3',
        isWin: 1,
        title: '新模式(五子登科)- 用时22分00秒<br>8.50(6-4-6)',
        titleTime: '12-19 05:10:52【上】   胜',
      },
      {
        gameId: '5',
        championId: '3',
        isWin: 2,
        title: '新模式(满载SUV)- 用时22分00秒<br>6.00(2-6-4)',
        titleTime: '12-18 05:10:52【野】   败',
      },
      // Should be ignored because custom matches exist
      {
        gameId: '6',
        championId: '950',
        isWin: 1,
        title: '单双-用时25分00秒<br>kda:4.00 (8-2-0)',
        titleTime: '12-17 05:10:52【野】   胜',
      },
    ];
    const stats = parsePlayerMatches(matches);
    assert.equal(stats.modeType, 'custom');
    assert.equal(stats.isFallbackSolo, false);
    assert.equal(stats.validCount, 5);
    assert.equal(stats.avgScore, 7.8);
    assert.equal(stats.kdaRatio, roundExpected((26 + 38) / 30));
    assert.equal(stats.topRoles.length, 3);
    assert.equal(stats.topRoles[0].label, '辅助');
    assert.equal(stats.topRoles[0].games, 2);
    assert.equal(stats.topRoles[0].winRate, 50);
    assert.equal(stats.topRoles[1].label, '中单');
    assert.equal(stats.topRoles[1].games, 1);
    assert.equal(stats.topRoles[1].winRate, 100);
  });

  it('无有效自定义对局时自动回退统计单双排，排除重开局与海斗/灵活', () => {
    const matches = [
      {
        gameId: '1',
        championId: '246',
        isWin: 1,
        title: '海斗-用时14分32秒 <spsmark></spsmark><br>kda:2.39 (10-13-21)',
        titleTime: '12-21 22:52:29   胜',
      },
      {
        gameId: '2',
        championId: '950',
        isWin: 2,
        title: '单双-用时23分21秒 <spsmark></spsmark><br>kda:1.29 (3-7-6)',
        titleTime: '12-21 22:18:32【野】   败',
      },
      {
        gameId: '3',
        championId: '799',
        isWin: 1,
        title: '单双-用时22分54秒 <spsmark> 一血</spsmark><br>kda:2.86 (12-7-8)',
        titleTime: '12-21 08:12:37【上】   胜',
      },
      {
        gameId: '4',
        championId: '950',
        isWin: 1,
        title: '单双(独闯天涯)- 用时28分36秒<br>14.88(18-1-13)',
        titleTime: '12-21 07:28:58【野】   胜',
      },
      // Solo remake - must be excluded
      {
        gameId: '5',
        championId: '234',
        isWin: 2,
        title: '单双-用时1分15秒 (重开局)<br>kda:0.00 (0-0-0)',
        titleTime: '12-21 06:25:42【野】   败',
      },
      // Flex - must be excluded
      {
        gameId: '6',
        championId: '10',
        isWin: 1,
        title: '灵活-用时25分00秒<br>kda:5.00 (5-1-5)',
        titleTime: '12-21 05:00:00【中】   胜',
      },
    ];

    const stats = parsePlayerMatches(matches);
    assert.equal(stats.modeType, 'solo');
    assert.equal(stats.isFallbackSolo, true);
    assert.equal(stats.validCount, 3);
    assert.equal(stats.wins, 2);
    assert.equal(stats.losses, 1);
    assert.equal(stats.winRate, 66.7);
    assert.equal(stats.excludedRemakeCount, 1);
    assert.equal(stats.excludedOtherModeCount, 2);
    // Only match #4 has a WeGame score (14.88); matches #2 and #3 use kda: so score must stay null
    assert.equal(stats.avgScore, 14.88);
    // K = 3+12+18 = 33, D = 7+7+1 = 15, A = 6+8+13 = 27 -> (33+27)/15 = 4.0
    assert.equal(stats.kdaRatio, 4);
    assert.equal(stats.topRoles[0].label, '打野');
    assert.equal(stats.topRoles[0].games, 2);
    assert.equal(stats.topRoles[1].label, '上单');
    assert.equal(stats.topRoles[1].games, 1);
  });
});

function roundExpected(v) {
  return Math.round(v * 100) / 100;
}

describe('parseSoloRankHistory - 单双排历史段位', () => {
  it('getTierRankScore 按大段位、小段位和胜点正确排序', () => {
    assert.ok(getTierRankScore('王者', 100) > getTierRankScore('宗师', 500));
    assert.ok(getTierRankScore('大师', 50) > getTierRankScore('钻石Ⅰ', 99));
    assert.ok(getTierRankScore('翡翠Ⅳ', 0) > getTierRankScore('铂金Ⅰ', 99));
    assert.ok(getTierRankScore('黄金Ⅱ', 10) > getTierRankScore('黄金Ⅲ', 99));
    assert.ok(getTierRankScore('黄金Ⅱ', 50) > getTierRankScore('黄金Ⅱ', 10));
    assert.equal(getTierRankScore('-', 0), 0);
  });

  it('只提取单双排历史并准确找出历史最高段位（忽略灵活排位）', () => {
    const battleInfo = {
      seasonInfoMap: {
        nowSeason: {
          tierId: 3,
          tier: '黄金Ⅱ',
          winPoint: 10,
          wins: 9,
          losses: 6,
          total: 15,
          rate: '60.0%',
        },
      },
      mapOneInfoList: [
        { type: '经典对局', wins: 20, losses: 12, total: 32, rate: 62.5 },
        { type: '大乱斗', wins: 1, losses: 2, total: 3, rate: 33.4 },
        { type: 'S16第三赛段单双排', tier: '黄金Ⅱ', winPoint: 10, wins: 9, losses: 6, total: 15, rate: 60 },
        { type: 'S16第三赛段灵活排位', tier: '大师', winPoint: 200, wins: 50, losses: 20, total: 70, rate: 71.4 },
        { type: 'S16第二赛段单双排', tier: '白银Ⅰ', winPoint: 73, wins: 5, losses: 4, total: 9, rate: 55.6 },
        { type: 'S15第三赛段单双排', tier: '-', winPoint: 0, wins: 0, losses: 0, total: 0, rate: 0 },
        { type: 'S5排位赛', tier: '钻石Ⅳ', winPoint: 30, wins: 100, losses: 80, total: 180, rate: 55.6 },
      ],
    };

    const res = parseSoloRankHistory(battleInfo);
    assert.equal(res.history.length, 3);
    assert.equal(res.highest.season, 'S5');
    assert.equal(res.highest.tier, '钻石Ⅳ');
    assert.equal(res.highest.tierKey, 'diamond');
    assert.equal(res.current.tier, '黄金Ⅱ');
    assert.equal(res.current.tierKey, 'gold');
  });

  it('无历史列表时回退到当前赛季单双排段位', () => {
    const res = parseSoloRankHistory({
      seasonInfoMap: {
        nowSeason: {
          tierId: 4,
          tier: '铂金Ⅳ',
          winPoint: 25,
          wins: 10,
          losses: 5,
          total: 15,
          rate: '66.7%',
        },
      },
      mapOneInfoList: [],
    });
    assert.equal(res.history.length, 0);
    assert.equal(res.highest.tier, '铂金Ⅳ');
    assert.equal(res.current.tier, '铂金Ⅳ');
  });
});
