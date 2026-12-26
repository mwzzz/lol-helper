import crypto from 'node:crypto';
import { runInTransaction } from './db.mjs';
import { hashPassword, verifyPassword } from './auth.mjs';

const USERNAME_RE = /^[a-zA-Z0-9_\u4e00-\u9fa5]{3,24}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function createHttpError(statusCode, errorCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.errorCode = errorCode;
  return err;
}

function generateSingleCode() {
  const seg = () => {
    const bytes = crypto.randomBytes(4);
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    return out;
  };
  return `LOL-${seg()}-${seg()}-${seg()}`;
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    credits: row.credits,
    status: row.status,
    inviteCode: row.invite_code || '',
    createdAt: row.created_at,
  };
}

export function createBillingService(db, options = {}) {
  const newUserCredits = Math.max(0, Number(options.newUserCredits ?? 10));
  const referralRewardCredits = Math.max(0, Number(options.referralRewardCredits ?? 10));
  const referralDailyCap = Math.max(0, Number(options.referralDailyCap ?? 0));
  const maxRegPerIp24h = Number(options.maxRegPerIp24h ?? 3);
  const roomGraceMs = Number(options.roomGraceMs ?? 5 * 60 * 1000);
  const sessionTtlMs = Number(options.sessionTtlMs ?? 10 * 60 * 1000);
  const reservedAdminUser = String(options.reservedAdminUser || '').trim().toLowerCase();
  const nowFn = options.nowFn || (() => Date.now());

  const nowIso = (ms = nowFn()) => new Date(ms).toISOString();

  function generateUniqueInviteCode() {
    const checkStmt = db.prepare('SELECT 1 FROM users WHERE invite_code = ?');
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const bytes = crypto.randomBytes(6);
      let candidate = '';
      for (let i = 0; i < 6; i += 1) {
        candidate += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
      }
      if (!checkStmt.get(candidate)) return candidate;
    }
    throw createHttpError(500, 'INVITE_CODE_GEN_FAILED', '生成邀请码失败，请重试');
  }

  function ensureUserInviteCode(userId) {
    const row = db.prepare('SELECT invite_code FROM users WHERE id = ?').get(userId);
    if (row?.invite_code) return row.invite_code;
    const code = generateUniqueInviteCode();
    db.prepare('UPDATE users SET invite_code = ? WHERE id = ?').run(code, userId);
    return code;
  }

  function backfillVisitorIdIfEmpty(userId, visitorId) {
    const clean = String(visitorId || '').trim().slice(0, 64);
    if (!clean) return;
    db.prepare(
      "UPDATE users SET register_visitor_id = ? WHERE id = ? AND (register_visitor_id IS NULL OR register_visitor_id = '')",
    ).run(clean, userId);
  }

  function insertLog(userId, delta, balanceAfter, reason, refId = null, note = '') {
    db.prepare(
      `INSERT INTO credit_logs (user_id, delta, balance_after, reason, ref_id, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(userId, delta, balanceAfter, reason, refId, note, nowIso());
  }

  function bootstrapAdmin({ username, password, initialCredits = 1000 }) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '').trim();
    if (!cleanUser || !cleanPass) return null;

    const lower = cleanUser.toLowerCase();
    const existing = db.prepare('SELECT * FROM users WHERE username_lower = ?').get(lower);
    if (existing) {
      return runInTransaction(db, () => {
        const pwHash = hashPassword(cleanPass);
        const wasAdmin = existing.role === 'admin';
        const nextCredits =
          !wasAdmin && existing.credits < initialCredits ? initialCredits : existing.credits;
        db.prepare(
          "UPDATE users SET role = 'admin', password_hash = ?, credits = ?, status = 'active' WHERE id = ?",
        ).run(pwHash, nextCredits, existing.id);
        if (nextCredits !== existing.credits) {
          insertLog(
            existing.id,
            nextCredits - existing.credits,
            nextCredits,
            'admin_init',
            null,
            '管理员账号同步初始化',
          );
        }
        return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id));
      });
    }

    return runInTransaction(db, () => {
      const pwHash = hashPassword(cleanPass);
      const inviteCode = generateUniqueInviteCode();
      const info = db
        .prepare(
          `INSERT INTO users (username, username_lower, password_hash, role, credits, status, register_ip, invite_code, created_at)
           VALUES (?, ?, ?, 'admin', ?, 'active', 'system', ?, ?)`,
        )
        .run(cleanUser, lower, pwHash, initialCredits, inviteCode, nowIso());
      const userId = Number(info.lastInsertRowid);
      insertLog(userId, initialCredits, initialCredits, 'admin_init', null, '管理员账号初始化');
      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
    });
  }

  function registerUser({ username, password, ip = '', visitorId = '', refCode = '' }) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    if (!USERNAME_RE.test(cleanUser)) {
      throw createHttpError(
        400,
        'INVALID_USERNAME',
        '用户名需为 3~24 位字母、数字、下划线或中文',
      );
    }
    if (cleanPass.length < 6 || cleanPass.length > 64) {
      throw createHttpError(400, 'INVALID_PASSWORD', '密码长度需在 6~64 位之间');
    }

    const lower = cleanUser.toLowerCase();
    if (reservedAdminUser && lower === reservedAdminUser) {
      throw createHttpError(400, 'RESERVED_USERNAME', '该用户名为系统保留账号，请换一个用户名');
    }
    const cleanIp = String(ip || '').trim().slice(0, 64);
    const cleanVisitorId = String(visitorId || '').trim().slice(0, 64);
    const cleanRefCode = String(refCode || '').trim().toUpperCase().slice(0, 16);

    return runInTransaction(db, () => {
      const exists = db.prepare('SELECT id FROM users WHERE username_lower = ?').get(lower);
      if (exists) {
        throw createHttpError(409, 'USERNAME_EXISTS', '该用户名已被注册');
      }

      if (maxRegPerIp24h > 0 && cleanIp) {
        const sinceIso = nowIso(nowFn() - 24 * 3600 * 1000);
        const row = db
          .prepare('SELECT COUNT(*) AS cnt FROM users WHERE register_ip = ? AND created_at >= ?')
          .get(cleanIp, sinceIso);
        if ((row?.cnt || 0) >= maxRegPerIp24h) {
          throw createHttpError(
            429,
            'REG_RATE_LIMITED',
            `同一网络 24 小时内最多注册 ${maxRegPerIp24h} 个账号`,
          );
        }
      }

      const pwHash = hashPassword(cleanPass);
      const inviteCode = generateUniqueInviteCode();
      const createdAt = nowIso();
      const info = db
        .prepare(
          `INSERT INTO users (username, username_lower, password_hash, role, credits, status, register_ip, register_visitor_id, invite_code, created_at)
           VALUES (?, ?, ?, 'user', ?, 'active', ?, ?, ?, ?)`,
        )
        .run(cleanUser, lower, pwHash, newUserCredits, cleanIp, cleanVisitorId, inviteCode, createdAt);
      const userId = Number(info.lastInsertRowid);

      if (newUserCredits > 0) {
        insertLog(
          userId,
          newUserCredits,
          newUserCredits,
          'register_gift',
          null,
          `新用户注册赠送 ${newUserCredits} 次`,
        );
      }

      // Process referral link reward with anti-abuse guards (never blocks registration)
      if (cleanRefCode) {
        const inviter = db
          .prepare("SELECT * FROM users WHERE invite_code = ? AND status = 'active'")
          .get(cleanRefCode);
        if (inviter && inviter.id !== userId) {
          let rejectReason = '';

          if (
            cleanVisitorId &&
            inviter.register_visitor_id &&
            cleanVisitorId === inviter.register_visitor_id
          ) {
            rejectReason = '与邀请人同设备，不计返利';
          } else if (
            cleanVisitorId &&
            db
              .prepare(
                "SELECT 1 FROM referrals WHERE invitee_visitor_id = ? AND status = 'rewarded' LIMIT 1",
              )
              .get(cleanVisitorId)
          ) {
            rejectReason = '该设备已触发过邀请返利';
          } else if (cleanIp && inviter.register_ip && cleanIp === inviter.register_ip) {
            rejectReason = '与邀请人同IP，不计返利';
          } else if (
            cleanIp &&
            db
              .prepare("SELECT 1 FROM referrals WHERE invitee_ip = ? AND status = 'rewarded' LIMIT 1")
              .get(cleanIp)
          ) {
            rejectReason = '同IP仅首单计入返利';
          } else if (referralDailyCap > 0) {
            const since24h = nowIso(nowFn() - 24 * 3600 * 1000);
            const cntRow = db
              .prepare(
                "SELECT COUNT(*) AS cnt FROM referrals WHERE inviter_id = ? AND status = 'rewarded' AND created_at >= ?",
              )
              .get(inviter.id, since24h);
            if ((cntRow?.cnt || 0) >= referralDailyCap) {
              rejectReason = `已达当日邀请奖励上限（${referralDailyCap}人）`;
            }
          }

          db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(inviter.id, userId);

          if (!rejectReason && referralRewardCredits > 0) {
            db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(
              referralRewardCredits,
              inviter.id,
            );
            const inviterAfter = db.prepare('SELECT credits FROM users WHERE id = ?').get(inviter.id);
            insertLog(
              inviter.id,
              referralRewardCredits,
              inviterAfter.credits,
              'referral_reward',
              String(userId),
              `邀请新用户 ${cleanUser} 注册奖励`,
            );
            db.prepare(
              `INSERT INTO referrals (
                 inviter_id, invitee_id, invite_code, reward_credits, status,
                 reject_reason, invitee_ip, invitee_visitor_id, created_at
               ) VALUES (?, ?, ?, ?, 'rewarded', NULL, ?, ?, ?)`,
            ).run(inviter.id, userId, cleanRefCode, referralRewardCredits, cleanIp, cleanVisitorId, createdAt);
          } else {
            db.prepare(
              `INSERT INTO referrals (
                 inviter_id, invitee_id, invite_code, reward_credits, status,
                 reject_reason, invitee_ip, invitee_visitor_id, created_at
               ) VALUES (?, ?, ?, 0, 'rejected', ?, ?, ?, ?)`,
            ).run(inviter.id, userId, cleanRefCode, rejectReason || '未发放', cleanIp, cleanVisitorId, createdAt);
          }
        }
      }

      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
    });
  }

  function loginUser({ username, password }) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '');
    if (!cleanUser || !cleanPass) {
      throw createHttpError(400, 'INVALID_INPUT', '请输入用户名和密码');
    }

    const row = db
      .prepare('SELECT * FROM users WHERE username_lower = ?')
      .get(cleanUser.toLowerCase());
    if (!row || !verifyPassword(cleanPass, row.password_hash)) {
      throw createHttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误');
    }
    if (row.status !== 'active') {
      throw createHttpError(403, 'USER_BANNED', '该账号已被停用，请联系管理员');
    }
    return sanitizeUser(row);
  }

  function normalizePlayersList(players) {
    const list = Array.isArray(players) ? players : [];
    const seen = new Set();
    const normalized = [];
    for (const raw of list) {
      const name = String(typeof raw === 'string' ? raw : raw?.nickname || '').trim();
      if (!name) continue;
      const lower = name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      normalized.push(name);
      if (normalized.length >= 10) break;
    }
    return normalized;
  }

  function startRoomQuery({ userId, players, areaId, allCount }) {
    const normalizedPlayers = normalizePlayersList(players);
    if (normalizedPlayers.length === 0) {
      throw createHttpError(400, 'EMPTY_ROOM', '请至少填入 1 名玩家后再开始查询');
    }

    const areaNum = Number(areaId) || 1;
    const countNum = Math.min(100, Math.max(1, Math.round(Number(allCount) || 50)));
    const sortedLower = normalizedPlayers.map((p) => p.toLowerCase()).sort();
    const roomFingerprint = `${areaNum}|${countNum}|${sortedLower.join(',')}`;

    const nowMs = nowFn();
    const graceSinceIso = nowIso(nowMs - roomGraceMs);
    const nowTimeIso = nowIso(nowMs);

    return runInTransaction(db, () => {
      // Same room within grace window: reuse without double-charging
      if (roomGraceMs > 0) {
        const reusable = db
          .prepare(
            `SELECT * FROM query_sessions
             WHERE user_id = ? AND room_fingerprint = ? AND refunded = 0
               AND created_at >= ? AND expires_at >= ?
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(userId, roomFingerprint, graceSinceIso, nowTimeIso);

        if (reusable) {
          const userRow = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
          return {
            sessionId: reusable.id,
            credits: userRow?.credits ?? 0,
            charged: false,
            reused: true,
            players: normalizedPlayers,
            areaId: areaNum,
            allCount: countNum,
          };
        }
      }

      const updateRes = db
        .prepare('UPDATE users SET credits = credits - 1 WHERE id = ? AND credits >= 1')
        .run(userId);

      if (updateRes.changes === 0) {
        throw createHttpError(
          402,
          'INSUFFICIENT_CREDITS',
          '剩余查询次数不足，请使用卡密兑换充值',
        );
      }

      const userRow = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
      const sessionId = crypto.randomUUID();
      const expiresAt = nowIso(nowMs + sessionTtlMs);

      db.prepare(
        `INSERT INTO query_sessions (
           id, user_id, players_json, room_fingerprint, area_id, all_count,
           cost_credits, success_count, fail_count, refunded, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, 0, ?, ?)`,
      ).run(
        sessionId,
        userId,
        JSON.stringify(sortedLower),
        roomFingerprint,
        areaNum,
        countNum,
        expiresAt,
        nowTimeIso,
      );

      insertLog(
        userId,
        -1,
        userRow.credits,
        'query_room',
        sessionId,
        `整房查询（${normalizedPlayers.length}人）`,
      );

      return {
        sessionId,
        credits: userRow.credits,
        charged: true,
        reused: false,
        players: normalizedPlayers,
        areaId: areaNum,
        allCount: countNum,
      };
    });
  }

  function validatePlayerInSession({ userId, sessionId, nickname, areaId, allCount }) {
    if (!sessionId || typeof sessionId !== 'string') {
      throw createHttpError(400, 'MISSING_SESSION', '缺少查询会话，请从「开始查询」发起');
    }
    const session = db.prepare('SELECT * FROM query_sessions WHERE id = ?').get(sessionId);
    if (!session || session.user_id !== userId) {
      throw createHttpError(403, 'INVALID_SESSION', '查询会话无效或无权访问');
    }
    if (session.expires_at < nowIso()) {
      throw createHttpError(403, 'SESSION_EXPIRED', '查询会话已过期，请重新点击「开始查询」');
    }
    const areaNum = Number(areaId) || 1;
    const countNum = Math.min(100, Math.max(1, Math.round(Number(allCount) || 50)));
    if (session.area_id !== areaNum || session.all_count !== countNum) {
      throw createHttpError(403, 'SESSION_MISMATCH', '大区或场次已变更，请重新点击「开始查询」');
    }
    const lower = String(nickname || '').trim().toLowerCase();
    let allowed = [];
    try {
      allowed = JSON.parse(session.players_json || '[]');
    } catch {
      allowed = [];
    }
    if (!lower || !allowed.includes(lower)) {
      throw createHttpError(403, 'PLAYER_NOT_IN_SESSION', '该玩家不在当前已扣费房间内');
    }
    return session;
  }

  function recordSessionOutcome({ sessionId, isError }) {
    if (!sessionId) return;
    if (isError) {
      db.prepare('UPDATE query_sessions SET fail_count = fail_count + 1 WHERE id = ?').run(sessionId);
    } else {
      db.prepare('UPDATE query_sessions SET success_count = success_count + 1 WHERE id = ?').run(sessionId);
    }
  }

  function finishRoomQuery({ userId, sessionId }) {
    if (!sessionId || typeof sessionId !== 'string') {
      throw createHttpError(400, 'MISSING_SESSION', '缺少查询会话 ID');
    }
    return runInTransaction(db, () => {
      const session = db.prepare('SELECT * FROM query_sessions WHERE id = ?').get(sessionId);
      if (!session || session.user_id !== userId) {
        throw createHttpError(403, 'INVALID_SESSION', '查询会话无效');
      }

      let refunded = false;
      if (
        session.cost_credits > 0 &&
        session.refunded === 0 &&
        session.success_count === 0 &&
        session.fail_count > 0
      ) {
        const upd = db
          .prepare('UPDATE query_sessions SET refunded = 1 WHERE id = ? AND refunded = 0')
          .run(sessionId);
        if (upd.changes === 1) {
          db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(
            session.cost_credits,
            userId,
          );
          const userRow = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
          insertLog(
            userId,
            session.cost_credits,
            userRow.credits,
            'query_refund',
            sessionId,
            '整房查询全部异常，自动退还次数',
          );
          refunded = true;
        }
      }

      const finalUser = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
      return {
        refunded,
        credits: finalUser?.credits ?? 0,
        successCount: session.success_count,
        failCount: session.fail_count,
      };
    });
  }

  function redeemCode({ userId, code }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw createHttpError(400, 'INVALID_CODE', '请输入卡密');
    }

    return runInTransaction(db, () => {
      const row = db.prepare('SELECT * FROM redeem_codes WHERE code = ?').get(cleanCode);
      if (!row) {
        throw createHttpError(404, 'CODE_NOT_FOUND', '卡密不存在，请检查是否输入有误');
      }
      if (row.status === 'disabled') {
        throw createHttpError(400, 'CODE_DISABLED', '该卡密已作废');
      }
      if (row.status === 'used' || row.used_by != null) {
        throw createHttpError(400, 'CODE_USED', '该卡密已被兑换');
      }

      const upd = db
        .prepare(
          `UPDATE redeem_codes
           SET status = 'used', used_by = ?, used_at = ?
           WHERE code = ? AND status = 'active' AND used_by IS NULL`,
        )
        .run(userId, nowIso(), cleanCode);

      if (upd.changes !== 1) {
        throw createHttpError(400, 'CODE_USED', '该卡密已被兑换');
      }

      db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(row.credits, userId);
      const userRow = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId);
      insertLog(
        userId,
        row.credits,
        userRow.credits,
        'redeem_code',
        cleanCode,
        row.note ? `卡密兑换（${row.note}）` : '卡密兑换充值',
      );

      return {
        code: cleanCode,
        addedCredits: row.credits,
        credits: userRow.credits,
      };
    });
  }

  function getUserCreditLogs(userId, limit = 50) {
    const clamped = Math.min(100, Math.max(1, Number(limit) || 50));
    return db
      .prepare(
        `SELECT id, delta, balance_after AS balanceAfter, reason, ref_id AS refId, note, created_at AS createdAt
         FROM credit_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
      )
      .all(userId, clamped);
  }

  // Site visit analytics
  function recordSiteVisit({ visitorId, ip = '', userId = null, path = '/', referrer = '', userAgent = '' }) {
    const cleanVisitor = String(visitorId || '').trim().slice(0, 64);
    if (!cleanVisitor) {
      return { recorded: false };
    }
    const nowMs = nowFn();
    const dedupeSince = nowIso(nowMs - 30 * 1000);
    const recent = db
      .prepare('SELECT id FROM site_visits WHERE visitor_id = ? AND created_at >= ? LIMIT 1')
      .get(cleanVisitor, dedupeSince);
    if (recent) {
      return { recorded: false, deduped: true };
    }

    const cleanIp = String(ip || '').trim().slice(0, 64);
    const cleanPath = String(path || '/').trim().slice(0, 120) || '/';
    const cleanRef = String(referrer || '').trim().slice(0, 200);
    const cleanUa = String(userAgent || '').trim().slice(0, 240);
    const uid = userId != null && Number.isInteger(Number(userId)) ? Number(userId) : null;

    db.prepare(
      `INSERT INTO site_visits (visitor_id, ip, user_id, path, referrer, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(cleanVisitor, cleanIp, uid, cleanPath, cleanRef, cleanUa, nowIso(nowMs));

    return { recorded: true };
  }

  function getVisitSummary(since24hIso) {
    const totalPv = db.prepare('SELECT COUNT(*) AS cnt FROM site_visits').get()?.cnt || 0;
    const totalUniqueDevices =
      db.prepare('SELECT COUNT(DISTINCT visitor_id) AS cnt FROM site_visits').get()?.cnt || 0;
    const totalUniqueIps =
      db.prepare("SELECT COUNT(DISTINCT ip) AS cnt FROM site_visits WHERE ip IS NOT NULL AND ip != ''").get()?.cnt || 0;

    const pv24h =
      db.prepare('SELECT COUNT(*) AS cnt FROM site_visits WHERE created_at >= ?').get(since24hIso)?.cnt || 0;
    const uniqueDevices24h =
      db.prepare('SELECT COUNT(DISTINCT visitor_id) AS cnt FROM site_visits WHERE created_at >= ?').get(since24hIso)?.cnt || 0;
    const uniqueIps24h =
      db
        .prepare("SELECT COUNT(DISTINCT ip) AS cnt FROM site_visits WHERE created_at >= ? AND ip IS NOT NULL AND ip != ''")
        .get(since24hIso)?.cnt || 0;

    return {
      totalPv,
      pv24h,
      totalUniqueDevices,
      uniqueDevices24h,
      totalUniqueIps,
      uniqueIps24h,
    };
  }

  function getAdminVisitStats() {
    const nowMs = nowFn();
    const sinceToday = nowIso(nowMs - 24 * 3600 * 1000);
    const summary = getVisitSummary(sinceToday);

    // Aggregate last 7 Beijing-time days
    const since7d = nowIso(nowMs - 8 * 24 * 3600 * 1000);
    const rawRows = db
      .prepare('SELECT visitor_id, ip, created_at FROM site_visits WHERE created_at >= ?')
      .all(since7d);

    const dayBuckets = new Map();
    for (let i = 0; i < 7; i += 1) {
      const bj = new Date(nowMs + 8 * 3600 * 1000 - i * 24 * 3600 * 1000);
      const dayKey = bj.toISOString().slice(0, 10);
      dayBuckets.set(dayKey, { day: dayKey, pv: 0, devices: new Set(), ips: new Set() });
    }

    for (const row of rawRows) {
      const parsedMs = Date.parse(row.created_at);
      if (Number.isNaN(parsedMs)) continue;
      const bjKey = new Date(parsedMs + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const bucket = dayBuckets.get(bjKey);
      if (!bucket) continue;
      bucket.pv += 1;
      if (row.visitor_id) bucket.devices.add(row.visitor_id);
      if (row.ip) bucket.ips.add(row.ip);
    }

    const daily7d = Array.from(dayBuckets.values()).map((b) => ({
      day: b.day,
      pv: b.pv,
      uniqueDevices: b.devices.size,
      uniqueIps: b.ips.size,
    }));

    const recentVisits = db
      .prepare(
        `SELECT v.id, v.visitor_id AS visitorId, v.ip, v.path, v.referrer, v.created_at AS createdAt,
                u.username
         FROM site_visits v
         LEFT JOIN users u ON u.id = v.user_id
         ORDER BY v.id DESC LIMIT 30`,
      )
      .all();

    return { summary, daily7d, recentVisits };
  }

  // Admin methods
  function getAdminOverview() {
    const totalUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get()?.cnt || 0;
    const totalQueries =
      db.prepare('SELECT COUNT(*) AS cnt FROM query_sessions WHERE refunded = 0').get()?.cnt || 0;
    const activeCodes =
      db.prepare("SELECT COUNT(*) AS cnt FROM redeem_codes WHERE status = 'active'").get()?.cnt || 0;
    const usedCodes =
      db.prepare("SELECT COUNT(*) AS cnt FROM redeem_codes WHERE status = 'used'").get()?.cnt || 0;
    const totalCreditsRedeemed =
      db
        .prepare("SELECT COALESCE(SUM(credits), 0) AS s FROM redeem_codes WHERE status = 'used'")
        .get()?.s || 0;
    const sinceToday = nowIso(nowFn() - 24 * 3600 * 1000);
    const recentQueries24h =
      db
        .prepare('SELECT COUNT(*) AS cnt FROM query_sessions WHERE refunded = 0 AND created_at >= ?')
        .get(sinceToday)?.cnt || 0;
    const newUsers24h =
      db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?').get(sinceToday)?.cnt || 0;
    const visitSummary = getVisitSummary(sinceToday);
    const totalReferralRewarded =
      db.prepare("SELECT COUNT(*) AS cnt FROM referrals WHERE status = 'rewarded'").get()?.cnt || 0;
    const totalReferralCredits =
      db
        .prepare("SELECT COALESCE(SUM(reward_credits), 0) AS s FROM referrals WHERE status = 'rewarded'")
        .get()?.s || 0;

    return {
      totalUsers,
      newUsers24h,
      totalQueries,
      recentQueries24h,
      activeCodes,
      usedCodes,
      totalCreditsRedeemed,
      totalReferralRewarded,
      totalReferralCredits,
      ...visitSummary,
    };
  }

  function getUserReferralInfo(userId) {
    const inviteCode = ensureUserInviteCode(userId);
    const statsRow = db
      .prepare(
        `SELECT
           COUNT(*) AS totalInvited,
           COALESCE(SUM(CASE WHEN status = 'rewarded' THEN 1 ELSE 0 END), 0) AS rewardedCount,
           COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
           COALESCE(SUM(reward_credits), 0) AS totalRewardCredits
         FROM referrals WHERE inviter_id = ?`,
      )
      .get(userId);

    const records = db
      .prepare(
        `SELECT r.id, r.reward_credits AS rewardCredits, r.status, r.reject_reason AS rejectReason,
                r.created_at AS createdAt, u.username AS inviteeName
         FROM referrals r
         LEFT JOIN users u ON u.id = r.invitee_id
         WHERE r.inviter_id = ?
         ORDER BY r.id DESC LIMIT 50`,
      )
      .all(userId);

    return {
      inviteCode,
      rewardCredits: referralRewardCredits,
      dailyCap: referralDailyCap,
      stats: {
        totalInvited: statsRow?.totalInvited || 0,
        rewardedCount: statsRow?.rewardedCount || 0,
        rejectedCount: statsRow?.rejectedCount || 0,
        totalRewardCredits: statsRow?.totalRewardCredits || 0,
      },
      records,
    };
  }

  function getAdminReferralStats() {
    const summaryRow = db
      .prepare(
        `SELECT
           COUNT(*) AS totalReferrals,
           COALESCE(SUM(CASE WHEN status = 'rewarded' THEN 1 ELSE 0 END), 0) AS rewardedCount,
           COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
           COALESCE(SUM(reward_credits), 0) AS totalRewardCredits
         FROM referrals`,
      )
      .get();

    const leaderboard = db
      .prepare(
        `SELECT
           u.id, u.username, u.invite_code AS inviteCode,
           COUNT(r.id) AS totalInvited,
           COALESCE(SUM(CASE WHEN r.status = 'rewarded' THEN 1 ELSE 0 END), 0) AS rewardedCount,
           COALESCE(SUM(CASE WHEN r.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
           COALESCE(SUM(r.reward_credits), 0) AS totalRewardCredits
         FROM referrals r
         JOIN users u ON u.id = r.inviter_id
         GROUP BY r.inviter_id
         ORDER BY rewardedCount DESC, totalInvited DESC
         LIMIT 20`,
      )
      .all();

    const recentReferrals = db
      .prepare(
        `SELECT r.id, r.invite_code AS inviteCode, r.reward_credits AS rewardCredits,
                r.status, r.reject_reason AS rejectReason, r.invitee_ip AS inviteeIp,
                r.created_at AS createdAt,
                iu.username AS inviterName,
                eu.username AS inviteeName
         FROM referrals r
         LEFT JOIN users iu ON iu.id = r.inviter_id
         LEFT JOIN users eu ON eu.id = r.invitee_id
         ORDER BY r.id DESC LIMIT 50`,
      )
      .all();

    return {
      summary: {
        totalReferrals: summaryRow?.totalReferrals || 0,
        rewardedCount: summaryRow?.rewardedCount || 0,
        rejectedCount: summaryRow?.rejectedCount || 0,
        totalRewardCredits: summaryRow?.totalRewardCredits || 0,
      },
      leaderboard,
      recentReferrals,
    };
  }

  function listUsers(search = '') {
    const q = String(search || '').trim().toLowerCase();
    if (q) {
      return db
        .prepare(
          `SELECT id, username, role, credits, status, register_ip AS registerIp, created_at AS createdAt
           FROM users WHERE username_lower LIKE ? ORDER BY id DESC LIMIT 100`,
        )
        .all(`%${q}%`);
    }
    return db
      .prepare(
        `SELECT id, username, role, credits, status, register_ip AS registerIp, created_at AS createdAt
         FROM users ORDER BY id DESC LIMIT 100`,
      )
      .all();
  }

  function adjustUserCredits({ targetUserId, delta, note = '', adminId }) {
    const id = Number(targetUserId);
    const diff = Math.trunc(Number(delta));
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(diff) || diff === 0) {
      throw createHttpError(400, 'INVALID_INPUT', '请输入有效的用户和变动次数（非 0 整数）');
    }

    return runInTransaction(db, () => {
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) {
        throw createHttpError(404, 'USER_NOT_FOUND', '用户不存在');
      }
      const nextCredits = Math.max(0, target.credits + diff);
      const actualDelta = nextCredits - target.credits;
      db.prepare('UPDATE users SET credits = ? WHERE id = ?').run(nextCredits, id);
      insertLog(
        id,
        actualDelta,
        nextCredits,
        'admin_adjust',
        `admin:${adminId}`,
        note ? `管理员调整（${note}）` : '管理员手动调整',
      );
      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    });
  }

  function generateRedeemCodes({ count = 1, credits = 10, note = '', adminId }) {
    const cnt = Math.min(200, Math.max(1, Math.trunc(Number(count) || 1)));
    const cr = Math.min(100000, Math.max(1, Math.trunc(Number(credits) || 10)));
    const cleanNote = String(note || '').trim().slice(0, 60);
    const created = [];

    return runInTransaction(db, () => {
      const stmt = db.prepare(
        `INSERT INTO redeem_codes (code, credits, note, status, created_by, created_at)
         VALUES (?, ?, ?, 'active', ?, ?)`,
      );
      const ts = nowIso();
      while (created.length < cnt) {
        const code = generateSingleCode();
        const exists = db.prepare('SELECT 1 FROM redeem_codes WHERE code = ?').get(code);
        if (exists) continue;
        stmt.run(code, cr, cleanNote, adminId ?? null, ts);
        created.push({ code, credits: cr, note: cleanNote, status: 'active', createdAt: ts });
      }
      return created;
    });
  }

  function listRedeemCodes(status = '') {
    const validStatus = ['active', 'used', 'disabled'].includes(status) ? status : '';
    if (validStatus) {
      return db
        .prepare(
          `SELECT r.code, r.credits, r.note, r.status, r.used_at AS usedAt, r.created_at AS createdAt,
                  u.username AS usedByName
           FROM redeem_codes r
           LEFT JOIN users u ON u.id = r.used_by
           WHERE r.status = ?
           ORDER BY r.created_at DESC LIMIT 200`,
        )
        .all(validStatus);
    }
    return db
      .prepare(
        `SELECT r.code, r.credits, r.note, r.status, r.used_at AS usedAt, r.created_at AS createdAt,
                u.username AS usedByName
         FROM redeem_codes r
         LEFT JOIN users u ON u.id = r.used_by
         ORDER BY r.created_at DESC LIMIT 200`,
      )
      .all();
  }

  function disableRedeemCode(code) {
    const cleanCode = String(code || '').trim().toUpperCase();
    const res = db
      .prepare("UPDATE redeem_codes SET status = 'disabled' WHERE code = ? AND status = 'active'")
      .run(cleanCode);
    if (res.changes === 0) {
      throw createHttpError(400, 'CANNOT_DISABLE', '卡密不存在或已被使用/作废');
    }
    return { code: cleanCode, status: 'disabled' };
  }

  return {
    bootstrapAdmin,
    registerUser,
    loginUser,
    startRoomQuery,
    validatePlayerInSession,
    recordSessionOutcome,
    finishRoomQuery,
    redeemCode,
    getUserCreditLogs,
    ensureUserInviteCode,
    backfillVisitorIdIfEmpty,
    getUserReferralInfo,
    getAdminReferralStats,
    recordSiteVisit,
    getAdminVisitStats,
    getAdminOverview,
    listUsers,
    adjustUserCredits,
    generateRedeemCodes,
    listRedeemCodes,
    disableRedeemCode,
  };
}
