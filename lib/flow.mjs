// 基本フロー: 保存 → Discord投稿（元） → AI整理 → Discord投稿（整理結果）
// 段階状態をメモに記録し、済んだ段階は再実行しない（二重投稿防止）。
// 失敗した段階だけ再送できる。依存（Discord投稿・AI呼び出し・保存）は注入可能にしてテストする。
import { tableToCsv, tableCsvFilename } from './csv.mjs';
import { formatAiPost } from './ai.mjs';

export const STEPS = ['discordOriginal', 'ai', 'discordAi'];
export const STEP_AT = { discordOriginal: 'discordOriginalAt', ai: 'aiAt', discordAi: 'discordAiAt' };

export function formatOriginalPost(memo) {
  const lines = [`【log-memo】${memo.title || `メモ#${memo.id}`}`];
  if (memo.body) lines.push(memo.body);
  lines.push(new Date(memo.createdAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }));
  return lines.join('\n').slice(0, 1900);
}

// Discord Webhookへ投稿（添付ファイル付き）。files: [{name, data(Buffer), type}]
export async function postToDiscord(webhookUrl, content, files = [], fetchFn = fetch) {
  if (!webhookUrl) throw new Error('Discord Webhookが未設定です');
  if (!files.length) {
    const res = await fetchFn(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'log-memo-v2/1.0' },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) throw new Error(`Discord投稿エラー (${res.status})`);
    return;
  }
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ content }));
  files.forEach((f, i) => {
    form.append(`files[${i}]`, new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.name);
  });
  const res = await fetchFn(webhookUrl, { method: 'POST', headers: { 'User-Agent': 'log-memo-v2/1.0' }, body: form });
  if (!res.ok) throw new Error(`Discord投稿エラー (${res.status})`);
}

function recordFailure(memo, step, err) {
  memo.state.failures = (memo.state.failures || []).filter((f) => f.step !== step);
  memo.state.failures.push({ step, reason: String(err?.message || err).slice(0, 300), at: new Date().toISOString() });
}
function clearFailure(memo, step) {
  memo.state.failures = (memo.state.failures || []).filter((f) => f.step !== step);
}

// opts: { webhookUrl, aiProvider, aiKey, sendPhotoToAi, attachJson, readFile(att)->Buffer|null, onlyStep }
// deps: { postDiscord, organize, save(memo) }
export async function runFlow(memo, opts = {}, deps = {}) {
  const postDiscord = deps.postDiscord || ((url, content, files) => postToDiscord(url, content, files));
  const organize = deps.organize;
  const save = deps.save || (async () => {});
  const only = opts.onlyStep || null;
  const want = (step) => !only || only === step;
  const done = (step) => Boolean(memo.state[STEP_AT[step]]);

  // 1) 元メモのDiscord投稿
  if (want('discordOriginal') && !done('discordOriginal')) {
    try {
      const files = [];
      if (opts.readFile) {
        for (const att of memo.attachments || []) {
          if (att.kind === 'photo' || att.kind === 'edited' || att.kind === 'drawing') {
            const data = await opts.readFile(att);
            if (data) files.push({ name: att.name, data, type: att.type || 'image/png' });
          }
        }
      }
      if (memo.table) {
        files.push({
          name: tableCsvFilename(memo, memo.table, 1),
          data: Buffer.from(tableToCsv(memo.table), 'utf8'),
          type: 'text/csv',
        });
      }
      if (opts.attachJson && memo.drawing) {
        files.push({
          name: `memo${memo.id}_drawing.json`,
          data: Buffer.from(JSON.stringify(memo.drawing, null, 2), 'utf8'),
          type: 'application/json',
        });
      }
      await postDiscord(opts.webhookUrl, formatOriginalPost(memo), files);
      memo.state.discordOriginalAt = new Date().toISOString();
      clearFailure(memo, 'discordOriginal');
    } catch (e) {
      recordFailure(memo, 'discordOriginal', e);
      await save(memo);
      return memo;
    }
    await save(memo);
  }

  // 2) AI整理（キーが無ければ省略として記録し、失敗扱いにしない）
  if (want('ai') && !done('ai')) {
    if (!opts.aiKey) {
      memo.state.aiSkipped = 'AI未登録で省略';
      await save(memo);
    } else {
      try {
        if (!organize) throw new Error('AI整理が未設定です');
        let photoBase64 = null;
        if (opts.sendPhotoToAi && opts.readFile) {
          const att = (memo.attachments || []).find((a) => a.kind === 'edited') ||
            (memo.attachments || []).find((a) => a.kind === 'photo');
          if (att) { const d = await opts.readFile(att); if (d) photoBase64 = d.toString('base64'); }
        }
        memo.aiResult = await organize({ provider: opts.aiProvider || 'gemini', apiKey: opts.aiKey, memo, photoBase64 });
        memo.state.aiAt = new Date().toISOString();
        memo.state.aiSkipped = null;
        clearFailure(memo, 'ai');
      } catch (e) {
        recordFailure(memo, 'ai', e);
        await save(memo);
        return memo;
      }
      await save(memo);
    }
  }

  // 3) 整理結果のDiscord投稿
  if (want('discordAi') && !done('discordAi')) {
    if (!memo.aiResult) {
      if (!memo.state.aiSkipped) memo.state.aiSkipped = memo.state.aiSkipped || 'AI整理がないため省略';
      await save(memo);
      return memo;
    }
    try {
      await postDiscord(opts.webhookUrl, formatAiPost(memo), []);
      memo.state.discordAiAt = new Date().toISOString();
      clearFailure(memo, 'discordAi');
    } catch (e) {
      recordFailure(memo, 'discordAi', e);
      await save(memo);
      return memo;
    }
    await save(memo);
  }
  return memo;
}
