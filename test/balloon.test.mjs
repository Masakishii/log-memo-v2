import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BALLOON_SHAPES, balloonLayout, balloonOutline, balloonTailBase, normalizeObject, parseDrawing, serializeDrawing } from '../lib/drawing.mjs';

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
  // 付け根幅は min(28, 箱幅120×0.35=42) = 28（半幅14）
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 220 }),
    [{ x: 146, y: 160 }, { x: 174, y: 160 }]);
});

test('吹き出ししっぽ: 上・左・右の tip はその辺に付け根が来る', () => {
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 40 }),
    [{ x: 146, y: 100 }, { x: 174, y: 100 }]);
  // 左右辺の付け根幅は min(28, 箱高60×0.35=21) = 21（半幅10.5）
  assert.deepEqual(balloonTailBase(BOX, { x: 20, y: 130 }),
    [{ x: 100, y: 119.5 }, { x: 100, y: 140.5 }]);
  assert.deepEqual(balloonTailBase(BOX, { x: 300, y: 130 }),
    [{ x: 220, y: 119.5 }, { x: 220, y: 140.5 }]);
});

test('吹き出ししっぽ: 箱内の tip は下辺中央、端寄りの tip は付け根が箱内に収まる', () => {
  assert.deepEqual(balloonTailBase(BOX, { x: 160, y: 130 }),
    [{ x: 146, y: 160 }, { x: 174, y: 160 }]);
  assert.deepEqual(balloonTailBase(BOX, { x: 105, y: 220 }),
    [{ x: 100, y: 160 }, { x: 128, y: 160 }]);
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

test('吹き出しの形: BALLOON_SHAPES は4種で、検証は不正値を round に落とす', () => {
  assert.deepEqual(BALLOON_SHAPES, ['round', 'oval', 'moko', 'giza']);
  for (const shape of BALLOON_SHAPES) {
    assert.equal(normalizeObject({ type: 'balloon', shape }).shape, shape);
  }
  assert.equal(normalizeObject({ type: 'balloon', shape: 'star' }).shape, 'round');
  assert.equal(normalizeObject({ type: 'balloon' }).shape, 'round', '未指定は既定の round');
  // balloon 以外には shape を付けない
  assert.equal(normalizeObject({ type: 'text', shape: 'giza' }).shape, undefined);
});

test('吹き出しの形: JSON保存・復元で shape が保たれる', () => {
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: [
      { type: 'balloon', x: 10, y: 100, x2: 60, y2: 180, text: 'もこもこ', shape: 'moko' },
      { type: 'balloon', x: 10, y: 200, x2: 60, y2: 280, text: '叫び', shape: 'giza' },
      { type: 'balloon', x: 10, y: 300, text: '旧データ' },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects[0].shape, 'moko');
  assert.equal(back.objects[1].shape, 'giza');
  assert.equal(back.objects[2].shape, 'round', 'shape のない旧データは round');
});

const OBOX = { x: 100, y: 100, w: 160, h: 80 }; // 中心 (180,140), rx=80, ry=40

test('吹き出し輪郭: round は角丸矩形、oval は楕円、不正な形は round', () => {
  const r = balloonOutline('round', OBOX);
  assert.equal(r.kind, 'roundRect');
  assert.equal(r.x, 100); assert.equal(r.y, 100); assert.equal(r.w, 160); assert.equal(r.h, 80);
  assert.equal(r.r, 8, '角丸半径は豆図ノードの 8 に合わせた');
  const o = balloonOutline('oval', OBOX);
  assert.equal(o.kind, 'ellipse');
  assert.equal(o.cx, 180); assert.equal(o.cy, 140); assert.equal(o.rx, 80); assert.equal(o.ry, 40);
  assert.equal(balloonOutline('star', OBOX).kind, 'roundRect');
  assert.equal(balloonOutline(undefined, OBOX).kind, 'roundRect');
});

test('吹き出し輪郭: moko は半円弧がつながって閉じ、膨らみが箱の外側に出る', () => {
  const o = balloonOutline('moko', OBOX);
  assert.equal(o.kind, 'arcs');
  assert.ok(o.arcs.length >= 6, `弧の数 ${o.arcs.length}`);
  const start = (a) => ({ x: a.cx + a.r * Math.cos(a.a0), y: a.cy + a.r * Math.sin(a.a0) });
  const end = (a) => ({ x: a.cx + a.r * Math.cos(a.a1), y: a.cy + a.r * Math.sin(a.a1) });
  for (let i = 0; i < o.arcs.length; i++) {
    const a = o.arcs[i];
    assert.ok(Math.abs(a.a1 - a.a0 - Math.PI) < 1e-9, '各弧は半円');
    const e = end(a), s = start(o.arcs[(i + 1) % o.arcs.length]);
    assert.ok(Math.hypot(e.x - s.x, e.y - s.y) < 1e-6, `弧${i}の終点が次の弧の始点と一致（閉じる）`);
  }
  // 弧の中点（膨らみの頂点）が箱の外側に出る
  const mids = o.arcs.map((a) => {
    const ma = (a.a0 + a.a1) / 2;
    return { x: a.cx + a.r * Math.cos(ma), y: a.cy + a.r * Math.sin(ma) };
  });
  assert.ok(mids.some((p) => p.y < OBOX.y), '上に膨らむ');
  assert.ok(mids.some((p) => p.y > OBOX.y + OBOX.h), '下に膨らむ');
  assert.ok(mids.some((p) => p.x < OBOX.x), '左に膨らむ');
  assert.ok(mids.some((p) => p.x > OBOX.x + OBOX.w), '右に膨らむ');
});

test('吹き出し輪郭: giza は外内交互の点列で、外側の点が箱より外に飛び出す', () => {
  const o = balloonOutline('giza', OBOX);
  assert.equal(o.kind, 'polygon');
  assert.equal(o.points.length % 2, 0, '点列は偶数個');
  assert.ok(o.points.length >= 16, `点の数 ${o.points.length}`);
  const cx = 180, cy = 140, rx = 80, ry = 40;
  const norm = (p) => ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2;
  o.points.forEach((p, i) => {
    if (i % 2 === 0) assert.ok(norm(p) > 1, `偶数番${i}は外側`);
    else assert.ok(norm(p) < 1, `奇数番${i}は内側`);
  });
  assert.ok(o.points.some((p) => p.y < OBOX.y), '上のトゲが箱より上に飛び出す');
  assert.ok(o.points.some((p) => p.x > OBOX.x + OBOX.w), '右のトゲが箱より右に飛び出す');
});

test('editor.js: 吹き出しの形分岐と形セレクトが含まれ、lib と形リストが一致する', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(dir, '..', 'public', 'editor.js'), 'utf8');
  assert.ok(src.includes('function balloonOutline'), 'balloonOutline がある');
  assert.ok(src.includes('balloonOutline(o.shape, box)'), '描画で shape から輪郭を計算している');
  assert.ok(src.includes("outline.kind === 'arcs'"), 'もこもこの弧描画がある');
  assert.ok(src.includes("outline.kind === 'polygon'"), 'ギザギザのポリゴン描画がある');
  assert.ok(src.includes("outline.kind === 'ellipse'"), '楕円の描画がある');
  assert.ok(src.includes('st-bshape'), 'スタイルパネルに吹き出し形セレクトがある');
  assert.ok(src.includes('this.el.bshape.onchange'), '形セレクトの変更ハンドラがある');
  for (const [id, label] of [['round', '角丸'], ['oval', '楕円'], ['moko', 'もこもこ'], ['giza', 'ギザギザ']]) {
    assert.ok(src.includes(`['${id}', '${label}']`), `形 ${id}（${label}）が editor 側リストにある`);
  }
  assert.ok(src.includes('shape: this.style.balloonShape'), '新規作成・スタイル適用で shape が入る');
  assert.ok(src.includes('this.el.bshape.value = o.shape'), '選択中の吹き出しの形がセレクトに反映される');
});
