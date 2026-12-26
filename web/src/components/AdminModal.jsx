import React, { useCallback, useEffect, useState } from 'react';
import { X, Ticket, Users, BarChart3, Globe, Gift, Copy, Check, Ban, PlusCircle } from 'lucide-react';
import {
  adjustUserCreditsApi,
  disableAdminCode,
  fetchAdminCodes,
  fetchAdminOverview,
  fetchAdminReferrals,
  fetchAdminUsers,
  fetchAdminVisits,
  generateAdminCodes,
} from '../api.js';

function formatTime(iso) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminModal({ open, onClose, onSelfCreditsChange }) {
  const [tab, setTab] = useState('codes');
  const [error, setError] = useState('');

  // Overview
  const [overview, setOverview] = useState(null);

  // Visits
  const [visitStats, setVisitStats] = useState(null);

  // Referrals
  const [referralStats, setReferralStats] = useState(null);

  // Codes
  const [codes, setCodes] = useState([]);
  const [codeFilter, setCodeFilter] = useState('');
  const [genCount, setGenCount] = useState(5);
  const [genCredits, setGenCredits] = useState(10);
  const [genNote, setGenNote] = useState('');
  const [newlyGenerated, setNewlyGenerated] = useState([]);
  const [copied, setCopied] = useState(false);

  // Users
  const [users, setUsers] = useState([]);
  const [userSearch, setUserSearch] = useState('');
  const [adjustDelta, setAdjustDelta] = useState(10);
  const [adjustNote, setAdjustNote] = useState('');

  const loadCodes = useCallback(async (status = codeFilter) => {
    try {
      const res = await fetchAdminCodes(status);
      setCodes(res?.codes || []);
    } catch (err) {
      setError(err?.message || '加载卡密失败');
    }
  }, [codeFilter]);

  const loadUsers = useCallback(async (q = userSearch) => {
    try {
      const res = await fetchAdminUsers(q);
      setUsers(res?.users || []);
    } catch (err) {
      setError(err?.message || '加载用户失败');
    }
  }, [userSearch]);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetchAdminOverview();
      setOverview(res?.overview || null);
    } catch (err) {
      setError(err?.message || '加载概览失败');
    }
  }, []);

  const loadVisits = useCallback(async () => {
    try {
      const res = await fetchAdminVisits();
      setVisitStats(res || null);
    } catch (err) {
      setError(err?.message || '加载访问统计失败');
    }
  }, []);

  const loadReferrals = useCallback(async () => {
    try {
      const res = await fetchAdminReferrals();
      setReferralStats(res || null);
    } catch (err) {
      setError(err?.message || '加载推广统计失败');
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    if (tab === 'codes') loadCodes();
    else if (tab === 'users') loadUsers();
    else if (tab === 'overview') loadOverview();
    else if (tab === 'visits') loadVisits();
    else if (tab === 'referrals') loadReferrals();
  }, [open, tab, loadCodes, loadUsers, loadOverview, loadVisits, loadReferrals]);

  if (!open) return null;

  const handleGenerate = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await generateAdminCodes({
        count: Number(genCount) || 1,
        credits: Number(genCredits) || 10,
        note: genNote,
      });
      setNewlyGenerated(res?.codes || []);
      setCopied(false);
      await loadCodes(codeFilter);
    } catch (err) {
      setError(err?.message || '生成卡密失败');
    }
  };

  const handleCopyNew = async () => {
    const text = newlyGenerated.map((c) => c.code).join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDisableCode = async (code) => {
    setError('');
    try {
      await disableAdminCode(code);
      await loadCodes(codeFilter);
    } catch (err) {
      setError(err?.message || '作废卡密失败');
    }
  };

  const handleAdjustCredits = async (targetUser, delta) => {
    setError('');
    try {
      const res = await adjustUserCreditsApi({
        userId: targetUser.id,
        delta,
        note: adjustNote,
      });
      await loadUsers(userSearch);
      if (onSelfCreditsChange && res?.user) {
        onSelfCreditsChange(res.user);
      }
    } catch (err) {
      setError(err?.message || '调整次数失败');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-admin" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>管理后台</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab ${tab === 'codes' ? 'active' : ''}`}
            onClick={() => setTab('codes')}
          >
            <Ticket size={14} />
            <span>卡密管理</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'users' ? 'active' : ''}`}
            onClick={() => setTab('users')}
          >
            <Users size={14} />
            <span>用户管理</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => setTab('overview')}
          >
            <BarChart3 size={14} />
            <span>数据概览</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'visits' ? 'active' : ''}`}
            onClick={() => setTab('visits')}
          >
            <Globe size={14} />
            <span>访问统计</span>
          </button>
          <button
            type="button"
            className={`modal-tab ${tab === 'referrals' ? 'active' : ''}`}
            onClick={() => setTab('referrals')}
          >
            <Gift size={14} />
            <span>推广统计</span>
          </button>
        </div>

        {error && <div className="form-error">{error}</div>}

        {tab === 'codes' && (
          <div className="admin-section">
            <form onSubmit={handleGenerate} className="admin-gen-bar">
              <label className="mini-field">
                <span>数量</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  className="text-input num-input"
                  value={genCount}
                  onChange={(e) => setGenCount(e.target.value)}
                />
              </label>
              <label className="mini-field">
                <span>每张次数</span>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  className="text-input num-input"
                  value={genCredits}
                  onChange={(e) => setGenCredits(e.target.value)}
                />
              </label>
              <label className="mini-field flex-1">
                <span>备注</span>
                <input
                  type="text"
                  className="text-input"
                  value={genNote}
                  onChange={(e) => setGenNote(e.target.value)}
                  placeholder="如：1元体验包 / 5元套餐"
                />
              </label>
              <button type="submit" className="btn btn-primary">
                <PlusCircle size={15} />
                <span>生成卡密</span>
              </button>
            </form>

            {newlyGenerated.length > 0 && (
              <div className="generated-box">
                <div className="generated-head">
                  <span>新生成 {newlyGenerated.length} 张卡密（每张 {newlyGenerated[0].credits} 次）：</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyNew}>
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copied ? '已复制' : '一键复制全部'}</span>
                  </button>
                </div>
                <textarea
                  readOnly
                  className="generated-textarea"
                  rows={Math.min(5, newlyGenerated.length)}
                  value={newlyGenerated.map((c) => c.code).join('\n')}
                />
              </div>
            )}

            <div className="admin-filter-row">
              <select
                className="select-input"
                value={codeFilter}
                onChange={(e) => {
                  setCodeFilter(e.target.value);
                  loadCodes(e.target.value);
                }}
              >
                <option value="">全部状态</option>
                <option value="active">未使用</option>
                <option value="used">已兑换</option>
                <option value="disabled">已作废</option>
              </select>
              <span className="rank-modal-player">共显示 {codes.length} 条</span>
            </div>

            <div className="rank-table-wrap">
              <table className="rank-table tabular">
                <thead>
                  <tr>
                    <th>卡密</th>
                    <th>次数</th>
                    <th>状态</th>
                    <th>备注 / 兑换人</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {codes.map((c) => (
                    <tr key={c.code}>
                      <td className="mono-cell">{c.code}</td>
                      <td>{c.credits}</td>
                      <td>
                        <span className={`code-status status-${c.status}`}>
                          {c.status === 'active' ? '未使用' : c.status === 'used' ? '已兑换' : '已作废'}
                        </span>
                      </td>
                      <td>
                        {c.status === 'used'
                          ? `${c.usedByName || '未知'} (${formatTime(c.usedAt)})`
                          : c.note || '--'}
                      </td>
                      <td>
                        {c.status === 'active' ? (
                          <button
                            type="button"
                            className="link-btn text-loss"
                            onClick={() => handleDisableCode(c.code)}
                          >
                            <Ban size={12} /> 作废
                          </button>
                        ) : (
                          '--'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="admin-section">
            <div className="admin-gen-bar">
              <input
                type="text"
                className="text-input flex-1"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="搜索用户名"
                onKeyDown={(e) => e.key === 'Enter' && loadUsers(userSearch)}
              />
              <button type="button" className="btn btn-primary-outline" onClick={() => loadUsers(userSearch)}>
                搜索
              </button>
              <label className="mini-field">
                <span>调整次数</span>
                <input
                  type="number"
                  className="text-input num-input"
                  value={adjustDelta}
                  onChange={(e) => setAdjustDelta(e.target.value)}
                />
              </label>
              <input
                type="text"
                className="text-input"
                style={{ width: 140 }}
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="备注(可选)"
              />
            </div>

            <div className="rank-table-wrap">
              <table className="rank-table tabular">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>用户名</th>
                    <th>角色</th>
                    <th>剩余次数</th>
                    <th>注册时间</th>
                    <th>快捷操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.id}</td>
                      <td><strong>{u.username}</strong></td>
                      <td>{u.role === 'admin' ? '管理员' : '用户'}</td>
                      <td><strong>{u.credits}</strong></td>
                      <td>{formatTime(u.createdAt)}</td>
                      <td className="admin-user-ops">
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => handleAdjustCredits(u, Math.abs(Number(adjustDelta) || 10))}
                        >
                          +{Math.abs(Number(adjustDelta) || 10)}
                        </button>
                        <button
                          type="button"
                          className="link-btn text-loss"
                          onClick={() => handleAdjustCredits(u, -Math.abs(Number(adjustDelta) || 10))}
                        >
                          -{Math.abs(Number(adjustDelta) || 10)}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'overview' && (
          <div className="overview-grid tabular">
            <div className="overview-card">
              <div className="overview-label">独立访问电脑数（设备）</div>
              <div className="overview-val">{overview?.totalUniqueDevices ?? '--'}</div>
              <div className="overview-sub">近24小时 {overview?.uniqueDevices24h ?? 0} 台</div>
            </div>
            <div className="overview-card">
              <div className="overview-label">独立访问 IP 数</div>
              <div className="overview-val">{overview?.totalUniqueIps ?? '--'}</div>
              <div className="overview-sub">近24小时 {overview?.uniqueIps24h ?? 0} 个</div>
            </div>
            <div className="overview-card">
              <div className="overview-label">累计访问次数（PV）</div>
              <div className="overview-val">{overview?.totalPv ?? '--'}</div>
              <div className="overview-sub">近24小时 {overview?.pv24h ?? 0} 次</div>
            </div>
            <div className="overview-card">
              <div className="overview-label">总注册用户</div>
              <div className="overview-val">{overview?.totalUsers ?? '--'}</div>
              <div className="overview-sub">近24小时 +{overview?.newUsers24h ?? 0}</div>
            </div>
            <div className="overview-card">
              <div className="overview-label">有效整房查询</div>
              <div className="overview-val">{overview?.totalQueries ?? '--'}</div>
              <div className="overview-sub">近24小时 {overview?.recentQueries24h ?? 0} 次</div>
            </div>
            <div className="overview-card">
              <div className="overview-label">累计卡密充值次数</div>
              <div className="overview-val">{overview?.totalCreditsRedeemed ?? '--'}</div>
              <div className="overview-sub">
                已兑 {overview?.usedCodes ?? 0} / 待用 {overview?.activeCodes ?? 0} · 约 ¥
                {((overview?.totalCreditsRedeemed ?? 0) * 0.1).toFixed(1)}
              </div>
            </div>
            <div className="overview-card">
              <div className="overview-label">成功邀请注册人数</div>
              <div className="overview-val">{overview?.totalReferralRewarded ?? 0}</div>
              <div className="overview-sub">
                已发放奖励 +{overview?.totalReferralCredits ?? 0} 次
              </div>
            </div>
          </div>
        )}

        {tab === 'referrals' && (
          <div className="admin-section">
            <div className="referral-stats-grid tabular">
              <div className="referral-stat-card">
                <div className="overview-label">总推广注册</div>
                <div className="referral-stat-val">{referralStats?.summary?.totalReferrals ?? 0} 人</div>
              </div>
              <div className="referral-stat-card highlight">
                <div className="overview-label">有效返利 / 拦截</div>
                <div className="referral-stat-val">
                  <span className="text-win">{referralStats?.summary?.rewardedCount ?? 0}</span>
                  <span className="sep"> / </span>
                  <span className="text-loss">{referralStats?.summary?.rejectedCount ?? 0}</span>
                </div>
              </div>
              <div className="referral-stat-card">
                <div className="overview-label">累计发放奖励</div>
                <div className="referral-stat-val text-win">
                  +{referralStats?.summary?.totalRewardCredits ?? 0} 次
                </div>
              </div>
            </div>

            <div className="rank-history-heading">推广达人排行榜（Top 20）</div>
            {(referralStats?.leaderboard || []).length === 0 ? (
              <div className="rank-history-empty">暂无推广数据</div>
            ) : (
              <div className="rank-table-wrap">
                <table className="rank-table tabular">
                  <thead>
                    <tr>
                      <th>排名</th>
                      <th>邀请人</th>
                      <th>邀请码</th>
                      <th>有效 / 总计</th>
                      <th>拦截</th>
                      <th>累计奖励</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(referralStats?.leaderboard || []).map((row, idx) => (
                      <tr key={row.id}>
                        <td><strong>#{idx + 1}</strong></td>
                        <td><strong>{row.username}</strong></td>
                        <td className="mono-cell">{row.inviteCode || '--'}</td>
                        <td>
                          <span className="text-win">{row.rewardedCount}</span> / {row.totalInvited}
                        </td>
                        <td>{row.rejectedCount}</td>
                        <td className="text-win">+{row.totalRewardCredits} 次</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="rank-history-heading">最近 50 条推广与风控明细</div>
            {(referralStats?.recentReferrals || []).length === 0 ? (
              <div className="rank-history-empty">暂无推广明细</div>
            ) : (
              <div className="rank-table-wrap">
                <table className="rank-table tabular">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>邀请人</th>
                      <th>新用户</th>
                      <th>新用户 IP</th>
                      <th>状态 / 拦截原因</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(referralStats?.recentReferrals || []).map((r) => (
                      <tr key={r.id}>
                        <td>{formatTime(r.createdAt)}</td>
                        <td><strong>{r.inviterName || '--'}</strong></td>
                        <td>{r.inviteeName || '--'}</td>
                        <td className="mono-cell">{r.inviteeIp || '--'}</td>
                        <td>
                          {r.status === 'rewarded' ? (
                            <span className="code-status status-active">+{r.rewardCredits} 次</span>
                          ) : (
                            <span className="code-status status-disabled">
                              {r.rejectReason || '未发放'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'visits' && (
          <div className="admin-section">
            <div className="rank-history-heading">近 7 天访问趋势（按北京时间）</div>
            <div className="rank-table-wrap">
              <table className="rank-table tabular">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>访问次数 (PV)</th>
                    <th>独立电脑数</th>
                    <th>独立 IP 数</th>
                  </tr>
                </thead>
                <tbody>
                  {(visitStats?.daily7d || []).map((d) => (
                    <tr key={d.day}>
                      <td><strong>{d.day}</strong></td>
                      <td>{d.pv}</td>
                      <td>{d.uniqueDevices}</td>
                      <td>{d.uniqueIps}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rank-history-heading">最近 30 条访问记录</div>
            {(visitStats?.recentVisits || []).length === 0 ? (
              <div className="rank-history-empty">暂无访问记录</div>
            ) : (
              <div className="rank-table-wrap">
                <table className="rank-table tabular">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>IP</th>
                      <th>账号</th>
                      <th>设备标识</th>
                      <th>来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(visitStats?.recentVisits || []).map((v) => (
                      <tr key={v.id}>
                        <td>{formatTime(v.createdAt)}</td>
                        <td className="mono-cell">{v.ip || '--'}</td>
                        <td>{v.username || '游客'}</td>
                        <td className="mono-cell">{(v.visitorId || '').slice(0, 12)}</td>
                        <td className="log-note-cell">{v.referrer || '直接访问'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
