// 描画JSON（写真編集・豆図簡易版 共通）の検証と保存・復元
export const OBJECT_TYPES = [
  'pin', 'arrow', 'balloon', 'leader', 'cloud', 'hatch', 'range', 'dimension',
  'text', 'stamp', 'node', 'edge', 'table', 'freehand', 'rect', 'ellipse', 'line',
];
export const NODE_KINDS = ['rect', 'circle', 'diamond'];
// 吹き出しの形。public/editor.js の BALLOON_SHAPES（[id, 表示名]）と id・並び順を一致させること
export const BALLOON_SHAPES = ['round', 'oval', 'moko', 'giza'];
// 以下の3リストは public/parts.js のカタログ（LINE_STYLES / ARROW_STYLES /
// HATCH_PATTERNS）と id・並び順を一致させること。test/parts.test.mjs が一致を検証する。
export const ARROW_STYLES = [
  'none', 'arrow', 'arrow-open', 'thin', 'bold', 'dot', 'circle-open', 'square',
  'square-open', 'slash', 'bar', 'cross', 'reverse', 'double', 'diamond',
];
export const HATCH_PATTERNS = [
  'diag-up', 'diag-down', 'cross', 'grid', 'horizontal', 'vertical', 'dots',
  'dots-large', 'dots-dense', 'wave', 'brick', 'mesh', 'diag-dash', 'diag-double', 'zigzag',
];
export const LINE_STYLES = [
  'solid', 'dashed', 'dashed-long', 'dashed-short', 'dotted', 'dot-fine',
  'dash-dot', 'dash-dot-long', 'dash-dot-short', 'dash-two-dot', 'dash-two-dot-short',
  'dash-three-dot', 'dash-three-dot-short', 'long-short', 'short-long', 'wide-gap',
  'fine-dash', 'extra-long', 'center', 'phantom',
];

const num = (v, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);

// 回転角（度）を -180〜180 に正規化する。public/editor.js に同じ計算がある。
export function normalizeRot(v) {
  let r = ((num(v) + 180) % 360 + 360) % 360 - 180;
  if (r === -180) r = 180; // -180 と 180 は同じ向き。表現は 180 に寄せる
  return r;
}

export function normalizeObject(o, seq = 0) {
  if (!o || typeof o !== 'object' || !OBJECT_TYPES.includes(o.type)) return null;
  const base = {
    id: String(o.id || `o${seq + 1}`),
    type: o.type,
    color: typeof o.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(o.color) ? o.color : '#e60012',
    width: o.width === 'medium' ? 'medium' : 'thin',
    lineStyle: LINE_STYLES.includes(o.lineStyle) ? o.lineStyle : 'solid',
    x: num(o.x), y: num(o.y), x2: num(o.x2), y2: num(o.y2),
    text: String(o.text ?? ''),
    rotation: num(o.rotation) || 0,
  };
  // 回転（度）。rot が正で、旧データの rotation も受け付ける。-180〜180 に正規化し、
  // rotation にも同じ値を入れて旧来の読み手と互換を保つ。rot のない旧データは 0。
  base.rot = normalizeRot(o.rot !== undefined ? o.rot : o.rotation);
  base.rotation = base.rot;
  // 塗りの色（線の色とは別。'transparent' は塗りなし。それ以外は #hex）
  if (typeof o.fill === 'string' && (o.fill === 'transparent' || /^#[0-9a-fA-F]{3,8}$/.test(o.fill))) base.fill = o.fill;
  // 文字の色
  if (typeof o.textColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(o.textColor)) base.textColor = o.textColor;
  if (o.type === 'pin') {
    base.number = Math.max(1, Math.floor(num(o.number, 1)));
    // ピンの大きさ（直径）。指定された場合だけ保持する（未指定の旧データには付けない）
    if (o.size !== undefined) base.size = Math.max(12, num(o.size, 30));
  }
  if (o.type === 'arrow' || o.type === 'leader' || o.type === 'range' || o.type === 'dimension' || o.type === 'line') {
    base.startStyle = ARROW_STYLES.includes(o.startStyle) ? o.startStyle : 'none';
    base.endStyle = ARROW_STYLES.includes(o.endStyle) ? o.endStyle : 'arrow';
  }
  if (o.type === 'hatch') base.pattern = HATCH_PATTERNS.includes(o.pattern) ? o.pattern : 'diag-up';
  if (o.type === 'node') {
    base.kind = NODE_KINDS.includes(o.kind) ? o.kind : 'rect';
    base.w = Math.max(20, num(o.w, 120)); base.h = Math.max(20, num(o.h, 56));
  }
  if (o.type === 'edge') {
    base.from = String(o.from || ''); base.to = String(o.to || '');
    base.label = String(o.label ?? '');
  }
  if (o.type === 'stamp') { base.stamp = String(o.stamp || 'OK'); base.size = Math.max(12, num(o.size, 28)); }
  if (o.type === 'text' || o.type === 'balloon') { base.size = Math.max(10, num(o.size, 18)); }
  if (o.type === 'balloon') {
    base.shape = BALLOON_SHAPES.includes(o.shape) ? o.shape : 'round';
    // 箱幅の指定（自由リサイズ用）。任意で、最小60。未指定なら文字量から自動で決まる
    if (o.w !== undefined && Number.isFinite(Number(o.w))) base.w = Math.max(60, num(o.w));
  }
  if (o.type === 'rect' || o.type === 'ellipse') {
    base.w = Math.max(10, num(o.w, Math.abs(num(o.x2) - num(o.x)) || 120));
    base.h = Math.max(10, num(o.h, Math.abs(num(o.y2) - num(o.y)) || 80));
    base.x2 = base.x + base.w; base.y2 = base.y + base.h;
  }
  if (o.type === 'table') {
    base.w = Math.max(60, num(o.w, 320)); base.h = Math.max(40, num(o.h, 140));
    const rows = Array.isArray(o.cells)
      ? o.cells.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []))
      : [['']];
    const cols = Math.max(1, ...rows.map((r) => r.length));
    base.cells = rows.map((r) => [...r, ...Array(cols - r.length).fill('')]);
    base.header = o.header === true;
    // 列幅（px）。列数に合わせて整え、不正な値は等幅に直す
    const def = base.w / cols;
    base.colWidths = Array.from({ length: cols }, (_, i) => {
      const v = Array.isArray(o.colWidths) ? num(o.colWidths[i], def) : def;
      return v >= 20 ? v : def;
    });
    base.name = String(o.name || '表');
  }
  if (o.type === 'freehand') {
    base.points = Array.isArray(o.points)
      ? o.points.filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
          .map((p) => ({ x: num(p.x), y: num(p.y) }))
      : [];
  }
  if (Array.isArray(o.points) && o.type !== 'freehand') {
    base.points = o.points.filter((p) => p && Number.isFinite(Number(p.x))).map((p) => ({ x: num(p.x), y: num(p.y) }));
  }
  return base;
}

export function normalizeDrawing(d) {
  if (!d || typeof d !== 'object') return null;
  const kind = d.kind === 'photo' ? 'photo' : 'mamezu';
  const objects = (Array.isArray(d.objects) ? d.objects : [])
    .map((o, i) => normalizeObject(o, i)).filter(Boolean);
  return {
    kind,
    width: Math.max(100, num(d.width, 900)),
    height: Math.max(100, num(d.height, 640)),
    bgPhoto: typeof d.bgPhoto === 'string' ? d.bgPhoto : null,
    objects,
  };
}

export function serializeDrawing(d) {
  const n = normalizeDrawing(d);
  return n ? JSON.stringify(n) : null;
}

export function parseDrawing(json) {
  if (!json) return null;
  try { return normalizeDrawing(typeof json === 'string' ? JSON.parse(json) : json); }
  catch { return null; }
}

// 豆図（mamezu-mobile）との共通基準値。豆図の描画仕様に合わせた値で、
// public/editor.js 側にも同じ値を実装する（test/mamezu-style.test.mjs が一致を検証）。
// - LINE_WIDTH_PX: 豆図の既定線幅 3.5（DrawEl.strokeWidth 既定）。medium はその2倍。
// - ARROW_PER_WIDTH: 豆図の矢印マーカー（viewBox 10x10、markerWidth 6.5）に相当し、
//   矢の長さ = 線幅 × 6.5、矢の幅（全幅）も同じ（半幅 = 長さ/2）。
// - DIMENSION_LINE_WIDTH: 豆図の寸法線の線幅 2.5。補助線（ガイド）の半長は 14。
// - HATCH_LINE_WIDTH / HATCH_SPACING: 豆図ハッチのパターン線幅 1.4・間隔既定 14。
// - TABLE_LINE_WIDTH / TABLE_FONT_SIZE: 豆図の表の内罫 1.4・文字既定 14。
// - NODE_FONT_SIZE / NODE_RADIUS: 豆図ノードの文字既定 19・process の角丸半径 8。
// - LEADER_FONT_SIZE: 豆図引出線の文字既定 17。棚幅は max(70, 文字幅+16)。
// - DIMENSION_FONT_SIZE: 豆図寸法文字 15（太字・白抜きラベル）。
export const LINE_WIDTH_PX = { thin: 3.5, medium: 7 };
export const ARROW_PER_WIDTH = 6.5;
export const DIMENSION_LINE_WIDTH = 2.5;
export const DIMENSION_GUIDE_HALF = 14;
export const DIMENSION_FONT_SIZE = 15;
export const HATCH_LINE_WIDTH = 1.4;
export const HATCH_SPACING = 14;
export const TABLE_LINE_WIDTH = 1.4;
export const TABLE_FONT_SIZE = 14;
export const NODE_FONT_SIZE = 19;
export const NODE_RADIUS = 8;
export const LEADER_FONT_SIZE = 17;

// 雲マーク（リビジョンクラウド）の円弧列を返す。
// 矩形の周を時計回り（画面座標: 左上→右上→右下→左下）にたどり、各辺を arcLen 以下の
// 等しい区間に割り、各区間を「区間の中点を中心とする半円弧」でつなぐ。
// arcLen の既定 22 は豆図 cloudPath の step=22（弧の直径）に合わせたもの。
// 半円弧なので隣の弧と滑らかにつながり、角でも弧の端点が一致する。
// 各弧は startAngle から +π（canvas の anticlockwise=false）で外側に膨らむ。
export const CLOUD_ARC_LEN = 22;
export function cloudArcs(x, y, w, h, arcLen = CLOUD_ARC_LEN) {
  const W = Math.abs(w), H = Math.abs(h);
  const x0 = Math.min(x, x + w), y0 = Math.min(y, y + h);
  if (W === 0 || H === 0) return [];
  const corners = [
    [x0, y0], [x0 + W, y0], [x0 + W, y0 + H], [x0, y0 + H], [x0, y0],
  ];
  const arcs = [];
  for (let e = 0; e < 4; e++) {
    const [ax, ay] = corners[e];
    const [bx, by] = corners[e + 1];
    const L = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.round(L / arcLen));
    const step = L / n;
    for (let i = 0; i < n; i++) {
      const sx = ax + (bx - ax) * (i / n), sy = ay + (by - ay) * (i / n);
      const ex = ax + (bx - ax) * ((i + 1) / n), ey = ay + (by - ay) * ((i + 1) / n);
      const cx = (sx + ex) / 2, cy = (sy + ey) / 2;
      const startAngle = Math.atan2(sy - cy, sx - cx);
      arcs.push({ cx, cy, r: step / 2, startAngle, endAngle: startAngle + Math.PI, sx, sy, ex, ey });
    }
  }
  return arcs;
}

// ノード中心から目標点 (tx, ty) へ向けた半直線が、ノードの輪郭と交わる点を返す。
// 接続線を中心同士ではなく輪郭同士で結ぶために使う（線が文字に重ならない）。
// 四角: 辺との交点、丸（楕円）: 楕円周、ひし形: 菱形の辺との交点。
export function nodeBoundaryPoint(node, tx, ty) {
  const cx = node.x + (node.w || 0) / 2, cy = node.y + (node.h || 0) / 2;
  const dx = tx - cx, dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const a = Math.max(1, (node.w || 0) / 2), b = Math.max(1, (node.h || 0) / 2);
  let t;
  if (node.kind === 'circle') {
    t = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);
  } else if (node.kind === 'diamond') {
    t = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  } else {
    t = Math.min(
      dx !== 0 ? a / Math.abs(dx) : Infinity,
      dy !== 0 ? b / Math.abs(dy) : Infinity,
    );
  }
  return { x: cx + dx * t, y: cy + dy * t };
}

// 接続線の両端（両ノードの輪郭上の点）を返す
export function edgeEndpoints(drawing, edge) {
  const d = normalizeDrawing(drawing);
  if (!d) return null;
  const a = d.objects.find((o) => o.id === edge.from);
  const b = d.objects.find((o) => o.id === edge.to);
  if (!a || !b) return null;
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  return { from: nodeBoundaryPoint(a, bc.x, bc.y), to: nodeBoundaryPoint(b, ac.x, ac.y) };
}

// ノード2つを接続する edge を作る（重複接続は作らない）
export function connectNodes(drawing, fromId, toId, label = '') {
  const d = normalizeDrawing(drawing);
  if (!d || fromId === toId) return null;
  const ids = new Set(d.objects.filter((o) => o.type === 'node').map((o) => o.id));
  if (!ids.has(fromId) || !ids.has(toId)) return null;
  if (d.objects.some((o) => o.type === 'edge' && o.from === fromId && o.to === toId)) return d;
  d.objects.push(normalizeObject(
    { type: 'edge', from: fromId, to: toId, label, color: '#111111' }, d.objects.length));
  return d;
}

// 引出線の棚（水平部）の長さ。豆図 leaderPoints と同じ式:
// 棚幅 = max(70, 文字幅 + 16)。textWidth は描画側で実測した文字幅。
export function leaderShelfWidth(textWidth) {
  return Math.max(70, (Number(textWidth) || 0) + 16);
}

// 寸法文字の白抜きラベルの幅。豆図 dimension 描画と同じ式:
// max(40, 文字数 × 11 + 16)、ラベル高さは 21。
export function dimensionLabelWidth(text) {
  return Math.max(40, [...String(text ?? '')].length * 11 + 16);
}
export const DIMENSION_LABEL_HEIGHT = 21;

// 吹き出し（balloon）のレイアウト計算。
// text を measure（文字列→幅pxを返す関数）で実測し、\n での改行と
// maxTextWidth での自動折り返しで lines を作る。
// 行高は size*1.3、pad=10、最小幅60。public/editor.js に同じ計算がある。
// fixedWidth（60以上）を渡すと箱幅をその値に固定し、折り返し幅は fixedWidth-pad*2 になる
// （高さは行数から自動で決まる。吹き出しの自由リサイズ用）。
export function balloonLayout(text, size, measure, maxTextWidth = 250, fixedWidth = 0) {
  const s = Number.isFinite(Number(size)) && Number(size) > 0 ? Number(size) : 17;
  const lineHeight = s * 1.3;
  const pad = 10;
  const fixed = Number(fixedWidth) >= 60 ? Math.floor(Number(fixedWidth)) : 0;
  const effMax = fixed ? Math.max(10, fixed - pad * 2) : maxTextWidth;
  const m = typeof measure === 'function' ? measure : (t) => String(t).length * s * 0.6;
  const src = String(text ?? '') || 'メモ';
  const lines = [];
  for (const para of src.split('\n')) {
    if (para === '') { lines.push(''); continue; }
    let cur = '';
    for (const ch of para) {
      if (cur && m(cur + ch) > effMax) { lines.push(cur); cur = ch; }
      else cur += ch;
    }
    lines.push(cur);
  }
  const textW = lines.reduce((mx, l) => Math.max(mx, m(l)), 0);
  const w = fixed || Math.max(60, Math.ceil(textW) + pad * 2);
  const h = Math.ceil(lines.length * lineHeight + pad * 2);
  return { lines, w, h, lineHeight, pad };
}

// 吹き出しのしっぽの付け根2点を返す。
// box は {x, y, w, h}（x,y は左上）。tip に最も近い辺の上に、tip の射影を中心として
// 付け根を取る。tip が箱の中にある場合は下辺中央にする。
// 付け根幅は箱の大きさに比例させず、上限 BALLOON_TAIL_MAX（28px）かつ辺の長さの
// 35% 以下に抑える（箱が大きくなっても細めで自然な三角になる）。
// public/editor.js に同じ計算がある。
export const BALLOON_TAIL_MAX = 28;
export function balloonTailBase(box, tip) {
  const { x, y, w, h } = box;
  const halfH = Math.max(2, Math.min(BALLOON_TAIL_MAX / 2, w * 0.175)); // 上下辺用（全幅 = min(28, w*0.35)）
  const halfV = Math.max(2, Math.min(BALLOON_TAIL_MAX / 2, h * 0.175)); // 左右辺用（全幅 = min(28, h*0.35)）
  const inside = tip.x > x && tip.x < x + w && tip.y > y && tip.y < y + h;
  if (inside) {
    const cx = x + w / 2;
    return [{ x: cx - halfH, y: y + h }, { x: cx + halfH, y: y + h }];
  }
  // tip を箱にクランプすると最も近い辺上の点になる
  const px = Math.min(Math.max(tip.x, x), x + w);
  const py = Math.min(Math.max(tip.y, y), y + h);
  if (px === x || px === x + w) {
    // 左右の辺: 付け根は縦方向に取る
    const by = Math.min(Math.max(py, y + halfV), y + h - halfV);
    return [{ x: px, y: by - halfV }, { x: px, y: by + halfV }];
  }
  const bx = Math.min(Math.max(px, x + halfH), x + w - halfH);
  return [{ x: bx - halfH, y: py }, { x: bx + halfH, y: py }];
}

// 吹き出しの輪郭を shape ごとに返す。box は {x, y, w, h}（x,y は左上）で、
// balloonLayout が決めた箱の矩形が基準（文字レイアウト・当たり判定は shape によらず共通）。
// - round: { kind: 'roundRect', x, y, w, h, r }（角丸）
// - oval:  { kind: 'ellipse', cx, cy, rx, ry }（楕円）
// - moko:  { kind: 'arcs', arcs: [{cx, cy, r, a0, a1}] }（楕円周を弧長ほぼ均等に割り、
//          各区間を半円弧で外側に膨らませる。弧は a0→a0+π で隣とつながり閉じる）
// - giza:  { kind: 'polygon', points }（楕円周上に外側1.18倍・内側0.88倍の点を交互に置く星型）
// public/editor.js に同じ計算がある。
export const BALLOON_ARC_LEN = 22; // 豆図の雲マークの弧（直径22）に合わせた
export const GIZA_SPIKES = 14;
export function balloonOutline(shape, box) {
  const { x, y, w, h } = box;
  const s = BALLOON_SHAPES.includes(shape) ? shape : 'round';
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
  if (s === 'oval') return { kind: 'ellipse', cx, cy, rx, ry };
  if (s === 'giza') {
    const points = [];
    for (let i = 0; i < GIZA_SPIKES * 2; i++) {
      const a = -Math.PI / 2 + (i / (GIZA_SPIKES * 2)) * Math.PI * 2;
      const f = i % 2 === 0 ? 1.18 : 0.88;
      points.push({ x: cx + rx * f * Math.cos(a), y: cy + ry * f * Math.sin(a) });
    }
    return { kind: 'polygon', points };
  }
  if (s === 'moko') {
    // 楕円周を細かくサンプルし、弧長がほぼ等しくなる境界点を取る
    const STEPS = 720;
    const pts = [];
    for (let i = 0; i <= STEPS; i++) {
      const a = -Math.PI / 2 + (i / STEPS) * Math.PI * 2;
      pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
    }
    const cum = [0];
    for (let i = 1; i <= STEPS; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    const total = cum[STEPS];
    const n = Math.max(6, Math.round(total / BALLOON_ARC_LEN));
    const bounds = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const t = (total * k) / n;
      while (j < STEPS && cum[j] < t) j++;
      bounds.push(pts[j]);
    }
    const arcs = [];
    for (let i = 0; i < n; i++) {
      const p0 = bounds[i], p1 = bounds[(i + 1) % n];
      const acx = (p0.x + p1.x) / 2, acy = (p0.y + p1.y) / 2;
      const r = Math.hypot(p1.x - p0.x, p1.y - p0.y) / 2;
      const a0 = Math.atan2(p0.y - acy, p0.x - acx);
      arcs.push({ cx: acx, cy: acy, r, a0, a1: a0 + Math.PI });
    }
    return { kind: 'arcs', arcs };
  }
  // 角丸半径 8 は豆図ノード（process）の角丸半径に合わせた
  return { kind: 'roundRect', x, y, w, h, r: Math.min(NODE_RADIUS, w / 2, h / 2) };
}

// オブジェクトの外接矩形（回転していない状態の {x, y, w, h}。x,y は左上）を返す。
// 回転の中心・選択枠・リサイズハンドルの位置の基準になる。
// public/editor.js に同じ計算がある（editor 側は balloon の文字幅を measureText で実測する）。
export function objBounds(o) {
  if (!o || typeof o !== 'object') return { x: 0, y: 0, w: 0, h: 0 };
  switch (o.type) {
    case 'node': case 'rect': case 'ellipse': case 'table':
      return { x: num(o.x), y: num(o.y), w: num(o.w), h: num(o.h) };
    case 'balloon': {
      // 箱は左端=o.x・下端=o.y で上に伸びる。幅は o.w 指定があればそれに従う
      const lay = balloonLayout(o.text || 'メモ', o.size || 17, undefined, 250, o.w || 0);
      return { x: num(o.x), y: num(o.y) - lay.h, w: lay.w, h: lay.h };
    }
    case 'freehand': {
      if (Array.isArray(o.points) && o.points.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of o.points) {
          x0 = Math.min(x0, num(p.x)); y0 = Math.min(y0, num(p.y));
          x1 = Math.max(x1, num(p.x)); y1 = Math.max(y1, num(p.y));
        }
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      return { x: num(o.x), y: num(o.y), w: 0, h: 0 };
    }
    case 'pin': {
      const r = num(o.size, 30) / 2;
      return { x: num(o.x) - r, y: num(o.y) - r, w: r * 2, h: r * 2 };
    }
    case 'stamp': {
      const s = num(o.size, 30) * 1.6;
      return { x: num(o.x) - s / 2, y: num(o.y) - s / 2, w: s, h: s };
    }
    case 'text': {
      const s = num(o.size, 20);
      return { x: num(o.x), y: num(o.y) - s, w: Math.max(10, String(o.text || '').length * s * 0.6), h: s * 1.3 };
    }
    default: {
      // 線系（line/arrow/leader/range/dimension）・cloud・hatch・edge: 2点の矩形
      const x = Math.min(num(o.x), num(o.x2)), y = Math.min(num(o.y), num(o.y2));
      return { x, y, w: Math.abs(num(o.x2) - num(o.x)), h: Math.abs(num(o.y2) - num(o.y)) };
    }
  }
}

// オブジェクトの回転中心（外接矩形の中心）。public/editor.js に同じ計算がある。
export function objCenter(o) {
  const b = objBounds(o);
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}
