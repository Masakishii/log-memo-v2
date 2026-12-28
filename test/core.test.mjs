import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryStore, pruneTargets, clampKeep, memoTags, emptyState } from '../lib/store.mjs';
import { tableToCsv, tableCsvFilename, makeTable, csvEscape } from '../lib/csv.mjs';
import { normalizeDrawing, serializeDrawing, parseDrawing, connectNodes } from '../lib/drawing.mjs';
import { runFlow } from '../lib/flow.mjs';
import { parseAiJson, buildPrompt } from '../lib/ai.mjs';

test('保持件数: clamp 20〜50、初期値30', () => {
  assert.equal(clampKeep(30), 30);
  assert.equal(clampKeep(5), 20);
  assert.equal(clampKeep(999), 50);
  assert.equal(clampKeep('x'), 30);
});

test('保持件数: 超過で古いメモと添付ファイルが消える', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmv2-'));
  const attach = path.join(dir, 'attachments');
  const store = new MemoryStore({ attachmentsDir: attach });
  await store.setKeep(20);
  for (let i = 0; i < 21; i++) {
    const m = await store.add({ title: `t${i}`, body: 'x' });
    if (i === 0) {
      fs.mkdirSync(path.join(attach, String(m.id)), { recursive: true });
      fs.writeFileSync(path.join(attach, String(m.id), 'photo.png'), 'dummy');
      await store.update(m.id, { attachments: [{ name: 'photo.png', kind: 'photo', type: 'image/png' }] });
    }
  }
  const list = await store.list();
  assert.equal(list.length, 20);
  assert.equal(list.some((m) => m.title === 't0'), false);
  assert.equal(fs.existsSync(path.join(attach, '1', 'photo.png')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('pruneTargets は新しい順を残す', () => {
  const memos = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, createdAt: i + 1 }));
  const targets = pruneTargets(memos, 20);
  assert.equal(targets.length, 5);
  assert.deepEqual(targets.map((t) => t.id).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
});

test('CSV: BOM・CRLF・引用符エスケープ', () => {
  const csv = tableToCsv({ name: '表', cells: [['品名', '備考'], ['a,b', 'x"y\nz']] });
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('\r\n'));
  assert.ok(csv.includes('"a,b"'));
  assert.ok(csv.includes('"x""y\nz"'));
  assert.equal(csvEscape('plain'), 'plain');
});

test('CSVファイル名: 日付_題名_表名.csv で使えない文字を除く', () => {
  const name = tableCsvFilename({ id: 3, title: 'a/b:c', createdAt: '2026-12-28T00:00:00.000Z' }, { name: '数量表' }, 1);
  assert.match(name, /^20261228_abc_数量表\.csv$/);
});

test('表テンプレート3種が作れる', () => {
  for (const k of ['inspection', 'quantity', 'ky']) {
    const t = makeTable(0, 0, k);
    assert.ok(t.cells.length >= 2 && t.cells[0].length >= 3);
  }
  const t = makeTable(2, 5);
  assert.equal(t.cells.length, 2); assert.equal(t.cells[0].length, 5);
});

test('描画JSON: 保存・復元の往復でオブジェクトが保たれる', () => {
  const d = {
    kind: 'photo', width: 900, height: 640,
    objects: [
      { type: 'leader', x: 10, y: 20, x2: 100, y2: 80, text: '突起鉄筋', color: '#e60012', width: 'medium', lineStyle: 'dashed', startStyle: 'dot', endStyle: 'arrow' },
      { type: 'hatch', x: 0, y: 0, x2: 50, y2: 50, pattern: 'cross' },
      { type: 'node', kind: 'diamond', x: 5, y: 5, w: 120, h: 60, text: '判断' },
      { type: 'badtype', x: 0, y: 0 },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects.length, 3);
  assert.equal(back.objects[0].text, '突起鉄筋');
  assert.equal(back.objects[0].startStyle, 'dot');
  assert.equal(back.objects[1].pattern, 'cross');
  assert.equal(back.objects[2].kind, 'diamond');
});

test('豆図: ノード2タップ接続と重複防止', () => {
  let d = { kind: 'mamezu', objects: [
    { type: 'node', kind: 'rect', id: 'n1', x: 0, y: 0, w: 100, h: 50, text: 'A' },
    { type: 'node', kind: 'circle', id: 'n2', x: 200, y: 0, w: 100, h: 50, text: 'B' },
  ] };
  d = connectNodes(d, 'n1', 'n2', 'はい');
  assert.equal(d.objects.filter((o) => o.type === 'edge').length, 1);
  d = connectNodes(d, 'n1', 'n2', 'はい');
  assert.equal(d.objects.filter((o) => o.type === 'edge').length, 1);
  assert.equal(connectNodes(d, 'n1', 'n1'), null);
});

test('AI応答JSONのパース（コードブロック付きも可）', () => {
  const r = parseAiJson('```json\n{"summary":"要約","bullets":["a"],"tags":["作業"],"hazards":["h"]}\n```');
  assert.equal(r.summary, '要約');
  assert.deepEqual(r.tags, ['作業']);
  assert.ok(buildPrompt({ title: 't', body: 'b' }).includes('b'));
});

function fakeDeps(calls) {
  return {
    postDiscord: async (url, content, files) => { calls.push(['discord', content.slice(0, 12), files.length]); },
    organize: async () => ({ summary: 's', bullets: ['b'], tags: ['作業'], hazards: ['h'] }),
    save: async () => {},
  };
}
function baseMemo() {
  return { id: 1, title: 't', body: 'b', createdAt: new Date().toISOString(), attachments: [], table: null, drawing: null, aiResult: null, state: emptyState() };
}

test('フロー: 全部自動で3段階進み、状態が記録される', async () => {
  const calls = [];
  const memo = baseMemo();
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: 'k' }, fakeDeps(calls));
  assert.ok(memo.state.discordOriginalAt);
  assert.ok(memo.state.aiAt);
  assert.ok(memo.state.discordAiAt);
  assert.equal(calls.filter((c) => c[0] === 'discord').length, 2);
});

test('フロー: 二重投稿防止（再実行しても投稿は増えない）', async () => {
  const calls = [];
  const memo = baseMemo();
  const deps = fakeDeps(calls);
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: 'k' }, deps);
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: 'k' }, deps);
  assert.equal(calls.filter((c) => c[0] === 'discord').length, 2);
});

test('フロー: AIキーなしは「AI未登録で省略」で失敗扱いにしない', async () => {
  const calls = [];
  const memo = baseMemo();
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: '' }, fakeDeps(calls));
  assert.equal(memo.state.aiSkipped, 'AI未登録で省略');
  assert.equal(memo.state.failures.length, 0);
  assert.equal(calls.filter((c) => c[0] === 'discord').length, 1);
});

test('フロー: 失敗した段階だけ再送できる', async () => {
  const calls = [];
  const memo = baseMemo();
  let failAi = true;
  const deps = {
    postDiscord: async () => { calls.push('discord'); },
    organize: async () => { if (failAi) throw new Error('AI down'); return { summary: 's', bullets: [], tags: [], hazards: [] }; },
    save: async () => {},
  };
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: 'k' }, deps);
  assert.ok(memo.state.discordOriginalAt);
  assert.equal(memo.state.aiAt, null);
  assert.equal(memo.state.failures.length, 1);
  assert.equal(memo.state.failures[0].step, 'ai');
  failAi = false;
  const before = calls.length;
  await runFlow(memo, { webhookUrl: 'https://example.invalid/wh', aiKey: 'k', onlyStep: 'ai' }, deps);
  assert.ok(memo.state.aiAt);
  assert.equal(calls.length, before); // 元投稿は再送されていない
});

test('タグ: 写真あり／豆図あり／AI整理済／Discord投稿済', () => {
  const m = baseMemo();
  m.attachments = [{ name: 'photo.png', kind: 'photo' }];
  m.drawing = { kind: 'mamezu', objects: [] };
  m.aiResult = { summary: 's' };
  m.state.discordOriginalAt = new Date().toISOString();
  assert.deepEqual(memoTags(m), ['写真あり', '豆図あり', 'AI整理済', 'Discord投稿済']);
});
