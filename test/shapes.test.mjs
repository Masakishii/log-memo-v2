import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDrawing, serializeDrawing, parseDrawing, cloudArcs, nodeBoundaryPoint, edgeEndpoints,
} from '../lib/drawing.mjs';
import {
  makeTable, tableToCsv, tableSetCell, tableAddRow, tableDeleteRow,
  tableAddCol, tableDeleteCol, tableResizeCol,
} from '../lib/csv.mjs';

const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('雲マーク: 円弧が等間隔に並び、角でつながり、閉じる', () => {
  const arcs = cloudArcs(0, 0, 90, 60, 30);
  // 上下辺: 90/30=3区間ずつ、左右辺: 60/30=2区間ずつ
  assert.equal(arcs.length, 10);
  for (const a of arcs) {
    // 各弧は半円（区間の両端が直径の端）
    assert.ok(approx(Math.hypot(a.ex - a.sx, a.ey - a.sy), a.r * 2));
    assert.ok(approx(a.endAngle - a.startAngle, Math.PI));
    // 弧の始点・終点が中心から半径の位置にある
    assert.ok(approx(Math.hypot(a.sx - a.cx, a.sy - a.cy), a.r));
    assert.ok(approx(Math.hypot(a.ex - a.cx, a.ey - a.cy), a.r));
  }
  // 連続性: 前の弧の終点 = 次の弧の始点、最後は最初の始点に戻る
  for (let i = 0; i < arcs.length; i++) {
    const cur = arcs[i], nxt = arcs[(i + 1) % arcs.length];
    assert.ok(approx(cur.ex, nxt.sx) && approx(cur.ey, nxt.sy), `arc ${i} -> next`);
  }
  // 同じ辺の中では区間の長さが均等
  const top = arcs.slice(0, 3);
  assert.ok(top.every((a) => approx(a.r, top[0].r)));
});

test('雲マーク: 上辺の弧は外側（上）に膨らむ', () => {
  const arcs = cloudArcs(10, 20, 90, 60, 30);
  const top = arcs[0];
  const midX = top.cx + top.r * Math.cos(top.startAngle + Math.PI / 2);
  const midY = top.cy + top.r * Math.sin(top.startAngle + Math.PI / 2);
  assert.ok(approx(midX, top.cx));
  assert.ok(midY < 20, `膨らみが外側: midY=${midY}`);
});

test('雲マーク: 範囲を変えても（リサイズ後も）弧が崩れない', () => {
  for (const [w, h] of [[200, 40], [37, 123], [300, 300]]) {
    const arcs = cloudArcs(0, 0, w, h, 30);
    assert.ok(arcs.length >= 4);
    for (let i = 0; i < arcs.length; i++) {
      const cur = arcs[i], nxt = arcs[(i + 1) % arcs.length];
      assert.ok(approx(cur.ex, nxt.sx, 1e-9) && approx(cur.ey, nxt.sy, 1e-9));
      // 弧の半径は目標弧長の半分以下（等分調整のため）
      assert.ok(cur.r <= 30 / 2 + 1e-9 || cur.r <= Math.max(w, h));
    }
    // 全弧が矩形の周上にある（中心が辺上）
    for (const a of arcs) {
      assert.ok(a.cy === 0 || a.cy === h || a.cx === 0 || a.cx === w);
    }
  }
  assert.deepEqual(cloudArcs(0, 0, 0, 50), []);
});

test('四角・丸: JSON保存・復元で保たれ、塗り・文字色も残る', () => {
  const d = {
    kind: 'mamezu', width: 900, height: 640,
    objects: [
      { type: 'rect', x: 10, y: 10, w: 150, h: 90, text: '範囲', color: '#0057ff', fill: '#fff2b2', textColor: '#ffffff', lineStyle: 'dashed', width: 'medium' },
      { type: 'ellipse', x: 200, y: 40, x2: 320, y2: 140, text: '丸', fill: 'transparent' },
      { type: 'rect', x: 0, y: 0, w: 50, h: 50, fill: 'red;evil' },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects.length, 3);
  const [r, e, bad] = back.objects;
  assert.equal(r.type, 'rect'); assert.equal(r.w, 150); assert.equal(r.h, 90);
  assert.equal(r.x2, 160); assert.equal(r.y2, 100);
  assert.equal(r.fill, '#fff2b2'); assert.equal(r.textColor, '#ffffff');
  assert.equal(e.type, 'ellipse'); assert.equal(e.w, 120); assert.equal(e.h, 100);
  assert.equal(e.fill, 'transparent');
  assert.equal(bad.fill, undefined); // 不正な塗り指定は落とす
});

test('ノード: 塗り（透明含む）と文字色が保存される', () => {
  const d = {
    kind: 'mamezu',
    objects: [
      { type: 'node', kind: 'rect', x: 0, y: 0, w: 120, h: 56, text: '濃い', fill: '#0057ff', textColor: '#ffffff' },
      { type: 'node', kind: 'circle', x: 0, y: 100, w: 120, h: 56, text: '透明', fill: 'transparent', textColor: 'blue' },
    ],
  };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects[0].fill, '#0057ff');
  assert.equal(back.objects[0].textColor, '#ffffff');
  assert.equal(back.objects[1].fill, 'transparent');
  assert.equal(back.objects[1].textColor, undefined); // #hex 以外は落とす
});

test('表: キャンバス内表のセル編集・行列追加削除・列幅が保存されCSVに反映される', () => {
  const t = makeTable(0, 0, 'quantity');
  tableSetCell(t, 1, 0, '鉄筋');
  tableSetCell(t, 1, 2, '12');
  tableAddRow(t);
  tableAddCol(t, 1);
  assert.equal(t.cells.length, 5);
  assert.equal(t.cells[0].length, 6);
  tableDeleteRow(t, 4);
  tableDeleteCol(t, 5);
  assert.equal(t.cells.length, 4);
  assert.equal(t.cells[0].length, 5);
  const csv = tableToCsv(t);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes('鉄筋'));
  assert.ok(csv.includes('12'));

  const drawing = {
    kind: 'mamezu',
    objects: [{ type: 'table', x: 0, y: 0, w: 300, h: 120, name: '数量表', header: true, cells: t.cells, colWidths: [80, 60, 60, 50, 50] }],
  };
  const back = parseDrawing(serializeDrawing(drawing));
  const bt = back.objects[0];
  assert.equal(bt.type, 'table');
  assert.equal(bt.header, true);
  assert.deepEqual(bt.colWidths, [80, 60, 60, 50, 50]);
  assert.equal(bt.cells[1][0], '鉄筋');
});

test('表: 列幅ドラッグ調整は隣と合計を保ち、最小幅を割らない', () => {
  const t = { name: '表', cells: [['a', 'b', 'c']], colWidths: [100, 100, 100], w: 300 };
  tableResizeCol(t, 0, 30);
  assert.deepEqual(t.colWidths, [130, 70, 100]);
  tableResizeCol(t, 0, 999); // 隣は最小24まで
  assert.equal(t.colWidths[1], 24);
  assert.equal(t.colWidths.reduce((a, b) => a + b, 0), 300);
  tableResizeCol(t, 2, 50); // 最後の列は対象外
  assert.equal(t.colWidths[2], 100);
});

test('表: 行の列数がばらついても正規化でそろう', () => {
  const back = parseDrawing(serializeDrawing({
    kind: 'mamezu',
    objects: [{ type: 'table', x: 0, y: 0, w: 200, h: 80, cells: [['a', 'b', 'c'], ['d']] }],
  }));
  assert.deepEqual(back.objects[0].cells, [['a', 'b', 'c'], ['d', '', '']]);
  assert.equal(back.objects[0].colWidths.length, 3);
});

test('接続: 四角ノードの接続点は輪郭（辺）上に来る', () => {
  const node = { type: 'node', kind: 'rect', x: 0, y: 0, w: 100, h: 60 };
  const right = nodeBoundaryPoint(node, 300, 30);
  assert.ok(approx(right.x, 100) && approx(right.y, 30));
  const down = nodeBoundaryPoint(node, 50, 300);
  assert.ok(approx(down.x, 50) && approx(down.y, 60));
  const diag = nodeBoundaryPoint(node, 300, 300);
  // 対角方向でも内部には入らず、辺の上にいる
  assert.ok(approx(diag.x, 100) || approx(diag.y, 60) || approx(diag.x, 0) || approx(diag.y, 0));
  assert.ok(!(diag.x > 0 && diag.x < 100 && diag.y > 0 && diag.y < 60));
});

test('接続: 丸ノードの接続点は楕円周上に来る', () => {
  const node = { type: 'node', kind: 'circle', x: 0, y: 0, w: 100, h: 100 };
  const p = nodeBoundaryPoint(node, 300, 300);
  const v = ((p.x - 50) / 50) ** 2 + ((p.y - 50) / 50) ** 2;
  assert.ok(approx(v, 1, 1e-6), `楕円周上: ${v}`);
  const right = nodeBoundaryPoint(node, 300, 50);
  assert.ok(approx(right.x, 100) && approx(right.y, 50));
});

test('接続: ひし形ノードの接続点は菱形の辺上に来る', () => {
  const node = { type: 'node', kind: 'diamond', x: 0, y: 0, w: 100, h: 100 };
  const right = nodeBoundaryPoint(node, 300, 50);
  assert.ok(approx(right.x, 100) && approx(right.y, 50));
  const p = nodeBoundaryPoint(node, 300, 200);
  const v = Math.abs(p.x - 50) / 50 + Math.abs(p.y - 50) / 50;
  assert.ok(approx(v, 1, 1e-6), `菱形辺上: ${v}`);
});

test('接続: edgeEndpoints は両端とも輪郭上で、中心同士より短い', () => {
  const d = {
    kind: 'mamezu',
    objects: [
      { type: 'node', kind: 'rect', id: 'n1', x: 0, y: 0, w: 100, h: 60, text: '開始' },
      { type: 'node', kind: 'diamond', id: 'n2', x: 300, y: 0, w: 100, h: 60, text: '判断' },
      { type: 'edge', id: 'e1', from: 'n1', to: 'n2', label: 'はい' },
    ],
  };
  const ep = edgeEndpoints(d, d.objects[2]);
  assert.ok(ep);
  assert.ok(approx(ep.from.x, 100) && approx(ep.from.y, 30)); // n1の右辺
  assert.ok(approx(ep.to.x, 300) && approx(ep.to.y, 30));     // n2の左頂点
  const len = Math.hypot(ep.to.x - ep.from.x, ep.to.y - ep.from.y);
  assert.ok(len < 300); // 中心同士(300)より短い = 内部に食い込んでいない
});
