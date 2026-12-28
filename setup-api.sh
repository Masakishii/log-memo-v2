#!/usr/bin/env bash
# log-memo-v2 初回設定（冪等。既存の .env は上書きしない）
# ポート3012、pm2名 log-memo-v2。既存 log-memo（3010）には触れません。
# ログインパスワードとAPIキーは画面に出さず、~/.log-memo-v2-password.txt / ~/.log-memo-v2-api-key.txt（権限600）に保存します。
# このパスワードは「初期管理者ユーザー」（APP_USERNAME、既定 admin）のログイン用です。パスワードはDBにscryptハッシュで保存されます。
# AIキー・Discord Webhook URLはここには書きません（ブラウザ保存が正）。
set -euo pipefail
cd "$(dirname "$0")"

PORT="${LOG_MEMO_V2_PORT:-3012}"

command -v node >/dev/null || { echo "node が見つかりません"; exit 1; }
command -v pm2 >/dev/null || { echo "pm2 が見つかりません"; exit 1; }

# ポート空き確認（自分のpm2アプリが使っている場合は続行）
if ss -tln 2>/dev/null | grep -qE "[:.]${PORT}[[:space:]]"; then
  if pm2 list 2>/dev/null | grep -q 'log-memo-v2'; then
    echo "ポート ${PORT} は log-memo-v2 が使用中（そのまま続行）"
  else
    echo "ポート ${PORT} は使用中です。ss -tlnp | grep ${PORT} で所有者を確認してください。"
    ss -tln | grep -E "[:.]${PORT}[[:space:]]" || true
    exit 1
  fi
fi

if [ ! -d node_modules/pg ]; then
  npm install --omit=dev --no-audit --no-fund
fi

gen_secret() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 12;
  else head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' | cut -c1-24; fi
}
if [ ! -f .env ]; then
  API_KEY="$(gen_secret)$(gen_secret)"
  APP_PASSWORD="$(gen_secret)"
  SESSION_SECRET="$(gen_secret)$(gen_secret)"
  umask 077
  {
    echo "LOG_MEMO_V2_PORT=${PORT}"
    echo "LOG_MEMO_V2_HOST=127.0.0.1"
    echo "STORE=postgres"
    echo "APP_USERNAME=${APP_USERNAME:-admin}"
    echo "APP_PASSWORD=${APP_PASSWORD}"
    echo "# SELF_REGISTER=1 にすると自己登録を許可します（初期設定はOFF。管理者が許可する場合のみ）"
    echo "SELF_REGISTER=0"
    echo "SESSION_SECRET=${SESSION_SECRET}"
    echo "SESSION_DAYS=30"
    echo "LOG_MEMO_V2_API_KEY=${API_KEY}"
    echo "# DBは既存PostgreSQL内に専用DB log_memo_v2 / 専用ユーザーを作って使います（手順ファイル参照）"
    echo "PGHOST=127.0.0.1"
    echo "PGPORT=5432"
    echo "PGDATABASE=log_memo_v2"
    echo "PGUSER=log_memo_v2"
    echo "PGPASSWORD="
    echo "RATE_LIMIT_PER_MIN=120"
  } > .env
  chmod 600 .env
  printf '%s\n' "${APP_PASSWORD}" > ~/.log-memo-v2-password.txt
  chmod 600 ~/.log-memo-v2-password.txt
  printf '%s\n' "${API_KEY}" > ~/.log-memo-v2-api-key.txt
  chmod 600 ~/.log-memo-v2-api-key.txt
  echo ".env を生成しました（権限600）。PGPASSWORD はDB作成後に手で入れてください（値はチャットに貼らない）。"
  echo "ログインパスワードは ~/.log-memo-v2-password.txt、APIキーは ~/.log-memo-v2-api-key.txt に保存（表示しません）。控えたら削除してください（shred -u）。"
else
  echo ".env は既存のものを使います（上書きしません）"
  chmod 600 .env
fi

if pm2 list 2>/dev/null | grep -q 'log-memo-v2'; then
  pm2 restart log-memo-v2 --update-env
else
  pm2 start ecosystem.config.cjs
fi
pm2 save

for i in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    echo "OK: log-memo-v2 起動（127.0.0.1:${PORT}、ログイン付き）"
    curl -s "http://127.0.0.1:${PORT}/api/health"; echo
    exit 0
  fi
  sleep 1
done
echo "health確認に失敗しました。pm2 logs log-memo-v2 --lines 30 で原因を見てください（キーやパスワードは出ません）。"
exit 1
