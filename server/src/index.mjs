import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { config } from './config.mjs';
import { createDatabase } from './db.mjs';
import { createBillingService } from './billingService.mjs';
import { LzyumiClient } from './lzyumiClient.mjs';
import { createHonorsService } from './honorsService.mjs';
import { createApiRouter } from './routes.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDistDir = path.resolve(__dirname, '../../web/dist');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// CORS headers for local dev and cross-origin flexibility
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Visitor-Id');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

const db = createDatabase(config.dbPath);
const billingService = createBillingService(db, {
  newUserCredits: config.newUserCredits,
  referralRewardCredits: config.referralRewardCredits,
  referralDailyCap: config.referralDailyCap,
  maxRegPerIp24h: config.maxRegPerIp24h,
  reservedAdminUser: config.adminUser,
});

const admin = billingService.bootstrapAdmin({
  username: config.adminUser,
  password: config.adminPass,
});

const lzyumiClient = new LzyumiClient({
  baseUrl: config.lzyumiBaseUrl,
  user: config.lzyumiUser,
  pass: config.lzyumiPass,
  token: config.lzyumiToken,
  concurrency: config.concurrency,
  cacheTtlMs: config.cacheTtlMs,
  spacingMs: config.requestSpacingMs,
  timeoutMs: config.requestTimeoutMs,
});

const honorsService = createHonorsService({
  honorsUrl: config.jiguangHonorsUrl,
  iconBaseUrl: config.jiguangHonorsIconBase,
});

app.use(
  '/api',
  createApiRouter({
    lzyumiClient,
    honorsService,
    db,
    billingService,
    authSecret: config.authSecret,
    newUserCredits: config.newUserCredits,
    referralRewardCredits: config.referralRewardCredits,
    internalApiKey: config.internalApiKey,
  }),
);

if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

app.listen(config.port, config.host, () => {
  const status = lzyumiClient.getAuthStatus();
  console.log(`[lol-helper server] Running at http://${config.host}:${config.port}`);
  console.log(
    `[lol-helper server] Auth configured: ${status.authConfigured ? 'yes' : 'no (set LZYUMI_USER/LZYUMI_PASS in .env)'}`,
  );
  console.log(
    `[lol-helper server] SQLite DB: ${config.dbPath} | Admin: ${admin ? admin.username : 'not set (set ADMIN_PASS in .env)'}`,
  );
  console.log(`[lol-helper server] Static web/dist: ${fs.existsSync(webDistDir) ? 'found' : 'not built yet'}`);
});
