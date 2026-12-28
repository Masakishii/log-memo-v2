import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINE_STYLES, ARROW_STYLES, HATCH_PATTERNS, serializeDrawing, parseDrawing } from '../lib/drawing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

function loadParts() {
  const ctx = { window: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'public', 'parts.js'), 'utf8'), ctx);
  // vm 側レルムのオブジェクトをこちらのレルムへ移す（deepStrictEqual のため）
  return JSON.parse(JSON.stringify(ctx.window.MEMO_PARTS));
}
const PARTS = loadParts();
const editorSrc = fs.readFileSync(path.join(root, 'public', 'editor.js'), 'utf8');

test('線種カタログ: 20種あり、検証リストと一致し、dash定義が妥当', () => {
  assert.equal(PARTS.LINE_STYLES.length, 20);
  assert.deepEqual(PARTS.LINE_STYLES.map((s) => s.id), LINE_STYLES);
  for (const s of PARTS.LINE_STYLES) {
    assert.ok(s.name, s.id);
    assert.ok(Array.isArray(s.dash), s.id);
    for (const v of s.dash) assert.ok(Number.isFinite(v) && v >= 0, `${s.id}: ${v}`);
    if (s.id === 'solid') assert.deepEqual(s.dash, []);
    else assert.ok(s.dash.length >= 2 && s.dash.some((v) => v > 0), s.id);
  }
  // 鎖線系が揃っている
  for (const id of ['dash-dot', 'dash-two-dot', 'dash-three-dot', 'dotted', 'dashed-long', 'dashed-short']) {
    assert.ok(LINE_STYLES.includes(id), id);
  }
});

test('矢印カタログ: 15種あり、検証リストと一致し、editorに描画がある', () => {
  assert.equal(PARTS.ARROW_STYLES.length, 15);
  assert.deepEqual(PARTS.ARROW_STYLES.map((s) => s.id), ARROW_STYLES);
  for (const s of PARTS.ARROW_STYLES) assert.ok(s.name, s.id);
  for (const id of ['arrow', 'arrow-open', 'thin', 'bold', 'dot', 'circle-open', 'square', 'slash', 'cross', 'reverse', 'double', 'diamond']) {
    assert.ok(ARROW_STYLES.includes(id), id);
    assert.ok(editorSrc.includes(`case '${id}'`), `editor endMark: ${id}`);
  }
});

test('ハッチカタログ: 15種あり、検証リストと一致し、editorに描画がある', () => {
  assert.equal(PARTS.HATCH_PATTERNS.length, 15);
  assert.deepEqual(PARTS.HATCH_PATTERNS.map((s) => s.id), HATCH_PATTERNS);
  for (const p of PARTS.HATCH_PATTERNS) {
    assert.ok(p.name, p.id);
    if (p.id !== 'diag-up') assert.ok(editorSrc.includes(`case '${p.id}'`), `editor hatch: ${p.id}`);
  }
  for (const id of ['grid', 'vertical', 'wave', 'brick', 'mesh', 'diag-dash', 'diag-double', 'zigzag', 'dots-large', 'dots-dense']) {
    assert.ok(HATCH_PATTERNS.includes(id), id);
  }
});

test('スタンプカタログ: 100点以上、id一意、全点が描画データを持つ', () => {
  assert.ok(PARTS.STAMPS.length >= 100, `stamp count: ${PARTS.STAMPS.length}`);
  const catIds = new Set(PARTS.STAMP_CATS.map((c) => c.id));
  assert.deepEqual([...catIds].sort(), ['genba', 'general', 'symbol']);
  const seen = new Set();
  const SHAPE_TYPES = ['l', 'pl', 'pg', 'c', 'r', 't'];
  for (const s of PARTS.STAMPS) {
    assert.ok(!seen.has(s.id), `duplicate: ${s.id}`);
    seen.add(s.id);
    assert.ok(s.name, s.id);
    assert.ok(catIds.has(s.cat), `${s.id}: cat=${s.cat}`);
    assert.ok(Array.isArray(s.shapes) && s.shapes.length > 0, `${s.id}: shapes`);
    for (const sh of s.shapes) {
      assert.ok(SHAPE_TYPES.includes(sh.t), `${s.id}: shape type ${sh.t}`);
      if (sh.t === 't') {
        assert.ok(typeof sh.s === 'string' && sh.s.length > 0, `${s.id}: text`);
        assert.ok(Number.isFinite(sh.x) && Number.isFinite(sh.y) && Number.isFinite(sh.size), `${s.id}: text pos`);
      } else if (sh.t === 'pl' || sh.t === 'pg') {
        assert.ok(Array.isArray(sh.p) && sh.p.length >= 2, `${s.id}: points`);
        for (const pt of sh.p) assert.ok(pt.every((v) => Number.isFinite(v)), `${s.id}: point`);
      } else {
        assert.ok(Array.isArray(sh.p) && sh.p.every((v) => Number.isFinite(v)), `${s.id}: coords`);
      }
    }
  }
  // カテゴリごとにまとまった数がある
  const byCat = {};
  for (const s of PARTS.STAMPS) byCat[s.cat] = (byCat[s.cat] || 0) + 1;
  assert.ok(byCat.genba >= 30, `genba: ${byCat.genba}`);
  assert.ok(byCat.symbol >= 20, `symbol: ${byCat.symbol}`);
  assert.ok(byCat.general >= 20, `general: ${byCat.general}`);
  // 既存のヒヤリOK/NG系が残っている
  assert.ok(seen.has('ok') && seen.has('ng'));
  // editor 側にベクター描画とカテゴリピッカーがある
  assert.ok(editorSrc.includes('drawStampShapes'));
  assert.ok(editorSrc.includes('buildStampPicker'));
});

test('絵文字パレット: 主要なものが揃っている', () => {
  assert.ok(PARTS.EMOJIS.length >= 40, `emoji count: ${PARTS.EMOJIS.length}`);
  assert.equal(new Set(PARTS.EMOJIS).size, PARTS.EMOJIS.length);
  for (const e of PARTS.EMOJIS) assert.ok(typeof e === 'string' && e.length > 0);
});

test('新しい線種・矢印・ハッチ・スタンプが保存・復元で保たれる', () => {
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: [
      { type: 'arrow', x: 0, y: 0, x2: 100, y2: 50, lineStyle: 'dash-two-dot', startStyle: 'diamond', endStyle: 'double' },
      { type: 'leader', x: 0, y: 80, x2: 90, y2: 120, lineStyle: 'phantom', startStyle: 'circle-open', endStyle: 'square-open', text: '確認' },
      { type: 'hatch', x: 0, y: 0, x2: 80, y2: 80, pattern: 'brick' },
      { type: 'hatch', x: 90, y: 0, x2: 160, y2: 80, pattern: 'wave' },
      { type: 'stamp', x: 50, y: 50, stamp: 'crane', size: 34 },
      { type: 'stamp', x: 120, y: 50, stamp: 'num-17', size: 30 },
      { type: 'node', kind: 'rect', x: 0, y: 150, w: 120, h: 56, lineStyle: 'dash-three-dot' },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects.length, 7);
  const [a, l, h1, h2, s1, s2, n] = back.objects;
  assert.equal(a.lineStyle, 'dash-two-dot');
  assert.equal(a.startStyle, 'diamond');
  assert.equal(a.endStyle, 'double');
  assert.equal(l.lineStyle, 'phantom');
  assert.equal(l.startStyle, 'circle-open');
  assert.equal(l.endStyle, 'square-open');
  assert.equal(h1.pattern, 'brick');
  assert.equal(h2.pattern, 'wave');
  assert.equal(s1.stamp, 'crane');
  assert.equal(s2.stamp, 'num-17');
  assert.equal(n.lineStyle, 'dash-three-dot');
});

test('不正な線種・矢印・ハッチは既定値に落ちる', () => {
  const back = parseDrawing(serializeDrawing({
    kind: 'mamezu',
    objects: [
      { type: 'arrow', x: 0, y: 0, x2: 10, y2: 10, lineStyle: 'nope', startStyle: 'nope', endStyle: 'nope' },
      { type: 'hatch', x: 0, y: 0, x2: 10, y2: 10, pattern: 'nope' },
    ],
  }));
  assert.equal(back.objects[0].lineStyle, 'solid');
  assert.equal(back.objects[0].startStyle, 'none');
  assert.equal(back.objects[0].endStyle, 'arrow');
  assert.equal(back.objects[1].pattern, 'diag-up');
});
