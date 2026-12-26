import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractPlayersFromPhaseData,
  parseLockfileContent,
  parseProcessCommandLine,
  parseUxLogContent,
  shouldAcceptReadyCheck,
} from '../lcu-bridge/src/lcu.mjs';

describe('lcu-bridge 解析与多阶段提取', () => {
  it('parseLockfileContent 正确解析标准 lockfile', () => {
    const creds = parseLockfileContent('LeagueClient:12345:54321:secret-token-abc:https');
    assert.deepEqual(creds, {
      name: 'LeagueClient',
      pid: 12345,
      port: 54321,
      password: 'secret-token-abc',
      protocol: 'https',
      source: 'lockfile',
    });
    assert.equal(parseLockfileContent('invalid'), null);
  });

  it('parseProcessCommandLine 正确提取端口与令牌', () => {
    const cmd =
      '"D:\\WeGameApps\\英雄联盟\\LeagueClient\\LeagueClientUx.exe" --app-port=61234 --remoting-auth-token=My_Token-99 --region=TENCENT';
    const creds = parseProcessCommandLine(cmd);
    assert.equal(creds.port, 61234);
    assert.equal(creds.password, 'My_Token-99');
    assert.equal(creds.source, 'process');
    assert.equal(parseProcessCommandLine('--region=TENCENT'), null);
  });

  it('parseUxLogContent 支持从 riot URL 和命令行参数提取端口与令牌', () => {
    const urlLog = '000001.234| OKAY| Connected to https://riot:Abc_123-xyz@127.0.0.1:7817 successfully';
    const c1 = parseUxLogContent(urlLog);
    assert.equal(c1.port, 7817);
    assert.equal(c1.password, 'Abc_123-xyz');
    assert.equal(c1.source, 'ux-log');

    const argLog = 'Args: --app-port=54321 --remoting-auth-token=Tok_999 --region=TENCENT';
    const c2 = parseUxLogContent(argLog);
    assert.equal(c2.port, 54321);
    assert.equal(c2.password, 'Tok_999');
    assert.equal(c2.source, 'ux-log');

    assert.equal(parseUxLogContent('nothing relevant here'), null);
  });

  it('自定义房间提取蓝红双方 10 人并正确识别 botDifficulty=NONE 为真人', () => {
    const lobby = {
      gameConfig: {
        isCustom: true,
        customTeam100: [
          { puuid: 'b1', gameName: '蓝1', tagLine: '101', isBot: false, botDifficulty: 'NONE' },
          { puuid: 'b2', gameName: '蓝2', tagLine: '102', isBot: false, botDifficulty: 'NONE' },
          { puuid: '', gameName: '电脑1', isBot: false, botDifficulty: 'EASY' },
        ],
        customTeam200: [
          { puuid: 'r1', gameName: '红1', tagLine: '201', isBot: false, botDifficulty: 'NONE' },
          { puuid: 'r2', gameName: '红2', tagLine: '202', isBot: true, botDifficulty: 'NONE' },
        ],
      },
    };
    const res = extractPlayersFromPhaseData({ phase: 'Lobby', lobby });
    assert.equal(res.phaseLabel, '自定义房间');
    assert.equal(res.blueTeam.length, 3);
    assert.equal(res.blueTeam[0].isBot, false);
    assert.equal(res.blueTeam[2].isBot, true);
    assert.equal(res.redTeam.length, 2);
    assert.equal(res.redTeam[0].isBot, false);
    assert.equal(res.redTeam[1].isBot, true);
    assert.equal(res.blueTeam[0].nickname, '蓝1#101');
    assert.equal(res.redTeam[0].nickname, '红1#201');
  });

  it('普通组队房间提取 members', () => {
    const lobby = {
      gameConfig: { isCustom: false },
      members: [{ puuid: 'm1', gameName: '队长', tagLine: '888' }],
    };
    const res = extractPlayersFromPhaseData({ phase: 'Lobby', lobby });
    assert.equal(res.blueTeam.length, 1);
    assert.equal(res.redTeam.length, 0);
    assert.equal(res.blueTeam[0].nickname, '队长#888');
  });

  it('选人阶段过滤隐藏的敌方空槽位并给出提示', () => {
    const champSelect = {
      myTeam: [
        { puuid: 'p1', summonerId: 1, gameName: '队友1', tagLine: '111' },
        { puuid: 'p2', summonerId: 2, gameName: '队友2', tagLine: '222' },
      ],
      theirTeam: [
        { puuid: '', summonerId: 0 },
        { puuid: '00000000-0000-0000-0000-000000000000', summonerId: 0 },
      ],
    };
    const res = extractPlayersFromPhaseData({ phase: 'ChampSelect', champSelect });
    assert.equal(res.phaseLabel, '选人阶段');
    assert.equal(res.blueTeam.length, 2);
    assert.equal(res.redTeam.length, 0);
    assert.ok(res.note.includes('己方'));
  });

  it('对局/加载阶段提取 teamOne 与 teamTwo', () => {
    const gameflowSession = {
      gameData: {
        teamOne: [{ puuid: 't1', riotId: '蓝上#111' }],
        teamTwo: [{ puuid: 't2', riotId: '红上#222' }],
      },
    };
    const res = extractPlayersFromPhaseData({ phase: 'InProgress', gameflowSession });
    assert.equal(res.phaseLabel, '游戏加载/对局中');
    assert.equal(res.blueTeam[0].nickname, '蓝上#111');
    assert.equal(res.redTeam[0].nickname, '红上#222');
  });

  it('shouldAcceptReadyCheck 仅在 ReadyCheck 且未响应时触发接受', () => {
    assert.equal(shouldAcceptReadyCheck('ReadyCheck', { playerResponse: 'None' }), true);
    assert.equal(shouldAcceptReadyCheck('"ReadyCheck"', null), true);
    assert.equal(shouldAcceptReadyCheck('ReadyCheck', { playerResponse: 'Accepted' }), false);
    assert.equal(shouldAcceptReadyCheck('ReadyCheck', { playerResponse: 'Declined' }), false);
    assert.equal(shouldAcceptReadyCheck('Lobby', { playerResponse: 'None' }), false);
    assert.equal(shouldAcceptReadyCheck('InProgress', null), false);
  });
});
