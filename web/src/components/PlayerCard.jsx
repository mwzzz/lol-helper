import React, { useState } from 'react';
import {
  RefreshCw,
  ChevronDown,
  ChevronUp,
  X,
  AlertCircle,
  AlertTriangle,
  EyeOff,
  Inbox,
  Trophy,
} from 'lucide-react';
import MatchList from './MatchList.jsx';

function getWinRateClass(winRate) {
  if (winRate == null) return 'wr-neutral';
  if (winRate >= 60) return 'wr-high';
  if (winRate >= 50) return 'wr-mid';
  if (winRate >= 45) return 'wr-warn';
  return 'wr-low';
}

function formatHonorTime(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (m) return `${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
  return String(iso).slice(0, 16).replace('T', ' ');
}

export default function PlayerCard({
  team,
  slotIndex,
  slot,
  allCount,
  showHonors = false,
  honorsLoading = false,
  honorEntry,
  honorsMeta = null,
  onNicknameChange,
  onClearSlot,
  onRetrySlot,
  onOpenRankModal,
}) {
  const [expanded, setExpanded] = useState(false);

  const hasName = slot.nickname.trim().length > 0;
  const stats = slot.data?.stats;
  const profile = slot.data?.profile;
  const soloRank = profile?.soloRank;
  const highestRank = soloRank?.highest || null;
  const validCount = stats?.validCount ?? 0;
  const isFallbackSolo = Boolean(stats?.isFallbackSolo || stats?.modeType === 'solo');
  const scoreName = honorsMeta?.scoreName || '极光分';

  return (
    <article className={`player-card team-${team} ${!showHonors && isFallbackSolo ? 'card-solo-fallback' : ''} ${showHonors ? 'card-honors-mode' : ''}`}>
      <div className="player-header">
        <span className="slot-index tabular">{slotIndex + 1}</span>
        {!showHonors && profile?.iconUrl ? (
          <img
            src={profile.iconUrl}
            alt=""
            className="player-avatar"
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        ) : null}

        <div className="player-input-wrap">
          <input
            type="text"
            className="player-input"
            value={slot.nickname}
            placeholder="输入游戏 ID（如 玩家名#12345）"
            onChange={(e) => onNicknameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hasName) {
                onRetrySlot(true);
              }
            }}
          />
          <div className="player-badges">
            {slot.isSelf && <span className="mini-badge badge-self">我</span>}
            {!showHonors && profile?.areaName && (
              <span className="mini-badge badge-area">{profile.areaName}</span>
            )}
          </div>
        </div>

        <div className="player-actions">
          {hasName && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => onRetrySlot(true)}
              disabled={slot.status === 'loading'}
              title={
                showHonors
                  ? '刷新该玩家极光荣誉榜 + 常用英雄/位置（跳过缓存）'
                  : '重新查询该玩家（跳过缓存）'
              }
            >
              <RefreshCw size={14} className={slot.status === 'loading' ? 'spin' : ''} />
            </button>
          )}
          {hasName && (
            <button
              type="button"
              className="icon-btn icon-btn-muted"
              onClick={() => {
                setExpanded(false);
                onClearSlot();
              }}
              title="清除此栏位"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {showHonors ? (
        <div className="honor-only-panel">
          {!hasName && (
            <div className="player-placeholder">
              等待识别房间或手动输入 ID（极光荣誉榜模式）
            </div>
          )}

          {hasName && honorsLoading && honorEntry === undefined && (
            <div className="player-skeleton" aria-label="荣誉榜加载中">
              <div className="skel skel-lg" />
              <div className="skel skel-md" />
            </div>
          )}

          {hasName && !honorsLoading && honorEntry === undefined && (
            <div className="player-placeholder">
              已填入玩家，点击顶部「查询荣誉榜」获取荣誉榜数据 + 常用英雄/位置
            </div>
          )}

          {hasName && honorEntry === null && (
            <div className="player-state state-muted">
              <Inbox size={16} />
              <span>极光荣誉榜：暂无内战记录</span>
              <button type="button" className="link-btn" onClick={() => onRetrySlot(true)}>
                刷新
              </button>
            </div>
          )}

          {hasName && honorEntry && (
            <div
              className={`honor-only-body ${honorEntry.isRanked ? `honor-tier-${honorEntry.tier}` : 'honor-tier-unranked'}`}
            >
              <div className="honor-only-top">
                <div className="honor-main">
                  {honorEntry.tierIcon ? (
                    <img
                      src={honorEntry.tierIcon}
                      alt={honorEntry.tierLabel}
                      className="honor-icon-lg"
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <Trophy size={16} className="honor-fallback-icon" />
                  )}
                  <span className="honor-tier-badge-lg">
                    {honorEntry.isRanked
                      ? honorEntry.tierLabel
                      : `定级 ${honorEntry.games}/${honorEntry.minGames}`}
                  </span>
                  {honorEntry.isRanked && honorEntry.rank != null && (
                    <span className="honor-rank tabular">#{honorEntry.rank}</span>
                  )}
                  {!honorEntry.isRanked && honorEntry.provisionalTierLabel && (
                    <span className="honor-rank">暂定{honorEntry.provisionalTierLabel}</span>
                  )}
                </div>

                <div className="honor-score-pill tabular">
                  <span>{scoreName}</span>
                  <b>{honorEntry.score}</b>
                </div>
              </div>

              <div className="stats-main-row honor-stats-row">
                <div className="winrate-block">
                  <div className={`winrate-number tabular ${getWinRateClass(honorEntry.winRate)}`}>
                    {honorEntry.winRate != null ? `${Number(honorEntry.winRate).toFixed(1)}%` : '--'}
                  </div>
                  <div className="winrate-sub tabular">
                    <span className="text-win">{honorEntry.wins}胜</span>
                    <span className="sep">·</span>
                    <span className="text-loss">{honorEntry.losses}负</span>
                    <span className="sub-count">（共 {honorEntry.games} 局）</span>
                  </div>
                </div>

                <div className="metrics-block tabular">
                  <div className="metric-item">
                    <span className="metric-label">净胜场</span>
                    <span
                      className={`metric-val ${
                        honorEntry.netWins > 0
                          ? 'text-win'
                          : honorEntry.netWins < 0
                            ? 'text-loss'
                            : ''
                      }`}
                    >
                      {honorEntry.netWins > 0 ? `+${honorEntry.netWins}` : honorEntry.netWins}
                    </span>
                  </div>
                  <div className="metric-item">
                    <span className="metric-label">当前状态</span>
                    <span className="metric-val">
                      {Math.abs(honorEntry.currentStreak) >= 2 ? (
                        <span
                          className={`streak-badge honor-streak-inline ${
                            honorEntry.currentStreak > 0 ? 'streak-win' : 'streak-loss'
                          }`}
                        >
                          {Math.abs(honorEntry.currentStreak)}连{honorEntry.currentStreak > 0 ? '胜' : '败'}
                        </span>
                      ) : honorEntry.currentStreak === 1 ? (
                        '1胜'
                      ) : honorEntry.currentStreak === -1 ? (
                        '1负'
                      ) : (
                        '--'
                      )}
                    </span>
                  </div>
                  <div className="metric-item">
                    <span className="metric-label">最高连胜</span>
                    <span className="metric-val">
                      {honorEntry.maxWinStreak > 0 ? `${honorEntry.maxWinStreak}连胜` : '--'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="honor-only-foot tabular">
                <span>
                  {honorsMeta?.merchantName || '极光电竞'} · {honorsMeta?.periodLabel || '本赛季'}
                </span>
                {honorEntry.lastPlayedAt && (
                  <span>最近内战：{formatHonorTime(honorEntry.lastPlayedAt)}</span>
                )}
              </div>
            </div>
          )}

          {hasName && slot.status === 'loading' && (
            <div className="honor-meta-section honor-meta-state">
              <div className="player-skeleton" aria-label="正在获取常用英雄与位置">
                <div className="skel skel-md" />
                <div className="skel skel-sm" />
              </div>
            </div>
          )}

          {hasName && slot.status === 'not_found_or_private' && (
            <div className="honor-meta-section honor-meta-state">
              <div className="player-state state-muted">
                <EyeOff size={15} />
                <span>常用英雄/位置：{slot.message || '战绩隐藏或未找到该玩家'}</span>
                <button type="button" className="link-btn" onClick={() => onRetrySlot(true)}>
                  重试
                </button>
              </div>
            </div>
          )}

          {hasName && slot.status === 'error' && (
            <div className="honor-meta-section honor-meta-state">
              <div className="player-state state-error">
                <AlertCircle size={15} />
                <span className="state-msg">常用英雄/位置：{slot.message || '获取失败'}</span>
                <button type="button" className="link-btn" onClick={() => onRetrySlot(true)}>
                  重试
                </button>
              </div>
            </div>
          )}

          {hasName && slot.status === 'ok' && stats && validCount === 0 && (
            <div className="honor-meta-section honor-meta-state">
              <div className="player-state state-muted">
                <Inbox size={15} />
                <span>近 {slot.data?.queriedCount || allCount} 场无有效自定义或单双排对局，暂无英雄/位置统计</span>
              </div>
            </div>
          )}

          {hasName &&
            slot.status === 'ok' &&
            stats &&
            ((stats.topChampions && stats.topChampions.length > 0) ||
              (stats.topRoles && stats.topRoles.length > 0)) && (
              <div className="honor-meta-section">
                <div className="honor-meta-caption">
                  常用英雄与位置（来自近 {stats.validCount} 场{isFallbackSolo ? '单双排' : '自定义'}对局）
                </div>
                <div className="champs-and-roles">
                  {stats.topChampions && stats.topChampions.length > 0 && (
                    <div className="meta-line">
                      <span className="mini-label">常用英雄</span>
                      <div className="top-champs">
                        {stats.topChampions.map((c) => (
                          <div
                            key={c.championId}
                            className="champ-pill"
                            title={`${c.games}场 · ${c.wins}胜${c.losses}负 (${c.winRate}%)`}
                          >
                            <img
                              src={c.championIcon}
                              alt=""
                              className="champ-pill-icon"
                              loading="lazy"
                              onError={(e) => {
                                e.currentTarget.style.visibility = 'hidden';
                              }}
                            />
                            <span className="champ-pill-text tabular">
                              {c.games}场 {Math.round(c.winRate)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {stats.topRoles && stats.topRoles.length > 0 && (
                    <div className="meta-line">
                      <span className="mini-label">常用位置</span>
                      <div className="top-roles">
                        {stats.topRoles.map((r) => (
                          <span
                            key={r.label}
                            className={`role-pill role-${r.role}`}
                            title={`${r.label}：${r.games}场 · ${r.wins}胜${r.losses}负 (${r.winRate}%)`}
                          >
                            <span className="role-pill-name">{r.label}</span>
                            <span className="role-pill-stat tabular">
                              {r.games}场 {Math.round(r.winRate)}%
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
        </div>
      ) : (
        <>
          {slot.status === 'idle' && (
            <div className="player-placeholder">
              {hasName ? '已填入玩家，点击顶部「开始查询」获取自定义战绩' : '等待识别房间或手动输入 ID'}
            </div>
          )}

          {slot.status === 'loading' && (
            <div className="player-skeleton" aria-label="加载中">
              <div className="skel skel-lg" />
              <div className="skel skel-md" />
              <div className="skel skel-sm" />
            </div>
          )}

          {slot.status === 'not_found_or_private' && (
            <div className="player-state state-muted">
              <EyeOff size={16} />
              <span>{slot.message || '战绩隐藏或未找到该玩家'}</span>
              <button type="button" className="link-btn" onClick={() => onRetrySlot(true)}>
                重试
              </button>
            </div>
          )}

          {slot.status === 'error' && (
            <div className="player-state state-error">
              <AlertCircle size={16} />
              <span className="state-msg">{slot.message || '查询失败，请重试'}</span>
              <button type="button" className="link-btn" onClick={() => onRetrySlot(true)}>
                重试
              </button>
            </div>
          )}

          {slot.status === 'ok' && (
            <div className="solo-rank-strip">
              <button
                type="button"
                className={`solo-rank-btn tier-${highestRank?.tierKey || 'unranked'}`}
                onClick={() =>
                  onOpenRankModal({
                    nickname: profile?.name || slot.nickname,
                    areaName: profile?.areaName || '',
                    soloRank: soloRank || { highest: null, current: null, history: [] },
                  })
                }
                title="点击查看历赛季单双排段位"
              >
                <Trophy size={13} />
                <span className="solo-rank-label">单双排最高</span>
                <span className="solo-rank-value tabular">
                  {highestRank ? `${highestRank.tier} ${highestRank.winPoint}点` : '暂无记录'}
                </span>
                <span className="solo-rank-hint">查看历史</span>
              </button>
            </div>
          )}

          {slot.status === 'ok' && stats && validCount === 0 && (
            <div className="player-state state-muted">
              <Inbox size={16} />
              <span>
                近 {slot.data?.queriedCount || allCount} 场无有效自定义或单双排对局
                {stats.excludedRemakeCount > 0 ? `（已排除 ${stats.excludedRemakeCount} 场重开局）` : ''}
              </span>
            </div>
          )}

          {slot.status === 'ok' && stats && validCount > 0 && (
            <div className="player-stats">
              {isFallbackSolo && (
                <div className="solo-fallback-banner">
                  <AlertTriangle size={14} />
                  <span>
                    近 {slot.data?.queriedCount || allCount} 场无自定义内战，以下为
                    <strong>单双排对局统计（非自定义内战）</strong>
                  </span>
                </div>
              )}

              <div className="stats-main-row">
                <div className="winrate-block">
                  <div className={`winrate-number tabular ${getWinRateClass(stats.winRate)}`}>
                    {stats.winRate != null ? `${stats.winRate.toFixed(1)}%` : '--'}
                  </div>
                  <div className="winrate-sub tabular">
                    <span className="text-win">{stats.wins}胜</span>
                    <span className="sep">·</span>
                    <span className="text-loss">{stats.losses}负</span>
                    <span className="sub-count">（共 {validCount} 场）</span>
                  </div>
                </div>

                <div className="metrics-block tabular">
                  <div className="metric-item">
                    <span className="metric-label">场均评分</span>
                    <span className="metric-val">
                      {stats.avgScore != null ? stats.avgScore.toFixed(2) : '--'}
                    </span>
                  </div>
                  <div className="metric-item">
                    <span className="metric-label">场均 KDA</span>
                    <span className="metric-val">
                      {stats.kdaRatio != null ? stats.kdaRatio.toFixed(2) : '--'}
                    </span>
                  </div>
                  <div className="metric-item metric-wide">
                    <span className="metric-label">场均战绩</span>
                    <span className="metric-kda">
                      {stats.avgKills != null
                        ? `${stats.avgKills} / ${stats.avgDeaths} / ${stats.avgAssists}`
                        : '--'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="stats-secondary-row">
                <div className="form-wrap">
                  <span className="mini-label">近{stats.recentForm.length}场</span>
                  <div className="form-dots">
                    {stats.recentForm.map((r, i) => (
                      <span
                        key={i}
                        className={`form-dot ${r === 'W' ? 'dot-win' : 'dot-loss'}`}
                        title={
                          isFallbackSolo
                            ? r === 'W'
                              ? '单双排（胜）'
                              : '单双排（负）'
                            : r === 'W'
                              ? '五子登科（胜）'
                              : '满载SUV（负）'
                        }
                      >
                        {r === 'W' ? '胜' : '负'}
                      </span>
                    ))}
                  </div>
                  {stats.streak && stats.streak.count >= 2 && (
                    <span
                      className={`streak-badge ${
                        stats.streak.type === 'win' ? 'streak-win' : 'streak-loss'
                      }`}
                    >
                      {stats.streak.count}连{stats.streak.type === 'win' ? '胜' : '败'}
                    </span>
                  )}
                </div>
              </div>

              {((stats.topChampions && stats.topChampions.length > 0) ||
                (stats.topRoles && stats.topRoles.length > 0)) && (
                <div className="champs-and-roles">
                  {stats.topChampions && stats.topChampions.length > 0 && (
                    <div className="meta-line">
                      <span className="mini-label">常用英雄</span>
                      <div className="top-champs">
                        {stats.topChampions.map((c) => (
                          <div
                            key={c.championId}
                            className="champ-pill"
                            title={`${c.games}场 · ${c.wins}胜${c.losses}负 (${c.winRate}%)`}
                          >
                            <img
                              src={c.championIcon}
                              alt=""
                              className="champ-pill-icon"
                              loading="lazy"
                              onError={(e) => {
                                e.currentTarget.style.visibility = 'hidden';
                              }}
                            />
                            <span className="champ-pill-text tabular">
                              {c.games}场 {Math.round(c.winRate)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {stats.topRoles && stats.topRoles.length > 0 && (
                    <div className="meta-line">
                      <span className="mini-label">常用位置</span>
                      <div className="top-roles">
                        {stats.topRoles.map((r) => (
                          <span
                            key={r.label}
                            className={`role-pill role-${r.role}`}
                            title={`${r.label}：${r.games}场 · ${r.wins}胜${r.losses}负 (${r.winRate}%)`}
                          >
                            <span className="role-pill-name">{r.label}</span>
                            <span className="role-pill-stat tabular">
                              {r.games}场 {Math.round(r.winRate)}%
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="filter-note-row">
                <span>
                  已筛选近 {stats.fetchedCount} 场
                  {isFallbackSolo ? '（单双排）' : '（自定义）'}：排除 {stats.excludedRemakeCount} 场重开局 ·{' '}
                  {stats.excludedOtherModeCount} 场其他模式
                  {slot.data?.cached ? ' · 缓存' : ''}
                </span>
              </div>

              <button
                type="button"
                className="expand-btn"
                onClick={() => setExpanded((prev) => !prev)}
              >
                <span>
                  {expanded
                    ? '收起明细'
                    : `展开${isFallbackSolo ? '单双排' : '自定义'}对局明细 (${validCount})`}
                </span>
                {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {expanded && <MatchList matches={stats.matches} />}
            </div>
          )}
        </>
      )}
    </article>
  );
}
