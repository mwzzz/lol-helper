import React from 'react';
import { normalizeHonorKey } from '../api.js';

function calcTeamAverage(slots) {
  const valid = slots.filter(
    (s) => s.status === 'ok' && s.data?.stats && s.data.stats.validCount > 0 && s.data.stats.winRate != null,
  );
  if (valid.length === 0) {
    return { avgWinRate: null, samplePlayers: 0, fallbackSoloPlayers: 0, totalValidGames: 0 };
  }
  const sum = valid.reduce((acc, s) => acc + s.data.stats.winRate, 0);
  const totalValidGames = valid.reduce((acc, s) => acc + s.data.stats.validCount, 0);
  const fallbackSoloPlayers = valid.filter((s) => s.data.stats.isFallbackSolo).length;
  return {
    avgWinRate: Math.round((sum / valid.length) * 10) / 10,
    samplePlayers: valid.length,
    fallbackSoloPlayers,
    totalValidGames,
  };
}

function calcHonorTeamAverage(slots, honorsMap) {
  const matched = [];
  for (const s of slots) {
    const key = normalizeHonorKey(s.nickname);
    if (!key || !honorsMap) continue;
    const entry = honorsMap[key];
    if (entry && entry.games > 0) {
      matched.push(entry);
    }
  }
  if (matched.length === 0) {
    return { avgWinRate: null, avgScore: null, samplePlayers: 0, totalValidGames: 0 };
  }
  const wrSum = matched.reduce((acc, e) => acc + Number(e.winRate || 0), 0);
  const scoreSum = matched.reduce((acc, e) => acc + Number(e.score || 0), 0);
  const totalValidGames = matched.reduce((acc, e) => acc + Number(e.games || 0), 0);
  return {
    avgWinRate: Math.round((wrSum / matched.length) * 10) / 10,
    avgScore: Math.round(scoreSum / matched.length),
    samplePlayers: matched.length,
    totalValidGames,
  };
}

function formatTeamMeta(stat) {
  if (stat.samplePlayers === 0) return '暂无有效数据';
  const soloNote = stat.fallbackSoloPlayers > 0 ? `（含 ${stat.fallbackSoloPlayers} 人单双排）` : '';
  return `${stat.samplePlayers} 人有数据${soloNote} · 共 ${stat.totalValidGames} 场`;
}

function formatHonorMeta(stat, scoreName) {
  if (stat.samplePlayers === 0) return '暂无内战记录';
  return `${stat.samplePlayers} 人上榜 · 均分 ${stat.avgScore} ${scoreName} · 共 ${stat.totalValidGames} 局`;
}

export default function TeamComparisonBar({
  blueSlots,
  redSlots,
  showHonors = false,
  honorsMap = null,
  honorsMeta = null,
}) {
  const scoreName = honorsMeta?.scoreName || '极光分';
  const blue = showHonors ? calcHonorTeamAverage(blueSlots, honorsMap) : calcTeamAverage(blueSlots);
  const red = showHonors ? calcHonorTeamAverage(redSlots, honorsMap) : calcTeamAverage(redSlots);

  if (blue.avgWinRate == null && red.avgWinRate == null) {
    return null;
  }

  const blueShare =
    blue.avgWinRate != null && red.avgWinRate != null && blue.avgWinRate + red.avgWinRate > 0
      ? (blue.avgWinRate / (blue.avgWinRate + red.avgWinRate)) * 100
      : blue.avgWinRate != null
        ? 100
        : 0;

  return (
    <section className="comparison-card" aria-label="双方阵营胜率对比">
      <div className="comparison-side blue">
        <span className="comparison-team">蓝方均胜率</span>
        <span className="comparison-value tabular">
          {blue.avgWinRate != null ? `${blue.avgWinRate.toFixed(1)}%` : '--'}
        </span>
        <span className="comparison-meta">
          {showHonors ? formatHonorMeta(blue, scoreName) : formatTeamMeta(blue)}
        </span>
      </div>

      <div className="comparison-bar-wrap">
        <div className="comparison-bar">
          <div className="comparison-bar-blue" style={{ width: `${blueShare}%` }} />
          <div className="comparison-bar-red" style={{ width: `${100 - blueShare}%` }} />
        </div>
        <span className="comparison-bar-label">
          {showHonors
            ? `${honorsMeta?.merchantName || '极光电竞'}荣誉榜平均胜率对比（免费 · 仅看内战数据）`
            : '有效对局平均胜率对比（无自定义时回退单双排）'}
        </span>
      </div>

      <div className="comparison-side red">
        <span className="comparison-meta">
          {showHonors ? formatHonorMeta(red, scoreName) : formatTeamMeta(red)}
        </span>
        <span className="comparison-value tabular">
          {red.avgWinRate != null ? `${red.avgWinRate.toFixed(1)}%` : '--'}
        </span>
        <span className="comparison-team">红方均胜率</span>
      </div>
    </section>
  );
}
