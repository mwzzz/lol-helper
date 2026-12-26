import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const rootEnvPath = path.join(rootDir, '.env');
const serverEnvPath = path.resolve(__dirname, '../.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath, override: false });
}

const defaultDataDir = path.join(rootDir, 'data');
const dbPath = process.env.DB_PATH?.trim()
  ? path.resolve(rootDir, process.env.DB_PATH.trim())
  : path.join(defaultDataDir, 'lol-helper.sqlite');

function resolveAuthSecret() {
  const fromEnv = (process.env.AUTH_SECRET || '').trim();
  if (fromEnv) return fromEnv;

  const secretFile = path.join(path.dirname(dbPath), '.auth_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

export const config = {
  host: (process.env.HOST || '127.0.0.1').trim(),
  port: Number(process.env.PORT || 3000),
  lzyumiBaseUrl: process.env.LZYUMI_BASE_URL || 'https://l.lzyumi.top/lzyumi/lol/info',
  lzyumiUser: (process.env.LZYUMI_USER || '').trim(),
  lzyumiPass: (process.env.LZYUMI_PASS || '').trim(),
  lzyumiToken: (process.env.LZYUMI_TOKEN || '').trim(),
  concurrency: Math.max(1, Number(process.env.LZYUMI_CONCURRENCY || 2)),
  cacheTtlMs: Math.max(0, Number(process.env.LZYUMI_CACHE_TTL_MS || 180000)),
  requestSpacingMs: Math.max(0, Number(process.env.LZYUMI_SPACING_MS || 250)),
  requestTimeoutMs: Math.max(3000, Number(process.env.LZYUMI_TIMEOUT_MS || 20000)),
  dbPath,
  authSecret: resolveAuthSecret(),
  adminUser: (process.env.ADMIN_USER || 'admin').trim(),
  adminPass: (process.env.ADMIN_PASS || '').trim(),
  newUserCredits: Math.max(0, Number(process.env.NEW_USER_CREDITS ?? 10)),
  referralRewardCredits: Math.max(0, Number(process.env.REFERRAL_REWARD_CREDITS ?? 10)),
  referralDailyCap: Math.max(0, Number(process.env.REFERRAL_DAILY_CAP ?? 0)),
  maxRegPerIp24h: Number(process.env.MAX_REG_PER_IP_24H ?? 3),
  internalApiKey: (process.env.INTERNAL_API_KEY || '').trim(),
  jiguangHonorsUrl: (
    process.env.JIGUANG_HONORS_URL || 'https://lol.mwdec25.cn/api/v1/public/honors'
  ).trim(),
  jiguangHonorsIconBase: (
    process.env.JIGUANG_HONORS_ICON_BASE || 'https://jg.mwdec25.cn'
  ).trim().replace(/\/+$/, ''),
};
