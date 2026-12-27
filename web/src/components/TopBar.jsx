import React from 'react';
import {
  Radar,
  Search,
  ClipboardPaste,
  Trash2,
  CircleHelp,
  RefreshCw,
  User,
  Gift,
  Ticket,
  ShieldCheck,
  LogOut,
  Zap,
  Trophy,
} from 'lucide-react';

const COUNT_OPTIONS = [20, 50, 100];

export default function TopBar({
  areas,
  areaId,
  onAreaChange,
  allCount,
  onCountChange,
  bridgeStatus,
  backendStatus,
  recognizing,
  querying,
  queryProgress,
  onRecognizeRoom,
  onStartQuery,
  onOpenPaste,
  onClearAll,
  onOpenHelp,
  hasAnyPlayer,
  user,
  newUserCredits = 10,
  onOpenAuth,
  onOpenReferral,
  onOpenRedeem,
  onOpenAdmin,
  onLogout,
  autoAccept,
  autoAcceptBusy,
  onToggleAutoAccept,
  canUseHonors = false,
  showHonors,
  honorsLoading,
  onToggleHonors,
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-row topbar-brand-row">
          <div className="brand">
            <div className="brand-logo" aria-hidden="true">
              LoL
            </div>
            <div>
              <h1 className="brand-title">自定义战绩助手</h1>
              <p className="brand-subtitle">自定义内战 &amp; 单双排战绩查询</p>
            </div>
          </div>

          <div className="status-pills">
            <button
              type="button"
              className={`status-pill ${bridgeStatus.online ? 'pill-ok' : 'pill-download-alert'}`}
              onClick={onOpenHelp}
              title="点击下载或查看本地 LCU 小助手说明"
            >
              <span className={`pill-dot ${!bridgeStatus.online ? 'pill-dot-pulse' : ''}`} />
              <span>
                {bridgeStatus.online
                  ? bridgeStatus.lcuConnected
                    ? '小助手已连接 · 客户端在线'
                    : '小助手已连接 · 未检测到客户端'
                  : '未检测到本地小助手，点击下载'}
              </span>
              <CircleHelp size={14} />
            </button>

            <span
              className={`status-pill ${
                !backendStatus.online
                  ? 'pill-err'
                  : backendStatus.authConfigured
                    ? 'pill-ok'
                    : 'pill-warn'
              }`}
            >
              <span className="pill-dot" />
              <span>
                {!backendStatus.online
                  ? '后端服务离线'
                  : backendStatus.authConfigured
                    ? '查询服务就绪'
                    : '未配置查询账号'}
              </span>
            </span>

            {user ? (
              <div className="user-bar">
                <span
                  className={`user-pill tabular ${user.credits <= 0 ? 'user-pill-zero' : ''}`}
                  title={user.credits <= 0 ? '次数已用完，请点击右侧卡密充值' : '剩余整房查询次数'}
                >
                  <User size={13} />
                  <span className="user-name">{user.username}</span>
                  <span className="user-credits">剩余 {user.credits} 次</span>
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-invite"
                  onClick={onOpenReferral}
                  title="邀请好友注册，每成功 1 人送 10 次"
                >
                  <Gift size={13} />
                  <span>邀请送10次</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-redeem"
                  onClick={onOpenRedeem}
                >
                  <Ticket size={13} />
                  <span>卡密充值</span>
                </button>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={onOpenAdmin}
                  >
                    <ShieldCheck size={13} />
                    <span>管理后台</span>
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={onLogout}
                  title="退出登录"
                  aria-label="退出登录"
                >
                  <LogOut size={15} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={onOpenAuth}
              >
                <User size={13} />
                <span>登录 / 注册（送{newUserCredits}次）</span>
              </button>
            )}
          </div>
        </div>

        <div className="topbar-row topbar-controls-row">
          <div className="control-group">
            <label className="control-item">
              <span className="control-label">大区</span>
              <select
                className="select-input"
                value={areaId}
                onChange={(e) => onAreaChange(Number(e.target.value))}
              >
                {areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="control-item">
              <span className="control-label">场次</span>
              <div className="segmented">
                {COUNT_OPTIONS.map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={`seg-btn ${allCount === cnt ? 'active' : ''}`}
                    onClick={() => onCountChange(cnt)}
                  >
                    {cnt}场
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="action-group">
            {canUseHonors && (
              <button
                type="button"
                className={`btn btn-honors-toggle ${showHonors ? 'is-on' : ''}`}
                onClick={onToggleHonors}
                disabled={honorsLoading}
                role="switch"
                aria-checked={showHonors}
                title="仅管理员可用：开启后展示极光荣誉榜数据 + 常用英雄/位置（隐藏 lzyumi 胜率/评分/KDA/对局明细；整房计 1 次，5 分钟内同房免费）"
              >
                <Trophy size={15} />
                <span>极光荣誉榜</span>
                <span className="switch-track" aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}

            <button
              type="button"
              className={`btn btn-auto-accept ${autoAccept ? 'is-on' : ''}`}
              onClick={onToggleAutoAccept}
              disabled={autoAcceptBusy}
              role="switch"
              aria-checked={autoAccept}
              title="免费功能：开启后由本地小助手后台秒接对局（最小化/切屏也生效）"
            >
              <Zap size={15} />
              <span>自动接受对局</span>
              <span className="switch-track" aria-hidden="true">
                <span className="switch-thumb" />
              </span>
              {bridgeStatus.online && bridgeStatus.acceptedCount > 0 && (
                <span className="accept-count-badge tabular" title={`最近接受：${bridgeStatus.lastAcceptedAt || ''}`}>
                  {bridgeStatus.acceptedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="btn btn-primary-outline"
              onClick={onRecognizeRoom}
              disabled={recognizing}
            >
              {recognizing ? <RefreshCw size={16} className="spin" /> : <Radar size={16} />}
              <span>{recognizing ? '识别中...' : '自动识别当前房间'}</span>
            </button>

            <button
              type="button"
              className={`btn ${showHonors ? 'btn-honors-query' : 'btn-primary'}`}
              onClick={onStartQuery}
              disabled={querying || !hasAnyPlayer}
              title={
                showHonors
                  ? '查询极光荣誉榜数据 + 常用英雄/位置（整房计 1 次，同房 5 分钟内免费）'
                  : undefined
              }
            >
              {querying ? (
                <RefreshCw size={16} className="spin" />
              ) : showHonors ? (
                <Trophy size={16} />
              ) : (
                <Search size={16} />
              )}
              <span>
                {querying
                  ? `查询中 ${queryProgress.done}/${queryProgress.total}`
                  : showHonors
                    ? '查询荣誉榜'
                    : '开始查询'}
              </span>
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={onOpenPaste}
              title="批量粘贴或导入游戏 ID"
            >
              <ClipboardPaste size={16} />
              <span>手动导入</span>
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-danger-ghost"
              onClick={onClearAll}
              disabled={querying || !hasAnyPlayer}
              title="清空所有玩家"
            >
              <Trash2 size={16} />
              <span>清空</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
