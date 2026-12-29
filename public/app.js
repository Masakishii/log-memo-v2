// log-memo v2 フロント
const $ = (id) => document.getElementById(id);
const settings = {
  get provider() { return localStorage.getItem('lmv2_provider') || 'gemini'; },
  get apiKey() { return localStorage.getItem('lmv2_apikey') || ''; },
  get webhook() { return localStorage.getItem('lmv2_webhook') || ''; },
  get keep() { return Number(localStorage.getItem('lmv2_keep') || 30); },
  get sendPhoto() { return localStorage.getItem('lmv2_sendphoto') === '1'; },
  get attachJson() { return localStorage.getItem('lmv2_attachjson') === '1'; },
};
let draftPhoto = null;      // {dataUrl, editedDataUrl, drawing}
let draftDrawing = null;    // 豆図タブで作った図
let draftTable = null;
let photoEditor = null, mamezuEditor = null;

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (res.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// タブ
document.querySelectorAll('nav.tabs button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('nav.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('on', p.id === 'tab-' + b.dataset.tab));
    // エディタのあるタブではページ全体を100dvhに収め、スクロールなしでキャンバスに届くレイアウトにする
    document.body.classList.toggle('editor-mode', b.dataset.tab === 'mamezu' || b.dataset.tab === 'photo');
  };
});
function showTab(name) { document.querySelector(`nav.tabs button[data-tab="${name}"]`).click(); }

// 音声入力（Web Speech API。未対応ではボタン非表示）
(function initVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('voiceBtn').style.display = 'none'; return; }
  let rec = null;
  $('voiceBtn').onclick = () => {
    if (rec) { rec.stop(); rec = null; $('voiceBtn').textContent = '🎤 音声入力'; return; }
    rec = new SR(); rec.lang = 'ja-JP'; rec.interimResults = false; rec.continuous = true;
    rec.onresult = (ev) => {
      for (const r of ev.results) if (r.isFinal) $('mBody').value += r[0].transcript;
    };
    rec.onend = () => { rec = null; $('voiceBtn').textContent = '🎤 音声入力'; };
    rec.start(); $('voiceBtn').textContent = '⏹ 停止';
  };
})();

// 写真読み込み
function readPhoto(input, cb) {
  const f = input.files && input.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => cb(reader.result);
  reader.readAsDataURL(f);
}
$('mPhoto').addEventListener('change', () => readPhoto($('mPhoto'), (url) => {
  draftPhoto = { dataUrl: url, editedDataUrl: null, drawing: null };
  $('photoState').textContent = '写真あり（そのまま投稿）';
}));
$('editPhotoBtn').onclick = () => {
  if (!draftPhoto) { alert('先に写真を選んでください'); return; }
  showTab('photo'); loadPhotoEditor(draftPhoto.dataUrl);
};
$('pPhoto').addEventListener('change', () => readPhoto($('pPhoto'), (url) => {
  draftPhoto = { dataUrl: url, editedDataUrl: null, drawing: null };
  loadPhotoEditor(url);
}));
function loadPhotoEditor(dataUrl) {
  if (!photoEditor) photoEditor = new MemoEditor($('photoEditor'), { kind: 'photo' });
  const img = new Image();
  img.onload = () => photoEditor.setBgImage(img);
  img.src = dataUrl;
  if (draftPhoto && draftPhoto.drawing) photoEditor.loadDrawing(draftPhoto.drawing);
}
$('photoAsIs').onclick = () => {
  if (!draftPhoto) { alert('写真を選んでください'); return; }
  draftPhoto.editedDataUrl = null; draftPhoto.drawing = null;
  showTab('memo'); $('photoState').textContent = '写真あり（そのまま投稿）';
};
$('photoToMemo').onclick = () => {
  if (!photoEditor || !draftPhoto) { alert('写真を選んでください'); return; }
  draftPhoto.drawing = photoEditor.getDrawing();
  draftPhoto.editedDataUrl = photoEditor.toPngDataUrl();
  showTab('memo'); $('photoState').textContent = '写真あり（編集版PNG付き）';
};

// 豆図
mamezuEditor = new MemoEditor($('mamezuEditor'), { kind: 'mamezu' });
$('mamezuToMemo').onclick = () => { draftDrawing = mamezuEditor.getDrawing(); showTab('memo'); $('postMsg').textContent = '豆図をメモに付けました。'; };
$('mamezuJsonDl').onclick = () => {
  const blob = new Blob([JSON.stringify(mamezuEditor.getDrawing(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mamezu.json'; a.click();
};

// 表
const TEMPLATES = {
  inspection: [['項目', '確認', '担当', '備考'], ['', '□', '', ''], ['', '□', '', ''], ['', '□', '', '']],
  quantity: [['品名', '規格', '数量', '単位', '備考'], ['', '', '', '', ''], ['', '', '', '', ''], ['', '', '', '', '']],
  ky: [['作業', '危険予知', '対策', '最重点安全目標'], ['', '', '', ''], ['', '', '', '']],
};
$('makeTableBtn').onclick = () => {
  const tpl = $('tplSel').value;
  let cells;
  if (tpl) cells = TEMPLATES[tpl].map((r) => [...r]);
  else {
    const rows = Math.max(1, Math.min(50, Number($('tRows').value) || 3));
    const cols = Math.max(1, Math.min(20, Number($('tCols').value) || 3));
    cells = Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));
  }
  draftTable = { name: tpl ? $('tplSel').selectedOptions[0].textContent : '表', cells };
  renderTableEditor();
};
$('clearTableBtn').onclick = () => { draftTable = null; $('tableEditor').innerHTML = ''; };
function renderTableEditor() {
  const div = $('tableEditor'); div.innerHTML = '';
  if (!draftTable) return;
  const table = document.createElement('table'); table.className = 'grid';
  draftTable.cells.forEach((row, ri) => {
    const tr = document.createElement('tr');
    row.forEach((cell, ci) => {
      const td = document.createElement('td');
      const inp = document.createElement('input'); inp.value = cell;
      inp.oninput = () => { draftTable.cells[ri][ci] = inp.value; };
      td.appendChild(inp); tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  div.appendChild(table);
}

// 投稿
async function submitMemo(runFlowNow) {
  $('postMsg').textContent = '保存中…';
  const drawing = draftPhoto?.drawing || draftDrawing || null;
  const payload = {
    title: $('mTitle').value, body: $('mBody').value,
    drawing, table: draftTable,
    photoDataUrl: draftPhoto?.dataUrl || null,
    editedPngDataUrl: draftPhoto?.editedDataUrl || null,
    drawingPngDataUrl: !draftPhoto && draftDrawing ? mamezuEditor.toPngDataUrl() : null,
  };
  try {
    const { memo } = await api('/api/memos', { method: 'POST', body: JSON.stringify(payload) });
    if (runFlowNow) {
      $('postMsg').textContent = 'Discord投稿・AI整理を実行中…';
      const out = await api(`/api/memos/${memo.id}/run-flow`, {
        method: 'POST',
        body: JSON.stringify({
          webhookUrl: settings.webhook, aiProvider: settings.provider, aiKey: settings.apiKey,
          sendPhotoToAi: settings.sendPhoto, attachJson: settings.attachJson,
        }),
      });
      $('postMsg').textContent = flowSummary(out.memo);
    } else {
      $('postMsg').textContent = `保存しました（#${memo.id}）`;
    }
    draftPhoto = null; draftDrawing = null; draftTable = null;
    $('mTitle').value = ''; $('mBody').value = ''; $('photoState').textContent = ''; $('tableEditor').innerHTML = '';
    loadMemos();
  } catch (e) { $('postMsg').textContent = 'エラー: ' + e.message; }
}
$('postBtn').onclick = () => submitMemo(true);
$('saveOnlyBtn').onclick = () => submitMemo(false);

function flowSummary(m) {
  const s = m.state || {};
  const parts = [`保存済 #${m.id}`];
  parts.push(s.discordOriginalAt ? '元投稿済' : '元投稿 未完了');
  if (s.aiSkipped) parts.push(s.aiSkipped);
  else parts.push(s.aiAt ? 'AI整理済' : 'AI整理 未完了');
  parts.push(s.discordAiAt ? '整理投稿済' : '整理投稿 未完了');
  const fails = (s.failures || []).map((f) => `${f.step}: ${f.reason}`).join(' / ');
  return parts.join('・') + (fails ? `（失敗: ${fails}）` : '');
}

// 一覧
async function loadMemos() {
  const { memos, keep } = await api('/api/memos');
  $('keepInfo').textContent = `保持 ${keep} 件 / 現在 ${memos.length} 件`;
  const list = $('memoList'); list.innerHTML = '';
  const photos = $('photoList'); photos.innerHTML = '';
  for (const m of memos) {
    const card = document.createElement('div'); card.className = 'card';
    const tags = (m.tags || []).map((t) => `<span class="tag ok">${t}</span>`).join('');
    const s = m.state || {};
    const stateText = [
      s.discordOriginalAt ? '元投稿済' : null, s.aiSkipped || null,
      s.aiAt ? '整理済' : null, s.discordAiAt ? '整理投稿済' : null,
    ].filter(Boolean).join(' / ');
    const fails = (s.failures || []).map((f) => `<span class="tag ng">失敗 ${f.step}: ${f.reason}</span>`).join('');
    card.innerHTML = `<div><strong>${escapeHtml(m.title || '(無題)')}</strong> <span class="muted">#${m.id} ${new Date(m.createdAt).toLocaleString('ja-JP')}</span></div>
      <div>${tags}</div><p style="white-space:pre-wrap">${escapeHtml(m.body || '')}</p>
      <p class="muted">${stateText}</p>${fails}
      ${m.aiResult ? `<div class="ai">【AI整理】\n要約: ${escapeHtml(m.aiResult.summary)}\n${(m.aiResult.bullets || []).map((b) => '・' + escapeHtml(b)).join('\n')}</div>` : ''}
      <div class="row" style="margin-top:8px">
        <button class="sub small" data-act="retry" type="button">失敗した段階だけ再送／続きを実行</button>
        ${m.drawing ? '<button class="sub small" data-act="reedit" type="button">図を再編集</button>' : ''}
        <button class="warn small" data-act="del" type="button">削除</button>
      </div>`;
    card.querySelector('[data-act=retry]').onclick = async () => {
      const out = await api(`/api/memos/${m.id}/run-flow`, {
        method: 'POST',
        body: JSON.stringify({ webhookUrl: settings.webhook, aiProvider: settings.provider, aiKey: settings.apiKey, sendPhotoToAi: settings.sendPhoto, attachJson: settings.attachJson }),
      });
      alert(flowSummary(out.memo)); loadMemos();
    };
    const re = card.querySelector('[data-act=reedit]');
    if (re) re.onclick = () => {
      if (m.drawing.kind === 'photo') { showTab('photo'); if (!photoEditor) photoEditor = new MemoEditor($('photoEditor'), { kind: 'photo' }); photoEditor.loadDrawing(m.drawing); }
      else { showTab('mamezu'); mamezuEditor.loadDrawing(m.drawing); }
    };
    card.querySelector('[data-act=del]').onclick = async () => {
      if (!confirm('このメモと添付ファイルを削除しますか？')) return;
      await api(`/api/memos/${m.id}`, { method: 'DELETE' }); loadMemos();
    };
    list.appendChild(card);
    for (const att of m.attachments || []) {
      if (att.kind === 'photo' || att.kind === 'edited') {
        const img = document.createElement('img'); img.className = 'thumb';
        img.src = `/files/${m.id}/${att.name}`; img.alt = att.kind; photos.appendChild(img);
      }
    }
  }
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
$('reloadBtn').onclick = loadMemos;

// 設定
function initSettings() {
  $('sProvider').value = settings.provider;
  $('sWebhook').value = settings.webhook;
  $('sKeep').value = settings.keep;
  $('sSendPhoto').checked = settings.sendPhoto;
  $('sAttachJson').checked = settings.attachJson;
  $('keyState').textContent = settings.apiKey ? 'APIキーは登録済みです（マスク表示のため値は表示しません）' : 'APIキーは未登録です';
  $('sApiKey').value = '';
}
$('saveKeyBtn').onclick = () => {
  const v = $('sApiKey').value.trim();
  if (v) localStorage.setItem('lmv2_apikey', v);
  localStorage.setItem('lmv2_provider', $('sProvider').value);
  $('sApiKey').value = ''; initSettings();
};
$('delKeyBtn').onclick = () => { localStorage.removeItem('lmv2_apikey'); initSettings(); };
$('saveSettingsBtn').onclick = async () => {
  localStorage.setItem('lmv2_provider', $('sProvider').value);
  localStorage.setItem('lmv2_webhook', $('sWebhook').value.trim());
  localStorage.setItem('lmv2_sendphoto', $('sSendPhoto').checked ? '1' : '0');
  localStorage.setItem('lmv2_attachjson', $('sAttachJson').checked ? '1' : '0');
  const keep = Math.min(50, Math.max(20, Number($('sKeep').value) || 30));
  localStorage.setItem('lmv2_keep', String(keep));
  try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ keep }) }); } catch {}
  alert('設定を保存しました');
  loadMemos();
};
// アカウント／ユーザー管理
async function initAccount() {
  try {
    const { user } = await api('/api/me');
    $('meInfo').textContent = `ログイン中: ${user.username}（${user.role === 'admin' ? '管理者' : '一般ユーザー'}）`;
    if (user.role === 'admin') { $('adminCard').style.display = ''; loadAdminUsers(); }
  } catch { $('meInfo').textContent = ''; }
}
async function loadAdminUsers() {
  const { users } = await api('/api/admin/users');
  let usageById = {};
  try {
    const { users: usage } = await api('/api/admin/usage');
    usageById = Object.fromEntries(usage.map((x) => [x.id, x]));
  } catch { /* 利用状況が取れない場合は基本情報だけ出す */ }
  const box = $('adminUserList'); box.innerHTML = '';
  const fmt = (t) => (t ? new Date(t).toLocaleString('ja-JP') : '—');
  for (const u of users) {
    const row = document.createElement('div'); row.className = 'row';
    const label = document.createElement('span');
    const s = usageById[u.id];
    const last = u.lastLoginAt ? `最終ログイン ${fmt(u.lastLoginAt)}` : '未ログイン';
    let text = `${u.username}（${u.role === 'admin' ? '管理者' : '一般'}）${u.disabled ? '・無効化中' : ''} / 作成 ${fmt(u.createdAt)} / ${last} / ログイン${u.loginCount || 0}回`;
    if (s) {
      text += ` / メモ${s.memoCount}件 / 最終投稿 ${fmt(s.lastMemoAt)} / 添付${s.attachmentCount}件`;
      text += s.isProtected ? ' / 90日削除の対象外' : ` / 90日未使用まであと${s.daysLeft}日`;
    }
    label.textContent = text;
    row.appendChild(label);
    const dis = document.createElement('button'); dis.type = 'button'; dis.className = 'sub small';
    dis.textContent = u.disabled ? '有効化' : '無効化';
    dis.onclick = async () => {
      await api(`/api/admin/users/${u.id}/disable`, { method: 'POST', body: JSON.stringify({ disabled: !u.disabled }) });
      loadAdminUsers();
    };
    row.appendChild(dis);
    const rst = document.createElement('button'); rst.type = 'button'; rst.className = 'sub small';
    rst.textContent = 'パスワードリセット';
    rst.onclick = async () => {
      const out = await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST', body: '{}' });
      $('adminOnce').textContent = `${u.username} の新しい初期パスワード（1回だけ表示）: ${out.initialPassword}`;
    };
    row.appendChild(rst);
    box.appendChild(row);
  }
}
$('adminAddBtn').onclick = async () => {
  const username = $('adminNewName').value.trim();
  if (!username) return;
  try {
    const out = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ username }) });
    $('adminOnce').textContent = `${out.user.username} の初期パスワード（1回だけ表示）: ${out.initialPassword}`;
    $('adminNewName').value = '';
    loadAdminUsers();
  } catch (e) { $('adminOnce').textContent = `追加できませんでした: ${e.message}`; }
};
$('pwChangeBtn').onclick = async () => {
  try {
    await api('/api/me/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: $('pwCurrent').value, newPassword: $('pwNew').value }),
    });
    $('pwCurrent').value = ''; $('pwNew').value = '';
    alert('パスワードを変更しました');
  } catch (e) { alert(`変更できませんでした: ${e.message}`); }
};
initSettings();
initAccount().catch(() => {});
loadMemos().catch(() => {});
