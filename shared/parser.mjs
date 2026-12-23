const CHAMPION_ICON_BASE =
  'https://wegame.gtimg.com/g.26-r.c2d3c/helper/lol/assis/images/resources/champions/';

export function stripHtml(input) {
  if (input == null) return '';
  return String(input)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function getChampionIconUrl(championId) {
  if (!championId && championId !== 0) return '';
  const id = String(championId).trim();
  if (!id) return '';
  return `${CHAMPION_ICON_BASE}${id}.png`;
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

const ROLE_LABEL_MAP = {
  上: '上单',
  野: '打野',
  中: '中单',
  下: '下路',
  AD: '下路',
  射: '下路',
  辅: '辅助',
};

function normalizeRoleLabel(rawRole) {
  const clean = String(rawRole || '').trim();
  if (!clean) return '';
  return ROLE_LABEL_MAP[clean] || ROLE_LABEL_MAP[clean.toUpperCase()] || clean;
}

function parseKdaText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    return { score: null, kills: null, deaths: null, assists: null, rawText: '' };
  }

  // Example from solo/duo seleMe=1: "kda:1.29 (3-7-6)" -> do NOT confuse KDA ratio with WeGame score
  const kdaLabelMatch = text.match(/kda\s*[:：]\s*\d+(?:\.\d+)?\s*\(\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*\)/i);
  if (kdaLabelMatch) {
    return {
      score: null,
      kills: Number(kdaLabelMatch[1]),
      deaths: Number(kdaLabelMatch[2]),
      assists: Number(kdaLabelMatch[3]),
      rawText: text,
    };
  }

  // Example: "7.99(0-0-1)" or "10.44(4-5-16)"
  const scoreMatch = text.match(/(\d+(?:\.\d+)?)\s*\(\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*\)/);
  if (scoreMatch) {
    return {
      score: Number(scoreMatch[1]),
      kills: Number(scoreMatch[2]),
      deaths: Number(scoreMatch[3]),
      assists: Number(scoreMatch[4]),
      rawText: text,
    };
  }

  // Fallback if score is missing, try "(K-D-A)"
  const kdaOnlyMatch = text.match(/\(\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*\)/);
  if (kdaOnlyMatch) {
    return {
      score: null,
      kills: Number(kdaOnlyMatch[1]),
      deaths: Number(kdaOnlyMatch[2]),
      assists: Number(kdaOnlyMatch[3]),
      rawText: text,
    };
  }

  return { score: null, kills: null, deaths: null, assists: null, rawText: text };
}

function parseScoreKda(item) {
  // Priority 1: detail array (when present)
  if (Array.isArray(item?.detail) && item.detail.length > 0) {
    const target = item.detail.find((d) => Number(d?.isme) === 1) || item.detail[0];
    const detailText = stripHtml(target?.info || '');
    const parsed = parseKdaText(detailText);
    if (parsed.kills != null) return parsed;
  }

  // Priority 2: title text after <br> (actual format returned by seleMe=1)
  const rawTitle = String(item?.title || '');
  const brParts = rawTitle.split(/<br\s*\/?>/i);
  if (brParts.length > 1) {
    const afterBr = stripHtml(brParts.slice(1).join(' '));
    const parsed = parseKdaText(afterBr);
    if (parsed.kills != null) return parsed;
  }

  // Priority 3: full stripped title
  const fullTitle = stripHtml(rawTitle);
  const parsed = parseKdaText(fullTitle);
  if (parsed.kills != null) return parsed;

  return { score: null, kills: null, deaths: null, assists: null, rawText: '' };
}

function parseRoleFromTimeText(timeText) {
  const match = timeText.match(/【([^】]+)】/);
  return match ? match[1].trim() : '';
}

function parseCleanTimestamp(timeText) {
  // Remove trailing win/loss word like "胜"/"败" and role tag
  return timeText
    .replace(/【[^】]+】/g, '')
    .replace(/\s*(胜|败)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDurationText(modeText) {
  const match = modeText.match(/用时\s*([^\s<)）(（]+)/);
  return match ? match[1] : '';
}

function aggregateMatches(list, mode) {
  const fetchedCount = list.length;

  let excludedOtherModeCount = 0;
  let excludedRemakeCount = 0;
  let excludedUnknownCount = 0;

  let wins = 0;
  let losses = 0;
  let scoreSum = 0;
  let scoreCount = 0;
  let totalKills = 0;
  let totalDeaths = 0;
  let totalAssists = 0;
  let kdaCount = 0;

  const champMap = new Map();
  const roleMap = new Map();
  const matches = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      excludedOtherModeCount += 1;
      continue;
    }

    const rawTitle = String(item.title || '');
    const titleBeforeBr = stripHtml(rawTitle.split(/<br\s*\/?>/i)[0] || '');
    const titleClean = stripHtml(rawTitle);
    const battleTypeClean = stripHtml(item.battleTypeStr || '');
    const modeText = `${titleClean} ${battleTypeClean}`.trim();
    const titleTimeRaw = stripHtml(item.titleTime || '');
    const endType = stripHtml(item.wasSurrenderStr || '');

    let result = null;
    let modeLabel = '';

    if (mode === 'custom') {
      // Must be 新模式
      if (!modeText.includes('新模式')) {
        excludedOtherModeCount += 1;
        continue;
      }
      // Exclude 重开局
      if (
        modeText.includes('重开局') ||
        titleTimeRaw.includes('重开局') ||
        endType.includes('重开局')
      ) {
        excludedRemakeCount += 1;
        continue;
      }
      // Win/Loss strictly by bracket keyword: 五子登科 = win, 满载SUV = loss
      if (modeText.includes('五子登科')) {
        result = 'win';
        modeLabel = '五子登科';
      } else if (modeText.includes('满载SUV')) {
        result = 'loss';
        modeLabel = '满载SUV';
      } else {
        excludedUnknownCount += 1;
        continue;
      }
    } else if (mode === 'solo') {
      // Match 单双 / 单双排 at start of title (before <br>)
      if (!/^单双(?:排)?(?:[\s(\-（]|$)/.test(titleBeforeBr)) {
        excludedOtherModeCount += 1;
        continue;
      }
      // Exclude 重开局
      if (
        modeText.includes('重开局') ||
        titleTimeRaw.includes('重开局') ||
        endType.includes('重开局')
      ) {
        excludedRemakeCount += 1;
        continue;
      }
      const isWinFlag = Number(item.isWin);
      if (isWinFlag === 1 || (isWinFlag !== 2 && /胜\s*$/.test(titleTimeRaw))) {
        result = 'win';
        modeLabel = '单双排';
      } else if (isWinFlag === 2 || /败\s*$/.test(titleTimeRaw)) {
        result = 'loss';
        modeLabel = '单双排';
      } else {
        excludedUnknownCount += 1;
        continue;
      }
    }

    if (result === 'win') wins += 1;
    else losses += 1;

    const championId = item.championId != null ? String(item.championId) : '';
    const championIcon = getChampionIconUrl(championId);
    const { score, kills, deaths, assists, rawText } = parseScoreKda(item);

    if (score != null && Number.isFinite(score)) {
      scoreSum += score;
      scoreCount += 1;
    }
    if (kills != null && deaths != null && assists != null) {
      totalKills += kills;
      totalDeaths += deaths;
      totalAssists += assists;
      kdaCount += 1;
    }

    if (championId) {
      const existing = champMap.get(championId) || {
        championId,
        championIcon,
        games: 0,
        wins: 0,
        losses: 0,
      };
      existing.games += 1;
      if (result === 'win') existing.wins += 1;
      else existing.losses += 1;
      champMap.set(championId, existing);
    }

    const role = parseRoleFromTimeText(titleTimeRaw);
    const roleLabel = normalizeRoleLabel(role);
    if (roleLabel) {
      const rKey = roleLabel;
      const existingRole = roleMap.get(rKey) || {
        role: role || roleLabel,
        label: roleLabel,
        games: 0,
        wins: 0,
        losses: 0,
      };
      existingRole.games += 1;
      if (result === 'win') existingRole.wins += 1;
      else existingRole.losses += 1;
      roleMap.set(rKey, existingRole);
    }

    const timeText = parseCleanTimestamp(titleTimeRaw);
    const durationText = parseDurationText(titleBeforeBr || modeText);

    matches.push({
      gameId: item.gameId != null ? String(item.gameId) : '',
      result,
      modeLabel,
      championId,
      championIcon,
      timeText,
      role,
      roleLabel,
      endType,
      durationText,
      score,
      kills,
      deaths,
      assists,
      rawText,
      rawModeText: titleBeforeBr || modeText,
    });
  }

  const validCount = wins + losses;
  const winRate = validCount > 0 ? roundTo((wins / validCount) * 100, 1) : null;
  const recentForm = matches.slice(0, 8).map((m) => (m.result === 'win' ? 'W' : 'L'));

  let streak = { type: null, count: 0 };
  if (matches.length > 0) {
    const firstResult = matches[0].result;
    let count = 0;
    for (const m of matches) {
      if (m.result === firstResult) count += 1;
      else break;
    }
    streak = { type: firstResult, count };
  }

  const avgScore = scoreCount > 0 ? roundTo(scoreSum / scoreCount, 2) : null;
  const avgKills = kdaCount > 0 ? roundTo(totalKills / kdaCount, 1) : null;
  const avgDeaths = kdaCount > 0 ? roundTo(totalDeaths / kdaCount, 1) : null;
  const avgAssists = kdaCount > 0 ? roundTo(totalAssists / kdaCount, 1) : null;
  const kdaRatio =
    kdaCount > 0 ? roundTo((totalKills + totalAssists) / Math.max(1, totalDeaths), 2) : null;

  const topChampions = Array.from(champMap.values())
    .map((c) => ({
      ...c,
      winRate: c.games > 0 ? roundTo((c.wins / c.games) * 100, 1) : 0,
    }))
    .sort((a, b) => {
      if (b.games !== a.games) return b.games - a.games;
      return b.winRate - a.winRate;
    })
    .slice(0, 3);

  const topRoles = Array.from(roleMap.values())
    .map((r) => ({
      ...r,
      winRate: r.games > 0 ? roundTo((r.wins / r.games) * 100, 1) : 0,
    }))
    .sort((a, b) => {
      if (b.games !== a.games) return b.games - a.games;
      return b.winRate - a.winRate;
    })
    .slice(0, 3);

  return {
    fetchedCount,
    validCount,
    wins,
    losses,
    winRate,
    excludedRemakeCount,
    excludedOtherModeCount,
    excludedUnknownCount,
    recentForm,
    streak,
    avgScore,
    avgKills,
    avgDeaths,
    avgAssists,
    kdaRatio,
    topChampions,
    topRoles,
    matches,
  };
}

export function parsePlayerMatches(rawMatches) {
  const list = Array.isArray(rawMatches) ? rawMatches : [];

  const customStats = aggregateMatches(list, 'custom');
  if (customStats.validCount > 0) {
    return {
      ...customStats,
      modeType: 'custom',
      isFallbackSolo: false,
      customRemakeCount: customStats.excludedRemakeCount,
    };
  }

  const soloStats = aggregateMatches(list, 'solo');
  if (soloStats.validCount > 0) {
    return {
      ...soloStats,
      modeType: 'solo',
      isFallbackSolo: true,
      customRemakeCount: customStats.excludedRemakeCount,
    };
  }

  return {
    ...customStats,
    modeType: 'none',
    isFallbackSolo: false,
    customRemakeCount: customStats.excludedRemakeCount,
  };
}

const TIER_ORDER = [
  ['王者', 10],
  ['宗师', 9],
  ['大师', 8],
  ['钻石', 7],
  ['翡翠', 6],
  ['铂金', 5],
  ['白金', 5],
  ['黄金', 4],
  ['白银', 3],
  ['青铜', 2],
  ['黄铜', 2],
  ['黑铁', 1],
];

const DIVISION_MAP = {
  'Ⅰ': 4,
  I: 4,
  '1': 4,
  'Ⅱ': 3,
  II: 3,
  '2': 3,
  'Ⅲ': 2,
  III: 2,
  '3': 2,
  'Ⅳ': 1,
  IV: 1,
  '4': 1,
};

export function getTierRankScore(tierStr, winPoint = 0) {
  const clean = String(tierStr || '').trim();
  if (!clean || clean === '-' || clean === '--' || clean.includes('无段位') || clean.includes('未定级')) {
    return 0;
  }

  let tierVal = 0;
  for (const [label, score] of TIER_ORDER) {
    if (clean.includes(label)) {
      tierVal = score;
      break;
    }
  }
  if (tierVal === 0) return 0;

  // 大师 / 宗师 / 王者 have no subdivision
  let divVal = 4;
  if (tierVal < 8) {
    const divMatch = clean.match(/(Ⅳ|Ⅲ|Ⅱ|Ⅰ|IV|III|II|I|[1-4])\s*$/);
    if (divMatch) {
      divVal = DIVISION_MAP[divMatch[1]] ?? 1;
    } else {
      divVal = 1;
    }
  }

  const lpNum = Number(winPoint);
  const lp = Number.isFinite(lpNum) && lpNum > 0 ? Math.min(lpNum, 9999) : 0;
  return tierVal * 100000 + divVal * 10000 + lp;
}

export function getTierKey(tierStr) {
  const clean = String(tierStr || '').trim();
  if (clean.includes('王者')) return 'challenger';
  if (clean.includes('宗师')) return 'grandmaster';
  if (clean.includes('大师')) return 'master';
  if (clean.includes('钻石')) return 'diamond';
  if (clean.includes('翡翠')) return 'emerald';
  if (clean.includes('铂金') || clean.includes('白金')) return 'platinum';
  if (clean.includes('黄金')) return 'gold';
  if (clean.includes('白银')) return 'silver';
  if (clean.includes('青铜') || clean.includes('黄铜')) return 'bronze';
  if (clean.includes('黑铁')) return 'iron';
  return 'unranked';
}

function isSoloDuoType(typeStr) {
  const clean = String(typeStr || '').trim();
  if (!clean) return false;
  if (clean.includes('灵活') || clean.includes('经典') || clean.includes('大乱斗')) {
    return false;
  }
  if (clean.includes('单双排')) return true;
  if (/^S\d+排位赛$/.test(clean)) return true;
  return false;
}

export function parseSoloRankHistory(battleInfo) {
  const list = Array.isArray(battleInfo?.mapOneInfoList) ? battleInfo.mapOneInfoList : [];
  const history = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '').trim();
    if (!isSoloDuoType(type)) continue;

    const rawTier = String(item.tier || '').trim();
    const winPointNum = Number(item.winPoint);
    const winPoint = Number.isFinite(winPointNum) ? winPointNum : 0;
    const rankScore = getTierRankScore(rawTier, winPoint);
    const hasRank = rankScore > 0;
    const wins = Number(item.wins) || 0;
    const losses = Number(item.losses) || 0;
    const total = Number(item.total) || wins + losses;
    const rateNum = Number(item.rate);
    const rate = Number.isFinite(rateNum)
      ? roundTo(rateNum, 1)
      : total > 0
        ? roundTo((wins / total) * 100, 1)
        : 0;

    if (!hasRank && total === 0) continue;

    const season = type.replace(/单双排$/, '').replace(/排位赛$/, '').trim() || type;

    history.push({
      season,
      type,
      tier: hasRank ? rawTier : '未定级',
      tierKey: getTierKey(rawTier),
      winPoint,
      wins,
      losses,
      total,
      rate,
      hasRank,
      rankScore,
    });
  }

  const nowSeason = battleInfo?.seasonInfoMap?.nowSeason || null;
  const nowTierId = nowSeason?.tierId;
  const hasNowRank =
    nowSeason &&
    nowTierId !== 255 &&
    nowTierId != null &&
    getTierRankScore(nowSeason.tier, nowSeason.winPoint) > 0;

  let current = null;
  if (hasNowRank) {
    const nowWins = Number(nowSeason.wins) || 0;
    const nowTotal = Number(nowSeason.total) || 0;
    const nowLosses = Number(nowSeason.losses) ?? Math.max(0, nowTotal - nowWins);
    const nowWp = Number(nowSeason.winPoint) || 0;
    const nowRate = String(nowSeason.rate || (nowTotal > 0 ? `${roundTo((nowWins / nowTotal) * 100, 1)}%` : '0%'));
    current = {
      tier: String(nowSeason.tier).trim(),
      tierKey: getTierKey(nowSeason.tier),
      winPoint: nowWp,
      wins: nowWins,
      losses: nowLosses,
      total: nowTotal,
      rate: nowRate,
      tierId: nowTierId,
      rankScore: getTierRankScore(nowSeason.tier, nowWp),
    };
  }

  let highest = null;
  for (const entry of history) {
    if (!entry.hasRank) continue;
    if (!highest || entry.rankScore > highest.rankScore) {
      highest = entry;
    }
  }

  if (!highest && current) {
    highest = {
      season: '当前赛季',
      type: '当前赛季单双排',
      tier: current.tier,
      tierKey: current.tierKey,
      winPoint: current.winPoint,
      wins: current.wins,
      losses: current.losses,
      total: current.total,
      rate: parseFloat(current.rate) || 0,
      hasRank: true,
      rankScore: current.rankScore,
    };
  }

  return {
    highest,
    current,
    history,
  };
}

/**
 * Parse raw match list for lol-ledger settlement picker:
 * keeps ALL matches in reverse-chronological order with custom/remake flags
 * so the caller can default to 新模式 (五子登科=胜 / 满载SUV=负, excluding 重开局)
 * and optionally toggle to show all modes.
 */
export function parseMatchListForSettle(data) {
  const list = Array.isArray(data) ? data : [];
  const matches = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;

    const rawTitle = String(item.title || '');
    const titleBeforeBr = stripHtml(rawTitle.split(/<br\s*\/?>/i)[0] || '');
    const titleClean = stripHtml(rawTitle);
    const battleTypeClean = stripHtml(item.battleTypeStr || '');
    const modeText = `${titleClean} ${battleTypeClean}`.trim();
    const titleTimeRaw = stripHtml(item.titleTime || '');
    const endType = stripHtml(item.wasSurrenderStr || '');

    const isCustom = modeText.includes('新模式');
    const isRemake =
      modeText.includes('重开局') ||
      titleTimeRaw.includes('重开局') ||
      endType.includes('重开局');

    let result = null;
    let modeLabel = '';

    if (isCustom) {
      if (modeText.includes('五子登科')) {
        result = 'win';
        modeLabel = '五子登科';
      } else if (modeText.includes('满载SUV')) {
        result = 'loss';
        modeLabel = '满载SUV';
      } else {
        modeLabel = '新模式';
      }
    } else {
      modeLabel = titleBeforeBr.replace(/-?\s*用时\s*[^\s<)）(（]+/, '').trim() || battleTypeClean || '其他模式';
      const isWinFlag = Number(item.isWin);
      if (isWinFlag === 1) {
        result = 'win';
      } else if (isWinFlag === 2) {
        result = 'loss';
      } else if (/胜\s*$/.test(titleTimeRaw)) {
        result = 'win';
      } else if (/败\s*$/.test(titleTimeRaw)) {
        result = 'loss';
      }
    }

    const gameId = item.gameId != null ? String(item.gameId).trim() : '';
    const championId = item.championId != null ? String(item.championId) : '';
    const championIcon = getChampionIconUrl(championId);
    const { score, kills, deaths, assists, rawText } = parseScoreKda(item);
    const role = parseRoleFromTimeText(titleTimeRaw);
    const roleLabel = normalizeRoleLabel(role);
    const timeText = parseCleanTimestamp(titleTimeRaw);
    const durationText = parseDurationText(titleBeforeBr || modeText);
    const supportsDetail = Boolean(gameId && !gameId.includes('0123456789'));

    matches.push({
      gameId,
      isCustom,
      isRemake,
      supportsDetail,
      result,
      modeLabel,
      rawModeText: titleBeforeBr || modeText,
      timeText,
      durationText,
      role,
      roleLabel,
      endType,
      championId,
      championIcon,
      score,
      kills,
      deaths,
      assists,
      rawText,
    });
  }

  return matches;
}

/**
 * Parse findOrderDetailInfoAll resp.data into winner/loser player lists.
 * Matches vippc.html contract:
 * - detailInfo.win === 'Win' || detailInfo.win === 'LeaverWin' => winners
 * - otherwise => losers
 * - display name prefers nickNameStr (contains full Riot ID with #tag)
 */
export function parseMatchDetail(respData, fallbackAreaId = 1) {
  const data = respData && typeof respData === 'object' ? respData : {};
  const gameMode = String(data.gameMode || '');
  const rawList = data.wgBattleDetailInfo;
  const entries = Array.isArray(rawList)
    ? rawList
    : rawList && typeof rawList === 'object'
      ? Object.values(rawList)
      : [];

  const winners = [];
  const losers = [];

  for (const row of entries) {
    if (!row || typeof row !== 'object') continue;
    const rawDisplay = stripHtml(row.nickNameStr || '');
    const rawNick = stripHtml(row.nickName || '');
    const name = rawDisplay || rawNick;
    if (!name) continue;

    const winFlag = String(row.win || '');
    const isWin = winFlag === 'Win' || winFlag === 'LeaverWin';
    const isLeaver = winFlag === 'LeaverWin' || winFlag === 'LeaverFail';
    const championId = row.detailChampionId != null ? String(row.detailChampionId) : '';
    const translateAreaId = Number(row.translateAreaId) || Number(fallbackAreaId) || 1;
    const scoreNum =
      row.scoreInfoNum != null && row.scoreInfoNum !== '' && Number.isFinite(Number(row.scoreInfoNum))
        ? Number(row.scoreInfoNum)
        : null;

    const playerItem = {
      name,
      rawNickName: rawNick,
      championId,
      championIcon: getChampionIconUrl(championId),
      scoreInfo: stripHtml(row.scoreInfo || ''),
      scoreNum,
      openId: String(row.openIdNow || ''),
      areaId: translateAreaId,
      isMvp: String(row.wasMvp || '') === '1',
      isSvp: String(row.wasSvp || '') === '1',
      isLeaver,
    };

    if (isWin) winners.push(playerItem);
    else losers.push(playerItem);
  }

  let winSummary = null;
  let lossSummary = null;
  const teamDetails = Array.isArray(data.teamDetails) ? data.teamDetails : [];
  for (const team of teamDetails) {
    if (!team || typeof team !== 'object') continue;
    const summary = {
      kills: Number(team.totalKills) || 0,
      deaths: Number(team.totalDeaths) || 0,
      assists: Number(team.totalAssists) || 0,
      goldEarned: Number(team.totalGoldEarned) || 0,
      isSurrender: Number(team.isSurrender) === 1,
    };
    if (team.win === 'Win') winSummary = summary;
    else lossSummary = summary;
  }

  return {
    gameMode,
    winners,
    losers,
    teamSummary: {
      win: winSummary,
      loss: lossSummary,
    },
  };
}

