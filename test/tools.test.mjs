import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeDrawing, serializeDrawing, parseDrawing, OBJECT_TYPES } from '../lib/drawing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

function loadParts() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'public', 'parts.js'), 'utf8'), ctx);
  return JSON.parse(JSON.stringify(ctx.window.MEMO_PARTS));
}
const PARTS = loadParts();
const editorSrc = fs.readFileSync(path.join(root, 'public', 'editor.js'), 'utf8');

test('ツールリスト: カテゴリ別グループに見出しがあり、全ツールが一意に揃う', () => {
  const groups = PARTS.TOOL_GROUPS;
  assert.ok(Array.isArray(groups) && groups.length >= 5, 'グループが5つ以上');
  const ids = [];
  for (const g of groups) {
    assert.ok(g.name, `グループ見出し: ${g.id}`);
    assert.ok(Array.isArray(g.tools) && g.tools.length >= 1, g.id);
    for (const [id, label] of g.tools) { ids.push(id); assert.ok(label, id); }
  }
  assert.equal(new Set(ids).size, ids.length, 'ツールidが一意');
  // 従来ツール＋直線が全部入っている
  for (const id of ['select', 'pin', 'arrow', 'balloon', 'leader', 'cloud', 'hatch', 'range',
    'dimension', 'text', 'stamp', 'freehand', 'node-rect', 'node-circle', 'node-diamond',
    'shape-rect', 'shape-ellipse', 'connect', 'table', 'line']) {
    assert.ok(ids.includes(id), id);
  }
  // 直線は「線・矢印」グループにある
  const lines = groups.find((g) => g.id === 'lines');
  assert.ok(lines && lines.tools.some(([id]) => id === 'line'));
});

test('ツールリスト: エディタはグループから組み立て、パネル開閉と現在ツール表示を持つ', () => {
  assert.ok(editorSrc.includes('TOOL_GROUPS'), 'editorがTOOL_GROUPSを使う');
  assert.ok(editorSrc.includes('tool-panel'), 'ツールパネルがある');
  assert.ok(editorSrc.includes('toggleToolPanel'), 'パネル開閉がある');
  assert.ok(editorSrc.includes('toggleStylePanel'), 'スタイルパネル開閉がある');
  assert.ok(editorSrc.includes('elCurTool'), '選択中ツールの表示がある');
  // スタイル行は初期状態で隠れている（常時並べない）
  assert.ok(/style-panel[^']*'; styleRow\.style\.display = 'none'|styleRow\.className = 'row style-panel'/.test(editorSrc) || editorSrc.includes("this.stylePanel = styleRow"));
  assert.ok(editorSrc.includes("styleRow.style.display = 'none'"));
});

test('直線: 作成したオブジェクトが検証を通り、座標とスタイルを保持する', () => {
  assert.ok(OBJECT_TYPES.includes('line'));
  const d = normalizeDrawing({
    kind: 'mamezu', width: 900, height: 640,
    objects: [{ type: 'line', x: 10, y: 20, x2: 300, y2: 220, color: '#0044cc', width: 'medium', lineStyle: 'dash-dot', startStyle: 'dot', endStyle: 'bold', textColor: '#111111' }],
  });
  assert.equal(d.objects.length, 1);
  const o = d.objects[0];
  assert.equal(o.type, 'line');
  assert.deepEqual([o.x, o.y, o.x2, o.y2], [10, 20, 300, 220]);
  assert.equal(o.lineStyle, 'dash-dot');
  assert.equal(o.startStyle, 'dot');
  assert.equal(o.endStyle, 'bold');
  assert.equal(o.width, 'medium');
});

test('直線: JSON保存→復元で往復し、不正な線種・矢印は既定値に戻る', () => {
  const json = serializeDrawing({
    kind: 'photo', width: 900, height: 640,
    objects: [
      { type: 'line', x: 0, y: 0, x2: 100, y2: 50, lineStyle: 'phantom', startStyle: 'none', endStyle: 'arrow' },
      { type: 'line', x: 5, y: 5, x2: 50, y2: 60, lineStyle: 'no-such', startStyle: 'bad', endStyle: 'bad' },
    ],
  });
  const back = parseDrawing(json);
  assert.equal(back.objects.length, 2);
  assert.equal(back.objects[0].lineStyle, 'phantom');
  assert.equal(back.objects[0].endStyle, 'arrow');
  assert.equal(back.objects[1].lineStyle, 'solid');
  assert.equal(back.objects[1].startStyle, 'none');
  assert.equal(back.objects[1].endStyle, 'arrow');
  // editor 側に直線の描画（lineWithEnds）と端点ハンドルがある
  assert.ok(editorSrc.includes("case 'arrow': case 'line':"), '直線の描画');
  assert.ok(editorSrc.includes('drag.endpoint'), '端点ドラッグ');
});
