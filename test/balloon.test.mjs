import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BALLOON_SHAPES, BALLOON_TEXT_SCALE, balloonHasTail, balloonLayout, balloonOutline, balloonTailBase, balloonTextScale, normalizeObject, parseDrawing, serializeDrawing } from '../lib/drawing.mjs';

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

test('吹き出しの形: BALLOON_SHAPES は16種で、検証は不正値を round に落とす', () => {
  assert.deepEqual(BALLOON_SHAPES, ['round', 'oval', 'moko', 'giza', 'think', 'heart', 'pentagon', 'hexagon', 'wave', 'burst', 'flower', 'drop', 'tall', 'blob', 'trapezoid', 'twin']);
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
  assert.ok(src.includes('balloonOutline(shape, box, tip)'), '描画で shape と tip から輪郭を計算している');
  assert.ok(src.includes("outline.kind === 'arcs'"), 'もこもこの弧描画がある');
  assert.ok(src.includes("outline.kind === 'polygon'"), 'ギザギザのポリゴン描画がある');
  assert.ok(src.includes("outline.kind === 'ellipse'"), '楕円の描画がある');
  assert.ok(src.includes("outline.kind === 'path'"), 'ハート・しずくのベジェ描画がある');
  assert.ok(src.includes('outline.chain'), '思考の小丸チェーン描画がある');
  assert.ok(src.includes('balloonHasTail(shape)'), 'しっぽの有無を形で判定している');
  assert.ok(src.includes('st-bshape'), 'スタイルパネルに吹き出し形セレクトがある');
  assert.ok(src.includes('this.el.bshape.onchange'), '形セレクトの変更ハンドラがある');
  for (const [id, label] of [['round', '角丸'], ['oval', '楕円'], ['moko', 'もこもこ'], ['giza', 'ギザギザ'], ['think', '思考'], ['heart', 'ハート'], ['pentagon', '五角形'], ['hexagon', '六角形'], ['wave', 'なみなみ'], ['burst', '爆発'], ['flower', '花形'], ['drop', 'しずく'], ['tall', '縦長'], ['blob', 'いびつ'], ['trapezoid', '台形'], ['twin', 'ふたつ丸']]) {
    assert.ok(src.includes(`['${id}', '${label}']`), `形 ${id}（${label}）が editor 側リストにある`);
  }
  assert.ok(src.includes('shape: this.style.balloonShape'), '新規作成・スタイル適用で shape が入る');
  assert.ok(src.includes('this.el.bshape.value = o.shape'), '選択中の吹き出しの形がセレクトに反映される');
});

test('吹き出しの形: しっぽの有無と文字幅係数が形ごとに決まる', () => {
  for (const s of ['round', 'oval', 'moko', 'giza', 'pentagon', 'hexagon', 'flower', 'tall', 'blob', 'trapezoid']) {
    assert.equal(balloonHasTail(s), true, `${s} はしっぽあり`);
  }
  for (const s of ['think', 'heart', 'wave', 'burst', 'drop', 'twin']) {
    assert.equal(balloonHasTail(s), false, `${s} はしっぽなし`);
  }
  assert.equal(balloonHasTail('star'), true, '不正な形は round 扱いでしっぽあり');
  for (const s of BALLOON_SHAPES) {
    assert.ok(BALLOON_TEXT_SCALE[s] > 0 && BALLOON_TEXT_SCALE[s] <= 1, `${s} の文字幅係数`);
    assert.equal(balloonTextScale(s), BALLOON_TEXT_SCALE[s]);
  }
  assert.ok(balloonTextScale('heart') < balloonTextScale('round'), 'ハートは内接矩形が小さいので係数が小さい');
  // textScale を渡すと折り返し幅が狭くなり、行数が増える
  const wide = balloonLayout('abcdefghijklmnopqrst', 20, m10, 250, 0, 1);
  const narrow = balloonLayout('abcdefghijklmnopqrst', 20, m10, 250, 0, balloonTextScale('heart'));
  assert.ok(narrow.lines.length > wide.lines.length, 'ハート係数では折り返しが増える');
});

test('吹き出し輪郭: think は雲形本体＋先端へ小さくなる小丸チェーンを持ち、三角しっぽは持たない', () => {
  const tip = { x: 180, y: 300 };
  const o = balloonOutline('think', OBOX, tip);
  assert.equal(o.kind, 'arcs');
  assert.ok(o.arcs.length >= 6, '本体は moko と同じ雲形の弧列');
  assert.ok(Array.isArray(o.chain), 'chain がある');
  assert.equal(o.chain.length, 3, '小丸は3個');
  assert.ok(o.chain[0].r > o.chain[1].r && o.chain[1].r > o.chain[2].r, '先端へ向けて小さくなる');
  // チェーンは箱の輪郭側から tip 側へ並ぶ（y が単調に増える）
  assert.ok(o.chain[0].cy < o.chain[1].cy && o.chain[1].cy < o.chain[2].cy, 'tip 方向へ並ぶ');
  assert.ok(o.chain[2].cy <= tip.y, 'tip を越えない');
  // tip 省略でもチェーンは返る（箱の下方向）
  const def = balloonOutline('think', OBOX);
  assert.equal(def.chain.length, 3);
  assert.ok(def.chain[0].cy > OBOX.y + OBOX.h, '既定は箱の下に並ぶ');
});

test('吹き出し輪郭: heart はベジェの閉じたパスで、左右対称・下が尖る', () => {
  const o = balloonOutline('heart', OBOX);
  assert.equal(o.kind, 'path');
  assert.equal(o.closed, true);
  assert.equal(o.segments[0].t, 'M');
  assert.ok(o.segments.slice(1).every((s) => s.t === 'C'), '残りは全部3次ベジェ');
  const first = o.segments[0], last = o.segments[o.segments.length - 1];
  assert.equal(last.x, first.x); assert.equal(last.y, first.y, '始点（下の尖り）に戻って閉じる');
  assert.equal(first.y, OBOX.y + OBOX.h, '始点は箱の下端＝尖り');
  assert.equal(first.x, OBOX.x + OBOX.w / 2, '尖りは中央');
  // 左右対称: 左端のセグメント終点と右端のセグメント終点が中心対称
  const L = o.segments[1], R = o.segments[3];
  assert.ok(Math.abs((L.x - OBOX.x) - (OBOX.x + OBOX.w - R.x)) < 1e-9, '左右対称');
});

test('吹き出し輪郭: pentagon は下に頂点、hexagon は上下に頂点を持つ多角形', () => {
  const p = balloonOutline('pentagon', OBOX);
  assert.equal(p.kind, 'polygon');
  assert.equal(p.points.length, 5);
  assert.ok(p.points.some((pt) => Math.abs(pt.y - (OBOX.y + OBOX.h)) < 1e-9 && Math.abs(pt.x - 180) < 1e-9), '下端中央に頂点（ホームベース型）');
  assert.ok(p.points.every((pt) => pt.x >= OBOX.x - 1e-9 && pt.x <= OBOX.x + OBOX.w + 1e-9), '箱の幅に収まる');
  const hx = balloonOutline('hexagon', OBOX);
  assert.equal(hx.kind, 'polygon');
  assert.equal(hx.points.length, 6);
  assert.ok(hx.points.some((pt) => Math.abs(pt.y - OBOX.y) < 1e-9), '上端に頂点');
  assert.ok(hx.points.some((pt) => Math.abs(pt.y - (OBOX.y + OBOX.h)) < 1e-9), '下端に頂点');
});

test('吹き出し輪郭: wave は波打つ点列、burst は giza より細かい24本トゲ', () => {
  const wv = balloonOutline('wave', OBOX);
  assert.equal(wv.kind, 'polygon');
  assert.ok(wv.points.length >= 100, `点の数 ${wv.points.length}`);
  const norm = (p) => ((p.x - 180) / 80) ** 2 + ((p.y - 140) / 40) ** 2;
  assert.ok(wv.points.some((p) => norm(p) > 1), '波の山が楕円の外に出る');
  assert.ok(wv.points.some((p) => norm(p) < 1), '波の谷が楕円の内に入る');
  const b = balloonOutline('burst', OBOX);
  assert.equal(b.kind, 'polygon');
  assert.equal(b.points.length, 48, '24本トゲ＝48点');
  assert.ok(b.points.length > balloonOutline('giza', OBOX).points.length, 'giza（14本）より多い');
  b.points.forEach((p, i) => {
    if (i % 2 === 0) assert.ok(norm(p) > 1, `偶数番${i}は外側のトゲ`);
    else assert.ok(norm(p) < 1, `奇数番${i}は内側`);
  });
});

test('吹き出し輪郭: flower は 8〜10 枚の大きな弧で moko より少ない', () => {
  const f = balloonOutline('flower', OBOX);
  assert.equal(f.kind, 'arcs');
  assert.ok(f.arcs.length >= 8 && f.arcs.length <= 10, `花びら ${f.arcs.length} 枚`);
  assert.ok(f.arcs.length < balloonOutline('moko', OBOX).arcs.length, 'moko より弧が少ない');
  const start = (a) => ({ x: a.cx + a.r * Math.cos(a.a0), y: a.cy + a.r * Math.sin(a.a0) });
  const end = (a) => ({ x: a.cx + a.r * Math.cos(a.a1), y: a.cy + a.r * Math.sin(a.a1) });
  for (let i = 0; i < f.arcs.length; i++) {
    const e = end(f.arcs[i]), s = start(f.arcs[(i + 1) % f.arcs.length]);
    assert.ok(Math.hypot(e.x - s.x, e.y - s.y) < 1e-6, `弧${i}が次とつながって閉じる`);
  }
});

test('吹き出し輪郭: drop はベジェのしずく（上が丸く下が尖る）', () => {
  const o = balloonOutline('drop', OBOX);
  assert.equal(o.kind, 'path');
  assert.equal(o.closed, true);
  assert.equal(o.segments[0].t, 'M');
  assert.ok(o.segments.slice(1).every((s) => s.t === 'C'), 'ベジェで描く');
  assert.equal(o.segments[0].y, OBOX.y + OBOX.h, '始点は下の尖り');
  assert.equal(o.segments[0].x, OBOX.x + OBOX.w / 2, '尖りは中央');
  // 上の頂点を通る（3番目のセグメントの終点が箱の上端中央）
  const top = o.segments[2];
  assert.equal(top.y, OBOX.y); assert.equal(top.x, OBOX.x + OBOX.w / 2, '上は中央が頂点で丸い');
});

test('吹き出し輪郭: tall は幅を絞った縦長楕円', () => {
  const t = balloonOutline('tall', OBOX);
  assert.equal(t.kind, 'ellipse');
  assert.equal(t.ry, 40, '高さは箱どおり');
  assert.ok(t.rx < 80, '幅は箱より絞られる');
  assert.equal(t.rx, 30, 'rx は ry*0.75');
  assert.equal(t.cx, 180); assert.equal(t.cy, 140);
});

test('吹き出し輪郭: blob は決定論的な有機変調で、再計算しても同じ形になる', () => {
  const a = balloonOutline('blob', OBOX);
  const b = balloonOutline('blob', OBOX);
  assert.deepEqual(a, b, '同じ入力では同じ輪郭（保存・再描画で形が変わらない）');
  assert.equal(a.kind, 'polygon');
  assert.ok(a.points.length >= 100);
  const norm = (p) => ((p.x - 180) / 80) ** 2 + ((p.y - 140) / 40) ** 2;
  assert.ok(a.points.some((p) => norm(p) > 1), '膨らむ部分がある');
  assert.ok(a.points.some((p) => norm(p) < 1), 'へこむ部分がある');
});

test('吹き出し輪郭: trapezoid は上辺が下辺より短い台形', () => {
  const t = balloonOutline('trapezoid', OBOX);
  assert.equal(t.kind, 'polygon');
  assert.equal(t.points.length, 4);
  const top = t.points.filter((p) => p.y === OBOX.y);
  const bottom = t.points.filter((p) => p.y === OBOX.y + OBOX.h);
  assert.equal(top.length, 2); assert.equal(bottom.length, 2);
  const topW = Math.abs(top[1].x - top[0].x), botW = Math.abs(bottom[1].x - bottom[0].x);
  assert.ok(topW < botW, '上辺が短い');
  assert.equal(botW, OBOX.w, '下辺は箱幅いっぱい');
});

test('吹き出し輪郭: twin は大小2円の外側の弧が交点でつながる union 輪郭', () => {
  const t = balloonOutline('twin', OBOX);
  assert.equal(t.kind, 'arcs');
  assert.equal(t.arcs.length, 2, '弧は2本（各円の外側）');
  assert.equal(t.circles.length, 2);
  assert.ok(t.circles[0].r > t.circles[1].r, '大小2円');
  const start = (a) => ({ x: a.cx + a.r * Math.cos(a.a0), y: a.cy + a.r * Math.sin(a.a0) });
  const end = (a) => ({ x: a.cx + a.r * Math.cos(a.a1), y: a.cy + a.r * Math.sin(a.a1) });
  const j1 = Math.hypot(end(t.arcs[0]).x - start(t.arcs[1]).x, end(t.arcs[0]).y - start(t.arcs[1]).y);
  const j2 = Math.hypot(end(t.arcs[1]).x - start(t.arcs[0]).x, end(t.arcs[1]).y - start(t.arcs[0]).y);
  assert.ok(j1 < 1e-6 && j2 < 1e-6, '弧同士が交点でつながって閉じる');
  // 各弧は半周より長い（外側の弧なので、内側の短い弧ではない）
  for (const a of t.arcs) assert.ok(a.a1 - a.a0 > Math.PI, '外側の長い弧');
  // 円同士は重なっている（中心間距離 < 半径の和）が、片方が他方を含んではいない
  const [c1, c2] = t.circles;
  const d = Math.hypot(c2.cx - c1.cx, c2.cy - c1.cy);
  assert.ok(d < c1.r + c2.r && d > Math.abs(c1.r - c2.r), '2円が部分的に重なる');
});

test('吹き出しの形: 追加12種も JSON保存・復元で shape が保たれる', () => {
  const shapes = ['think', 'heart', 'pentagon', 'hexagon', 'wave', 'burst', 'flower', 'drop', 'tall', 'blob', 'trapezoid', 'twin'];
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: shapes.map((shape, i) => ({ type: 'balloon', x: 10, y: 100 + i * 10, text: shape, shape })),
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.deepEqual(back.objects.map((o) => o.shape), shapes);
});
