import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, CheckCircle2, AlertTriangle, Download, CircleHelp } from 'lucide-react';
import { AREAS, DEFAULT_AREA_ID, DEFAULT_COUNT } from '../../shared/areas.mjs';
import {
  checkBackendHealth,
  checkBridgeHealth,
  clearAuthToken,
  fetchAreas,
  fetchBridgeRoom,
  fetchCurrentUser,
  finishRoomQuery,
  getAuthToken,
  queryPlayerStats,
  setAuthToken,
  startRoomQuery,
  trackSiteVisit,
} from './api.js';
import TopBar from './components/TopBar.jsx';
import TeamComparisonBar from './components/TeamComparisonBar.jsx';
import TeamColumn from './components/TeamColumn.jsx';
import ManualPasteModal from './components/ManualPasteModal.jsx';
import BridgeHelpModal from './components/BridgeHelpModal.jsx';
import SoloRankModal from './components/SoloRankModal.jsx';
import AuthModal from './components/AuthModal.jsx';
import RedeemModal from './components/RedeemModal.jsx';
import AdminModal from './components/AdminModal.jsx';

function createEmptyTeam(team) {
  return Array.from({ length: 5 }, (_, idx) => ({
    id: `${team}-${idx}`,
    nickname: '',
    isSelf: false,
    status: 'idle', // idle | loading | ok | not_found_or_private | error
    data: null,
    message: '',
  }));
}

export default function App() {
  const [areas, setAreas] = useState(AREAS);
  const [areaId, setAreaId] = useState(DEFAULT_AREA_ID);
  const [allCount, setAllCount] = useState(DEFAULT_COUNT);

  const [blueSlots, setBlueSlots] = useState(() => createEmptyTeam('blue'));
  const [redSlots, setRedSlots] = useState(() => createEmptyTeam('red'));

  const [bridgeStatus, setBridgeStatus] = useState({ online: false, lcuConnected: false });
  const [backendStatus, setBackendStatus] = useState({
    online: true,
    authConfigured: false,
    newUserCredits: 10,
  });

  const [user, setUser] = useState(null);
  const [activeSession, setActiveSession] = useState(null); // { sessionId, areaId, allCount, players: Set }

  const [recognizing, setRecognizing] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [queryProgress, setQueryProgress] = useState({ done: 0, total: 0 });
  const [banner, setBanner] = useState(null); // { type: 'info' | 'ok' | 'warn', text: string }

  const [pasteOpen, setPasteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [rankModalPlayer, setRankModalPlayer] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState('login');
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemDepleted, setRedeemDepleted] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const queryRunIdRef = useRef(0);

  const refreshStatuses = useCallback(async () => {
    const [bRes, sRes] = await Promise.allSettled([checkBridgeHealth(), checkBackendHealth()]);
    if (bRes.status === 'fulfilled' && bRes.value?.ok) {
      setBridgeStatus({ online: true, lcuConnected: Boolean(bRes.value.lcuConnected) });
    } else {
      setBridgeStatus({ online: false, lcuConnected: false });
    }

    if (sRes.status === 'fulfilled' && sRes.value?.ok) {
      setBackendStatus({
        online: true,
        authConfigured: Boolean(sRes.value.authConfigured),
        newUserCredits: sRes.value.newUserCredits ?? 10,
      });
    } else {
      setBackendStatus((prev) => ({ ...prev, online: false, authConfigured: false }));
    }
  }, []);

  useEffect(() => {
    fetchAreas()
      .then((res) => {
        if (Array.isArray(res?.areas) && res.areas.length > 0) {
          setAreas(res.areas);
        }
      })
      .catch(() => {
        // Keep bundled fallback AREAS
      });

    if (getAuthToken()) {
      fetchCurrentUser()
        .then((res) => {
          if (res?.user) setUser(res.user);
        })
        .catch(() => {
          clearAuthToken();
          setUser(null);
        });
    }

    refreshStatuses();
    trackSiteVisit();
    const timer = setInterval(refreshStatuses, 15000);
    return () => clearInterval(timer);
  }, [refreshStatuses]);

  const hasAnyPlayer = useMemo(
    () =>
      blueSlots.some((s) => s.nickname.trim().length > 0) ||
      redSlots.some((s) => s.nickname.trim().length > 0),
    [blueSlots, redSlots],
  );

  const updateSlot = useCallback((team, idx, patch) => {
    const setter = team === 'blue' ? setBlueSlots : setRedSlots;
    setter((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  }, []);

  const handleNicknameChange = useCallback(
    (team, idx, value) => {
      updateSlot(team, idx, {
        nickname: value,
        isSelf: false,
        status: 'idle',
        data: null,
        message: '',
      });
    },
    [updateSlot],
  );

  const handleClearSlot = useCallback(
    (team, idx) => {
      updateSlot(team, idx, {
        nickname: '',
        isSelf: false,
        status: 'idle',
        data: null,
        message: '',
      });
    },
    [updateSlot],
  );

  const handleClearAll = useCallback(() => {
    queryRunIdRef.current += 1;
    setQuerying(false);
    setQueryProgress({ done: 0, total: 0 });
    setActiveSession(null);
    setBlueSlots(createEmptyTeam('blue'));
    setRedSlots(createEmptyTeam('red'));
    setBanner(null);
  }, []);

  const handleImportLines = useCallback((lines) => {
    const nextBlue = createEmptyTeam('blue');
    const nextRed = createEmptyTeam('red');
    lines.slice(0, 10).forEach((name, i) => {
      if (i < 5) nextBlue[i].nickname = name;
      else nextRed[i - 5].nickname = name;
    });
    setActiveSession(null);
    setBlueSlots(nextBlue);
    setRedSlots(nextRed);
    setBanner({
      type: 'info',
      text: `已手动导入 ${lines.length} 名玩家，点击「开始查询」查看战绩`,
    });
  }, []);

  const handleAuthSuccess = useCallback(({ token, user: nextUser, isRegister }) => {
    setAuthToken(token);
    setUser(nextUser);
    setBanner({
      type: 'ok',
      text: isRegister
        ? `注册成功！已赠送 ${nextUser.credits} 次免费整房查询`
        : `欢迎回来，${nextUser.username}（剩余 ${nextUser.credits} 次查询）`,
    });
  }, []);

  const handleLogout = useCallback(() => {
    clearAuthToken();
    setUser(null);
    setActiveSession(null);
    setBanner({ type: 'info', text: '已退出登录' });
  }, []);

  const handleRecognizeRoom = useCallback(async () => {
    setRecognizing(true);
    try {
      const room = await fetchBridgeRoom();
      if (!room?.ok) {
        setBridgeStatus({ online: true, lcuConnected: false });
        setBanner({
          type: 'warn',
          text: room?.message || '未检测到运行中的英雄联盟客户端，请先启动游戏客户端',
        });
        return;
      }

      setBridgeStatus({ online: true, lcuConnected: true });

      const nextBlue = createEmptyTeam('blue');
      const nextRed = createEmptyTeam('red');

      (room.blueTeam || []).slice(0, 5).forEach((p, idx) => {
        nextBlue[idx].nickname = p.nickname || '';
        nextBlue[idx].isSelf = Boolean(p.isSelf);
      });
      (room.redTeam || []).slice(0, 5).forEach((p, idx) => {
        nextRed[idx].nickname = p.nickname || '';
        nextRed[idx].isSelf = Boolean(p.isSelf);
      });

      setActiveSession(null);
      setBlueSlots(nextBlue);
      setRedSlots(nextRed);

      const total = (room.blueTeam?.length || 0) + (room.redTeam?.length || 0);
      const phaseText = room.phaseLabel || room.phase || '未知阶段';
      const noteText = room.note ? ` · ${room.note}` : '';
      setBanner({
        type: total > 0 ? 'ok' : 'info',
        text: `${phaseText} · 已识别 ${total} 人${noteText}`,
      });
    } catch {
      setBridgeStatus({ online: false, lcuConnected: false });
      setHelpOpen(true);
      setBanner({
        type: 'warn',
        text: '未检测到本地小助手，请先下载并双击运行「LoL自定义战绩助手.exe」（仅约 30 KB，秒下载）',
      });
    } finally {
      setRecognizing(false);
    }
  }, []);

  const runSingleQuery = useCallback(
    async (team, idx, nickname, forceRefresh = false, sessionId, runId = null) => {
      const cleanName = String(nickname || '').trim();
      if (!cleanName) return;

      updateSlot(team, idx, { status: 'loading', message: '' });

      try {
        const res = await queryPlayerStats({
          nickname: cleanName,
          areaId,
          allCount,
          forceRefresh,
          sessionId,
        });

        if (runId != null && queryRunIdRef.current !== runId) {
          return;
        }

        if (res?.status === 'ok') {
          updateSlot(team, idx, { status: 'ok', data: res, message: '' });
        } else if (res?.status === 'not_found_or_private') {
          updateSlot(team, idx, {
            status: 'not_found_or_private',
            data: null,
            message: res.message || '战绩隐藏或未找到',
          });
        } else {
          updateSlot(team, idx, {
            status: 'error',
            data: null,
            message: res?.message || '查询失败，请重试',
          });
        }
      } catch (err) {
        if (runId != null && queryRunIdRef.current !== runId) return;
        if (err?.status === 401) {
          clearAuthToken();
          setUser(null);
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }
        updateSlot(team, idx, {
          status: 'error',
          data: null,
          message: err?.message || '请求后端服务失败，请重试',
        });
      }
    },
    [areaId, allCount, updateSlot],
  );

  const handleRetrySlot = useCallback(
    async (team, idx, forceRefresh = true) => {
      const target = team === 'blue' ? blueSlots[idx] : redSlots[idx];
      if (!target || !target.nickname.trim()) return;

      if (!user) {
        setAuthInitialTab('login');
        setAuthModalOpen(true);
        setBanner({ type: 'info', text: '请先登录或注册（新用户送 5 次）后再查询' });
        return;
      }

      const cleanName = target.nickname.trim();
      const canReuse =
        activeSession &&
        activeSession.areaId === areaId &&
        activeSession.allCount === allCount &&
        activeSession.players.has(cleanName.toLowerCase());

      let sid = canReuse ? activeSession.sessionId : null;
      if (!sid) {
        try {
          const started = await startRoomQuery({
            players: [cleanName],
            areaId,
            allCount,
          });
          sid = started.sessionId;
          setUser((prev) => (prev ? { ...prev, credits: started.credits } : prev));
        } catch (err) {
          if (err?.status === 401) {
            clearAuthToken();
            setUser(null);
            setAuthInitialTab('login');
            setAuthModalOpen(true);
          } else if (err?.status === 402) {
            setRedeemDepleted(true);
            setRedeemOpen(true);
            setBanner({ type: 'warn', text: err.message });
          } else {
            setBanner({ type: 'warn', text: err?.message || '无法发起查询' });
          }
          return;
        }
      }

      await runSingleQuery(team, idx, cleanName, forceRefresh, sid, null);

      if (!canReuse && sid) {
        finishRoomQuery(sid)
          .then((fin) => {
            if (fin?.credits != null) {
              setUser((prev) => (prev ? { ...prev, credits: fin.credits } : prev));
            }
          })
          .catch(() => {});
      }
    },
    [blueSlots, redSlots, user, activeSession, areaId, allCount, runSingleQuery],
  );

  const handleStartQuery = useCallback(async () => {
    const tasks = [];
    blueSlots.forEach((s, idx) => {
      if (s.nickname.trim()) tasks.push({ team: 'blue', idx, nickname: s.nickname.trim() });
    });
    redSlots.forEach((s, idx) => {
      if (s.nickname.trim()) tasks.push({ team: 'red', idx, nickname: s.nickname.trim() });
    });

    if (tasks.length === 0) return;

    if (!user) {
      setAuthInitialTab('register');
      setAuthModalOpen(true);
      setBanner({
        type: 'info',
        text: `请先登录或注册账号（新用户送 ${backendStatus.newUserCredits} 次），再开始整房查询`,
      });
      return;
    }

    let session;
    try {
      session = await startRoomQuery({
        players: tasks.map((t) => t.nickname),
        areaId,
        allCount,
      });
    } catch (err) {
      if (err?.status === 401) {
        clearAuthToken();
        setUser(null);
        setAuthInitialTab('login');
        setAuthModalOpen(true);
        setBanner({ type: 'warn', text: err.message || '登录已过期，请重新登录' });
      } else if (err?.status === 402) {
        setRedeemDepleted(true);
        setRedeemOpen(true);
        setBanner({ type: 'warn', text: err.message || '剩余次数不足，请兑换卡密充值' });
      } else {
        setBanner({ type: 'warn', text: err?.message || '发起查询失败，请重试' });
      }
      return;
    }

    setUser((prev) => (prev ? { ...prev, credits: session.credits } : prev));
    setActiveSession({
      sessionId: session.sessionId,
      areaId: session.areaId,
      allCount: session.allCount,
      players: new Set((session.players || []).map((p) => p.toLowerCase())),
    });

    setBanner({
      type: 'info',
      text: session.charged
        ? `已扣除 1 次整房查询（当前剩余 ${session.credits} 次），正在查询 ${tasks.length} 名玩家...`
        : `5 分钟内同房间查询免重复扣费（剩余 ${session.credits} 次），正在刷新...`,
    });

    const runId = queryRunIdRef.current + 1;
    queryRunIdRef.current = runId;

    setQuerying(true);
    setQueryProgress({ done: 0, total: tasks.length });

    let cursor = 0;
    let done = 0;
    const clientConcurrency = 2;

    const worker = async () => {
      while (cursor < tasks.length) {
        if (queryRunIdRef.current !== runId) return;
        const current = tasks[cursor];
        cursor += 1;
        await runSingleQuery(
          current.team,
          current.idx,
          current.nickname,
          false,
          session.sessionId,
          runId,
        );
        done += 1;
        if (queryRunIdRef.current === runId) {
          setQueryProgress({ done, total: tasks.length });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(clientConcurrency, tasks.length) }, worker));

    if (queryRunIdRef.current === runId) {
      setQuerying(false);
      try {
        const fin = await finishRoomQuery(session.sessionId);
        if (fin?.credits != null) {
          setUser((prev) => (prev ? { ...prev, credits: fin.credits } : prev));
        }
        if (fin?.refunded) {
          setActiveSession(null);
          setBanner({
            type: 'warn',
            text: `本房间查询全部异常，已自动退还 1 次查询次数（当前剩余 ${fin.credits} 次）`,
          });
        }
      } catch {
        // ignore finish error
      }
    }
  }, [blueSlots, redSlots, user, backendStatus.newUserCredits, areaId, allCount, runSingleQuery]);

  return (
    <div className="app-shell">
      <TopBar
        areas={areas}
        areaId={areaId}
        onAreaChange={setAreaId}
        allCount={allCount}
        onCountChange={setAllCount}
        bridgeStatus={bridgeStatus}
        backendStatus={backendStatus}
        recognizing={recognizing}
        querying={querying}
        queryProgress={queryProgress}
        onRecognizeRoom={handleRecognizeRoom}
        onStartQuery={handleStartQuery}
        onOpenPaste={() => setPasteOpen(true)}
        onClearAll={handleClearAll}
        onOpenHelp={() => setHelpOpen(true)}
        hasAnyPlayer={hasAnyPlayer}
        user={user}
        newUserCredits={backendStatus.newUserCredits}
        onOpenAuth={() => {
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }}
        onOpenRedeem={() => {
          setRedeemDepleted(Boolean(user && user.credits <= 0));
          setRedeemOpen(true);
        }}
        onOpenAdmin={() => setAdminOpen(true)}
        onLogout={handleLogout}
      />

      <main className="main-container">
        {user && user.credits <= 0 && (
          <section className="zero-credits-bar" aria-label="次数用完充值提醒">
            <div className="zero-credits-msg">
              <AlertTriangle size={16} />
              <span>
                你的查询次数已用完！请联系作者微信 <strong>mwdec25</strong> 购买卡密充值后继续查询。
              </span>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                setRedeemDepleted(true);
                setRedeemOpen(true);
              }}
            >
              立即充值 / 查看微信
            </button>
          </section>
        )}

        {!bridgeStatus.online && (
          <section className="helper-callout" aria-label="下载本地小助手提示">
            <div className="helper-callout-main">
              <div className="helper-callout-badge">首次必做</div>
              <div>
                <div className="helper-callout-title">
                  未检测到本地小助手 — 请先下载并运行（仅约 30 KB，1 秒下完）
                </div>
                <div className="helper-callout-desc">
                  双击运行后会自动打开本网页，即可一键识别游戏房间 10 人 ID；若 Windows 弹出保护提示，点
                  <strong>「更多信息 → 仍要运行」</strong>即可。
                </div>
              </div>
            </div>
            <div className="helper-callout-actions">
              <a
                href="/downloads/lcu-bridge.exe"
                download="LoL自定义战绩助手.exe"
                className="btn btn-primary"
              >
                <Download size={16} />
                <span>立即下载本地小助手</span>
              </a>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setHelpOpen(true)}
              >
                <CircleHelp size={15} />
                <span>查看教程</span>
              </button>
            </div>
          </section>
        )}

        {banner && (
          <div className={`banner banner-${banner.type}`}>
            {banner.type === 'ok' && <CheckCircle2 size={16} />}
            {banner.type === 'warn' && <AlertTriangle size={16} />}
            {banner.type === 'info' && <Info size={16} />}
            <span>{banner.text}</span>
          </div>
        )}

        <TeamComparisonBar blueSlots={blueSlots} redSlots={redSlots} />

        <div className="board-grid">
          <TeamColumn
            team="blue"
            title="蓝方阵营"
            slots={blueSlots}
            allCount={allCount}
            onNicknameChange={handleNicknameChange}
            onClearSlot={handleClearSlot}
            onRetrySlot={handleRetrySlot}
            onOpenRankModal={setRankModalPlayer}
          />
          <TeamColumn
            team="red"
            title="红方阵营"
            slots={redSlots}
            allCount={allCount}
            onNicknameChange={handleNicknameChange}
            onClearSlot={handleClearSlot}
            onRetrySlot={handleRetrySlot}
            onOpenRankModal={setRankModalPlayer}
          />
        </div>
      </main>

      <footer className="app-footer">
        LoL 自定义战绩助手 · 默认大区：艾欧尼亚 · 默认场次：50
      </footer>

      <ManualPasteModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        onImport={handleImportLines}
      />

      <BridgeHelpModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        bridgeStatus={bridgeStatus}
        onRecheck={refreshStatuses}
      />

      <SoloRankModal
        player={rankModalPlayer}
        onClose={() => setRankModalPlayer(null)}
      />

      <AuthModal
        open={authModalOpen}
        initialTab={authInitialTab}
        newUserCredits={backendStatus.newUserCredits}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />

      <RedeemModal
        open={redeemOpen}
        user={user}
        depletedNotice={redeemDepleted}
        onClose={() => {
          setRedeemOpen(false);
          setRedeemDepleted(false);
        }}
        onCreditsUpdated={(credits) => {
          setUser((prev) => (prev ? { ...prev, credits } : prev));
          if (credits > 0) setRedeemDepleted(false);
        }}
      />

      <AdminModal
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        onSelfCreditsChange={(updated) => {
          if (user && updated.id === user.id) {
            setUser((prev) => (prev ? { ...prev, credits: updated.credits } : prev));
          }
        }}
      />
    </div>
  );
}
