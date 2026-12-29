import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeObject, parseDrawing, serializeDrawing } from '../lib/drawing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const editorSrc = fs.readFileSync(path.join(root, 'public', 'editor.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');

test('複数選択: 選択集合 selSet と代表 selected の二層で管理する', () => {
  assert.ok(editorSrc.includes('this.selSet = new Set()'), 'selSetを持つ');
  assert.ok(editorSrc.includes('selectedObjects()'), '選択中一覧の取得がある');
  assert.ok(editorSrc.includes('this.objects.filter((o) => this.selSet.has(o.id))'), 'selSetで絞り込む');
  assert.ok(editorSrc.includes('setPrimary(o)'), '代表だけ差し替える口がある');
  assert.ok(editorSrc.includes("set(o) { this._selected = o || null; this.selSet = new Set(o ? [o.id] : []); }"), '単一代入は単一選択として追随する');
});

test('複数選択: Shift+タップ/クリックで選択集合へ追加・解除できる', () => {
  assert.ok(editorSrc.includes('if (ev.shiftKey)'), 'Shift分岐がある');
  assert.ok(editorSrc.includes('this.selSet.add(o.id)'), '集合へ追加する');
  assert.ok(editorSrc.includes('this.selSet.delete(o.id)'), '集合から解除する');
});

test('複数選択: 空き地からのドラッグで範囲選択（ラバーバンド）する', () => {
  assert.ok(editorSrc.includes('drag = { band: true, x0: p.x, y0: p.y }'), 'バンドドラッグを開始する');
  assert.ok(editorSrc.includes('function rectsOverlap(a, b)'), '矩形の重なり判定がある');
  assert.ok(editorSrc.includes("o.type !== 'edge' && rectsOverlap(objBounds(o), r)"), '外接矩形が重なったものを選ぶ（edge除く）');
  assert.ok(editorSrc.includes('this.band = r'), 'バンド矩形を保持する');
  assert.ok(editorSrc.includes('ラバーバンド'), 'バンドを描く処理がある');
  assert.ok(editorSrc.includes('this.band = null; // 範囲選択の確定'), '離したらバンド表示だけ消える');
});

test('複数選択: 選択中の複数をドラッグで一緒に移動する', () => {
  assert.ok(editorSrc.includes('drag = { group: true, lastX: p.x, lastY: p.y }'), 'グループ移動ドラッグ');
  assert.ok(editorSrc.includes('for (const o of this.selectedObjects()) this.moveObjBy(o, dx, dy)'), '選択中全員を動かす');
  assert.ok(editorSrc.includes('moveObjBy(o, dx, dy)'), '移動ヘルパーがある');
  assert.ok(editorSrc.includes("o.type === 'edge') return;"), 'edgeは動かさない');
});

test('複数選択: 削除ボタンとDeleteキーで選択中を全部削除する', () => {
  assert.ok(editorSrc.includes('deleteSelected()'), '一括削除の処理がある');
  assert.ok(editorSrc.includes('this.objects = this.objects.filter((o) => !ids.has(o.id))'), '選択中全部を消す');
  assert.ok(editorSrc.includes("ev.key !== 'Delete' && ev.key !== 'Backspace'"), 'Delete/Backspaceキーで削除する');
  assert.ok(editorSrc.includes("styleRow.querySelector('.st-del').onclick = () => this.deleteSelected();"), 'スタイルパネルの削除も共通処理');
});

test('複数選択: スタイル変更は選択中全員に適用される', () => {
  assert.ok(/applyStyle\(\) \{\s*\/\/ スタイル変更は複数選択時も選択中全員に適用する\s*const targets = this\.selectedObjects\(\);/.test(editorSrc), 'applyStyleが選択中全員を対象にする');
  assert.ok(editorSrc.includes('for (const o of targets)'), '全員へ代入する');
});

test('複数選択: 選択枠は選択中全員に出て、ハンドルは単一選択だけ', () => {
  assert.ok(editorSrc.includes('const selObjs = this.selectedObjects();'), '描画で選択中一覧を取る');
  assert.ok(editorSrc.includes('for (const o of selObjs)'), '全員に選択枠を描く');
  assert.ok(editorSrc.includes('if (this.selected && selObjs.length === 1)'), 'ハンドルは単一選択だけ');
});

test('ツールバー固定: 直線/四角/矢印/ハッチ/雲マークと削除ボタンが常時表示される', () => {
  assert.ok(editorSrc.includes("const FIXED_BAR_TOOLS = ['line', 'shape-rect', 'arrow', 'hatch', 'cloud'];"), '固定5ツールの定義');
  assert.ok(editorSrc.includes("fixedToolsEl.className = 'fav-tools fixed-tools'"), '固定ボタンの置き場');
  assert.ok(editorSrc.includes('bar.appendChild(fixedToolsEl)'), 'ツールバーに入っている');
  assert.ok(editorSrc.includes("barDelBtn.className = 'toolbtn bar-del'"), '削除ボタンがある');
  assert.ok(editorSrc.includes("barDelBtn.textContent = '🗑 削除'"), '削除ボタンの表示');
  assert.ok(editorSrc.includes('barDelBtn.onclick = () => this.deleteSelected();'), '削除ボタンは一括削除を呼ぶ');
  assert.ok(editorSrc.includes('this.barDelBtn.disabled = selObjs.length === 0'), '選択が無ければ無効表示に追随する');
  assert.ok(/\.toolbtn:disabled\{[^}]*opacity/.test(htmlSrc), '無効表示のCSSがある');
});

test('直線ツール: 作成した直線は両端とも端点記号なしが既定', () => {
  assert.ok(editorSrc.includes("if (drawing.type === 'line') { drawing.startStyle = 'none'; drawing.endStyle = 'none'; }"), '直線の作成分岐で端点をなしにする');
  // 矢印ツール側は従来どおり（style の endStyle 既定は arrow のまま）
  assert.ok(editorSrc.includes("endStyle: 'arrow'"), 'スタイルの既定の終点は矢印のまま');
});

test('直線: 端点なし（none/none）は保存・復元で保たれ、矢印は従来どおり', () => {
  const line = normalizeObject({ type: 'line', x: 0, y: 0, x2: 100, y2: 0, startStyle: 'none', endStyle: 'none' });
  assert.equal(line.startStyle, 'none');
  assert.equal(line.endStyle, 'none');
  const arrow = normalizeObject({ type: 'arrow', x: 0, y: 0, x2: 100, y2: 0 });
  assert.equal(arrow.endStyle, 'arrow', '矢印は終点が矢印のまま');
  const d = { kind: 'mamezu', width: 900, height: 640, objects: [line, arrow] };
  const back = parseDrawing(serializeDrawing(d));
  assert.equal(back.objects[0].endStyle, 'none', '往復しても直線は矢印にならない');
  assert.equal(back.objects[1].endStyle, 'arrow');
});
