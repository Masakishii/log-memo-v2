import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const editorSrc = fs.readFileSync(path.join(root, 'public', 'editor.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');

test('コンパクトUI: エディタは editor-root / canvas-wrap の縦flex構造で組み立てる', () => {
  assert.ok(editorSrc.includes("root.className = 'editor-root'"), 'editor-rootがある');
  assert.ok(editorSrc.includes("wrap.className = 'canvas-wrap'"), 'canvas-wrapがある');
  assert.ok(editorSrc.includes('wrap.appendChild(toolPanel)'), 'ツールパネルはラッパ内に重ねる');
  assert.ok(editorSrc.includes('wrap.appendChild(styleRow)'), 'スタイルパネルはラッパ内に重ねる');
  assert.ok(editorSrc.includes('wrap.appendChild(this.canvas)'), 'キャンバスはラッパ内');
});

test('コンパクトUI: 100dvhレイアウト（editor-mode）のCSSが定義されている', () => {
  assert.ok(htmlSrc.includes('body.editor-mode'), 'editor-modeのルールがある');
  assert.ok(htmlSrc.includes('100dvh'), '100dvhを使う');
  assert.ok(/body\.editor-mode\{[^}]*overflow:\s*hidden/.test(htmlSrc), 'エディタ表示中はページスクロールなし');
  assert.ok(htmlSrc.includes('.canvas-wrap{'), 'canvas-wrapのルールがある');
  assert.ok(/\.canvas-wrap\{[^}]*flex:\s*1/.test(htmlSrc), 'キャンバス領域が残りを占める');
  assert.ok(/\.canvas-wrap\{[^}]*min-height:\s*0/.test(htmlSrc), 'min-height:0で縮める');
  assert.ok(appSrc.includes("classList.toggle('editor-mode'"), 'タブ切替でeditor-modeを付け外しする');
  assert.ok(appSrc.includes("'mamezu'") && appSrc.includes("'photo'"), '豆図と写真タブが対象');
});

test('コンパクトUI: ツール一覧とスタイルはオーバーレイ（absolute）で開閉してもレイアウトが動かない', () => {
  assert.ok(/\.tool-panel\{[^}]*position:\s*absolute/.test(htmlSrc), 'ツールパネルがabsolute');
  assert.ok(/\.style-panel\{[^}]*position:\s*absolute/.test(htmlSrc), 'スタイルパネルがabsolute');
  assert.ok(/\.tool-panel\{[^}]*overflow-y:\s*auto/.test(htmlSrc), 'ツールパネル内スクロール');
  assert.ok(/\.style-panel\{[^}]*overflow-y:\s*auto/.test(htmlSrc), 'スタイルパネル内スクロール');
  assert.ok(/\.tool-panel \.row\{[^}]*display:\s*grid/.test(htmlSrc), 'ツールボタンはグリッド配置');
  assert.ok(editorSrc.includes('bindOutsideClose'), '外側タップで閉じる処理がある');
  assert.ok(/document\.addEventListener\('pointerdown'/.test(editorSrc), 'documentのpointerdownで検知する');
});

test('コンパクトUI: よく使うツールのチップがツールバーに常時表示される', () => {
  assert.ok(editorSrc.includes("RECENT_TOOLS_KEY = 'lmv2_recent_tools'"), 'localStorageのキー');
  assert.ok(editorSrc.includes('localStorage.getItem(RECENT_TOOLS_KEY)'), '履歴を読み込む');
  assert.ok(editorSrc.includes('localStorage.setItem(RECENT_TOOLS_KEY'), '履歴を保存する');
  assert.ok(editorSrc.includes("DEFAULT_RECENT_TOOLS = ['select', 'freehand', 'text', 'balloon']"), '初期セット');
  assert.ok(editorSrc.includes('renderFavChips'), 'チップ描画がある');
  assert.ok(editorSrc.includes('fav-chip'), 'チップのクラスがある');
  assert.ok(editorSrc.includes('fav-tools'), 'チップ置き場のクラスがある');
  assert.ok(editorSrc.includes('pushRecentTool'), 'ツール使用で履歴が更新される');
  assert.ok(/\.slice\(0, 4\)/.test(editorSrc), '最大4つに絞る');
  assert.ok(/\.fav-chip\{/.test(htmlSrc), 'チップのCSSがある');
});
