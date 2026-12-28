// メモのストア（memory / postgres 切替）＋保持件数の削除（添付ファイルも一緒に消す）
import fs from 'node:fs';
import path from 'node:path';
import { isStaleUser } from './users.mjs';

export const MIN_KEEP = 20;
export const MAX_KEEP = 50;
export const DEFAULT_KEEP = 30;
export const clampKeep = (n) => {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v)) return DEFAULT_KEEP;
  return Math.min(MAX_KEEP, Math.max(MIN_KEEP, v));
};

export function emptyState() {
  return {
    savedAt: null, discordOriginalAt: null, aiAt: null, discordAiAt: null,
    aiSkipped: null, // 'AI未登録で省略' 等
    failures: [], // {step, reason, at}
  };
}

export function memoTags(memo) {
  const tags = [];
  if (memo.attachments?.some((a) => a.kind === 'photo')) tags.push('写真あり');
  if (memo.drawing) tags.push('豆図あり');
  if (memo.aiResult) tags.push('AI整理済');
  if (memo.state?.discordOriginalAt) tags.push('Discord投稿済');
  return tags;
}

// 保持件数を超えた古いメモを返す（削除対象の選定だけを行う純粋関数）
export function pruneTargets(memos, keep) {
  const sorted = [...memos].sort((a, b) => (b.createdAt - a.createdAt) || (b.id - a.id));
  return sorted.slice(clampKeep(keep));
}

export class MemoryStore {
  constructor({ attachmentsDir, onDeleteFiles } = {}) {
    this.rows = [];
    this.seq = 0;
    this.keep = DEFAULT_KEEP;
    this.keeps = new Map(); // userId -> keep（ユーザーごとに効く）
    this.users = [];
    this.userSeq = 0;
    this.attachmentsDir = attachmentsDir;
    this.onDeleteFiles = onDeleteFiles;
  }
  async init() {}
  async ping() { return true; }
  async getKeep(userId) {
    if (userId != null) return this.keeps.get(Number(userId)) ?? DEFAULT_KEEP;
    return this.keep;
  }
  async setKeep(n, userId) {
    const v = clampKeep(n);
    if (userId != null) { this.keeps.set(Number(userId), v); await this.prune(Number(userId)); return v; }
    this.keep = v; await this.prune(); return this.keep;
  }
  // --- ユーザー管理 ---
  async listUsers() { return [...this.users].sort((a, b) => a.id - b.id); }
  async getUserById(id) { return this.users.find((u) => u.id === Number(id)) || null; }
  async getUserByName(name) { return this.users.find((u) => u.username === String(name)) || null; }
  async createUser({ username, passwordHash, role = 'user' }) {
    if (await this.getUserByName(username)) throw Object.assign(new Error('username already exists'), { status: 409 });
    const user = {
      id: ++this.userSeq, username: String(username), passwordHash,
      role: role === 'admin' ? 'admin' : 'user', disabled: false,
      createdAt: new Date().toISOString(), lastLoginAt: null, loginCount: 0,
    };
    this.users.push(user);
    return user;
  }
  async updateUser(id, patch) {
    const u = await this.getUserById(id);
    if (!u) return null;
    if (patch.passwordHash !== undefined) u.passwordHash = patch.passwordHash;
    if (patch.disabled !== undefined) u.disabled = Boolean(patch.disabled);
    if (patch.role !== undefined) u.role = patch.role === 'admin' ? 'admin' : 'user';
    if (patch.lastLoginAt !== undefined) u.lastLoginAt = patch.lastLoginAt;
    if (patch.loginCount !== undefined) u.loginCount = Math.max(0, Math.floor(Number(patch.loginCount)) || 0);
    return u;
  }
  // ユーザーを削除し、そのユーザーのメモと添付ファイルも一緒に消す（残存ファイルを作らない）
  async deleteUser(id) {
    const u = await this.getUserById(id);
    if (!u) return false;
    for (const m of this.rows.filter((r) => r.ownerId === u.id)) await this.remove(m.id);
    this.keeps.delete(u.id);
    this.users = this.users.filter((x) => x.id !== u.id);
    return true;
  }
  // 90日未使用アカウントの自動削除（protectedId=初期管理者は対象外）。削除件数を返す
  async purgeStaleUsers(protectedId, nowMs = Date.now()) {
    const targets = (await this.listUsers()).filter((u) => isStaleUser(u, nowMs, protectedId));
    for (const u of targets) await this.deleteUser(u.id);
    return targets.length;
  }
  async assignOrphanMemos(adminId) {
    let n = 0;
    for (const m of this.rows) if (m.ownerId == null) { m.ownerId = Number(adminId); n++; }
    return n;
  }
  // --- メモ（userId を渡すと所有者で遮断。undefined は内部用で無制限） ---
  owns(m, userId) { return userId === undefined || m.ownerId === Number(userId); }
  async list(userId) {
    return [...this.rows].filter((r) => this.owns(r, userId)).sort((a, b) => b.id - a.id);
  }
  async get(id, userId) {
    const m = this.rows.find((r) => r.id === Number(id)) || null;
    return m && this.owns(m, userId) ? m : null;
  }
  async add(data) {
    const now = new Date().toISOString();
    const memo = {
      id: ++this.seq, ownerId: null, title: '', body: '', source: 'web',
      drawing: null, table: null, attachments: [], aiResult: null,
      state: { ...emptyState(), savedAt: now },
      createdAt: now, updatedAt: now, ...data,
    };
    memo.state = { ...emptyState(), savedAt: now, ...(data.state || {}) };
    this.rows.push(memo);
    await this.prune(memo.ownerId == null ? undefined : memo.ownerId);
    return memo;
  }
  async update(id, patch, userId) {
    const m = await this.get(id, userId);
    if (!m) return null;
    Object.assign(m, patch, { id: m.id, ownerId: m.ownerId, updatedAt: new Date().toISOString() });
    return m;
  }
  async remove(id, userId) {
    const m = await this.get(id, userId);
    if (!m) return false;
    const i = this.rows.findIndex((r) => r.id === m.id);
    const [removed] = this.rows.splice(i, 1);
    this.deleteFiles(removed);
    return true;
  }
  deleteFiles(memo) {
    if (this.onDeleteFiles) this.onDeleteFiles(memo);
    if (this.attachmentsDir && memo.attachments?.length) {
      const dir = path.join(this.attachmentsDir, String(memo.id));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  async prune(userId) {
    // 保持件数はユーザーごとに効く: 所有者グループ単位で間引く
    const groups = userId !== undefined && userId !== null
      ? [Number(userId)]
      : [...new Set(this.rows.map((r) => r.ownerId))];
    let removed = 0;
    for (const g of groups) {
      const mine = this.rows.filter((r) => r.ownerId === g);
      const keep = g == null ? this.keep : (this.keeps.get(g) ?? DEFAULT_KEEP);
      const targets = pruneTargets(
        mine.map((r) => ({ ...r, createdAt: new Date(r.createdAt).getTime() })), keep);
      for (const t of targets) { await this.remove(t.id); removed++; }
    }
    return removed;
  }
}

export class PgStore {
  constructor({ attachmentsDir, onDeleteFiles } = {}) {
    this.attachmentsDir = attachmentsDir;
    this.onDeleteFiles = onDeleteFiles;
    this.pool = null;
    this.keepCache = DEFAULT_KEEP;
    this.keepByUser = new Map();
  }
  async init() {
    const { default: pg } = await import('pg');
    this.pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL || undefined,
      host: process.env.PGHOST || '127.0.0.1',
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE || 'log_memo_v2',
      user: process.env.PGUSER || 'log_memo_v2',
      password: process.env.PGPASSWORD || undefined,
      max: 4,
    });
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS public.memos_v2 (
        id BIGSERIAL PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'web',
        drawing JSONB, tables JSONB, attachments JSONB NOT NULL DEFAULT '[]',
        ai_result JSONB, state JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS public.settings_v2 (
        key TEXT PRIMARY KEY, value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS public.users_v2 (
        id BIGSERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        disabled BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      ALTER TABLE public.memos_v2 ADD COLUMN IF NOT EXISTS owner_id BIGINT;
      ALTER TABLE public.users_v2 ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
      ALTER TABLE public.users_v2 ADD COLUMN IF NOT EXISTS login_count INTEGER NOT NULL DEFAULT 0;
    `);
    const { rows } = await this.pool.query(
      "SELECT value FROM public.settings_v2 WHERE key='keep'");
    if (rows[0]) this.keepCache = clampKeep(rows[0].value);
  }
  rowToMemo(r) {
    return {
      id: Number(r.id), ownerId: r.owner_id == null ? null : Number(r.owner_id),
      title: r.title, body: r.body, source: r.source,
      drawing: r.drawing || null, table: r.tables || null,
      attachments: r.attachments || [], aiResult: r.ai_result || null,
      state: { ...emptyState(), ...(r.state || {}) },
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }
  rowToUser(r) {
    return {
      id: Number(r.id), username: r.username, passwordHash: r.password_hash,
      role: r.role, disabled: Boolean(r.disabled),
      createdAt: new Date(r.created_at).toISOString(),
      lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
      loginCount: Number(r.login_count || 0),
    };
  }
  async ping() { await this.pool.query('SELECT 1'); return true; }
  // --- ユーザー管理 ---
  async listUsers() {
    const { rows } = await this.pool.query('SELECT * FROM public.users_v2 ORDER BY id');
    return rows.map((r) => this.rowToUser(r));
  }
  async getUserById(id) {
    const { rows } = await this.pool.query('SELECT * FROM public.users_v2 WHERE id=$1', [Number(id)]);
    return rows[0] ? this.rowToUser(rows[0]) : null;
  }
  async getUserByName(name) {
    const { rows } = await this.pool.query('SELECT * FROM public.users_v2 WHERE username=$1', [String(name)]);
    return rows[0] ? this.rowToUser(rows[0]) : null;
  }
  async createUser({ username, passwordHash, role = 'user' }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO public.users_v2 (username, password_hash, role) VALUES ($1,$2,$3) RETURNING *`,
        [String(username), passwordHash, role === 'admin' ? 'admin' : 'user']);
      return this.rowToUser(rows[0]);
    } catch (e) {
      if (e.code === '23505') throw Object.assign(new Error('username already exists'), { status: 409 });
      throw e;
    }
  }
  async updateUser(id, patch) {
    const cur = await this.getUserById(id);
    if (!cur) return null;
    const m = { ...cur, ...patch };
    await this.pool.query(
      'UPDATE public.users_v2 SET password_hash=$1, disabled=$2, role=$3, last_login_at=$4, login_count=$5 WHERE id=$6',
      [m.passwordHash, Boolean(m.disabled), m.role === 'admin' ? 'admin' : 'user',
       m.lastLoginAt ? new Date(m.lastLoginAt).toISOString() : null,
       Math.max(0, Math.floor(Number(m.loginCount)) || 0), cur.id]);
    return this.getUserById(cur.id);
  }
  // ユーザーを削除し、そのユーザーのメモと添付ファイルも一緒に消す（残存ファイルを作らない）
  async deleteUser(id) {
    const u = await this.getUserById(id);
    if (!u) return false;
    for (const m of await this.list(u.id)) await this.remove(m.id);
    await this.pool.query('DELETE FROM public.settings_v2 WHERE key=$1', [`keep:${u.id}`]);
    this.keepByUser.delete(u.id);
    await this.pool.query('DELETE FROM public.users_v2 WHERE id=$1', [u.id]);
    return true;
  }
  // 90日未使用アカウントの自動削除（protectedId=初期管理者は対象外）。削除件数を返す
  async purgeStaleUsers(protectedId, nowMs = Date.now()) {
    const targets = (await this.listUsers()).filter((u) => isStaleUser(u, nowMs, protectedId));
    for (const u of targets) await this.deleteUser(u.id);
    return targets.length;
  }
  async assignOrphanMemos(adminId) {
    const r = await this.pool.query(
      'UPDATE public.memos_v2 SET owner_id=$1 WHERE owner_id IS NULL', [Number(adminId)]);
    return r.rowCount || 0;
  }
  // --- 保持件数（ユーザーごと） ---
  async getKeep(userId) {
    if (userId == null) return this.keepCache;
    const id = Number(userId);
    if (this.keepByUser.has(id)) return this.keepByUser.get(id);
    const { rows } = await this.pool.query(
      'SELECT value FROM public.settings_v2 WHERE key=$1', [`keep:${id}`]);
    const v = rows[0] ? clampKeep(rows[0].value) : DEFAULT_KEEP;
    this.keepByUser.set(id, v);
    return v;
  }
  async setKeep(n, userId) {
    const v = clampKeep(n);
    if (userId == null) {
      this.keepCache = v;
      await this.pool.query(
        "INSERT INTO public.settings_v2(key,value) VALUES('keep',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",
        [String(v)]);
      await this.prune();
      return v;
    }
    const id = Number(userId);
    this.keepByUser.set(id, v);
    await this.pool.query(
      'INSERT INTO public.settings_v2(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',
      [`keep:${id}`, String(v)]);
    await this.prune(id);
    return v;
  }
  async list(userId) {
    const { rows } = userId === undefined
      ? await this.pool.query('SELECT * FROM public.memos_v2 ORDER BY created_at DESC, id DESC')
      : await this.pool.query(
        'SELECT * FROM public.memos_v2 WHERE owner_id=$1 ORDER BY created_at DESC, id DESC', [Number(userId)]);
    return rows.map((r) => this.rowToMemo(r));
  }
  async get(id, userId) {
    const { rows } = userId === undefined
      ? await this.pool.query('SELECT * FROM public.memos_v2 WHERE id=$1', [Number(id)])
      : await this.pool.query('SELECT * FROM public.memos_v2 WHERE id=$1 AND owner_id=$2', [Number(id), Number(userId)]);
    return rows[0] ? this.rowToMemo(rows[0]) : null;
  }
  async add(data) {
    const { rows } = await this.pool.query(
      `INSERT INTO public.memos_v2 (title, body, source, drawing, tables, attachments, ai_result, state, owner_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [data.title || '', data.body || '', data.source || 'web',
       data.drawing ? JSON.stringify(data.drawing) : null,
       data.table ? JSON.stringify(data.table) : null,
       JSON.stringify(data.attachments || []),
       data.aiResult ? JSON.stringify(data.aiResult) : null,
       JSON.stringify(data.state || emptyState()),
       data.ownerId == null ? null : Number(data.ownerId)]);
    const memo = this.rowToMemo(rows[0]);
    await this.prune(memo.ownerId == null ? undefined : memo.ownerId);
    return (await this.get(memo.id)) || memo;
  }
  async update(id, patch, userId) {
    const cur = await this.get(id, userId);
    if (!cur) return null;
    const m = { ...cur, ...patch, id: cur.id, ownerId: cur.ownerId };
    await this.pool.query(
      `UPDATE public.memos_v2 SET title=$1, body=$2, source=$3, drawing=$4, tables=$5,
       attachments=$6, ai_result=$7, state=$8, updated_at=now() WHERE id=$9`,
      [m.title, m.body, m.source, m.drawing ? JSON.stringify(m.drawing) : null,
       m.table ? JSON.stringify(m.table) : null, JSON.stringify(m.attachments || []),
       m.aiResult ? JSON.stringify(m.aiResult) : null, JSON.stringify(m.state || {}), cur.id]);
    return this.get(cur.id);
  }
  deleteFiles(memo) {
    if (this.onDeleteFiles) this.onDeleteFiles(memo);
    if (this.attachmentsDir && memo.attachments?.length) {
      fs.rmSync(path.join(this.attachmentsDir, String(memo.id)), { recursive: true, force: true });
    }
  }
  async remove(id, userId) {
    const m = await this.get(id, userId);
    if (!m) return false;
    await this.pool.query('DELETE FROM public.memos_v2 WHERE id=$1', [m.id]);
    this.deleteFiles(m);
    return true;
  }
  async prune(userId) {
    // 保持件数はユーザーごとに効く: 所有者グループ単位で間引く
    const all = await this.list();
    const groups = userId !== undefined && userId !== null
      ? [Number(userId)]
      : [...new Set(all.map((r) => r.ownerId))];
    let removed = 0;
    for (const g of groups) {
      const mine = all.filter((r) => r.ownerId === g);
      const keep = g == null ? this.keepCache : await this.getKeep(g);
      const targets = pruneTargets(
        mine.map((r) => ({ ...r, createdAt: new Date(r.createdAt).getTime() })), keep);
      for (const t of targets) { await this.remove(t.id); removed++; }
    }
    return removed;
  }
}
