// 描画JSON（写真編集・豆図簡易版 共通）の検証と保存・復元
export const OBJECT_TYPES = [
  'pin', 'arrow', 'balloon', 'leader', 'cloud', 'hatch', 'range', 'dimension',
  'text', 'stamp', 'node', 'edge', 'table', 'freehand',
];
export const NODE_KINDS = ['rect', 'circle', 'diamond'];
export const ARROW_STYLES = ['none', 'arrow', 'thin', 'bold', 'dot', 'slash'];
export const HATCH_PATTERNS = ['diag-up', 'diag-down', 'cross', 'horizontal', 'dots'];
export const LINE_STYLES = ['solid', 'dashed'];

const num = (v, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);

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
  if (o.type === 'pin') { base.number = Math.max(1, Math.floor(num(o.number, 1))); }
  if (o.type === 'arrow' || o.type === 'leader' || o.type === 'range' || o.type === 'dimension') {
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
  if (o.type === 'table') {
    base.w = Math.max(60, num(o.w, 320)); base.h = Math.max(40, num(o.h, 140));
    base.cells = Array.isArray(o.cells)
      ? o.cells.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []))
      : [['']];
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
