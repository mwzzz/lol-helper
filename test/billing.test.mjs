import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDatabase } from '../server/src/db.mjs';
import { createBillingService } from '../server/src/billingService.mjs';
import { hashPassword, signToken, verifyPassword, verifyToken } from '../server/src/auth.mjs';

describe('auth 密码与 JWT', () => {
  it('scrypt 密码哈希与校验正常', () => {
    const hash = hashPassword('MySecret123!');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('MySecret123!', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
  });

  it('HS256 JWT 签发与验签正常，篡改或错误密钥被拒绝', () => {
    const token = signToken({ sub: 42, role: 'user' }, 'secret-key', 60);
    const payload = verifyToken(token, 'secret-key');
    assert.equal(payload.sub, 42);
    assert.equal(payload.role, 'user');
    assert.equal(verifyToken(token, 'other-key'), null);
    assert.equal(verifyToken(`${token}x`, 'secret-key'), null);
  });
});

describe('billingService 注册送5次、整房原子扣费、退还与卡密', () => {
  function setup(overrides = {}) {
    let now = Date.parse('2026-12-22T00:00:00Z');
    const db = createDatabase(':memory:');
    const service = createBillingService(db, {
      newUserCredits: 5,
      maxRegPerIp24h: 2,
      roomGraceMs: 5 * 60 * 1000,
      sessionTtlMs: 10 * 60 * 1000,
      nowFn: () => now,
      ...overrides,
    });
    return {
      db,
      service,
      advanceMs: (ms) => {
        now += ms;
      },
    };
  }

  it('新用户注册赠送 5 次、防重名、防同 IP 批量注册', () => {
    const { service } = setup({ maxRegPerIp24h: 2 });
    const u1 = service.registerUser({ username: 'player1', password: 'password1', ip: '1.2.3.4' });
    assert.equal(u1.credits, 5);
    assert.equal(u1.role, 'user');

    const logs = service.getUserCreditLogs(u1.id);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].delta, 5);
    assert.equal(logs[0].reason, 'register_gift');

    assert.throws(
      () => service.registerUser({ username: 'Player1', password: 'password1', ip: '5.6.7.8' }),
      (err) => err.errorCode === 'USERNAME_EXISTS',
    );

    service.registerUser({ username: 'player2', password: 'password2', ip: '1.2.3.4' });
    assert.throws(
      () => service.registerUser({ username: 'player3', password: 'password3', ip: '1.2.3.4' }),
      (err) => err.errorCode === 'REG_RATE_LIMITED',
    );

    const logged = service.loginUser({ username: 'player1', password: 'password1' });
    assert.equal(logged.id, u1.id);
    assert.throws(
      () => service.loginUser({ username: 'player1', password: 'bad' }),
      (err) => err.errorCode === 'INVALID_CREDENTIALS',
    );
  });

  it('按整房原子扣费 1 次，5 分钟内同房间免重复扣费，余额不足返回 402', () => {
    const { service, advanceMs } = setup({ newUserCredits: 1 });
    const user = service.registerUser({ username: 'room_user', password: 'password1', ip: '1.1.1.1' });

    const s1 = service.startRoomQuery({
      userId: user.id,
      players: ['玩家A#111', '玩家B#222'],
      areaId: 1,
      allCount: 50,
    });
    assert.equal(s1.charged, true);
    assert.equal(s1.credits, 0);

    // Same room (different order) within 5 min -> free reuse!
    const s2 = service.startRoomQuery({
      userId: user.id,
      players: ['玩家B#222', '玩家A#111'],
      areaId: 1,
      allCount: 50,
    });
    assert.equal(s2.charged, false);
    assert.equal(s2.reused, true);
    assert.equal(s2.sessionId, s1.sessionId);

    // Validate player membership in session
    service.validatePlayerInSession({
      userId: user.id,
      sessionId: s1.sessionId,
      nickname: '玩家A#111',
      areaId: 1,
      allCount: 50,
    });
    assert.throws(
      () =>
        service.validatePlayerInSession({
          userId: user.id,
          sessionId: s1.sessionId,
          nickname: '陌生人#999',
          areaId: 1,
          allCount: 50,
        }),
      (err) => err.errorCode === 'PLAYER_NOT_IN_SESSION',
    );

    // After grace window, querying again requires credits -> 402
    advanceMs(6 * 60 * 1000);
    assert.throws(
      () =>
        service.startRoomQuery({
          userId: user.id,
          players: ['玩家A#111', '玩家B#222'],
          areaId: 1,
          allCount: 50,
        }),
      (err) => err.statusCode === 402 && err.errorCode === 'INSUFFICIENT_CREDITS',
    );
  });

  it('整房查询全部异常时幂等自动退还 1 次，部分成功则不退还', () => {
    const { service } = setup({ newUserCredits: 2 });
    const user = service.registerUser({ username: 'refund_user', password: 'password1', ip: '2.2.2.2' });

    // Session 1: all fail -> refund 1 credit (once only!)
    const s1 = service.startRoomQuery({
      userId: user.id,
      players: ['A#1', 'B#2'],
      areaId: 1,
      allCount: 50,
    });
    assert.equal(s1.credits, 1);
    service.recordSessionOutcome({ sessionId: s1.sessionId, isError: true });
    service.recordSessionOutcome({ sessionId: s1.sessionId, isError: true });

    const fin1 = service.finishRoomQuery({ userId: user.id, sessionId: s1.sessionId });
    assert.equal(fin1.refunded, true);
    assert.equal(fin1.credits, 2);

    // Idempotent check
    const fin1Again = service.finishRoomQuery({ userId: user.id, sessionId: s1.sessionId });
    assert.equal(fin1Again.refunded, false);
    assert.equal(fin1Again.credits, 2);

    // Session 2: 1 success + 1 fail -> NO refund
    const s2 = service.startRoomQuery({
      userId: user.id,
      players: ['C#3', 'D#4'],
      areaId: 1,
      allCount: 50,
    });
    assert.equal(s2.credits, 1);
    service.recordSessionOutcome({ sessionId: s2.sessionId, isError: false });
    service.recordSessionOutcome({ sessionId: s2.sessionId, isError: true });

    const fin2 = service.finishRoomQuery({ userId: user.id, sessionId: s2.sessionId });
    assert.equal(fin2.refunded, false);
    assert.equal(fin2.credits, 1);
  });

  it('管理员生成卡密、用户兑换、防二次兑换与作废、手动调整次数', () => {
    const { service } = setup({ newUserCredits: 5 });
    const admin = service.bootstrapAdmin({ username: 'admin', password: 'adminPassword' });
    assert.equal(admin.role, 'admin');

    const user = service.registerUser({ username: 'buyer', password: 'password1', ip: '3.3.3.3' });
    const codes = service.generateRedeemCodes({
      count: 2,
      credits: 10,
      note: '1元体验包',
      adminId: admin.id,
    });
    assert.equal(codes.length, 2);

    // Redeem first code
    const red = service.redeemCode({ userId: user.id, code: codes[0].code.toLowerCase() });
    assert.equal(red.addedCredits, 10);
    assert.equal(red.credits, 15);

    // Second redeem fails
    assert.throws(
      () => service.redeemCode({ userId: user.id, code: codes[0].code }),
      (err) => err.errorCode === 'CODE_USED',
    );

    // Disable second code -> cannot redeem
    service.disableRedeemCode(codes[1].code);
    assert.throws(
      () => service.redeemCode({ userId: user.id, code: codes[1].code }),
      (err) => err.errorCode === 'CODE_DISABLED',
    );

    // Admin adjust user credits
    const adjusted = service.adjustUserCredits({
      targetUserId: user.id,
      delta: 5,
      note: '补偿',
      adminId: admin.id,
    });
    assert.equal(adjusted.credits, 20);

    const overview = service.getAdminOverview();
    assert.equal(overview.usedCodes, 1);
    assert.equal(overview.totalCreditsRedeemed, 10);
  });

  it('bootstrapAdmin 会将已存在同名账号升级为管理员并同步为 .env 密码，且保留管理员用户名', () => {
    const { service } = setup({ newUserCredits: 5, reservedAdminUser: 'admin' });
    // Simulate a pre-registered user named admin with password 123456 (before reservation existed)
    const { service: unreserved } = setup({ newUserCredits: 5 });
    const pre = unreserved.registerUser({ username: 'admin', password: '123456', ip: '9.9.9.9' });
    assert.equal(pre.role, 'user');
    assert.equal(pre.credits, 5);

    const synced = unreserved.bootstrapAdmin({
      username: 'admin',
      password: 'EnvStrongPassword',
      initialCredits: 1000,
    });
    assert.equal(synced.role, 'admin');
    assert.equal(synced.credits, 1000);
    assert.throws(
      () => unreserved.loginUser({ username: 'admin', password: '123456' }),
      (err) => err.errorCode === 'INVALID_CREDENTIALS',
    );
    const logged = unreserved.loginUser({ username: 'admin', password: 'EnvStrongPassword' });
    assert.equal(logged.role, 'admin');

    // Reserved admin username blocks normal registration
    assert.throws(
      () => service.registerUser({ username: 'Admin', password: 'password1', ip: '1.1.1.1' }),
      (err) => err.errorCode === 'RESERVED_USERNAME',
    );
  });

  it('网站访问统计正确计算 PV、独立电脑数、独立 IP 数并做 30 秒防抖去重', () => {
    const { service, advanceMs } = setup();

    const r1 = service.recordSiteVisit({
      visitorId: 'dev-1',
      ip: '1.1.1.1',
      path: '/',
      referrer: 'https://www.baidu.com',
    });
    assert.equal(r1.recorded, true);

    // Same device within 30s -> deduped
    advanceMs(10 * 1000);
    const r2 = service.recordSiteVisit({ visitorId: 'dev-1', ip: '1.1.1.1', path: '/' });
    assert.equal(r2.recorded, false);
    assert.equal(r2.deduped, true);

    // Same device after 30s -> new PV, same unique device & IP
    advanceMs(35 * 1000);
    const r3 = service.recordSiteVisit({ visitorId: 'dev-1', ip: '1.1.1.1', path: '/' });
    assert.equal(r3.recorded, true);

    // Different device, same IP (e.g. two PCs in same internet cafe)
    const r4 = service.recordSiteVisit({ visitorId: 'dev-2', ip: '1.1.1.1', path: '/' });
    assert.equal(r4.recorded, true);

    // Different device, different IP
    const r5 = service.recordSiteVisit({ visitorId: 'dev-3', ip: '2.2.2.2', path: '/' });
    assert.equal(r5.recorded, true);

    const stats = service.getAdminVisitStats();
    assert.equal(stats.summary.totalPv, 4);
    assert.equal(stats.summary.totalUniqueDevices, 3);
    assert.equal(stats.summary.totalUniqueIps, 2);
    assert.equal(stats.daily7d.length, 7);
    assert.equal(stats.recentVisits.length, 4);

    const overview = service.getAdminOverview();
    assert.equal(overview.totalPv, 4);
    assert.equal(overview.totalUniqueDevices, 3);
    assert.equal(overview.totalUniqueIps, 2);
  });

  it('专属链接邀请注册立送 10 次，同IP/同设备/重复IP均防刷拦截', () => {
    const { service } = setup({
      newUserCredits: 10,
      referralRewardCredits: 10,
      referralDailyCap: 0,
      maxRegPerIp24h: 10,
    });

    const inviter = service.registerUser({
      username: 'inviter',
      password: 'password1',
      ip: '10.0.0.1',
      visitorId: 'dev-inviter',
    });
    assert.equal(inviter.credits, 10);
    assert.match(inviter.inviteCode, /^[A-Z0-9]{6}$/);

    // 1. Valid referral (different IP & device) -> rewarded +10!
    const f1 = service.registerUser({
      username: 'friend1',
      password: 'password1',
      ip: '20.0.0.1',
      visitorId: 'dev-f1',
      refCode: inviter.inviteCode.toLowerCase(),
    });
    assert.equal(f1.credits, 10);

    // 2. Same device as inviter -> rejected (inviter gets +0, friend2 still gets 10)
    const f2 = service.registerUser({
      username: 'friend2',
      password: 'password1',
      ip: '20.0.0.2',
      visitorId: 'dev-inviter',
      refCode: inviter.inviteCode,
    });
    assert.equal(f2.credits, 10);

    // 3. Same IP as inviter -> rejected
    const f3 = service.registerUser({
      username: 'friend3',
      password: 'password1',
      ip: '10.0.0.1',
      visitorId: 'dev-f3',
      refCode: inviter.inviteCode,
    });
    assert.equal(f3.credits, 10);

    // 4. Duplicate IP already rewarded -> rejected
    const f4 = service.registerUser({
      username: 'friend4',
      password: 'password1',
      ip: '20.0.0.1',
      visitorId: 'dev-f4',
      refCode: inviter.inviteCode,
    });
    assert.equal(f4.credits, 10);

    // 5. Duplicate device already rewarded -> rejected
    const f5 = service.registerUser({
      username: 'friend5',
      password: 'password1',
      ip: '20.0.0.5',
      visitorId: 'dev-f1',
      refCode: inviter.inviteCode,
    });
    assert.equal(f5.credits, 10);

    // 6. Another distinct friend -> rewarded +10 (no daily cap!)
    service.registerUser({
      username: 'friend6',
      password: 'password1',
      ip: '20.0.0.6',
      visitorId: 'dev-f6',
      refCode: inviter.inviteCode,
    });

    const myRef = service.getUserReferralInfo(inviter.id);
    assert.equal(myRef.stats.totalInvited, 6);
    assert.equal(myRef.stats.rewardedCount, 2);
    assert.equal(myRef.stats.rejectedCount, 4);
    assert.equal(myRef.stats.totalRewardCredits, 20);

    const inviterAfter = service.loginUser({ username: 'inviter', password: 'password1' });
    assert.equal(inviterAfter.credits, 30);

    const adminStats = service.getAdminReferralStats();
    assert.equal(adminStats.summary.rewardedCount, 2);
    assert.equal(adminStats.summary.rejectedCount, 4);
    assert.equal(adminStats.leaderboard.length, 1);
    assert.equal(adminStats.leaderboard[0].username, 'inviter');
    assert.equal(adminStats.recentReferrals.length, 6);
  });

  it('配置 referralDailyCap 时正确限制每日返利人数', () => {
    const { service } = setup({
      newUserCredits: 10,
      referralRewardCredits: 10,
      referralDailyCap: 1,
      maxRegPerIp24h: 10,
    });
    const inviter = service.registerUser({
      username: 'cap_inviter',
      password: 'password1',
      ip: '10.1.1.1',
      visitorId: 'dev-cap-inv',
    });
    service.registerUser({
      username: 'cap_f1',
      password: 'password1',
      ip: '30.0.0.1',
      visitorId: 'dev-cap-1',
      refCode: inviter.inviteCode,
    });
    service.registerUser({
      username: 'cap_f2',
      password: 'password1',
      ip: '30.0.0.2',
      visitorId: 'dev-cap-2',
      refCode: inviter.inviteCode,
    });
    const info = service.getUserReferralInfo(inviter.id);
    assert.equal(info.stats.rewardedCount, 1);
    assert.equal(info.stats.rejectedCount, 1);
    assert.match(info.records[0].rejectReason, /上限/);
  });
});
