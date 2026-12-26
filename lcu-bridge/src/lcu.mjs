import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const PHASE_LABELS = {
  None: '大厅空闲',
  Lobby: '组队房间',
  Matchmaking: '匹配中',
  CheckedIntoTournament: '冠军杯赛',
  ReadyCheck: '等待接受对局',
  ChampSelect: '选人阶段',
  GameStart: '游戏启动中',
  FailedToLaunch: '启动失败',
  InProgress: '游戏加载/对局中',
  Reconnect: '等待重连',
  WaitingForStats: '等待战绩结算',
  PreEndOfGame: '结算中',
  EndOfGame: '结算界面',
  TerminatedInError: '异常结束',
};

export function parseLockfileContent(content) {
  if (!content || typeof content !== 'string') return null;
  const line = content.trim().split(/\r?\n/)[0]?.trim();
  if (!line) return null;
  const parts = line.split(':');
  if (parts.length < 5) return null;
  const [name, pid, port, password, protocol] = parts;
  const portNum = Number(port);
  if (!Number.isInteger(portNum) || portNum <= 0 || !password) return null;
  return {
    name,
    pid: Number(pid) || null,
    port: portNum,
    password,
    protocol: protocol || 'https',
    source: 'lockfile',
  };
}

export function parseProcessCommandLine(commandLine) {
  if (!commandLine || typeof commandLine !== 'string') return null;
  const portMatch = commandLine.match(/--app-port=(\d+)/);
  const tokenMatch = commandLine.match(/--remoting-auth-token=([\w-]+)/);
  if (!portMatch || !tokenMatch) return null;
  const portNum = Number(portMatch[1]);
  if (!Number.isInteger(portNum) || portNum <= 0) return null;
  return {
    name: 'LeagueClientUx',
    pid: null,
    port: portNum,
    password: tokenMatch[1],
    protocol: 'https',
    source: 'process',
  };
}

export function parseUxLogContent(content) {
  if (!content || typeof content !== 'string') return null;
  const urlMatch = content.match(/https:\/\/riot:([^@\s"'<>]+)@127\.0\.0\.1:(\d+)/);
  if (urlMatch) {
    const portNum = Number(urlMatch[2]);
    if (Number.isInteger(portNum) && portNum > 0 && urlMatch[1]) {
      return {
        name: 'LeagueClientUx',
        pid: null,
        port: portNum,
        password: urlMatch[1],
        protocol: 'https',
        source: 'ux-log',
      };
    }
  }
  const proc = parseProcessCommandLine(content);
  if (proc) {
    return { ...proc, source: 'ux-log' };
  }
  return null;
}

function getCommonInstallDirs() {
  const drives = ['C:', 'D:', 'E:', 'F:', 'G:'];
  const relDirs = [
    'WeGameApps\\英雄联盟',
    'WeGameApps\\英雄联盟(1)',
    'Program Files (x86)\\WeGameApps\\英雄联盟',
    'Program Files\\WeGameApps\\英雄联盟',
    'WeGameApps\\rail_apps\\League of Legends',
    'Program Files\\腾讯游戏\\英雄联盟',
    'Program Files (x86)\\腾讯游戏\\英雄联盟',
    '腾讯游戏\\英雄联盟',
    '英雄联盟',
    'Riot Games\\League of Legends',
    'Games\\League of Legends',
  ];
  const dirs = [];
  for (const drive of drives) {
    for (const rel of relDirs) {
      dirs.push(path.join(`${drive}\\`, rel));
    }
  }
  return dirs;
}

function getLockfileCandidatesFromDirs(installDirs) {
  const candidates = [];
  for (const dir of installDirs) {
    candidates.push(path.join(dir, 'LeagueClient', 'lockfile'));
    candidates.push(path.join(dir, 'lockfile'));
  }
  return candidates;
}

function readLockfileAt(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = parseLockfileContent(content);
    if (parsed) {
      return { ...parsed, lockfilePath: filePath };
    }
  } catch {
    // Ignore unreadable/locked file errors
  }
  return null;
}

async function discoverInstallDirsFromRegistry() {
  if (process.platform !== 'win32') return [];
  const dirs = [];
  const psScript = [
    "$paths = @('HKCU:\\Software\\Tencent\\LOL','HKLM:\\SOFTWARE\\Tencent\\LOL','HKLM:\\SOFTWARE\\WOW6432Node\\Tencent\\LOL','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\英雄联盟','HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\英雄联盟')",
    '$out = @()',
    'foreach ($p in $paths) {',
    '  $item = Get-ItemProperty -Path $p -ErrorAction SilentlyContinue',
    '  if ($item) {',
    '    if ($item.InstallPath) { $out += $item.InstallPath }',
    '    if ($item.InstallLocation) { $out += $item.InstallLocation }',
    '    if ($item.UninstallString) { $out += $item.UninstallString }',
    '  }',
    '}',
    '$out | ConvertTo-Json -Compress',
  ].join('; ');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 5000, windowsHide: true },
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const raw of items) {
      if (!raw || typeof raw !== 'string') continue;
      let cleaned = raw.trim().replace(/^"+|"+$/g, '');
      if (cleaned.toLowerCase().endsWith('.exe')) {
        cleaned = path.dirname(cleaned);
      }
      if (cleaned && !dirs.includes(cleaned)) {
        dirs.push(cleaned);
      }
    }
  } catch {
    // Ignore registry errors
  }
  return dirs;
}

async function discoverViaProcess() {
  if (process.platform !== 'win32') return { creds: null, runningPids: [] };
  const runningPids = [];
  try {
    const psScript =
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'LeagueClient.exe' -or $_.Name -eq 'LeagueClientUx.exe' } | Select-Object Name, ProcessId, CommandLine, ExecutablePath | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 5000, windowsHide: true },
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return { creds: null, runningPids };
    const raw = JSON.parse(trimmed);
    const items = Array.isArray(raw) ? raw : [raw];
    for (const item of items) {
      if (item?.ProcessId) {
        runningPids.push(Number(item.ProcessId));
      }
      if (item?.CommandLine) {
        const parsed = parseProcessCommandLine(item.CommandLine);
        if (parsed) return { creds: parsed, runningPids };
      }
      if (item?.ExecutablePath) {
        const dir = path.dirname(item.ExecutablePath);
        const directLock = readLockfileAt(path.join(dir, 'lockfile'));
        if (directLock) return { creds: directLock, runningPids };
        const parentLock = readLockfileAt(path.join(dir, '..', 'lockfile'));
        if (parentLock) return { creds: parentLock, runningPids };
      }
    }
  } catch {
    // Fall back to lockfile/log scan
  }
  return { creds: null, runningPids };
}

function readUxLogHead(filePath, maxBytes = 65536) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString('utf8', 0, bytesRead);
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function discoverViaUxLogs(installDirs, runningPids) {
  // Only trust Ux logs if a LeagueClient / LeagueClientUx process is currently running
  if (!Array.isArray(runningPids) || runningPids.length === 0) return null;

  const logEntries = [];
  for (const dir of installDirs) {
    const searchDirs = [
      path.join(dir, 'LeagueClient'),
      path.join(dir, 'Game', 'Logs', 'LeagueClient Logs'),
    ];
    for (const sDir of searchDirs) {
      try {
        if (!fs.existsSync(sDir)) continue;
        const files = fs.readdirSync(sDir);
        for (const name of files) {
          if (!name.endsWith('_LeagueClientUx.log')) continue;
          const fullPath = path.join(sDir, name);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(fullPath).mtimeMs;
          } catch {
            // ignore
          }
          const matchesPid = runningPids.some((pid) => name.includes(`_${pid}_`));
          logEntries.push({ fullPath, mtimeMs, matchesPid });
        }
      } catch {
        // ignore unreadable directories
      }
    }
  }

  logEntries.sort((a, b) => {
    if (a.matchesPid !== b.matchesPid) return a.matchesPid ? -1 : 1;
    return b.mtimeMs - a.mtimeMs;
  });

  for (const entry of logEntries.slice(0, 6)) {
    const head = readUxLogHead(entry.fullPath, 65536);
    const parsed = parseUxLogContent(head);
    if (parsed) {
      return { ...parsed, logPath: entry.fullPath };
    }
  }
  return null;
}

export async function discoverLcuCredentials({ lockfilePath } = {}) {
  // Strategy 1: Explicit lockfile path
  const explicitPath = lockfilePath || process.env.LCU_LOCKFILE_PATH || '';
  if (explicitPath) {
    const creds = readLockfileAt(explicitPath);
    if (creds) return creds;
  }

  // Strategy 2: Inspect running LeagueClient.exe / LeagueClientUx.exe via PowerShell Get-CimInstance
  const { creds: procCreds, runningPids } = await discoverViaProcess();
  if (procCreds) return procCreds;

  // Gather install dirs from registry + common paths (deduped)
  const regDirs = await discoverInstallDirsFromRegistry();
  const seen = new Set();
  const installDirs = [];
  for (const dir of [...regDirs, ...getCommonInstallDirs()]) {
    const key = dir.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      installDirs.push(dir);
    }
  }

  // Strategy 3: Scan registry + common Windows LoL install paths for valid lockfile
  for (const candidate of getLockfileCandidatesFromDirs(installDirs)) {
    const creds = readLockfileAt(candidate);
    if (creds) return creds;
  }

  // Strategy 4: Fallback to active LeagueClientUx.log (handles elevated client where lockfile is 0 bytes / cmdline is hidden)
  const uxLogCreds = discoverViaUxLogs(installDirs, runningPids);
  if (uxLogCreds) return uxLogCreds;

  return null;
}

export function shouldAcceptReadyCheck(phase, readyCheck) {
  const cleanPhase = String(phase || '').replace(/^"|"$/g, '').trim();
  if (cleanPhase.toLowerCase() !== 'readycheck') return false;
  if (readyCheck && typeof readyCheck === 'object') {
    const resp = String(readyCheck.playerResponse || '').trim().toLowerCase();
    if (resp === 'accepted' || resp === 'declined') return false;
  }
  return true;
}

export function lcuRequest(creds, endpoint, timeoutMs = 4000, method = 'GET') {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from(`riot:${creds.password}`).toString('base64');
    const headers = {
      Authorization: `Basic ${auth}`,
      Accept: 'application/json',
    };
    if (method === 'POST') {
      headers['Content-Length'] = 0;
    }
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: creds.port,
        path: endpoint,
        method,
        rejectUnauthorized: false,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            if (!body) return resolve(null);
            try {
              return resolve(JSON.parse(body));
            } catch {
              return resolve(body);
            }
          }
          const err = new Error(`LCU HTTP ${res.statusCode} on ${endpoint}`);
          err.statusCode = res.statusCode;
          return reject(err);
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`LCU timeout on ${endpoint}`));
    });
    req.on('error', reject);
    req.end();
  });
}

function formatRiotId(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (obj.riotId && String(obj.riotId).includes('#')) {
    return String(obj.riotId).trim();
  }
  const gameName = String(obj.gameName || obj.riotIdGameName || '').trim();
  const tagLine = String(obj.tagLine || obj.riotIdTagline || '').trim();
  if (gameName && tagLine) {
    return `${gameName}#${tagLine}`;
  }
  if (gameName) return gameName;
  const fallback = String(obj.displayName || obj.summonerName || '').trim();
  return fallback;
}

function isBotMember(member) {
  if (!member || typeof member !== 'object') return false;
  if (member.isBot === true) return true;
  if (member.playerType === 'BOT') return true;
  const diff = member.botDifficulty;
  if (typeof diff === 'string' && diff.trim() !== '' && diff.trim().toUpperCase() !== 'NONE') {
    return true;
  }
  return false;
}

function isEmptySlot(member) {
  if (!member || typeof member !== 'object') return true;
  if (isBotMember(member)) return false;
  const hasPuuid = Boolean(member.puuid && String(member.puuid).trim() && !/^0+$/.test(String(member.puuid).replace(/-/g, '')));
  const hasSummonerId = Boolean(member.summonerId && Number(member.summonerId) > 0);
  const hasName = Boolean(formatRiotId(member));
  return !hasPuuid && !hasSummonerId && !hasName;
}

function normalizeRawMember(member, team) {
  return {
    team,
    puuid: member.puuid ? String(member.puuid).trim() : '',
    summonerId: member.summonerId ? Number(member.summonerId) : 0,
    championId: member.championId ? Number(member.championId) : 0,
    nickname: formatRiotId(member),
    isBot: isBotMember(member),
    isSelf: false,
  };
}

export function extractPlayersFromPhaseData({ phase, lobby, champSelect, gameflowSession }) {
  const blueRaw = [];
  const redRaw = [];
  let note = '';

  const p = String(phase || 'None').replace(/^"|"$/g, '');
  let phaseLabel = PHASE_LABELS[p] || p;

  if (
    p === 'InProgress' ||
    p === 'GameStart' ||
    p === 'Reconnect' ||
    p === 'WaitingForStats' ||
    p === 'PreEndOfGame' ||
    p === 'EndOfGame'
  ) {
    const teamOne = Array.isArray(gameflowSession?.gameData?.teamOne)
      ? gameflowSession.gameData.teamOne
      : [];
    const teamTwo = Array.isArray(gameflowSession?.gameData?.teamTwo)
      ? gameflowSession.gameData.teamTwo
      : [];
    for (const m of teamOne) {
      if (!isEmptySlot(m)) blueRaw.push(normalizeRawMember(m, 'blue'));
    }
    for (const m of teamTwo) {
      if (!isEmptySlot(m)) redRaw.push(normalizeRawMember(m, 'red'));
    }
  } else if (p === 'ChampSelect') {
    const myTeam = Array.isArray(champSelect?.myTeam) ? champSelect.myTeam : [];
    const theirTeam = Array.isArray(champSelect?.theirTeam) ? champSelect.theirTeam : [];
    for (const m of myTeam) {
      if (!isEmptySlot(m)) blueRaw.push(normalizeRawMember(m, 'blue'));
    }
    for (const m of theirTeam) {
      if (!isEmptySlot(m)) redRaw.push(normalizeRawMember(m, 'red'));
    }
    if (redRaw.length === 0) {
      note = '选人阶段通常只能读取己方队员，进入加载或对局中可读取双方 10 人';
    }
  } else if (p === 'Lobby' || p === 'Matchmaking' || p === 'ReadyCheck') {
    const isCustom = Boolean(lobby?.gameConfig?.isCustom);
    if (isCustom) {
      if (p === 'Lobby') phaseLabel = '自定义房间';
      const t100 = Array.isArray(lobby?.gameConfig?.customTeam100)
        ? lobby.gameConfig.customTeam100
        : [];
      const t200 = Array.isArray(lobby?.gameConfig?.customTeam200)
        ? lobby.gameConfig.customTeam200
        : [];
      for (const m of t100) {
        if (!isEmptySlot(m)) blueRaw.push(normalizeRawMember(m, 'blue'));
      }
      for (const m of t200) {
        if (!isEmptySlot(m)) redRaw.push(normalizeRawMember(m, 'red'));
      }
    } else {
      const members = Array.isArray(lobby?.members) ? lobby.members : [];
      for (const m of members) {
        if (!isEmptySlot(m)) blueRaw.push(normalizeRawMember(m, 'blue'));
      }
    }
  }

  return {
    phase: p,
    phaseLabel,
    blueTeam: blueRaw,
    redTeam: redRaw,
    note,
  };
}

async function resolveMemberNickname(creds, member, summonerCache) {
  if (member.nickname && member.nickname.includes('#')) {
    return member.nickname;
  }
  const cacheKey = member.puuid ? `puuid:${member.puuid}` : member.summonerId ? `id:${member.summonerId}` : '';
  if (!cacheKey) return member.nickname || '';

  if (summonerCache.has(cacheKey)) {
    return summonerCache.get(cacheKey);
  }

  const promise = (async () => {
    try {
      let info = null;
      if (member.puuid) {
        info = await lcuRequest(creds, `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(member.puuid)}`);
      }
      if (!info && member.summonerId) {
        info = await lcuRequest(creds, `/lol-summoner/v1/summoners/${member.summonerId}`);
      }
      const resolved = formatRiotId(info);
      return resolved || member.nickname || '';
    } catch {
      if (member.puuid && member.summonerId) {
        try {
          const info = await lcuRequest(creds, `/lol-summoner/v1/summoners/${member.summonerId}`);
          const resolved = formatRiotId(info);
          if (resolved) return resolved;
        } catch {
          // ignore
        }
      }
      return member.nickname || '';
    }
  })();

  summonerCache.set(cacheKey, promise);
  return promise;
}

export async function extractRoomPlayers(creds) {
  const rawPhase = await lcuRequest(creds, '/lol-gameflow/v1/gameflow-phase');
  const phase = String(rawPhase || 'None').replace(/^"|"$/g, '');

  const [currentSummoner, lobby, champSelect, gameflowSession] = await Promise.all([
    lcuRequest(creds, '/lol-summoner/v1/current-summoner').catch(() => null),
    ['Lobby', 'Matchmaking', 'ReadyCheck'].includes(phase)
      ? lcuRequest(creds, '/lol-lobby/v2/lobby').catch(() => null)
      : Promise.resolve(null),
    phase === 'ChampSelect'
      ? lcuRequest(creds, '/lol-champ-select/v1/session').catch(() => null)
      : Promise.resolve(null),
    [
      'InProgress',
      'GameStart',
      'Reconnect',
      'WaitingForStats',
      'PreEndOfGame',
      'EndOfGame',
    ].includes(phase)
      ? lcuRequest(creds, '/lol-gameflow/v1/session').catch(() => null)
      : Promise.resolve(null),
  ]);

  const extracted = extractPlayersFromPhaseData({
    phase,
    lobby,
    champSelect,
    gameflowSession,
  });

  const selfPuuid = currentSummoner?.puuid ? String(currentSummoner.puuid).trim() : '';
  const selfSummonerId = currentSummoner?.summonerId ? Number(currentSummoner.summonerId) : 0;
  const selfName = formatRiotId(currentSummoner);

  const summonerCache = new Map();
  const hydrate = async (members) =>
    Promise.all(
      members.map(async (m) => {
        const nickname = m.isBot ? m.nickname || '电脑玩家' : await resolveMemberNickname(creds, m, summonerCache);
        const isSelf =
          (selfPuuid && m.puuid && m.puuid === selfPuuid) ||
          (selfSummonerId && m.summonerId && m.summonerId === selfSummonerId) ||
          (selfName && nickname && nickname === selfName);
        return {
          nickname,
          championId: m.championId || 0,
          isSelf: Boolean(isSelf),
          isBot: m.isBot,
        };
      }),
    );

  const [blueTeam, redTeam] = await Promise.all([
    hydrate(extracted.blueTeam),
    hydrate(extracted.redTeam),
  ]);

  // Filter out empty names after resolution
  const cleanBlue = blueTeam.filter((p) => p.nickname && !p.isBot);
  const cleanRed = redTeam.filter((p) => p.nickname && !p.isBot);

  return {
    ok: true,
    connected: true,
    phase: extracted.phase,
    phaseLabel: extracted.phaseLabel,
    blueTeam: cleanBlue,
    redTeam: cleanRed,
    totalPlayers: cleanBlue.length + cleanRed.length,
    note: extracted.note || (cleanBlue.length + cleanRed.length === 0 ? '当前未处于房间或对局中，请进入房间、选人或对局后重试' : ''),
    selfName: selfName || '',
  };
}
