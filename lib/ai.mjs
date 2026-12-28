// AI整理。キーは実行時にブラウザから受け取り、保存・ログ出力しない。
// まずGeminiで動作する形。OpenAI／Claudeは選択肢として用意し、未対応を明示する。

export function buildPrompt(memo) {
  return [
    '次の現場メモを整理してください。出力はJSONだけにしてください（コードブロック不可）。',
    '形式: {"summary":"1〜2行の要約","bullets":["箇条書き"],"tags":["作業/場所/危険/資材/人 などのタグ"],"hazards":["危険予知候補（〜して〜する の形）"]}',
    '',
    `タイトル: ${memo.title || '(なし)'}`,
    `本文: ${memo.body || ''}`,
    memo.table ? `表(${memo.table.name || '表'}): ${JSON.stringify(memo.table.cells)}` : '',
    memo.drawing ? `描画オブジェクト: ${memo.drawing.objects.map((o) => o.type + (o.text ? ':' + o.text : '')).join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

export function parseAiJson(text) {
  const s = String(text || '').replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI応答をJSONとして読めませんでした');
  const d = JSON.parse(s.slice(start, end + 1));
  return {
    summary: String(d.summary || ''),
    bullets: Array.isArray(d.bullets) ? d.bullets.map(String) : [],
    tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
    hazards: Array.isArray(d.hazards) ? d.hazards.map(String) : [],
  };
}

export async function organizeWithAi({ provider, apiKey, memo, photoBase64 = null, fetchFn = fetch }) {
  if (!apiKey) throw new Error('AIキーがありません');
  if (provider === 'gemini') {
    const parts = [{ text: buildPrompt(memo) }];
    if (photoBase64) parts.push({ inline_data: { mime_type: 'image/png', data: photoBase64 } });
    const res = await fetchFn(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ parts }] }),
      });
    if (!res.ok) throw new Error(`Gemini API エラー (${res.status})`);
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    return parseAiJson(text);
  }
  if (provider === 'openai' || provider === 'claude') {
    throw new Error(`${provider === 'openai' ? 'OpenAI' : 'Claude'} は選択肢のみ用意し、実行は未対応です（Geminiで動作）`);
  }
  throw new Error(`未知のAIプロバイダです: ${provider}`);
}

export function formatAiPost(memo) {
  const a = memo.aiResult;
  if (!a) return '';
  const lines = [`【AI整理】${memo.title || `メモ#${memo.id}`}`, `要約: ${a.summary}`];
  if (a.bullets?.length) lines.push('', ...a.bullets.map((b) => `・${b}`));
  if (a.hazards?.length) lines.push('', '危険予知候補:', ...a.hazards.map((h) => `・${h}`));
  if (a.tags?.length) lines.push('', `タグ: ${a.tags.join(' / ')}`);
  return lines.join('\n').slice(0, 1900);
}
