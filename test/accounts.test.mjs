import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryStore } from '../lib/store.mjs';
import { hashPassword, isStaleUser, STALE_MS } from '../lib/users.mjs';

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

test('90日判定: 最終ログイン基準、未ログインは作成日基準、管理者は除外', () => {
  const now = Date.now();
  const old = { id: 2, createdAt: iso(now - 100 * DAY), lastLoginAt: null };
  assert.equal(isStaleUser(old, now, 1), true, '未ログインで100日経過は対象');
  const recentLogin = { id: 3, createdAt: iso(now - 200 * DAY), lastLoginAt: iso(now - 10 * DAY) };
  assert.equal(isStaleUser(recentLogin, now, 1), false, '最近ログインしていれば対象外');
  const just89 = { id: 4, createdAt: iso(now - 89 * DAY), lastLoginAt: iso(now - 89 * DAY) };
  assert.equal(isStaleUser(just89, now, 1), false, '89日では消えない');
  const just91 = { id: 5, createdAt: iso(now - 91 * DAY), lastLoginAt: iso(now - 91 * DAY) };
  assert.equal(isStaleUser(just91, now, 1), true, '91日で対象');
  const admin = { id: 1, createdAt: iso(now - 300 * DAY), lastLoginAt: iso(now - 300 * DAY) };
  assert.equal(isStaleUser(admin, now, 1), false, '初期管理者は何日経っても対象外');
  assert.equal(STALE_MS, 90 * DAY);
});

test('90日削除: 対象ユーザーはメモ・添付ごと消え、対象外は残る', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmv2-att-'));
  const store = new MemoryStore({ attachmentsDir: dir });
  await store.init();
  const now = Date.now();
  const admin = await store.createUser({ username: 'admin', passwordHash: hashPassword('admin-pw-1234'), role: 'admin' });
  const stale = await store.createUser({ username: 'stale', passwordHash: hashPassword('stale-pw-1234') });
  const fresh = await store.createUser({ username: 'fresh', passwordHash: hashPassword('fresh-pw-1234') });
  // 日時を直接ずらす（MemoryStoreは同一オブジェクトを返す）
  stale.createdAt = iso(now - 100 * DAY); stale.lastLoginAt = null;
  admin.createdAt = iso(now - 300 * DAY); admin.lastLoginAt = iso(now - 300 * DAY);
  fresh.lastLoginAt = iso(now - DAY);
  const m = await store.add({ ownerId: stale.id, title: '消えるメモ', body: 'x', attachments: [{ kind: 'photo', name: 'photo.png', type: 'image/png' }] });
  const attDir = path.join(dir, String(m.id));
  fs.mkdirSync(attDir, { recursive: true });
  fs.writeFileSync(path.join(attDir, 'photo.png'), 'dummy');
  await store.add({ ownerId: fresh.id, title: '残るメモ', body: 'y' });

  const removed = await store.purgeStaleUsers(admin.id, now);
  assert.equal(removed, 1, '削除は1件だけ');
  assert.equal(await store.getUserByName('stale'), null, '対象ユーザーが消えている');
  assert.ok(await store.getUserByName('fresh'), '新しいユーザーは残る');
  assert.ok(await store.getUserByName('admin'), '管理者は残る');
  assert.equal((await store.list(stale.id)).length, 0, 'メモが消えている');
  assert.equal(fs.existsSync(attDir), false, '添付フォルダが残っていない');
  assert.equal((await store.list(fresh.id)).length, 1, '他人のメモは消えない');
  // 2回目はもう消えるものがない
  assert.equal(await store.purgeStaleUsers(admin.id, now), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

// --- HTTP: 自己登録（標準ON） ---
const PORT = 3223;
const BASE = `http://127.0.0.1:${PORT}`;
let proc = null;
async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return await r.json(); } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
before(async () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  proc = spawn(process.execPath, [path.join(dir, '..', 'server.mjs')], {
    env: {
      ...process.env, STORE: 'memory',
      LOG_MEMO_V2_PORT: String(PORT), LOG_MEMO_V2_HOST: '127.0.0.1',
      APP_USERNAME: 'admin', APP_PASSWORD: 'admin-pw-1234',
      LOG_MEMO_V2_API_KEY: 'test-api-key-xyz', SESSION_SECRET: 'test-session-secret',
      // SELF_REGISTER は渡さない（標準ONの確認）
    },
    stdio: 'ignore',
  });
  await waitHealth();
});
after(() => { if (proc) proc.kill('SIGTERM'); });

test('自己登録: ログイン画面に登録リンクがあり、登録→ログインできる。重複は拒否', async () => {
  const loginHtml = await (await fetch(`${BASE}/login`)).text();
  assert.ok(loginHtml.includes('/register'), '登録リンクが出る');

  const form = new URLSearchParams({ username: 'newuser', password: 'newuser-pw-1' });
  const reg = await fetch(`${BASE}/register`, { method: 'POST', body: form, redirect: 'manual' });
  assert.equal(reg.status, 302);
  assert.ok((reg.headers.get('location') || '').includes('registered=1'));

  const dup = await fetch(`${BASE}/register`, { method: 'POST', body: form, redirect: 'manual' });
  assert.equal(dup.status, 409, '同じユーザー名は拒否');

  const short = await fetch(`${BASE}/register`, {
    method: 'POST', body: new URLSearchParams({ username: 'other1', password: 'short' }), redirect: 'manual',
  });
  assert.equal(short.status, 400, '短いパスワードは拒否');

  const loginForm = new URLSearchParams({ username: 'newuser', password: 'newuser-pw-1' });
  const login = await fetch(`${BASE}/login`, { method: 'POST', body: loginForm, redirect: 'manual' });
  assert.equal(login.status, 302, '登録した資格情報でログインできる');
  const cookie = login.headers.get('set-cookie') || '';
  assert.ok(cookie.includes('log_memo_v2_session='));
  const me = await (await fetch(`${BASE}/api/me`, { headers: { Cookie: cookie } })).json();
  assert.equal(me.user.username, 'newuser');
  assert.equal(me.selfRegister, true, '自己登録がONとして返る');
  assert.ok(me.user.lastLoginAt, 'ログインで最終ログイン日時が記録される');
});

async function loginCookie(username, password) {
  const res = await fetch(`${BASE}/login`, {
    method: 'POST', body: new URLSearchParams({ username, password }), redirect: 'manual',
  });
  assert.equal(res.status, 302);
  return res.headers.get('set-cookie') || '';
}

test('利用状況API: 管理者だけが見られ、集計値が正しい。一般ユーザーは403', async () => {
  // 利用者を用意: 登録→ログイン→メモ1件（添付なし）
  await fetch(`${BASE}/register`, {
    method: 'POST', body: new URLSearchParams({ username: 'statuser', password: 'statuser-pw-1' }), redirect: 'manual',
  });
  const userCookie = await loginCookie('statuser', 'statuser-pw-1');
  const memoRes = await fetch(`${BASE}/api/memos`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: userCookie },
    body: JSON.stringify({ title: '利用状況テスト', body: 'x' }),
  });
  assert.equal(memoRes.status, 201);

  // 一般ユーザーは見られない
  const forbidden = await fetch(`${BASE}/api/admin/usage`, { headers: { Cookie: userCookie } });
  assert.equal(forbidden.status, 403);

  // 管理者は見られる
  const adminCookie = await loginCookie('admin', 'admin-pw-1234');
  const res = await fetch(`${BASE}/api/admin/usage`, { headers: { Cookie: adminCookie } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.staleDays, 90);
  const stat = data.users.find((u) => u.username === 'statuser');
  assert.ok(stat, 'statuserが含まれる');
  assert.equal(stat.memoCount, 1, 'メモ件数');
  assert.equal(stat.attachmentCount, 0, '添付件数');
  assert.ok(stat.lastMemoAt, '最終投稿日時がある');
  assert.ok(stat.lastLoginAt, '最終ログインがある');
  assert.ok(stat.loginCount >= 1, 'ログイン回数が記録される');
  assert.ok(stat.createdAt, '作成日がある');
  assert.ok(stat.daysLeft >= 89 && stat.daysLeft <= 90, `90日までの残り日数: ${stat.daysLeft}`);
  assert.equal(stat.isProtected, false);
  const adminRow = data.users.find((u) => u.username === 'admin');
  assert.equal(adminRow.isProtected, true, '初期管理者は保護対象');
  assert.equal(adminRow.daysLeft, null, '初期管理者に残り日数は付けない');
});
