import React from 'react';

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

function formatTeamMeta(stat) {
  if (stat.samplePlayers === 0) return '暂无有效数据';
  const soloNote = stat.fallbackSoloPlayers > 0 ? `（含 ${stat.fallbackSoloPlayers} 人单双排）` : '';
  return `${stat.samplePlayers} 人有数据${soloNote} · 共 ${stat.totalValidGames} 场`;
}

export default function TeamComparisonBar({ blueSlots, redSlots }) {
  const blue = calcTeamAverage(blueSlots);
  const red = calcTeamAverage(redSlots);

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
        <span className="comparison-meta">{formatTeamMeta(blue)}</span>
      </div>

      <div className="comparison-bar-wrap">
        <div className="comparison-bar">
          <div className="comparison-bar-blue" style={{ width: `${blueShare}%` }} />
          <div className="comparison-bar-red" style={{ width: `${100 - blueShare}%` }} />
        </div>
        <span className="comparison-bar-label">有效对局平均胜率对比（无自定义时回退单双排）</span>
      </div>

      <div className="comparison-side red">
        <span className="comparison-meta">{formatTeamMeta(red)}</span>
        <span className="comparison-value tabular">
          {red.avgWinRate != null ? `${red.avgWinRate.toFixed(1)}%` : '--'}
        </span>
        <span className="comparison-team">红方均胜率</span>
      </div>
    </section>
  );
}
