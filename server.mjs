// log-memo-v2: 別版（既存 log-memo 3010 とは別ポート3012・別pm2名で並行稼働）
// ログイン付きフロント配信＋API。AIキー・Webhook URLはサーバーに保存しない
// （実行時にブラウザから受け取り、その場だけ使う）。
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore, PgStore, clampKeep, emptyState, memoTags } from './lib/store.mjs';
import { normalizeDrawing } from './lib/drawing.mjs';
import { runFlow } from './lib/flow.mjs';
import { organizeWithAi } from './lib/ai.mjs';
import { hashPassword, verifyPassword, validUsername, validPassword, generatePassword, publicUser, staleRefTime, STALE_MS } from './lib/users.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [path.join(here, '.env')]) {
  if (!fs.existsSync(envPath)) continue;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

export const VERSION = 'log-memo-v2-balloons-plus-20261229';
const SELF_REGISTER = process.env.SELF_REGISTER !== '0'; // 自己登録は標準ON。管理者が止める場合は .env で SELF_REGISTER=0
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000; // 90日未使用アカウント削除の実行間隔（1日1回）
const PORT = Number(process.env.LOG_MEMO_V2_PORT || 3012);
const HOST = process.env.LOG_MEMO_V2_HOST || '127.0.0.1';
const API_KEY = process.env.LOG_MEMO_V2_API_KEY || '';
const APP_USERNAME = process.env.APP_USERNAME || '';
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 30);
const MAX_BODY_BYTES = 40 * 1024 * 1024;
const RATE_LIMIT = Number(process.env.RATE_LIMIT_PER_MIN || 120);
const LOGIN_MAX_FAILURES = 10;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const ATTACH_DIR = path.join(here, 'data', 'attachments');
fs.mkdirSync(ATTACH_DIR, { recursive: true });

const STORE_MODE = process.env.STORE || 'memory';
let store;
if (STORE_MODE === 'postgres') {
  if (!APP_PASSWORD || !API_KEY) { console.error('APP_PASSWORD / LOG_MEMO_V2_API_KEY が未設定です。setup-api.sh を実行してください。'); process.exit(1); }
  store = new PgStore({ attachmentsDir: ATTACH_DIR });
} else {
  store = new MemoryStore({ attachmentsDir: ATTACH_DIR });
}
if (STORE_MODE === 'memory' && process.env.ALLOW_NO_AUTH !== '1' && (!APP_PASSWORD || !API_KEY)) {
  console.error('APP_PASSWORD / LOG_MEMO_V2_API_KEY が未設定です。setup-api.sh を実行してください（検証用は ALLOW_NO_AUTH=1 で認証を外せます）。');
  process.exit(1);
}
const signingKey = SESSION_SECRET || crypto.createHash('sha256').update(`log-memo-v2:${APP_PASSWORD}:${API_KEY}`).digest('hex');

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > RATE_LIMIT;
}
const loginFailures = new Map(); // キーは `${ip}:${username}`（ロックはユーザー単位）
function loginLocked(key) {
  const now = Date.now();
  const arr = (loginFailures.get(key) || []).filter((t) => now - t < LOGIN_LOCKOUT_MS);
  loginFailures.set(key, arr);
  return arr.length >= LOGIN_MAX_FAILURES;
}
function noteLoginFailure(key) {
  const arr = loginFailures.get(key) || []; arr.push(Date.now()); loginFailures.set(key, arr);
}
function signSession(payload) { return crypto.createHmac('sha256', signingKey).update(String(payload)).digest('hex'); }
function makeSessionCookie(req, userId) {
  const exp = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const payload = `${userId}.${exp}`;
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `log_memo_v2_session=${payload}.${signSession(payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 60 * 60}${secure}`;
}
function clearSessionCookie(req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  return `log_memo_v2_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
function parseSession(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)log_memo_v2_session=(\d+)\.(\d+)\.([0-9a-f]{64})/);
  if (!m) return null;
  const userId = Number(m[1]); const exp = Number(m[2]);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const a = Buffer.from(m[3]); const b = Buffer.from(signSession(`${userId}.${exp}`));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { userId, exp };
}
function apiKeyAuthed(req) {
  if (!API_KEY) return false;
  const a = Buffer.from(String(req.headers['x-api-key'] || ''));
  const b = Buffer.from(API_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
let bootstrapAdmin = null; // 初期管理者（APIキー認証の帰属先でもある）
// リクエストの認証ユーザーを返す。セッション=そのユーザー、APIキー=初期管理者。
// 無効化されたユーザーはセッションがあっても null（遮断）。
async function getAuthUser(req) {
  if (process.env.ALLOW_NO_AUTH === '1') return bootstrapAdmin;
  const s = parseSession(req);
  if (s) {
    const u = await store.getUserById(s.userId);
    return u && !u.disabled ? u : null;
  }
  if (apiKeyAuthed(req)) return bootstrapAdmin;
  return null;
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store',
};
function send(req, res, status, obj, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra });
  res.end(JSON.stringify(obj));
}
function sendHtml(req, res, status, html, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS, ...extra });
  res.end(html);
}
function redirect(res, location, extra = {}) { res.writeHead(302, { Location: location, ...SECURITY_HEADERS, ...extra }); res.end(); }
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function readJson(req) {
  const text = await readBody(req);
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('invalid json'), { status: 400 }); }
}

function loginPage(error = '', notice = '') {
  const registerLink = SELF_REGISTER ? '<p style="font-size:14px"><a href="/register">新規登録はこちら</a></p>' : '';
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>ログイン | log-memo v2</title><style>
body{font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f7f9;color:#111}
main{background:#fff;border:1px solid #ddd;border-radius:12px;padding:24px;width:min(92vw,360px);box-sizing:border-box}
h1{font-size:20px;margin:0 0 16px}label{display:block;margin:12px 0;font-size:14px}
input{display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border:1px solid #bbb;border-radius:8px;font-size:16px}
button{width:100%;padding:11px;border:0;border-radius:8px;background:#146c43;color:#fff;font-size:16px;cursor:pointer}
.error{color:#b00020;font-size:14px}.notice{color:#146c43;font-size:14px}</style></head><body><main>
<h1>log-memo v2 ログイン</h1>${error ? `<p class="error">${error}</p>` : ''}${notice ? `<p class="notice">${notice}</p>` : ''}
<form method="post" action="/login"><label>ユーザー名<input name="username" autocomplete="username" required></label>
<label>パスワード<input name="password" type="password" autocomplete="current-password" required></label>
<button type="submit">ログイン</button></form>${registerLink}</main></body></html>`;
}
function registerPage(error = '') {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>新規登録 | log-memo v2</title><style>
body{font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f7f9;color:#111}
main{background:#fff;border:1px solid #ddd;border-radius:12px;padding:24px;width:min(92vw,360px);box-sizing:border-box}
h1{font-size:20px;margin:0 0 16px}label{display:block;margin:12px 0;font-size:14px}
input{display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border:1px solid #bbb;border-radius:8px;font-size:16px}
button{width:100%;padding:11px;border:0;border-radius:8px;background:#146c43;color:#fff;font-size:16px;cursor:pointer}
.error{color:#b00020;font-size:14px}</style></head><body><main>
<h1>log-memo v2 新規登録</h1>${error ? `<p class="error">${error}</p>` : ''}
<form method="post" action="/register"><label>ユーザー名（半角英数字・_ . -、3〜32文字）<input name="username" autocomplete="username" required></label>
<label>パスワード（8文字以上）<input name="password" type="password" autocomplete="new-password" required></label>
<button type="submit">登録</button></form>
<p style="font-size:13px;color:#666">アカウントは最終ログイン（未ログインの場合は作成日）から90日間使われないと、メモ・写真ごと自動で削除されます。</p></main></body></html>`;
}
function readIndexHtml() {
  try { return fs.readFileSync(path.join(here, 'public', 'index.html'), 'utf8'); }
  catch { return '<!doctype html><html lang="ja"><meta charset="utf-8"><title>log-memo v2</title><p>public/index.html がありません。</p></html>'; }
}

function publicMemo(m) {
  return { ...m, tags: memoTags(m) };
}

function saveDataUrl(memoId, kind, dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  const ext = m[1].includes('png') ? 'png' : m[1].includes('jpeg') ? 'jpg' : 'bin';
  const name = `${kind}.${ext}`;
  const dir = path.join(ATTACH_DIR, String(memoId));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), Buffer.from(m[2], 'base64'));
  return { name, kind, type: m[1] };
}
async function applyAttachments(memo, data, userId) {
  const atts = [...(memo.attachments || [])];
  const jobs = [
    ['photo', data.photoDataUrl], ['edited', data.editedPngDataUrl], ['drawing', data.drawingPngDataUrl],
  ];
  for (const [kind, url] of jobs) {
    if (!url) continue;
    const att = saveDataUrl(memo.id, kind, url);
    if (att) {
      const i = atts.findIndex((a) => a.kind === kind);
      if (i >= 0) atts[i] = att; else atts.push(att);
    }
  }
  if (atts.length !== (memo.attachments || []).length || jobs.some(([, u]) => u)) {
    memo = await store.update(memo.id, { attachments: atts }, userId);
  }
  return memo;
}
function sanitizeMemoInput(data) {
  return {
    title: String(data.title || '').slice(0, 200),
    body: String(data.body ?? '').slice(0, 10000),
    source: String(data.source || 'web').slice(0, 50),
    drawing: data.drawing ? normalizeDrawing(data.drawing) : null,
    table: data.table && Array.isArray(data.table.cells)
      ? { name: String(data.table.name || '表').slice(0, 50), cells: data.table.cells.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').slice(0, 500)) : [])) }
      : null,
  };
}

await store.init();
// 初期管理者の用意と、旧・単一ユーザー時代のメモ（所有者なし）の移行
{
  const users = await store.listUsers();
  if (users.length === 0) {
    const username = APP_USERNAME || 'admin';
    // APP_PASSWORD が無い検証モードではランダム値のハッシュを作る（値はどこにも出さない）
    const pw = APP_PASSWORD || crypto.randomBytes(16).toString('hex');
    bootstrapAdmin = await store.createUser({ username, passwordHash: hashPassword(pw), role: 'admin' });
  } else {
    bootstrapAdmin = users.find((u) => u.role === 'admin') || users[0];
  }
  if (bootstrapAdmin) await store.assignOrphanMemos(bootstrapAdmin.id);
}

// 90日未使用アカウントの自動削除（初期管理者は対象外。メモ・添付も一緒に消える）。
// 起動時と1日1回実行し、削除件数だけをログに出す（秘密情報は出さない）
async function purgeStaleAccounts() {
  try {
    const n = await store.purgeStaleUsers(bootstrapAdmin ? bootstrapAdmin.id : null);
    if (n > 0) console.log(`log-memo-v2: 90日未使用アカウントを ${n} 件削除しました`);
    return n;
  } catch { return 0; }
}
await purgeStaleAccounts();
if (process.env.NO_LISTEN !== '1') {
  const purgeTimer = setInterval(purgeStaleAccounts, PURGE_INTERVAL_MS);
  purgeTimer.unref();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || 'unknown');
  try {
    if (url.pathname === '/api/health' || url.pathname === '/health') {
      if (req.method !== 'GET') return send(req, res, 405, { error: 'method not allowed' });
      let db = false;
      try { db = await store.ping(); } catch { db = false; }
      const keep = bootstrapAdmin ? await store.getKeep(bootstrapAdmin.id) : await store.getKeep();
      return send(req, res, db ? 200 : 503, { ok: db, app: 'log-memo-v2', version: VERSION, keep });
    }
    if (url.pathname === '/login' && req.method === 'GET') {
      if (await getAuthUser(req)) return redirect(res, '/');
      const notice = url.searchParams.get('registered') ? '登録しました。ログインしてください。' : '';
      return sendHtml(req, res, 200, loginPage('', notice));
    }
    if (url.pathname === '/login' && req.method === 'POST') {
      const text = await readBody(req);
      let username = ''; let password = '';
      if ((req.headers['content-type'] || '').includes('application/json')) {
        try { const d = JSON.parse(text || '{}'); username = d.username || ''; password = d.password || ''; } catch {}
      } else {
        const p = new URLSearchParams(text);
        username = p.get('username') || ''; password = p.get('password') || '';
      }
      const lockKey = `${ip}:${username}`;
      if (loginLocked(lockKey)) return sendHtml(req, res, 429, loginPage('試行回数が上限に達しました。15分ほど待ってからお試しください。'));
      const user = await store.getUserByName(username);
      // 無効化ユーザー・存在しないユーザー・パスワード不一致はすべて同じ応答にする
      if (!user || user.disabled || !verifyPassword(password, user.passwordHash)) {
        noteLoginFailure(lockKey);
        return sendHtml(req, res, 401, loginPage('ログインできませんでした。'));
      }
      loginFailures.delete(lockKey);
      // 最終ログイン日時とログイン回数を更新する（90日削除の基準と利用状況の集計用）
      await store.updateUser(user.id, {
        lastLoginAt: new Date().toISOString(),
        loginCount: (user.loginCount || 0) + 1,
      });
      return redirect(res, '/', { 'Set-Cookie': makeSessionCookie(req, user.id) });
    }
    if (url.pathname === '/register' && (req.method === 'GET' || req.method === 'POST')) {
      if (!SELF_REGISTER) return redirect(res, '/login');
      if (req.method === 'GET') return sendHtml(req, res, 200, registerPage());
      const text = await readBody(req);
      const p = new URLSearchParams(text);
      const username = p.get('username') || ''; const password = p.get('password') || '';
      if (!validUsername(username)) return sendHtml(req, res, 400, registerPage('ユーザー名の形式が正しくありません。'));
      if (!validPassword(password)) return sendHtml(req, res, 400, registerPage('パスワードは8文字以上にしてください。'));
      try {
        await store.createUser({ username, passwordHash: hashPassword(password), role: 'user' });
      } catch (e) {
        if (e.status === 409) return sendHtml(req, res, 409, registerPage('そのユーザー名は使われています。'));
        throw e;
      }
      return redirect(res, '/login?registered=1');
    }
    if (url.pathname === '/logout' && req.method === 'POST') {
      return redirect(res, '/login', { 'Set-Cookie': clearSessionCookie(req) });
    }

    if (url.pathname.startsWith('/api/')) {
      if (rateLimited(ip)) return send(req, res, 429, { error: 'rate limited' });
      const user = await getAuthUser(req);
      if (!user) return send(req, res, 401, { error: 'unauthorized' });
      const uid = user.id;

      if (url.pathname === '/api/me' && req.method === 'GET') {
        return send(req, res, 200, { user: publicUser(user), selfRegister: SELF_REGISTER });
      }
      if (url.pathname === '/api/me/password' && req.method === 'POST') {
        const data = await readJson(req);
        if (!verifyPassword(String(data.currentPassword || ''), user.passwordHash)) {
          return send(req, res, 401, { error: '現在のパスワードが違います' });
        }
        if (!validPassword(String(data.newPassword || ''))) {
          return send(req, res, 400, { error: '新しいパスワードは8文字以上にしてください' });
        }
        await store.updateUser(uid, { passwordHash: hashPassword(String(data.newPassword)) });
        return send(req, res, 200, { ok: true });
      }

      // --- 管理者専用: ユーザー管理 ---
      if (url.pathname.startsWith('/api/admin/')) {
        if (user.role !== 'admin') return send(req, res, 403, { error: 'admin only' });
        if (url.pathname === '/api/admin/users' && req.method === 'GET') {
          return send(req, res, 200, { users: (await store.listUsers()).map(publicUser) });
        }
        // 利用状況（管理者のみ）: ユーザーごとの作成日・最終ログイン・ログイン回数・
        // メモ件数・最終投稿日時・添付件数・90日未使用までの残り日数をサーバー側で集計する
        if (url.pathname === '/api/admin/usage' && req.method === 'GET') {
          const now = Date.now();
          const usage = [];
          for (const u of await store.listUsers()) {
            const memos = await store.list(u.id);
            const lastMemo = memos.reduce((acc, m) => {
              const t = new Date(m.updatedAt || m.createdAt || 0).getTime();
              return Number.isFinite(t) && t > acc ? t : acc;
            }, 0);
            const isProtected = bootstrapAdmin && u.id === bootstrapAdmin.id;
            usage.push({
              ...publicUser(u),
              memoCount: memos.length,
              attachmentCount: memos.reduce((n, m) => n + (m.attachments?.length || 0), 0),
              lastMemoAt: lastMemo ? new Date(lastMemo).toISOString() : null,
              daysLeft: isProtected ? null : Math.max(0, Math.ceil((staleRefTime(u) + STALE_MS - now) / 86400000)),
              isProtected: Boolean(isProtected),
            });
          }
          return send(req, res, 200, { users: usage, staleDays: 90 });
        }
        if (url.pathname === '/api/admin/users' && req.method === 'POST') {
          const data = await readJson(req);
          const username = String(data.username || '');
          if (!validUsername(username)) return send(req, res, 400, { error: 'ユーザー名は半角英数字・_ . - で3〜32文字' });
          const initialPassword = generatePassword();
          try {
            const created = await store.createUser({
              username, passwordHash: hashPassword(initialPassword),
              role: data.role === 'admin' ? 'admin' : 'user',
            });
            // 初期パスワードはこの応答で1回だけ返す（保存・ログ出力はしない）
            return send(req, res, 201, { user: publicUser(created), initialPassword });
          } catch (e) {
            if (e.status === 409) return send(req, res, 409, { error: 'そのユーザー名は使われています' });
            throw e;
          }
        }
        const aRoute = url.pathname.match(/^\/api\/admin\/users\/(\d+)\/(disable|reset-password)$/);
        if (aRoute && req.method === 'POST') {
          const target = await store.getUserById(Number(aRoute[1]));
          if (!target) return send(req, res, 404, { error: 'user not found' });
          if (aRoute[2] === 'disable') {
            const data = await readJson(req);
            if (target.id === uid && data.disabled) return send(req, res, 400, { error: '自分自身は無効化できません' });
            const updated = await store.updateUser(target.id, { disabled: Boolean(data.disabled) });
            return send(req, res, 200, { user: publicUser(updated) });
          }
          const initialPassword = generatePassword();
          await store.updateUser(target.id, { passwordHash: hashPassword(initialPassword) });
          return send(req, res, 200, { user: publicUser(target), initialPassword });
        }
        return send(req, res, 404, { error: 'not found' });
      }

      if (url.pathname === '/api/settings' && req.method === 'GET') {
        return send(req, res, 200, { keep: await store.getKeep(uid), version: VERSION });
      }
      if (url.pathname === '/api/settings' && req.method === 'POST') {
        const data = await readJson(req);
        const keep = await store.setKeep(clampKeep(data.keep), uid);
        return send(req, res, 200, { keep });
      }
      if (url.pathname === '/api/memos' && req.method === 'GET') {
        return send(req, res, 200, { memos: (await store.list(uid)).map(publicMemo), keep: await store.getKeep(uid) });
      }
      if (url.pathname === '/api/memos' && req.method === 'POST') {
        const data = await readJson(req);
        const input = sanitizeMemoInput(data);
        if (!input.title && !input.body && !input.drawing && !data.photoDataUrl) {
          return send(req, res, 400, { error: 'title, body, drawing or photo required' });
        }
        let memo = await store.add({ ...input, ownerId: uid, state: { ...emptyState(), savedAt: new Date().toISOString() } });
        memo = await applyAttachments(memo, data, uid);
        return send(req, res, 201, { memo: publicMemo(memo) });
      }
      const mRoute = url.pathname.match(/^\/api\/memos\/(\d+)(?:\/(run-flow))?$/);
      if (mRoute) {
        const id = Number(mRoute[1]);
        const memo = await store.get(id, uid);
        if (!memo) return send(req, res, 404, { error: 'not found' });
        if (req.method === 'GET' && !mRoute[2]) return send(req, res, 200, { memo: publicMemo(memo) });
        if (req.method === 'PUT' && !mRoute[2]) {
          const data = await readJson(req);
          let updated = await store.update(id, sanitizeMemoInput({ ...memo, ...data }), uid);
          updated = await applyAttachments(updated, data, uid);
          return send(req, res, 200, { memo: publicMemo(updated) });
        }
        if (req.method === 'DELETE' && !mRoute[2]) {
          await store.remove(id, uid);
          return send(req, res, 200, { deleted: id });
        }
        if (req.method === 'POST' && mRoute[2] === 'run-flow') {
          const data = await readJson(req);
          // aiKey / webhookUrl はこのリクエスト内だけで使い、保存・ログ出力しない
          const readFile = async (att) => {
            try { return fs.readFileSync(path.join(ATTACH_DIR, String(id), att.name)); } catch { return null; }
          };
          const updated = await runFlow(memo, {
            webhookUrl: String(data.webhookUrl || ''),
            aiProvider: String(data.aiProvider || 'gemini'),
            aiKey: String(data.aiKey || ''),
            sendPhotoToAi: Boolean(data.sendPhotoToAi),
            attachJson: Boolean(data.attachJson),
            onlyStep: data.onlyStep || null,
            readFile,
          }, {
            organize: organizeWithAi,
            save: async (m) => { await store.update(id, { state: m.state, aiResult: m.aiResult }, uid); },
          });
          const fresh = await store.get(id, uid);
          return send(req, res, 200, { memo: publicMemo(fresh || updated) });
        }
      }
      return send(req, res, 404, { error: 'not found' });
    }

    const fileRoute = url.pathname.match(/^\/files\/(\d+)\/([A-Za-z0-9._-]+)$/);
    if (req.method === 'GET' && fileRoute) {
      const fileUser = await getAuthUser(req);
      if (!fileUser) return redirect(res, '/login');
      // 添付は所有者本人のメモ分だけ（他ユーザーのメモIDでは404）
      if (!(await store.get(Number(fileRoute[1]), fileUser.id))) return send(req, res, 404, { error: 'not found' });
      const file = path.join(ATTACH_DIR, fileRoute[1], fileRoute[2]);
      if (!file.startsWith(ATTACH_DIR) || !fs.existsSync(file)) return send(req, res, 404, { error: 'not found' });
      const type = file.endsWith('.png') ? 'image/png' : file.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS });
      return res.end(fs.readFileSync(file));
    }

    const staticRoute = url.pathname.match(/^\/(app\.js|editor\.js|parts\.js)$/);
    if (req.method === 'GET' && staticRoute) {
      if (!(await getAuthUser(req))) return redirect(res, '/login');
      try {
        const js = fs.readFileSync(path.join(here, 'public', staticRoute[1]), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', ...SECURITY_HEADERS });
        return res.end(js);
      } catch { return send(req, res, 404, { error: 'not found' }); }
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      if (!(await getAuthUser(req))) return redirect(res, '/login');
      return sendHtml(req, res, 200, readIndexHtml());
    }
    if (!(await getAuthUser(req))) return redirect(res, '/login');
    return send(req, res, 404, { error: 'not found' });
  } catch (e) {
    return send(req, res, e.status || 500, { error: e.status ? e.message : 'internal error' });
  }
});

if (process.env.NO_LISTEN !== '1') {
  server.listen(PORT, HOST, () => {
    console.log(`log-memo-v2 listening on http://${HOST}:${PORT} (store=${STORE_MODE}, version=${VERSION})`);
  });
}
export { server, store, purgeStaleAccounts };
