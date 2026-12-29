import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BALLOON_TAIL_MAX, balloonLayout, balloonTailBase, normalizeObject, normalizeRot,
  objBounds, objCenter, parseDrawing, serializeDrawing,
} from '../lib/drawing.mjs';

const m10 = (t) => [...String(t)].length * 10;
const here = path.dirname(fileURLToPath(import.meta.url));
const editorSrc = fs.readFileSync(path.join(here, '..', 'public', 'editor.js'), 'utf8');

test('回転: normalizeRot は -180〜180 に正規化する', () => {
  assert.equal(normalizeRot(0), 0);
  assert.equal(normalizeRot(45), 45);
  assert.equal(normalizeRot(-45), -45);
  assert.equal(normalizeRot(190), -170);
  assert.equal(normalizeRot(-190), 170);
  assert.equal(normalizeRot(180), 180);
  assert.equal(normalizeRot(360), 0);
  assert.equal(normalizeRot(720 + 30), 30);
  assert.equal(normalizeRot(undefined), 0);
  assert.equal(normalizeRot('abc'), 0);
});

test('回転: normalizeObject は rot を正とし、旧データの rotation も受け付ける', () => {
  assert.equal(normalizeObject({ type: 'text', rot: 30 }).rot, 30);
  assert.equal(normalizeObject({ type: 'text', rot: 200 }).rot, -160);
  assert.equal(normalizeObject({ type: 'text', rotation: 45 }).rot, 45, '旧 rotation から読む');
  assert.equal(normalizeObject({ type: 'text', rot: 10, rotation: 45 }).rot, 10, 'rot が優先');
  assert.equal(normalizeObject({ type: 'text' }).rot, 0, 'rot のない旧データは 0');
  const o = normalizeObject({ type: 'rect', rot: -30 });
  assert.equal(o.rotation, -30, 'rotation にも同じ値が入る（互換）');
});

test('回転: JSON保存・復元で rot が全型で保たれる', () => {
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: [
      { type: 'rect', x: 0, y: 0, w: 100, h: 60, rot: 15 },
      { type: 'arrow', x: 0, y: 0, x2: 100, y2: 50, rot: -45 },
      { type: 'balloon', x: 10, y: 100, x2: 60, y2: 180, text: '回転', rot: 90 },
      { type: 'text', x: 5, y: 5, text: 'x', rot: 360 },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects[0].rot, 15);
  assert.equal(back.objects[1].rot, -45);
  assert.equal(back.objects[2].rot, 90);
  assert.equal(back.objects[3].rot, 0, '360 は 0 に正規化される');
});

test('objCenter: box系は x+w/2, y+h/2、線系は2点の中点', () => {
  assert.deepEqual(objCenter({ type: 'node', x: 10, y: 20, w: 100, h: 50 }), { x: 60, y: 45 });
  assert.deepEqual(objCenter({ type: 'rect', x: 0, y: 0, w: 80, h: 40 }), { x: 40, y: 20 });
  assert.deepEqual(objCenter({ type: 'table', x: 0, y: 0, w: 200, h: 100 }), { x: 100, y: 50 });
  assert.deepEqual(objCenter({ type: 'line', x: 0, y: 0, x2: 100, y2: 50 }), { x: 50, y: 25 });
  assert.deepEqual(objCenter({ type: 'cloud', x: 100, y: 100, x2: 0, y2: 40 }), { x: 50, y: 70 });
});

test('objCenter: balloon は箱（下端=o.y）の中心、pin/stamp は (x, y)', () => {
  // size20・2文字: 既定 measure は 1文字=12px → w=60（最小）, h=46。箱は y=200-46=154 から
  assert.deepEqual(objCenter({ type: 'balloon', x: 100, y: 200, text: 'ab', size: 20 }), { x: 130, y: 177 });
  // 箱幅を指定すると中心もその幅で計算される
  assert.equal(objCenter({ type: 'balloon', x: 100, y: 200, text: 'ab', size: 20, w: 200 }).x, 200);
  assert.deepEqual(objCenter({ type: 'pin', x: 50, y: 60 }), { x: 50, y: 60 });
  assert.deepEqual(objCenter({ type: 'stamp', x: 50, y: 60, size: 30 }), { x: 50, y: 60 });
});

test('objCenter/objBounds: freehand は点列の外接矩形、text は概算の矩形', () => {
  const fh = { type: 'freehand', x: 0, y: 0, points: [{ x: 10, y: 20 }, { x: 110, y: 70 }, { x: 60, y: 45 }] };
  assert.deepEqual(objBounds(fh), { x: 10, y: 20, w: 100, h: 50 });
  assert.deepEqual(objCenter(fh), { x: 60, y: 45 });
  const tx = objBounds({ type: 'text', x: 10, y: 100, size: 20, text: 'abcd' });
  assert.equal(tx.y, 80); // 基線の上に size 分
  assert.equal(tx.h, 26);
});

test('吹き出しの箱幅: normalizeObject は w を任意で保持し、最小60に丸める', () => {
  assert.equal(normalizeObject({ type: 'balloon', w: 200 }).w, 200);
  assert.equal(normalizeObject({ type: 'balloon', w: 30 }).w, 60, '最小60');
  assert.equal(normalizeObject({ type: 'balloon' }).w, undefined, '未指定なら付けない（自動幅）');
  assert.equal(normalizeObject({ type: 'balloon', w: 'abc' }).w, undefined, '数値でない w は捨てる');
  // balloon 以外の w は従来どおり（node は最小20）
  assert.equal(normalizeObject({ type: 'node', w: 5 }).w, 20);
});

test('吹き出しの箱幅: w 指定で折り返し幅が変わり、箱幅はその値になる', () => {
  const text = 'abcdefghijklmno'; // 15文字 = 150px（m10）
  const auto = balloonLayout(text, 20, m10);
  assert.equal(auto.lines.length, 1, '自動幅では1行に収まる');
  assert.equal(auto.w, 170); // 150 + pad20
  const fixed = balloonLayout(text, 20, m10, 250, 120);
  assert.equal(fixed.w, 120, '箱幅は指定値になる');
  assert.deepEqual(fixed.lines, ['abcdefghij', 'klmno'], '折り返し幅は 120-20=100');
  assert.equal(fixed.h, 72, '高さは行数（2行）から自動');
  // 保存・復元でも w が保たれる
  const d = { kind: 'mamezu', width: 900, height: 640, objects: [{ type: 'balloon', x: 0, y: 100, text, w: 120 }] };
  assert.equal(parseDrawing(serializeDrawing(d)).objects[0].w, 120);
});

test('吹き出ししっぽ: 付け根幅には上限があり、箱が大きくても太くならない', () => {
  assert.equal(BALLOON_TAIL_MAX, 28);
  const big = { x: 0, y: 0, w: 1000, h: 200 };
  const base = balloonTailBase(big, { x: 500, y: 400 });
  assert.equal(base[1].x - base[0].x, 28, '大きな箱でも付け根幅は上限28');
  assert.equal(base[0].y, 200, '付け根は下辺');
  const small = { x: 0, y: 0, w: 60, h: 40 };
  const sb = balloonTailBase(small, { x: 30, y: 90 });
  assert.equal(sb[1].x - sb[0].x, 21, '小さい箱では辺の35%（60×0.35=21）が効く');
});

test('editor.js: 回転ボタン（-15°/+15°/0°）と複写ボタン・Ctrl+D がある', () => {
  assert.ok(editorSrc.includes('st-rot-l'), '回転 -15° ボタンがある');
  assert.ok(editorSrc.includes('st-rot-r'), '回転 +15° ボタンがある');
  assert.ok(editorSrc.includes('st-rot-0'), '回転 0° ボタンがある');
  assert.ok(editorSrc.includes('st-dup'), '複写ボタンがある');
  assert.ok(editorSrc.includes('rotateSelected(-15)'), '-15° の呼び出しがある');
  assert.ok(editorSrc.includes('rotateSelected(15)'), '+15° の呼び出しがある');
  assert.ok(editorSrc.includes('rotateSelected(0)'), '0° に戻す呼び出しがある');
  assert.ok(editorSrc.includes('duplicateSelected()'), '複写処理がある');
  assert.ok(editorSrc.includes('ctrlKey') && editorSrc.includes('metaKey'), 'Ctrl+D / Cmd+D を見ている');
  assert.ok(editorSrc.includes("ev.key !== 'd'"), 'D キーの判定がある');
  assert.ok(editorSrc.includes('copy.x += 16; copy.y += 16'), '複写は +16,+16 ずらす');
});

test('editor.js: 描画は中心まわりに回転し、hit は逆回転してから判定する', () => {
  assert.ok(editorSrc.includes('function objCenter'), 'objCenter がある');
  assert.ok(editorSrc.includes('function objBounds'), 'objBounds がある');
  assert.ok(editorSrc.includes('function normalizeRot'), 'normalizeRot がある');
  assert.ok(editorSrc.includes('c.rotate(rot * Math.PI / 180)'), '描画で回転を適用している');
  assert.ok(editorSrc.includes('toLocal(o, p)'), 'hit でポインタをローカル座標に変換している');
  assert.ok(editorSrc.includes('hitObj(o,'), 'ローカル座標での当たり判定がある');
});

test('editor.js: リサイズハンドルは全型共通で、しっぽ先端ハンドルと型別拡縮がある', () => {
  assert.ok(editorSrc.includes('resizeHandlePos(o)'), 'ハンドル位置の計算がある');
  assert.ok(editorSrc.includes("if (!o || o.type === 'edge') return false"), 'edge 以外の全型にハンドルが付く');
  assert.ok(editorSrc.includes('tip: true'), '吹き出しのしっぽ先端ドラッグがある');
  assert.ok(editorSrc.includes('drag.tip'), '先端ドラッグの処理がある');
  assert.ok(editorSrc.includes('o.w = Math.max(60, w0 + dx)'), '吹き出しはハンドルで箱幅を変える');
  assert.ok(editorSrc.includes("t === 'freehand'"), '自由線の拡縮がある');
  assert.ok(editorSrc.includes('(pt.x - orig.x) * f'), '自由線は原点基準で点列を拡縮する');
  assert.ok(editorSrc.includes("t === 'text'") && editorSrc.includes("t === 'stamp'") && editorSrc.includes("t === 'pin'"), 'text/stamp/pin は size を拡縮する');
  assert.ok(editorSrc.includes('orig.x2 + dx'), '線系は終点側を拡縮する');
});
