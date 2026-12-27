import crypto from 'node:crypto';
import express from 'express';
import { AREAS, DEFAULT_AREA_ID, DEFAULT_COUNT } from '../../shared/areas.mjs';
import {
  createRequireAuth,
  extractBearerToken,
  getClientIp,
  requireAdmin,
  signToken,
  verifyToken,
} from './auth.mjs';

function handleRouteError(res, err) {
  const status = err?.statusCode || 500;
  res.status(status).json({
    ok: false,
    errorCode: err?.errorCode || 'INTERNAL_ERROR',
    message: err?.message || '服务器错误，请稍后重试',
  });
}

export function createApiRouter({
  lzyumiClient,
  honorsService = null,
  db,
  billingService,
  authSecret,
  newUserCredits = 10,
  referralRewardCredits = 10,
  internalApiKey = '',
}) {
  const router = express.Router();
  const requireAuth = createRequireAuth(db, authSecret);

  const requireInternalKey = (req, res, next) => {
    const expected = String(internalApiKey || '').trim();
    if (!expected) {
      return res.status(503).json({
        ok: false,
        errorCode: 'INTERNAL_API_DISABLED',
        message: '内部查询接口未启用（请在 lol-helper .env 中配置 INTERNAL_API_KEY）',
      });
    }
    const provided = String(req.headers?.['x-internal-key'] || '').trim();
    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return res.status(401).json({
        ok: false,
        errorCode: 'INTERNAL_AUTH_FAILED',
        message: '内部接口鉴权失败',
      });
    }
    return next();
  };

  // Public health & metadata
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      ...lzyumiClient.getAuthStatus(),
      newUserCredits,
      referralRewardCredits,
    });
  });

  router.get('/areas', (_req, res) => {
    res.json({
      defaultAreaId: DEFAULT_AREA_ID,
      defaultCount: DEFAULT_COUNT,
      areas: AREAS,
    });
  });

  // Public site visit analytics beacon
  router.post('/analytics/visit', (req, res) => {
    try {
      const { visitorId, path: visitPath, referrer } = req.body || {};
      let userId = null;
      const bearer = extractBearerToken(req);
      if (bearer) {
        const payload = verifyToken(bearer, authSecret);
        if (payload?.sub) userId = Number(payload.sub);
      }
      const result = billingService.recordSiteVisit({
        visitorId,
        ip: getClientIp(req),
        userId,
        path: visitPath || '/',
        referrer: referrer || '',
        userAgent: req.headers?.['user-agent'] || '',
      });
      res.json({ ok: true, ...result });
    } catch {
      res.json({ ok: false });
    }
  });

  // Auth routes
  router.post('/auth/register', (req, res) => {
    try {
      const { username, password, refCode, visitorId } = req.body || {};
      const user = billingService.registerUser({
        username,
        password,
        ip: getClientIp(req),
        visitorId: visitorId || req.headers?.['x-visitor-id'] || '',
        refCode: refCode || '',
      });
      const token = signToken({ sub: user.id, role: user.role }, authSecret);
      res.json({ ok: true, token, user });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/auth/login', (req, res) => {
    try {
      const { username, password } = req.body || {};
      const user = billingService.loginUser({ username, password });
      const token = signToken({ sub: user.id, role: user.role }, authSecret);
      res.json({ ok: true, token, user });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    billingService.backfillVisitorIdIfEmpty(req.user.id, req.headers?.['x-visitor-id'] || '');
    const inviteCode = billingService.ensureUserInviteCode(req.user.id);
    res.json({
      ok: true,
      user: {
        id: req.user.id,
        username: req.user.username,
        role: req.user.role,
        credits: req.user.credits,
        status: req.user.status,
        inviteCode,
        createdAt: req.user.created_at,
      },
    });
  });

  // Referral routes
  router.get('/referral/me', requireAuth, (req, res) => {
    try {
      billingService.backfillVisitorIdIfEmpty(req.user.id, req.headers?.['x-visitor-id'] || '');
      const info = billingService.getUserReferralInfo(req.user.id);
      res.json({ ok: true, ...info });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Credits & redeem routes
  router.post('/credits/redeem', requireAuth, (req, res) => {
    try {
      const { code } = req.body || {};
      const result = billingService.redeemCode({ userId: req.user.id, code });
      res.json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/credits/logs', requireAuth, (req, res) => {
    try {
      const logs = billingService.getUserCreditLogs(req.user.id, req.query.limit);
      res.json({ ok: true, logs });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Per-room query session routes
  router.post('/room-query/start', requireAuth, (req, res) => {
    try {
      const { players, areaId, allCount } = req.body || {};
      const session = billingService.startRoomQuery({
        userId: req.user.id,
        players,
        areaId: areaId ?? DEFAULT_AREA_ID,
        allCount: allCount ?? DEFAULT_COUNT,
      });
      res.json({ ok: true, ...session });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/room-query/finish', requireAuth, (req, res) => {
    try {
      const { sessionId } = req.body || {};
      const result = billingService.finishRoomQuery({
        userId: req.user.id,
        sessionId,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Player query (requires valid paid/grace room session)
  router.post('/query-player', requireAuth, async (req, res) => {
    const { nickname, areaId, allCount, forceRefresh, sessionId } = req.body || {};
    const targetAreaId = areaId ?? DEFAULT_AREA_ID;
    const targetCount = allCount ?? DEFAULT_COUNT;

    try {
      billingService.validatePlayerInSession({
        userId: req.user.id,
        sessionId,
        nickname,
        areaId: targetAreaId,
        allCount: targetCount,
      });
    } catch (err) {
      return handleRouteError(res, err);
    }

    const result = await lzyumiClient.queryPlayer({
      nickname,
      areaId: targetAreaId,
      allCount: targetCount,
      forceRefresh: Boolean(forceRefresh),
    });

    billingService.recordSessionOutcome({
      sessionId,
      isError: result.status === 'error',
    });

    return res.json(result);
  });

  // Batch query (charges 1 room session atomically and auto-refunds if all fail)
  router.post('/query-batch', requireAuth, async (req, res) => {
    const { players, areaId, allCount, forceRefresh } = req.body || {};
    if (!Array.isArray(players)) {
      return res.status(400).json({ ok: false, message: 'players 必须为数组' });
    }

    const trimmed = players.slice(0, 10);
    const targetAreaId = areaId ?? DEFAULT_AREA_ID;
    const targetCount = allCount ?? DEFAULT_COUNT;

    let session;
    try {
      session = billingService.startRoomQuery({
        userId: req.user.id,
        players: trimmed,
        areaId: targetAreaId,
        allCount: targetCount,
      });
    } catch (err) {
      return handleRouteError(res, err);
    }

    const results = await Promise.all(
      trimmed.map(async (p) => {
        const nickname = typeof p === 'string' ? p : p?.nickname;
        const data = await lzyumiClient.queryPlayer({
          nickname,
          areaId: targetAreaId,
          allCount: targetCount,
          forceRefresh: Boolean(forceRefresh),
        });
        billingService.recordSessionOutcome({
          sessionId: session.sessionId,
          isError: data.status === 'error',
        });
        return {
          team: typeof p === 'object' ? p?.team || null : null,
          slotIndex: typeof p === 'object' ? p?.slotIndex ?? null : null,
          ...data,
        };
      }),
    );

    const summary = billingService.finishRoomQuery({
      userId: req.user.id,
      sessionId: session.sessionId,
    });

    return res.json({
      ok: true,
      sessionId: session.sessionId,
      charged: session.charged,
      refunded: summary.refunded,
      credits: summary.credits,
      results,
    });
  });

  // Admin routes
  router.get('/admin/overview', requireAuth, requireAdmin, (_req, res) => {
    try {
      res.json({ ok: true, overview: billingService.getAdminOverview() });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/admin/visits', requireAuth, requireAdmin, (_req, res) => {
    try {
      res.json({ ok: true, ...billingService.getAdminVisitStats() });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/admin/referrals', requireAuth, requireAdmin, (_req, res) => {
    try {
      res.json({ ok: true, ...billingService.getAdminReferralStats() });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/admin/users', requireAuth, requireAdmin, (req, res) => {
    try {
      const users = billingService.listUsers(req.query.q);
      res.json({ ok: true, users });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/admin/users/:id/credits', requireAuth, requireAdmin, (req, res) => {
    try {
      const { delta, note } = req.body || {};
      const user = billingService.adjustUserCredits({
        targetUserId: req.params.id,
        delta,
        note,
        adminId: req.user.id,
      });
      res.json({ ok: true, user });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/admin/codes', requireAuth, requireAdmin, (req, res) => {
    try {
      const codes = billingService.listRedeemCodes(req.query.status);
      res.json({ ok: true, codes });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/admin/codes/generate', requireAuth, requireAdmin, (req, res) => {
    try {
      const { count, credits, note } = req.body || {};
      const codes = billingService.generateRedeemCodes({
        count,
        credits,
        note,
        adminId: req.user.id,
      });
      res.json({ ok: true, codes });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/admin/codes/:code/disable', requireAuth, requireAdmin, (req, res) => {
    try {
      const result = billingService.disableRedeemCode(req.params.code);
      res.json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Internal service-to-service routes (for co-located lol-ledger settlement picker).
  // Protected by X-Internal-Key; bypasses user billing while sharing lzyumiClient token & queue.
  router.get('/internal/areas', requireInternalKey, (_req, res) => {
    res.json({
      ok: true,
      defaultAreaId: DEFAULT_AREA_ID,
      areas: AREAS,
    });
  });

  router.post('/internal/matches', requireInternalKey, async (req, res) => {
    const { nickname, areaId, allCount, forceRefresh } = req.body || {};
    const result = await lzyumiClient.queryPlayerMatchesRaw({
      nickname,
      areaId: areaId ?? DEFAULT_AREA_ID,
      allCount: allCount ?? 10,
      forceRefresh: Boolean(forceRefresh),
    });
    return res.json(result);
  });

  router.post('/internal/match-detail', requireInternalKey, async (req, res) => {
    const { openId, gameId, areaId, forceRefresh } = req.body || {};
    const result = await lzyumiClient.queryMatchDetail({
      openId,
      gameId,
      areaId: areaId ?? DEFAULT_AREA_ID,
      forceRefresh: Boolean(forceRefresh),
    });
    return res.json(result);
  });

  // Admin-only linkage: match current room nicknames against Jiguang esports honors board.
  // Free (does not deduct query credits), cached server-side for 60s, exposes zero sensitive data.
  router.post('/honors/match', requireAuth, requireAdmin, async (req, res) => {
    if (!honorsService) {
      return res.json({
        ok: true,
        enabled: false,
        matches: {},
      });
    }
    const { nicknames, forceRefresh } = req.body || {};
    const result = await honorsService.matchPlayers(nicknames, {
      forceRefresh: Boolean(forceRefresh),
    });
    return res.json(result);
  });

  return router;
}
