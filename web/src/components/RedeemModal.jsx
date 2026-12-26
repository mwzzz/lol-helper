import React, { useEffect, useState } from 'react';
import { X, Ticket, History, CheckCircle2, Copy, Check, AlertTriangle } from 'lucide-react';
import { fetchCreditLogs, redeemCreditCode } from '../api.js';

const AUTHOR_WECHAT = 'mwdec25';

const REASON_LABELS = {
  register_gift: '注册赠送',
  referral_reward: '邀请奖励',
  query_room: '整房查询',
  query_refund: '异常退还',
  redeem_code: '卡密兑换',
  admin_adjust: '管理员调整',
  admin_init: '初始化',
};

function formatTime(iso) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RedeemModal({ open, user, depletedNotice = false, onClose, onCreditsUpdated }) {
  const [tab, setTab] = useState('redeem');
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copiedWx, setCopiedWx] = useState(false);

  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    if (!open || tab !== 'logs') return;
    setLoadingLogs(true);
    fetchCreditLogs(50)
      .then((res) => setLogs(Array.isArray(res?.logs) ? res.logs : []))
      .catch(() => setLogs([]))
      .finally(() => setLoadingLogs(false));
  }, [open, tab]);

  if (!open) return null;

  const isZero = (user?.credits ?? 0) <= 0;

  const handleCopyWechat = async () => {
    try {
      await navigator.clipboard.writeText(AUTHOR_WECHAT);
      setCopiedWx(true);
      setTimeout(() => setCopiedWx(false), 2000);
    } catch {
      // fallback ignore
    }
  };

  const handleRedeem = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const clean = code.trim();
    if (!clean) {
      setError('请输入卡密');
      return;
    }

    setSubmitting(true);
    try {
      const res = await redeemCreditCode(clean);
      setCode('');
      setSuccess(`兑换成功！到账 ${res.addedCredits} 次，当前剩余 ${res.credits} 次`);
      onCreditsUpdated(res.credits);
    } catch (err) {
      setError(err?.message || '兑换失败，请检查卡密');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-redeem" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>次数充值与流水</h3>
            <div className="rank-modal-player">
              当前账号：{user?.username} · 剩余{' '}
              <strong className={`tabular ${isZero ? 'text-loss' : ''}`}>{user?.credits ?? 0}</strong>{' '}
              次
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        {(depletedNotice || isZero) && tab === 'redeem' && (
          <div className="depleted-alert">
            <AlertTriangle size={15} />
            <span>
              当前剩余查询次数已用完，请扫码或添加作者微信 <strong>{AUTHOR_WECHAT}</strong> 获取卡密充值后继续使用。
            </span>
          </div>
        )}

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'redeem' ? 'active' : ''}`}
            onClick={() => setTab('redeem')}
          >
            <Ticket size={14} />
            <span>卡密兑换</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'logs' ? 'active' : ''}`}
            onClick={() => setTab('logs')}
          >
            <History size={14} />
            <span>次数流水</span>
          </button>
        </div>

        {tab === 'redeem' && (
          <form onSubmit={handleRedeem} className="auth-form">
            <div className="wechat-contact-card">
              <img src="/wechat-qr.png" alt="作者微信二维码" className="wechat-qr-img" />
              <div className="wechat-contact-info">
                <div className="wechat-contact-title">购买卡密 · 联系作者微信</div>
                <div className="wechat-id-row">
                  <span>微信号：</span>
                  <strong className="wechat-id-text">{AUTHOR_WECHAT}</strong>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={handleCopyWechat}
                  >
                    {copiedWx ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedWx ? '已复制' : '复制'}</span>
                  </button>
                </div>
                <div className="wechat-contact-meta">
                  参考套餐：<strong>1元=10次</strong> · <strong>5元=55次</strong> · <strong>10元=120次</strong>
                  <br />
                  扫码或搜索微信号添加，备注「买卡密」即可秒发。
                </div>
              </div>
            </div>

            <label className="form-field">
              <span>输入充值卡密</span>
              <input
                type="text"
                className="text-input code-input"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="例如 LOL-XXXX-XXXX-XXXX"
              />
            </label>

            <div className="pricing-note">
              计费规则：每次点击「开始查询」按整房消耗 <strong>1 次</strong>（5 分钟内同房间重复查询不扣费，全部异常自动退还）。
            </div>

            {error && <div className="form-error">{error}</div>}
            {success && (
              <div className="form-success">
                <CheckCircle2 size={15} />
                <span>{success}</span>
              </div>
            )}

            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                关闭
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? '兑换中...' : '立即兑换'}
              </button>
            </div>
          </form>
        )}

        {tab === 'logs' && (
          <div>
            {loadingLogs ? (
              <div className="rank-history-empty">加载中...</div>
            ) : logs.length === 0 ? (
              <div className="rank-history-empty">暂无次数变动记录</div>
            ) : (
              <div className="rank-table-wrap">
                <table className="rank-table tabular">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>类型</th>
                      <th>变动</th>
                      <th>结余</th>
                      <th>备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td>{formatTime(log.createdAt)}</td>
                        <td>{REASON_LABELS[log.reason] || log.reason}</td>
                        <td className={log.delta >= 0 ? 'text-win' : 'text-loss'}>
                          {log.delta >= 0 ? `+${log.delta}` : log.delta}
                        </td>
                        <td>{log.balanceAfter}</td>
                        <td className="log-note-cell">{log.note || '--'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                关闭
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
