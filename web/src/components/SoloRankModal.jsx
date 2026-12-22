import React from 'react';
import { X, Trophy, Award } from 'lucide-react';

export default function SoloRankModal({ player, onClose }) {
  if (!player) return null;

  const { nickname, areaName, soloRank } = player;
  const highest = soloRank?.highest || null;
  const current = soloRank?.current || null;
  const history = Array.isArray(soloRank?.history) ? soloRank.history : [];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-rank" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="rank-modal-title-wrap">
            <h3>历史单双排段位</h3>
            <span className="rank-modal-player">
              {nickname}
              {areaName ? ` · ${areaName}` : ''}
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="rank-summary-grid">
          <div className={`rank-summary-card tier-surface-${highest?.tierKey || 'unranked'}`}>
            <div className="rank-summary-label">
              <Trophy size={14} />
              <span>历史最高段位</span>
            </div>
            {highest ? (
              <>
                <div className="rank-summary-value">
                  {highest.tier}
                  <span className="rank-summary-lp tabular"> {highest.winPoint}点</span>
                </div>
                <div className="rank-summary-meta tabular">
                  {highest.season} · {highest.wins}胜 {highest.losses}负 ({highest.rate}%)
                </div>
              </>
            ) : (
              <div className="rank-summary-empty">暂无单双排历史记录</div>
            )}
          </div>

          <div className={`rank-summary-card tier-surface-${current?.tierKey || 'unranked'}`}>
            <div className="rank-summary-label">
              <Award size={14} />
              <span>当前赛季单双排</span>
            </div>
            {current ? (
              <>
                <div className="rank-summary-value">
                  {current.tier}
                  <span className="rank-summary-lp tabular"> {current.winPoint}点</span>
                </div>
                <div className="rank-summary-meta tabular">
                  {current.wins}胜 {current.losses}负 ({current.rate})
                </div>
              </>
            ) : (
              <div className="rank-summary-empty">本赛季暂无定级</div>
            )}
          </div>
        </div>

        <div className="rank-history-section">
          <div className="rank-history-heading">历赛季单双排明细（共 {history.length} 个赛季）</div>
          {history.length === 0 ? (
            <div className="rank-history-empty">该玩家暂无历史单双排对局记录</div>
          ) : (
            <div className="rank-table-wrap">
              <table className="rank-table tabular">
                <thead>
                  <tr>
                    <th>赛季</th>
                    <th>段位</th>
                    <th>胜点</th>
                    <th>场次</th>
                    <th>胜 / 负</th>
                    <th>胜率</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((item, idx) => {
                    const isPeak =
                      highest &&
                      item.hasRank &&
                      item.type === highest.type &&
                      item.rankScore === highest.rankScore;
                    return (
                      <tr key={`${item.type}-${idx}`} className={isPeak ? 'rank-row-peak' : ''}>
                        <td className="rank-col-season">
                          <span>{item.season}</span>
                          {isPeak && <span className="peak-tag">最高</span>}
                        </td>
                        <td>
                          <span className={`tier-chip tier-${item.tierKey || 'unranked'}`}>
                            {item.tier}
                          </span>
                        </td>
                        <td>{item.hasRank ? `${item.winPoint}点` : '--'}</td>
                        <td>{item.total}</td>
                        <td>
                          <span className="text-win">{item.wins}</span>
                          <span className="sep"> / </span>
                          <span className="text-loss">{item.losses}</span>
                        </td>
                        <td>{item.total > 0 ? `${item.rate}%` : '--'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
