/**
 * 极光电竞荣誉榜只读联动服务：
 * - 拉取 lol-ledger 公开只读接口 /api/v1/public/honors（不含押金/备注/player_id）
 * - 进程内缓存 60 秒，避免每次查房重复请求
 * - 按玩家基础名（去 #tag、NFKC、去空白、小写）精准匹配房间 ID
 */

export function normalizeHonorKey(rawName) {
  if (rawName == null) return '';
  const cleaned = String(rawName)
    .replace(/\u200b|\ufeff/g, '')
    .trim()
    .split('#')[0]
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return cleaned;
}

export function createHonorsService({
  honorsUrl = 'https://lol.mwdec25.cn/api/v1/public/honors',
  iconBaseUrl = 'https://jg.mwdec25.cn',
  cacheTtlMs = 60_000,
  timeoutMs = 8_000,
  fetchImpl = globalThis.fetch,
  nowFn = () => Date.now(),
} = {}) {
  let cache = null; // { ts, data }
  let inFlight = null;

  function buildBoardData(payload) {
    const enabled = Boolean(payload?.enabled && payload?.public_enabled !== false);
    const byKey = new Map();
    const list = [
      ...(Array.isArray(payload?.items) ? payload.items : []),
      ...(Array.isArray(payload?.unranked_items) ? payload.unranked_items : []),
    ];

    const cleanIconBase = String(iconBaseUrl || '').replace(/\/+$/, '');
    const resolveIcon = (rel) => {
      const path = String(rel || '').trim();
      if (!path) return '';
      if (/^https?:\/\//i.test(path)) return path;
      return `${cleanIconBase}${path.startsWith('/') ? path : `/${path}`}`;
    };

    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const key = normalizeHonorKey(raw.game_id);
      if (!key) continue;
      // 若极端情况存在重名，优先保留已定级且排名更靠前的记录
      const existing = byKey.get(key);
      if (existing) {
        if (existing.isRanked && !raw.is_ranked) continue;
        if (existing.isRanked && raw.is_ranked && existing.rank != null && raw.rank != null && existing.rank <= raw.rank) {
          continue;
        }
      }
      byKey.set(key, {
        rank: raw.rank ?? null,
        gameId: String(raw.game_id || ''),
        score: Number(raw.score ?? 0),
        wins: Number(raw.wins ?? 0),
        losses: Number(raw.losses ?? 0),
        games: Number(raw.games ?? 0),
        netWins: Number(raw.net_wins ?? 0),
        winRate: Number(raw.win_rate ?? 0),
        isRanked: Boolean(raw.is_ranked),
        minGames: Number(raw.min_games ?? 5),
        tier: String(raw.tier || 'unranked'),
        tierLabel: String(raw.tier_label || '定级中'),
        tierIcon: resolveIcon(raw.tier_icon),
        tierColor: String(raw.tier_color || '#94a3b8'),
        provisionalTier: String(raw.provisional_tier || ''),
        provisionalTierLabel: String(raw.provisional_tier_label || ''),
        currentStreak: Number(raw.current_streak ?? 0),
        maxWinStreak: Number(raw.max_win_streak ?? 0),
        lastPlayedAt: String(raw.last_played_at || ''),
      });
    }

    return {
      enabled,
      merchantName: String(payload?.merchant_name || '极光电竞'),
      scoreName: String(payload?.score_name || '极光分'),
      periodLabel: String(payload?.period_label || '本赛季'),
      totalRanked: Number(payload?.total_ranked ?? 0),
      totalUnranked: Number(payload?.total_unranked ?? 0),
      totalSessions: Number(payload?.total_sessions ?? 0),
      byKey,
    };
  }

  async function loadBoard(forceRefresh = false) {
    const now = nowFn();
    if (!forceRefresh && cache && now - cache.ts < cacheTtlMs) {
      return cache.data;
    }
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const sep = honorsUrl.includes('?') ? '&' : '?';
        const url = `${honorsUrl}${sep}period=season`;
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': 'lol-helper-honors-sync/1.0',
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const json = await res.json();
        const data = buildBoardData(json);
        cache = { ts: nowFn(), data };
        return data;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  async function matchPlayers(nicknames = [], { forceRefresh = false } = {}) {
    const cleanNames = Array.isArray(nicknames)
      ? Array.from(
          new Set(
            nicknames
              .map((n) => String(n || '').trim())
              .filter(Boolean)
              .slice(0, 20),
          ),
        )
      : [];

    let board;
    try {
      board = await loadBoard(forceRefresh);
    } catch (err) {
      return {
        ok: false,
        enabled: false,
        error: err?.name === 'TimeoutError' ? '荣誉榜请求超时' : '暂时无法连接极光荣誉榜',
        matches: {},
      };
    }

    if (!board.enabled) {
      return {
        ok: true,
        enabled: false,
        merchantName: board.merchantName,
        scoreName: board.scoreName,
        periodLabel: board.periodLabel,
        totalRanked: 0,
        matches: {},
      };
    }

    const matches = {};
    for (const raw of cleanNames) {
      const key = normalizeHonorKey(raw);
      matches[key] = (key && board.byKey.get(key)) || null;
    }

    return {
      ok: true,
      enabled: true,
      merchantName: board.merchantName,
      scoreName: board.scoreName,
      periodLabel: board.periodLabel,
      totalRanked: board.totalRanked,
      totalUnranked: board.totalUnranked,
      totalSessions: board.totalSessions,
      matches,
    };
  }

  return {
    matchPlayers,
    loadBoard,
  };
}
