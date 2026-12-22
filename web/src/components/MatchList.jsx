import React from 'react';

export default function MatchList({ matches }) {
  if (!matches || matches.length === 0) {
    return <div className="match-list-empty">暂无有效自定义对局记录</div>;
  }

  return (
    <div className="match-list">
      {matches.map((m, idx) => {
        const isWin = m.result === 'win';
        return (
          <div
            key={`${m.gameId || 'g'}-${idx}`}
            className={`match-row ${isWin ? 'match-win' : 'match-loss'}`}
          >
            <div className="match-champ">
              {m.championIcon ? (
                <img
                  src={m.championIcon}
                  alt=""
                  className="match-champ-icon"
                  loading="lazy"
                  onError={(e) => {
                    e.currentTarget.style.visibility = 'hidden';
                  }}
                />
              ) : (
                <div className="match-champ-placeholder" />
              )}
            </div>

            <div className="match-main">
              <div className="match-top-line">
                <span className={`result-badge ${isWin ? 'badge-win' : 'badge-loss'}`}>
                  {isWin ? '胜' : '败'} · {m.modeLabel}
                </span>
                {m.role && <span className="match-tag">【{m.role}】</span>}
                {m.endType && <span className="match-endtype">{m.endType}</span>}
              </div>
              <div className="match-bottom-line">
                <span className="match-time tabular">{m.timeText || '--'}</span>
                {m.durationText && <span className="match-duration">用时 {m.durationText}</span>}
              </div>
            </div>

            <div className="match-score-col tabular">
              <div className="match-score">{m.score != null ? m.score.toFixed(2) : '--'}</div>
              <div className="match-kda">
                {m.kills != null ? `${m.kills} / ${m.deaths} / ${m.assists}` : m.rawText || '--'}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
