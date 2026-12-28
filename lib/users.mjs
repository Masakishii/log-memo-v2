// ユーザー管理: パスワードは scrypt ハッシュで保存（平文保存禁止）
import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;

// 保存形式: scrypt$<saltHex>$<hashHex>
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, saltHex, hashHex] = String(stored || '').split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

// ユーザー名: 半角英数字と _ . - 、3〜32文字
export function validUsername(name) {
  return /^[A-Za-z0-9_.-]{3,32}$/.test(String(name || ''));
}

export function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 200;
}

// 初期パスワード等の生成（値は呼び出し側で1回だけ提示し、保存・ログ出力しない）
export function generatePassword() {
  return crypto.randomBytes(9).toString('base64url'); // 12文字
}

// API応答用（ハッシュを含めない）
export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, role: u.role,
    disabled: Boolean(u.disabled), createdAt: u.createdAt || null,
    lastLoginAt: u.lastLoginAt || null, loginCount: u.loginCount || 0,
  };
}

// 90日未使用アカウントの自動削除
export const STALE_DAYS = 90;
export const STALE_MS = STALE_DAYS * 24 * 60 * 60 * 1000;
// 最終利用の基準時刻: 最終ログインがあればそれ、無ければ作成日時（未ログインのまま放置されたアカウント用）
export function staleRefTime(u) {
  const t = new Date(u.lastLoginAt || u.createdAt || 0).getTime();
  return Number.isFinite(t) ? t : 0;
}
// protectedId（初期管理者）は削除対象にしない
export function isStaleUser(u, nowMs = Date.now(), protectedId = null) {
  if (!u || (protectedId != null && Number(u.id) === Number(protectedId))) return false;
  return staleRefTime(u) <= nowMs - STALE_MS;
}
