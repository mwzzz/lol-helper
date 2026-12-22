import React from 'react';
import PlayerCard from './PlayerCard.jsx';

export default function TeamColumn({
  team,
  title,
  slots,
  allCount,
  onNicknameChange,
  onClearSlot,
  onRetrySlot,
  onOpenRankModal,
}) {
  const filledCount = slots.filter((s) => s.nickname.trim().length > 0).length;

  return (
    <section className={`team-column team-col-${team}`}>
      <div className={`team-header team-header-${team}`}>
        <div className="team-title-wrap">
          <span className="team-dot" />
          <h2 className="team-title">{title}</h2>
        </div>
        <span className="team-count tabular">{filledCount} / 5 人</span>
      </div>

      <div className="team-cards">
        {slots.map((slot, idx) => (
          <PlayerCard
            key={slot.id}
            team={team}
            slotIndex={idx}
            slot={slot}
            allCount={allCount}
            onNicknameChange={(val) => onNicknameChange(team, idx, val)}
            onClearSlot={() => onClearSlot(team, idx)}
            onRetrySlot={(force) => onRetrySlot(team, idx, force)}
            onOpenRankModal={onOpenRankModal}
          />
        ))}
      </div>
    </section>
  );
}
