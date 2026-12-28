// 表 → CSV（UTF-8 BOM付き、CRLF、Excelで文字化けしない形）
export function csvEscape(value) {
  const s = String(value ?? '');
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function tableToCsv(table) {
  if (!table || !Array.isArray(table.cells)) return '';
  const lines = table.cells.map((row) => (Array.isArray(row) ? row : []).map(csvEscape).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ファイル名に使えない文字を除く
export function sanitizeFilename(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 60);
}

export function tableCsvFilename(memo, table, index = 1) {
  const d = new Date(memo.createdAt || Date.now());
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const base = sanitizeFilename(memo.title) || `memo${memo.id ?? ''}`;
  const tname = sanitizeFilename(table?.name) || `表${index}`;
  return `${ymd}_${base}_${tname}.csv`;
}

export const TABLE_TEMPLATES = {
  inspection: {
    name: '点検チェック',
    cells: [
      ['項目', '確認', '担当', '備考'],
      ['', '□', '', ''],
      ['', '□', '', ''],
      ['', '□', '', ''],
    ],
  },
  quantity: {
    name: '数量表',
    cells: [
      ['品名', '規格', '数量', '単位', '備考'],
      ['', '', '', '', ''],
      ['', '', '', '', ''],
      ['', '', '', '', ''],
    ],
  },
  ky: {
    name: 'KY記録',
    cells: [
      ['作業', '危険予知', '対策', '最重点安全目標'],
      ['', '', '', ''],
      ['', '', '', ''],
    ],
  },
};

// ---- キャンバス内表オブジェクトの編集操作（セル・行・列・列幅） ----
// table: { cells: string[][], colWidths?: number[], w?: number }
export function tableCols(table) {
  if (!table || !Array.isArray(table.cells) || table.cells.length === 0) return 0;
  return Math.max(...table.cells.map((r) => (Array.isArray(r) ? r.length : 0)));
}

export function tableSetCell(table, r, c, value) {
  if (!table || !Array.isArray(table.cells) || !table.cells[r]) return table;
  if (c < 0 || c >= table.cells[r].length) return table;
  table.cells[r][c] = String(value ?? '');
  return table;
}

export function tableAddRow(table, at = null) {
  const cols = tableCols(table);
  if (!cols) return table;
  const idx = at === null ? table.cells.length : Math.max(0, Math.min(table.cells.length, at));
  table.cells.splice(idx, 0, Array(cols).fill(''));
  return table;
}

export function tableDeleteRow(table, at) {
  if (!table || !Array.isArray(table.cells) || table.cells.length <= 1) return table;
  if (at < 0 || at >= table.cells.length) return table;
  table.cells.splice(at, 1);
  return table;
}

export function tableAddCol(table, at = null, width = 80) {
  const cols = tableCols(table);
  if (!cols) return table;
  const idx = at === null ? cols : Math.max(0, Math.min(cols, at));
  for (const row of table.cells) row.splice(idx, 0, '');
  if (Array.isArray(table.colWidths)) {
    table.colWidths.splice(idx, 0, width);
    if (Number.isFinite(Number(table.w))) table.w = table.colWidths.reduce((a, b) => a + b, 0);
  }
  return table;
}

export function tableDeleteCol(table, at) {
  const cols = tableCols(table);
  if (!table || cols <= 1 || at < 0 || at >= cols) return table;
  for (const row of table.cells) row.splice(at, 1);
  if (Array.isArray(table.colWidths)) {
    table.colWidths.splice(at, 1);
    if (Number.isFinite(Number(table.w))) table.w = table.colWidths.reduce((a, b) => a + b, 0);
  }
  return table;
}

// 列幅の変更（隣の列と合計を保つ。ドラッグ調整用）
export function tableResizeCol(table, index, delta) {
  if (!table || !Array.isArray(table.colWidths)) return table;
  if (index < 0 || index >= table.colWidths.length - 1) return table;
  const MIN = 24;
  const a = table.colWidths[index], b = table.colWidths[index + 1];
  const d = Math.max(MIN - a, Math.min(b - MIN, delta));
  table.colWidths[index] = a + d;
  table.colWidths[index + 1] = b - d;
  return table;
}

export function makeTable(rows, cols, templateKey = null) {
  if (templateKey && TABLE_TEMPLATES[templateKey]) {
    const t = TABLE_TEMPLATES[templateKey];
    return { name: t.name, cells: t.cells.map((r) => [...r]) };
  }
  const r = Math.max(1, Math.min(50, Number(rows) || 3));
  const c = Math.max(1, Math.min(20, Number(cols) || 3));
  return { name: '表', cells: Array.from({ length: r }, () => Array.from({ length: c }, () => '')) };
}
