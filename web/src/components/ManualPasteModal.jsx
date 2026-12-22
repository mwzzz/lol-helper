import React, { useState } from 'react';
import { X } from 'lucide-react';

export default function ManualPasteModal({ open, onClose, onImport }) {
  const [text, setText] = useState('');

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const lines = text
      .split(/[\r\n,，]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (lines.length === 0) return;
    onImport(lines);
    setText('');
    onClose();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>手动批量导入玩家 ID</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <p className="modal-desc">
            每行输入一个游戏 ID（支持带 <code>#编号</code>），最多 10 个：前 5 个自动填入<strong>蓝方</strong>，后 5 个自动填入<strong>红方</strong>。
          </p>
          <textarea
            className="modal-textarea"
            rows={10}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'玩家A#12345\n玩家B#23456\n玩家C#34567\n...'}
            autoFocus
          />
          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn btn-primary">
              填入房间列表
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
