import React, { useCallback, useEffect, useState } from 'react';
import { X, Gift, Copy, Check, MessageSquareShare, RefreshCw } from 'lucide-react';
import { fetchMyReferralInfo } from '../api.js';

function formatTime(iso) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function ReferralModal({ open, user, onClose, onCreditsSync }) {
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedType, setCopiedType] = useState(''); // 'link' | 'pitch'

  const loadInfo = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchMyReferralInfo();
      setInfo(res);
      if (onCreditsSync) onCreditsSync();
    } catch (err) {
      setError(err?.message || '加载邀请信息失败');
    } finally {
      setLoading(false);
    }
  }, [onCreditsSync]);

  useEffect(() => {
    if (!open) return;
    loadInfo();
  }, [open, loadInfo]);

  if (!open) return null;

  const inviteCode = info?.inviteCode || user?.inviteCode || '';
  const rewardCredits = info?.rewardCredits ?? 10;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://cc.mwdec25.cn';
  const inviteLink = inviteCode ? `${origin}/?ref=${inviteCode}` : '';

  const promoText =
    `推荐一个超好用的 LoL 自定义内战查战绩工具！\n` +
    `一键识别房间 10 人 ID，自动看自定义/单双排胜率、历史最高段位、常用英雄与位置。\n` +
    `点我的专属链接注册立送 10 次免费整房查询：${inviteLink}`;

  const copyText = async (text, type) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(''), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-redeem" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="rank-modal-title-wrap">
            <h3>邀请好友赚查询次数</h3>
            <span className="rank-modal-player">
              每成功邀请 1 位新用户通过你的专属链接注册，你立得 <strong>+{rewardCredits} 次</strong>
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        {error && <div className="form-error">{error}</div>}

        <div className="referral-stats-grid tabular">
          <div className="referral-stat-card">
            <div className="overview-label">成功邀请</div>
            <div className="referral-stat-val">{info?.stats?.rewardedCount ?? 0} 人</div>
          </div>
          <div className="referral-stat-card highlight">
            <div className="overview-label">累计赚取</div>
            <div className="referral-stat-val text-win">+{info?.stats?.totalRewardCredits ?? 0} 次</div>
          </div>
          <div className="referral-stat-card">
            <div className="overview-label">单人奖励</div>
            <div className="referral-stat-val">+{rewardCredits} 次</div>
          </div>
        </div>

        <div className="referral-link-box">
          <div className="referral-link-label">
            <Gift size={14} />
            <span>你的专属邀请链接</span>
          </div>
          <input
            type="text"
            readOnly
            className="text-input code-input"
            value={inviteLink || '生成中...'}
            onFocus={(e) => e.target.select()}
          />
          <div className="referral-copy-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => copyText(inviteLink, 'link')}
              disabled={!inviteLink}
            >
              {copiedType === 'link' ? <Check size={15} /> : <Copy size={15} />}
              <span>{copiedType === 'link' ? '已复制链接' : '复制邀请链接'}</span>
            </button>
            <button
              type="button"
              className="btn btn-invite-outline"
              onClick={() => copyText(promoText, 'pitch')}
              disabled={!inviteLink}
            >
              {copiedType === 'pitch' ? <Check size={15} /> : <MessageSquareShare size={15} />}
              <span>{copiedType === 'pitch' ? '已复制话术' : '复制群推广话术'}</span>
            </button>
          </div>
        </div>

        <div className="pricing-note">
          <strong>活动规则：</strong>
          <br />
          1. 好友点击你的专属链接打开并注册新账号，<strong>+{rewardCredits} 次立即自动到账</strong>，且不设每日和累计上限！
          <br />
          2. 好友本人同样获得 10 次免费整房查询。
          <br />
          3. 为防止小号自刷：与邀请人同 IP 或同设备、以及同一 IP/设备重复注册不计返利（不影响好友正常领自己的 10 次）。
        </div>

        <div className="rank-history-section">
          <div className="ref-list-head">
            <span className="rank-history-heading">
              我的邀请记录（共 {info?.stats?.totalInvited ?? 0} 人）
            </span>
            <button
              type="button"
              className="link-btn"
              onClick={loadInfo}
              disabled={loading}
            >
              <RefreshCw size={12} className={loading ? 'spin' : ''} /> 刷新
            </button>
          </div>

          {!info?.records || info.records.length === 0 ? (
            <div className="rank-history-empty">还没有邀请记录，快复制链接发到微信群 / QQ 群吧！</div>
          ) : (
            <div className="rank-table-wrap">
              <table className="rank-table tabular">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>好友账号</th>
                    <th>状态</th>
                    <th>奖励</th>
                  </tr>
                </thead>
                <tbody>
                  {info.records.map((r) => (
                    <tr key={r.id}>
                      <td>{formatTime(r.createdAt)}</td>
                      <td><strong>{r.inviteeName || '已注销'}</strong></td>
                      <td>
                        {r.status === 'rewarded' ? (
                          <span className="code-status status-active">已发放</span>
                        ) : (
                          <span className="code-status status-disabled" title={r.rejectReason || ''}>
                            {r.rejectReason || '未发放'}
                          </span>
                        )}
                      </td>
                      <td className={r.rewardCredits > 0 ? 'text-win' : 'text-muted'}>
                        {r.rewardCredits > 0 ? `+${r.rewardCredits} 次` : '0'}
                      </td>
                    </tr>
                  ))}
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
