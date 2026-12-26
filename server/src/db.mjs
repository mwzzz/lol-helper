import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomInviteCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

export function createDatabase(dbPath = ':memory:') {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      credits INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      register_ip TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_register_ip_created
      ON users(register_ip, created_at);

    CREATE TABLE IF NOT EXISTS credit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref_id TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_credit_logs_user_id
      ON credit_logs(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS redeem_codes (
      code TEXT PRIMARY KEY,
      credits INTEGER NOT NULL,
      note TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_by INTEGER,
      used_by INTEGER,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id),
      FOREIGN KEY (used_by) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_redeem_codes_status_created
      ON redeem_codes(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS query_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      players_json TEXT NOT NULL,
      room_fingerprint TEXT NOT NULL,
      area_id INTEGER NOT NULL,
      all_count INTEGER NOT NULL,
      cost_credits INTEGER NOT NULL DEFAULT 1,
      success_count INTEGER NOT NULL DEFAULT 0,
      fail_count INTEGER NOT NULL DEFAULT 0,
      refunded INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_query_sessions_user_fp
      ON query_sessions(user_id, room_fingerprint, created_at DESC);

    CREATE TABLE IF NOT EXISTS site_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL,
      ip TEXT,
      user_id INTEGER,
      path TEXT,
      referrer TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_site_visits_created
      ON site_visits(created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_site_visits_visitor_created
      ON site_visits(visitor_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_site_visits_ip
      ON site_visits(ip);

    CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inviter_id INTEGER NOT NULL,
      invitee_id INTEGER NOT NULL UNIQUE,
      invite_code TEXT NOT NULL,
      reward_credits INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      reject_reason TEXT,
      invitee_ip TEXT,
      invitee_visitor_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (inviter_id) REFERENCES users(id),
      FOREIGN KEY (invitee_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_referrals_inviter_created
      ON referrals(inviter_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_referrals_ip_status
      ON referrals(invitee_ip, status);

    CREATE INDEX IF NOT EXISTS idx_referrals_visitor_status
      ON referrals(invitee_visitor_id, status);
  `);

  // Idempotent migration: add referral columns to existing users table
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('invite_code')) {
    db.exec('ALTER TABLE users ADD COLUMN invite_code TEXT;');
  }
  if (!userCols.has('referred_by')) {
    db.exec('ALTER TABLE users ADD COLUMN referred_by INTEGER;');
  }
  if (!userCols.has('register_visitor_id')) {
    db.exec('ALTER TABLE users ADD COLUMN register_visitor_id TEXT;');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code) WHERE invite_code IS NOT NULL;',
  );

  // Backfill unique 6-char invite codes for any pre-existing users
  const missingUsers = db.prepare('SELECT id FROM users WHERE invite_code IS NULL').all();
  if (missingUsers.length > 0) {
    const checkStmt = db.prepare('SELECT 1 FROM users WHERE invite_code = ?');
    const updStmt = db.prepare('UPDATE users SET invite_code = ? WHERE id = ?');
    for (const row of missingUsers) {
      let code = '';
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const candidate = randomInviteCode();
        if (!checkStmt.get(candidate)) {
          code = candidate;
          break;
        }
      }
      if (code) {
        updStmt.run(code, row.id);
      }
    }
  }

  return db;
}

export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback failure if already aborted
    }
    throw err;
  }
}
