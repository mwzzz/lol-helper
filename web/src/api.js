export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:29999';
const TOKEN_STORAGE_KEY = 'lol_helper_auth_token';
const VISITOR_STORAGE_KEY = 'lol_helper_visitor_id';
const REF_STORAGE_KEY = 'lol_helper_ref_code';
const AUTO_ACCEPT_STORAGE_KEY = 'lol_helper_auto_accept';
const JIGUANG_HONORS_STORAGE_KEY = 'lol_helper_jiguang_honors';
const REF_TTL_MS = 7 * 24 * 3600 * 1000;

export function getSavedJiguangHonors() {
  try {
    return localStorage.getItem(JIGUANG_HONORS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSavedJiguangHonors(enabled) {
  try {
    localStorage.setItem(JIGUANG_HONORS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function normalizeHonorKey(rawName) {
  if (rawName == null) return '';
  return String(rawName)
    .replace(/\u200b|\ufeff/g, '')
    .trim()
    .split('#')[0]
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function getSavedAutoAccept() {
  try {
    return localStorage.getItem(AUTO_ACCEPT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSavedAutoAccept(enabled) {
  try {
    localStorage.setItem(AUTO_ACCEPT_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function captureRefFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get('ref') || '').trim().toUpperCase();
    if (raw && /^[A-Z0-9]{4,16}$/.test(raw)) {
      localStorage.setItem(REF_STORAGE_KEY, JSON.stringify({ code: raw, ts: Date.now() }));
      return raw;
    }
  } catch {
    // ignore
  }
  return getSavedRefCode();
}

export function getSavedRefCode() {
  try {
    const raw = localStorage.getItem(REF_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    if (!parsed?.code || !parsed?.ts) return '';
    if (Date.now() - parsed.ts > REF_TTL_MS) {
      localStorage.removeItem(REF_STORAGE_KEY);
      return '';
    }
    return String(parsed.code).trim().toUpperCase();
  } catch {
    return '';
  }
}

export function clearSavedRefCode() {
  try {
    localStorage.removeItem(REF_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getOrCreateVisitorId() {
  try {
    let vid = localStorage.getItem(VISITOR_STORAGE_KEY);
    if (!vid) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      vid = `v-${rand}`;
      localStorage.setItem(VISITOR_STORAGE_KEY, vid);
    }
    return vid;
  } catch {
    return '';
  }
}

export async function trackSiteVisit() {
  const visitorId = getOrCreateVisitorId();
  if (!visitorId) return;
  try {
    await apiRequest('/api/analytics/visit', {
      method: 'POST',
      body: JSON.stringify({
        visitorId,
        path: window.location.pathname || '/',
        referrer: document.referrer || '',
      }),
    });
  } catch {
    // Analytics must never interrupt UX
  }
}

export function getAuthToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken() {
  setAuthToken('');
}

async function apiRequest(url, options = {}) {
  const token = getAuthToken();
  const visitorId = getOrCreateVisitorId();
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(visitorId ? { 'X-Visitor-Id': visitorId } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(url, {
    ...options,
    headers,
    cache: 'no-store',
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.errorCode = data?.errorCode || `HTTP_${res.status}`;
    err.data = data;
    throw err;
  }

  return data;
}

export async function checkBackendHealth() {
  return apiRequest('/api/health');
}

export async function fetchAreas() {
  return apiRequest('/api/areas');
}

// Auth
export async function registerAccount({ username, password, refCode = '' }) {
  const visitorId = getOrCreateVisitorId();
  return apiRequest('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password, refCode, visitorId }),
  });
}

export async function loginAccount({ username, password }) {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export async function fetchCurrentUser() {
  return apiRequest('/api/auth/me');
}

// Credits & Redeem
export async function redeemCreditCode(code) {
  return apiRequest('/api/credits/redeem', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function fetchCreditLogs(limit = 50) {
  return apiRequest(`/api/credits/logs?limit=${encodeURIComponent(limit)}`);
}

// Referral
export async function fetchMyReferralInfo() {
  return apiRequest('/api/referral/me');
}

// Room Query Session & Player Stats
export async function startRoomQuery({ players, areaId, allCount }) {
  return apiRequest('/api/room-query/start', {
    method: 'POST',
    body: JSON.stringify({ players, areaId, allCount }),
  });
}

export async function finishRoomQuery(sessionId) {
  return apiRequest('/api/room-query/finish', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}

export async function queryPlayerStats({ nickname, areaId, allCount, forceRefresh = false, sessionId }) {
  return apiRequest('/api/query-player', {
    method: 'POST',
    body: JSON.stringify({ nickname, areaId, allCount, forceRefresh, sessionId }),
  });
}

// Jiguang esports honors board linkage (free, server-cached)
export async function fetchHonorsMatch(nicknames, forceRefresh = false) {
  return apiRequest('/api/honors/match', {
    method: 'POST',
    body: JSON.stringify({ nicknames, forceRefresh }),
  });
}

// Admin
export async function fetchAdminOverview() {
  return apiRequest('/api/admin/overview');
}

export async function fetchAdminVisits() {
  return apiRequest('/api/admin/visits');
}

export async function fetchAdminReferrals() {
  return apiRequest('/api/admin/referrals');
}

export async function fetchAdminUsers(q = '') {
  return apiRequest(`/api/admin/users?q=${encodeURIComponent(q)}`);
}

export async function adjustUserCreditsApi({ userId, delta, note }) {
  return apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/credits`, {
    method: 'POST',
    body: JSON.stringify({ delta, note }),
  });
}

export async function fetchAdminCodes(status = '') {
  return apiRequest(`/api/admin/codes?status=${encodeURIComponent(status)}`);
}

export async function generateAdminCodes({ count, credits, note }) {
  return apiRequest('/api/admin/codes/generate', {
    method: 'POST',
    body: JSON.stringify({ count, credits, note }),
  });
}

export async function disableAdminCode(code) {
  return apiRequest(`/api/admin/codes/${encodeURIComponent(code)}/disable`, {
    method: 'POST',
  });
}

// Local LCU Bridge
export async function checkBridgeHealth(bridgeUrl = DEFAULT_BRIDGE_URL) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${bridgeUrl}/health`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBridgeRoom(bridgeUrl = DEFAULT_BRIDGE_URL) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${bridgeUrl}/room`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function setBridgeAutoAccept(enabled, bridgeUrl = DEFAULT_BRIDGE_URL) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${bridgeUrl}/auto-accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: Boolean(enabled) }),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
