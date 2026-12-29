import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { balloonLayout, balloonTailBase, parseDrawing, serializeDrawing } from '../lib/drawing.mjs';

// 1文字=10px の決め打ち measure
const m10 = (t) => [...String(t)].length * 10;

test('吹き出しレイアウト: 1行の寸法（pad・行高・最小幅）', () => {
  const lay = balloonLayout('あいう', 20, m10);
  assert.deepEqual(lay.lines, ['あいう']);
  assert.equal(lay.lineHeight, 26); // 20 * 1.3
  assert.equal(lay.pad, 10);
  assert.equal(lay.w, 60); // 文字幅30 + pad20 = 50 → 最小幅60
  assert.equal(lay.h, 46); // 26 + pad20
});

test('吹き出しレイアウト: \\n で複数行になり、高さと幅が増える', () => {
  const lay = balloonLayout('abcd\nef', 20, m10);
  assert.deepEqual(lay.lines, ['abcd', 'ef']);
  assert.equal(lay.w, 60); // 最長行40 + pad20
  assert.equal(lay.h, 72); // 26*2 + pad20
  const wide = balloonLayout('abcdefgh\nx', 20, m10);
  assert.equal(wide.w, 100); // 最長行80 + pad20
});

test('吹き出しレイアウト: maxTextWidth で自動折り返しする', () => {
  const lay = balloonLayout('abcdefghij', 20, m10, 50);
  assert.deepEqual(lay.lines, ['abcde', 'fghij']);
  assert.equal(lay.w, 70); // 50 + pad20
  assert.equal(lay.h, 72);
  // 折り返しと \n の併用
  const mixed = balloonLayout('abcdefgh\nij', 20, m10, 50);
  assert.deepEqual(mixed.lines, ['abcde', 'fgh', 'ij']);
});

test('吹き出しレイアウト: 空文字は「メモ」、size未指定は17', () => {
  const lay = balloonLayout('', 20, m10);
  assert.deepEqual(lay.lines, ['メモ']);
  const def = balloonLayout('ab', undefined, m10);
  assert.equal(def.lineHeight, 17 * 1.3);
  assert.equal(def.h, Math.ceil(17 * 1.3 + 20));
});

const BOX = { x: 100, y: 100, w: 120, h: 60 }; // x:100..220, y:100..160

test('吹き出ししっぽ: 下の tip は下辺に付け根が来る', () => {
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 220 }),
    [{ x: 151, y: 160 }, { x: 169, y: 160 }]);
});

test('吹き出ししっぽ: 上・左・右の tip はその辺に付け根が来る', () => {
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 40 }),
    [{ x: 151, y: 100 }, { x: 169, y: 100 }]);
  assert.deepEqual(balloonTailBase(BOX, { x: 20, y: 130 }),
    [{ x: 100, y: 121 }, { x: 100, y: 139 }]);
  assert.deepEqual(balloonTailBase(BOX, { x: 300, y: 130 }),
    [{ x: 220, y: 121 }, { x: 220, y: 139 }]);
});

test('吹き出ししっぽ: 箱内の tip は下辺中央、端寄りの tip は付け根が箱内に収まる', () => {
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 130 }),
    [{ x: 151, y: 160 }, { x: 169, y: 160 }]);
  assert.deepEqual(balloonTailBase(BOX, { x: 105, y: 220 }),
    [{ x: 100, y: 160 }, { x: 118, y: 160 }]);
});

test('吹き出し: JSON保存・復元で x2/y2（しっぽ先端）と size が保たれる', () => {
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: [{ type: 'balloon', x: 10, y: 100, x2: 60, y2: 180, text: '確認', size: 20 }],
  };
  const back = parseDrawing(serializeDrawing(d));
  const b = back.objects[0];
  assert.equal(b.type, 'balloon');
  assert.equal(b.x2, 60); assert.equal(b.y2, 180);
  assert.equal(b.size, 20);
  // size 未指定の既定は現行どおり18
  const d2 = { kind: 'mamezu', width: 900, height: 640, objects: [{ type: 'balloon', x: 0, y: 0, text: 'x' }] };
  assert.equal(parseDrawing(serializeDrawing(d2)).objects[0].size, 18);
});

test('editor.js: 吹き出しは実測レイアウトとしっぽ描画を使い、旧来の概算は消えている', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(dir, '..', 'public', 'editor.js'), 'utf8');
  assert.ok(src.includes('function balloonLayout'), 'balloonLayout がある');
  assert.ok(src.includes('function balloonTailBase'), 'balloonTailBase がある');
  assert.ok(src.includes('balloonTailBase(box, tip)'), '描画でしっぽの付け根を計算している');
  assert.ok(src.includes('balloonTip(o)'), 'しっぽ先端の解決がある');
  assert.ok(src.includes('measureText'), '文字幅を実測している');
  assert.ok(!src.includes('length * 19'), '旧来の「文字数×19」概算が残っていない');
});
