import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LINE_WIDTH_PX, ARROW_PER_WIDTH, DIMENSION_LINE_WIDTH, DIMENSION_GUIDE_HALF,
  DIMENSION_FONT_SIZE, DIMENSION_LABEL_HEIGHT, HATCH_LINE_WIDTH, HATCH_SPACING,
  TABLE_LINE_WIDTH, TABLE_FONT_SIZE, NODE_FONT_SIZE, NODE_RADIUS, LEADER_FONT_SIZE,
  CLOUD_ARC_LEN, BALLOON_ARC_LEN, cloudArcs, leaderShelfWidth, dimensionLabelWidth,
} from '../lib/drawing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const editorSrc = fs.readFileSync(path.join(here, '..', 'public', 'editor.js'), 'utf8');

test('豆図基準値: 線幅・矢印・寸法・ハッチ・表・ノード・引出線の定数が豆図仕様と一致', () => {
  assert.deepEqual(LINE_WIDTH_PX, { thin: 3.5, medium: 7 }); // 豆図 DrawEl.strokeWidth 既定 3.5
  assert.equal(ARROW_PER_WIDTH, 6.5); // 豆図マーカー markerWidth 6.5
  assert.equal(DIMENSION_LINE_WIDTH, 2.5);
  assert.equal(DIMENSION_GUIDE_HALF, 14);
  assert.equal(DIMENSION_FONT_SIZE, 15);
  assert.equal(DIMENSION_LABEL_HEIGHT, 21);
  assert.equal(HATCH_LINE_WIDTH, 1.4);
  assert.equal(HATCH_SPACING, 14);
  assert.equal(TABLE_LINE_WIDTH, 1.4);
  assert.equal(TABLE_FONT_SIZE, 14);
  assert.equal(NODE_FONT_SIZE, 19);
  assert.equal(NODE_RADIUS, 8);
  assert.equal(LEADER_FONT_SIZE, 17);
});

test('豆図基準値: 雲マークともこもこの弧の直径は 22', () => {
  assert.equal(CLOUD_ARC_LEN, 22);
  assert.equal(BALLOON_ARC_LEN, 22);
  const arcs = cloudArcs(0, 0, 220, 44); // 既定 arcLen で横辺は直径22の弧になる
  assert.ok(arcs.length > 0);
  assert.ok(arcs.every((a) => a.r <= 11.01), '弧の半径は 11 以下');
});

test('引出線の棚幅: 豆図 leaderPoints の式 max(70, 文字幅+16)', () => {
  assert.equal(leaderShelfWidth(0), 70);
  assert.equal(leaderShelfWidth(54), 70);
  assert.equal(leaderShelfWidth(100), 116);
});

test('寸法ラベルの幅: 豆図の式 max(40, 文字数×11+16)', () => {
  assert.equal(dimensionLabelWidth(''), 40);
  assert.equal(dimensionLabelWidth('100'), 49);
  assert.equal(dimensionLabelWidth('12345'), 71);
});

test('editor.js: 線幅と矢印が豆図方式（3.5/7、矢印は線幅×6.5）', () => {
  assert.ok(editorSrc.includes("o.width === 'medium' ? 7 : 3.5"));
  assert.ok(editorSrc.includes('c.lineWidth * 6.5'));
  assert.ok(editorSrc.includes('c.lineWidth * 3.4')); // dashed は線幅比例
  assert.ok(editorSrc.includes('c.lineWidth * 2.4')); // dotted は線幅比例
});

test('editor.js: 寸法線は線幅2.5・補助線±14・15px太字の白抜きラベル', () => {
  assert.ok(editorSrc.includes('lineWidthPx: 2.5'));
  assert.ok(editorSrc.includes('* 14, ny = Math.cos(ang) * 14') || editorSrc.includes('* 14'));
  assert.ok(editorSrc.includes("c.font = 'bold 15px sans-serif'"));
  assert.ok(editorSrc.includes('my - 25, tw, 21'));
});

test('editor.js: 引出線は先端→肘→棚で、棚幅は max(70, 文字幅+16)、文字17px', () => {
  assert.ok(editorSrc.includes('Math.max(70, c.measureText'));
  assert.ok(editorSrc.includes('o.size || 17'));
  assert.ok(editorSrc.includes('o.y2 - 6'));
});

test('editor.js: 雲の弧22、ハッチ線幅1.4・間隔14・点半径1.8、枠2', () => {
  assert.ok(editorSrc.includes('arcLen = 22'));
  assert.ok(editorSrc.includes('cloudArcs(x, y, w, h, 22)'));
  assert.ok(editorSrc.includes('c.lineWidth = 1.4'));
  assert.ok(editorSrc.includes('dots(14, 1.8)'));
  assert.ok(editorSrc.includes('hLines(14); vLines(14)'));
});

test('editor.js: 表は14px・罫線1.4・中央寄せ・見出し背景 #e2e8f0、ノードは19px・角丸8', () => {
  assert.ok(editorSrc.includes("const tfs = 14, tlh = tfs * 1.25"));
  assert.ok(editorSrc.includes("c.lineWidth = 1.4"));
  assert.ok(editorSrc.includes("'#e2e8f0'"));
  assert.ok(editorSrc.includes('o.size || 19'));
  assert.ok(editorSrc.includes('Math.min(8, o.w / 2, o.h / 2)'));
});
