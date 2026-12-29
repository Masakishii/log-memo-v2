// ユーザー別ログイン: ハッシュ保存・分離・管理者機能・無効化・ユーザー単位ロックの検証
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore } from '../lib/store.mjs';
import { hashPassword, verifyPassword, validUsername, publicUser } from '../lib/users.mjs';

test('パスワード: scryptハッシュで平文を含まず、照合できる', () => {
  const h = hashPassword('secret-pw-123');
  assert.match(h, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.equal(h.includes('secret-pw-123'), false);
  assert.equal(verifyPassword('secret-pw-123', h), true);
  assert.equal(verifyPassword('wrong-pw', h), false);
  assert.notEqual(hashPassword('secret-pw-123'), h); // ソルトで毎回変わる
});

test('ユーザー名バリデーションと publicUser にハッシュが含まれない', () => {
  assert.equal(validUsername('alice_1'), true);
  assert.equal(validUsername('ab'), false);
  assert.equal(validUsername('日本語ユーザー'), false);
  const pub = publicUser({ id: 1, username: 'a', role: 'user', disabled: false, passwordHash: 'scrypt$x$y' });
  assert.equal('passwordHash' in pub, false);
});

test('ストア: ユーザーCRUDと重複拒否', async () => {
  const s = new MemoryStore({});
  const a = await s.createUser({ username: 'admin', passwordHash: hashPassword('pw-admin-1'), role: 'admin' });
  assert.equal(a.role, 'admin');
  await assert.rejects(() => s.createUser({ username: 'admin', passwordHash: 'x' }), /already exists/);
  const b = await s.createUser({ username: 'bob', passwordHash: hashPassword('pw-bob-123') });
  assert.equal(b.role, 'user');
  await s.updateUser(b.id, { disabled: true });
  assert.equal((await s.getUserById(b.id)).disabled, true);
});

test('ストア: メモはユーザーごとに分離され、他人のメモは get/list/update/remove すべて遮断', async () => {
  const s = new MemoryStore({});
  const a = await s.createUser({ username: 'admin', passwordHash: 'h', role: 'admin' });
  const b = await s.createUser({ username: 'bob', passwordHash: 'h' });
  const ma = await s.add({ title: 'admin memo', ownerId: a.id });
  const mb = await s.add({ title: 'bob memo', ownerId: b.id });
  assert.deepEqual((await s.list(a.id)).map((m) => m.id), [ma.id]);
  assert.deepEqual((await s.list(b.id)).map((m) => m.id), [mb.id]);
  assert.equal(await s.get(ma.id, b.id), null);
  assert.equal(await s.update(ma.id, { title: 'hijack' }, b.id), null);
  assert.equal((await s.get(ma.id, a.id)).title, 'admin memo');
  assert.equal(await s.remove(ma.id, b.id), false);
  assert.equal(await s.remove(ma.id, a.id), true);
});

test('ストア: 保持件数はユーザーごとに効く（片方を間引いても他方は減らない）', async () => {
  const s = new MemoryStore({});
  const a = await s.createUser({ username: 'admin', passwordHash: 'h', role: 'admin' });
  const b = await s.createUser({ username: 'bob', passwordHash: 'h' });
  await s.setKeep(20, a.id);
  await s.setKeep(50, b.id);
  for (let i = 0; i < 21; i++) await s.add({ title: `a${i}`, ownerId: a.id });
  for (let i = 0; i < 3; i++) await s.add({ title: `b${i}`, ownerId: b.id });
  assert.equal((await s.list(a.id)).length, 20);
  assert.equal((await s.list(b.id)).length, 3);
  assert.equal(await s.getKeep(a.id), 20);
  assert.equal(await s.getKeep(b.id), 50);
});

test('ストア: 所有者なしメモは初期管理者へ帰属させる（マイグレーション）', async () => {
  const s = new MemoryStore({});
  await s.add({ title: 'legacy1' });
  await s.add({ title: 'legacy2' });
  const a = await s.createUser({ username: 'admin', passwordHash: 'h', role: 'admin' });
  const n = await s.assignOrphanMemos(a.id);
  assert.equal(n, 2);
  assert.equal((await s.list(a.id)).length, 2);
});

// ---- HTTP統合: 実サーバーでログイン分離まで確認 ----
const PORT = 31299;
const BASE = `http://127.0.0.1:${PORT}`;
let proc = null;

async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return await r.json(); } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
}
async function login(username, password) {
  const res = await fetch(`${BASE}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }).toString(),
  });
  return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function api(cookie, p, opts = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(opts.headers || {}) },
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

before(async () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  proc = spawn(process.execPath, [path.join(dir, '..', 'server.mjs')], {
    env: {
      ...process.env, STORE: 'memory',
      LOG_MEMO_V2_PORT: String(PORT), LOG_MEMO_V2_HOST: '127.0.0.1',
      APP_USERNAME: 'admin', APP_PASSWORD: 'admin-pw-1234',
      LOG_MEMO_V2_API_KEY: 'test-api-key-xyz', SESSION_SECRET: 'test-session-secret',
    },
    stdio: 'ignore',
  });
  await waitHealth();
});
after(() => { if (proc) proc.kill('SIGTERM'); });

test('HTTP: health版印が現行版（transform）になっている', async () => {
  const h = await waitHealth();
  assert.equal(h.version, 'log-memo-v2-balloons-plus-20261229');
  assert.equal(h.ok, true);
});

test('HTTP: ログイン→管理者がユーザー追加→別ユーザーは他人のメモが見えない', async () => {
  const admin = await login('admin', 'admin-pw-1234');
  assert.equal(admin.status, 302);
  const created = await api(admin.cookie, '/api/memos', { method: 'POST', body: JSON.stringify({ title: 'adminのメモ', body: 'x' }) });
  assert.equal(created.status, 201);
  const adminMemoId = created.data.memo.id;

  const add = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: 'alice' }) });
  assert.equal(add.status, 201);
  assert.ok(add.data.initialPassword, '初期パスワードが1回だけ返る');
  assert.equal('passwordHash' in add.data.user, false);

  const alice = await login('alice', add.data.initialPassword);
  assert.equal(alice.status, 302);
  const aliceMemo = await api(alice.cookie, '/api/memos', { method: 'POST', body: JSON.stringify({ title: 'aliceのメモ', body: 'y' }) });
  assert.equal(aliceMemo.status, 201);

  const aliceList = await api(alice.cookie, '/api/memos');
  assert.deepEqual(aliceList.data.memos.map((m) => m.title), ['aliceのメモ']);
  const cross = await api(alice.cookie, `/api/memos/${adminMemoId}`);
  assert.equal(cross.status, 404);
  const adminCross = await api(admin.cookie, `/api/memos/${aliceMemo.data.memo.id}`);
  assert.equal(adminCross.status, 404);
  const adminList = await api(admin.cookie, '/api/memos');
  assert.deepEqual(adminList.data.memos.map((m) => m.title), ['adminのメモ']);

  const forbidden = await api(alice.cookie, '/api/admin/users');
  assert.equal(forbidden.status, 403);
});

test('HTTP: 無効化したユーザーはログイン不可・既存セッションも遮断', async () => {
  const admin = await login('admin', 'admin-pw-1234');
  const users = await api(admin.cookie, '/api/admin/users');
  const alice = users.data.users.find((u) => u.username === 'alice');
  assert.ok(alice);
  const alicePw = await api(admin.cookie, `/api/admin/users/${alice.id}/reset-password`, { method: 'POST', body: '{}' });
  assert.equal(alicePw.status, 200);
  const aliceSession = await login('alice', alicePw.data.initialPassword);
  assert.equal(aliceSession.status, 302);
  const okBefore = await api(aliceSession.cookie, '/api/memos');
  assert.equal(okBefore.status, 200);

  await api(admin.cookie, `/api/admin/users/${alice.id}/disable`, { method: 'POST', body: JSON.stringify({ disabled: true }) });
  const blocked = await api(aliceSession.cookie, '/api/memos');
  assert.equal(blocked.status, 401);
  const relogin = await login('alice', alicePw.data.initialPassword);
  assert.equal(relogin.status, 401);
});

test('HTTP: ログイン失敗ロックはユーザー単位（別ユーザーは同じIPでも入れる）', async () => {
  const admin = await login('admin', 'admin-pw-1234');
  const add = await api(admin.cookie, '/api/admin/users', { method: 'POST', body: JSON.stringify({ username: 'carol' }) });
  assert.equal(add.status, 201);
  for (let i = 0; i < 10; i++) await login('carol', 'wrong-pw-xxxx');
  const locked = await login('carol', add.data.initialPassword);
  assert.equal(locked.status, 429);
  const other = await login('admin', 'admin-pw-1234');
  assert.equal(other.status, 302);
});
