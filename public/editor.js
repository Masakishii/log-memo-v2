// 描画エディタ（写真編集・豆図簡易版 共通）Canvas方式。オブジェクトはJSONで保持し再編集可能。
(function () {
  const TOOLS = [
    ['select', '選択/移動'], ['pin', 'ピン'], ['arrow', '矢印'], ['balloon', '吹き出し'],
    ['leader', '引き出し線'], ['cloud', '雲マーク'], ['hatch', 'ハッチ'], ['range', '範囲線'],
    ['dimension', '寸法線'], ['text', 'テキスト'], ['stamp', 'スタンプ'], ['freehand', '手書き'],
    ['node-rect', 'ノード四角'], ['node-circle', 'ノード丸'], ['node-diamond', 'ノードひし形'],
    ['connect', '接続'], ['table', '表'],
  ];
  const STAMPS = ['OK', 'NG', '⚠', '🚧', '🔴', '✅', '❌', '🦺'];
  const HATCHES = [['diag-up', '斜線/'], ['diag-down', '斜線\\'], ['cross', 'クロス'], ['horizontal', '横線'], ['dots', 'ドット']];
  const ARROWS = [['none', 'なし'], ['arrow', '矢印'], ['thin', '細矢印'], ['bold', '太矢印'], ['dot', '丸点'], ['slash', '斜線']];
  let seq = 0;
  const nid = () => 'o' + (++seq) + Date.now().toString(36);

  class Editor {
    constructor(container, opts = {}) {
      this.kind = opts.kind || 'mamezu';
      this.w = opts.width || 900; this.h = opts.height || 640;
      this.objects = [];
      this.bgImage = null;
      this.tool = 'select';
      this.selected = null;
      this.pendingNode = null;
      this.style = { color: '#e60012', width: 'thin', lineStyle: 'solid', startStyle: 'none', endStyle: 'arrow', pattern: 'diag-up', stamp: 'OK' };
      this.buildDom(container);
      this.bind();
      this.draw();
    }
    buildDom(container) {
      container.innerHTML = '';
      const tools = document.createElement('div'); tools.className = 'row';
      for (const [id, label] of TOOLS) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'toolbtn'; b.textContent = label;
        b.dataset.tool = id; if (id === 'select') b.classList.add('on');
        b.onclick = () => { this.tool = id; tools.querySelectorAll('.toolbtn').forEach((x) => x.classList.toggle('on', x === b)); };
        tools.appendChild(b);
      }
      container.appendChild(tools);
      const styleRow = document.createElement('div'); styleRow.className = 'row'; styleRow.style.margin = '8px 0';
      styleRow.innerHTML = `
        <label>色 <input type="color" class="st-color" value="#e60012"></label>
        <label>太さ <select class="st-width"><option value="thin">細</option><option value="medium">中</option></select></label>
        <label>線種 <select class="st-line"><option value="solid">実線</option><option value="dashed">点線</option></select></label>
        <label>始点 <select class="st-start">${ARROWS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <label>終点 <select class="st-end">${ARROWS.map(([v, l]) => `<option value="${v}"${v === 'arrow' ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>ハッチ <select class="st-pattern">${HATCHES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <label>スタンプ <select class="st-stamp">${STAMPS.map((s) => `<option>${s}</option>`).join('')}</select></label>
        <label>文字 <input type="text" class="st-text" placeholder="テキスト/ラベル" style="width:160px"></label>
        <button type="button" class="toolbtn st-del">選択を削除</button>`;
      container.appendChild(styleRow);
      this.el = {};
      for (const k of ['color', 'width', 'line', 'start', 'end', 'pattern', 'stamp', 'text']) {
        this.el[k] = styleRow.querySelector('.st-' + k);
      }
      this.el.color.oninput = () => { this.style.color = this.el.color.value; this.applyStyle(); };
      this.el.width.onchange = () => { this.style.width = this.el.width.value; this.applyStyle(); };
      this.el.line.onchange = () => { this.style.lineStyle = this.el.line.value; this.applyStyle(); };
      this.el.start.onchange = () => { this.style.startStyle = this.el.start.value; this.applyStyle(); };
      this.el.end.onchange = () => { this.style.endStyle = this.el.end.value; this.applyStyle(); };
      this.el.pattern.onchange = () => { this.style.pattern = this.el.pattern.value; this.applyStyle(); };
      this.el.stamp.onchange = () => { this.style.stamp = this.el.stamp.value; };
      styleRow.querySelector('.st-del').onclick = () => {
        if (this.selected) { this.objects = this.objects.filter((o) => o.id !== this.selected.id); this.selected = null; this.draw(); }
      };
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'editor'; this.canvas.width = this.w; this.canvas.height = this.h;
      container.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
    }
    applyStyle() {
      if (!this.selected) return;
      Object.assign(this.selected, {
        color: this.style.color, width: this.style.width, lineStyle: this.style.lineStyle,
        startStyle: this.style.startStyle, endStyle: this.style.endStyle, pattern: this.style.pattern,
      });
      this.draw();
    }
    setBgImage(img) { this.bgImage = img; this.draw(); }
    loadDrawing(d) {
      this.objects = (d && d.objects) ? JSON.parse(JSON.stringify(d.objects)) : [];
      this.selected = null; this.draw();
    }
    getDrawing() {
      return { kind: this.kind, width: this.w, height: this.h, bgPhoto: this.kind === 'photo' ? 'photo' : null, objects: this.objects };
    }
    pos(ev) {
      const r = this.canvas.getBoundingClientRect();
      return { x: (ev.clientX - r.left) * (this.w / r.width), y: (ev.clientY - r.top) * (this.h / r.height) };
    }
    baseObj(type, p) {
      return { id: nid(), type, x: p.x, y: p.y, x2: p.x, y2: p.y, color: this.style.color, width: this.style.width,
        lineStyle: this.style.lineStyle, startStyle: this.style.startStyle, endStyle: this.style.endStyle,
        pattern: this.style.pattern, text: this.el.text.value || '', rotation: 0 };
    }
    hit(p) {
      for (let i = this.objects.length - 1; i >= 0; i--) {
        const o = this.objects[i];
        const cx = o.type === 'node' || o.type === 'table' ? o.x + (o.w || 0) / 2 : (o.x + o.x2) / 2;
        const cy = o.type === 'node' || o.type === 'table' ? o.y + (o.h || 0) / 2 : (o.y + o.y2) / 2;
        const rad = o.type === 'node' || o.type === 'table' ? Math.max(o.w || 0, o.h || 0) / 2 + 8 : 44;
        if (Math.hypot(p.x - cx, p.y - cy) <= rad) return o;
      }
      return null;
    }
    bind() {
      let drag = null; let drawing = null;
      this.canvas.addEventListener('pointerdown', (ev) => {
        const p = this.pos(ev);
        if (this.tool === 'select') {
          const o = this.hit(p); this.selected = o;
          if (o) drag = { o, dx: p.x - o.x, dy: p.y - o.y, dx2: p.x - o.x2, dy2: p.y - o.y2 };
          this.draw(); return;
        }
        if (this.tool === 'connect') {
          const o = this.hit(p);
          if (o && o.type === 'node') {
            if (!this.pendingNode) { this.pendingNode = o; this.selected = o; }
            else if (this.pendingNode.id !== o.id) {
              if (!this.objects.some((e) => e.type === 'edge' && e.from === this.pendingNode.id && e.to === o.id)) {
                this.objects.push({ id: nid(), type: 'edge', from: this.pendingNode.id, to: o.id, label: this.el.text.value || '', color: '#111111', width: 'thin', lineStyle: this.style.lineStyle, x: 0, y: 0, x2: 0, y2: 0, text: '' });
              }
              this.pendingNode = null;
            }
          }
          this.draw(); return;
        }
        if (this.tool.startsWith('node-')) {
          const kind = this.tool.slice(5);
          const o = this.baseObj('node', p); o.kind = kind; o.w = 130; o.h = 60; o.text = this.el.text.value || '';
          this.objects.push(o); this.selected = o; this.draw(); return;
        }
        if (this.tool === 'pin') { const o = this.baseObj('pin', p); o.number = this.objects.filter((x) => x.type === 'pin').length + 1; this.objects.push(o); this.selected = o; this.draw(); return; }
        if (this.tool === 'stamp') { const o = this.baseObj('stamp', p); o.stamp = this.style.stamp; o.size = 30; this.objects.push(o); this.selected = o; this.draw(); return; }
        if (this.tool === 'text') { const o = this.baseObj('text', p); o.size = 20; this.objects.push(o); this.selected = o; this.draw(); return; }
        if (this.tool === 'table') {
          const o = this.baseObj('table', p); o.w = 340; o.h = 150; o.name = '表';
          o.cells = [['項目', '内容'], ['', ''], ['', '']];
          this.objects.push(o); this.selected = o; this.draw(); return;
        }
        // 2点系・自由線
        drawing = this.baseObj(this.tool === 'freehand' ? 'freehand' : this.tool, p);
        if (drawing.type === 'freehand') drawing.points = [p];
        this.objects.push(drawing); this.selected = drawing;
      });
      this.canvas.addEventListener('pointermove', (ev) => {
        const p = this.pos(ev);
        if (drag) {
          drag.o.x = p.x - drag.dx; drag.o.y = p.y - drag.dy;
          drag.o.x2 = p.x - drag.dx2; drag.o.y2 = p.y - drag.dy2;
          if (drag.o.points) { /* 自由線は移動対象外 */ }
          this.draw(); return;
        }
        if (drawing) {
          if (drawing.type === 'freehand') drawing.points.push(p);
          else { drawing.x2 = p.x; drawing.y2 = p.y; }
          this.draw();
        }
      });
      const up = () => { drag = null; drawing = null; };
      this.canvas.addEventListener('pointerup', up);
      this.canvas.addEventListener('pointerleave', up);
    }
    // ---- 描画 ----
    draw() {
      const c = this.ctx; const W = this.w, H = this.h;
      c.clearRect(0, 0, W, H);
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
      if (this.bgImage) c.drawImage(this.bgImage, 0, 0, W, H);
      for (const o of this.objects) this.drawObj(c, o);
      if (this.selected) {
        const o = this.selected;
        c.save(); c.strokeStyle = '#1a73e8'; c.setLineDash([6, 4]); c.lineWidth = 2;
        const x = Math.min(o.x, o.x2) - 8, y = Math.min(o.y, o.y2) - 8;
        const w = Math.max(Math.abs(o.x2 - o.x), o.w || 0) + 16, h = Math.max(Math.abs(o.y2 - o.y), o.h || 0) + 16;
        c.strokeRect(x, y, w, h); c.restore();
      }
    }
    strokeSetup(c, o) {
      c.strokeStyle = o.color; c.fillStyle = o.color;
      c.lineWidth = o.width === 'medium' ? 5 : 2.5;
      c.setLineDash(o.lineStyle === 'dashed' ? [10, 7] : []);
    }
    endMark(c, x, y, ang, style, o) {
      if (!style || style === 'none') return;
      c.save(); this.strokeSetup(c, o);
      if (style === 'dot') { c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill(); }
      else if (style === 'slash') { c.beginPath(); c.moveTo(x - 8 * Math.cos(ang + 0.6), y - 8 * Math.sin(ang + 0.6)); c.lineTo(x + 8 * Math.cos(ang + 0.6), y + 8 * Math.sin(ang + 0.6)); c.stroke(); }
      else {
        const len = style === 'bold' ? 22 : 15; const wid = style === 'bold' ? 0.55 : 0.42;
        c.beginPath(); c.moveTo(x, y);
        c.lineTo(x - len * Math.cos(ang - wid), y - len * Math.sin(ang - wid));
        c.lineTo(x - len * Math.cos(ang + wid), y - len * Math.sin(ang + wid));
        c.closePath(); if (style === 'bold') c.fill(); else c.stroke();
      }
      c.restore();
    }
    lineWithEnds(c, o) {
      this.strokeSetup(c, o);
      c.beginPath(); c.moveTo(o.x, o.y); c.lineTo(o.x2, o.y2); c.stroke();
      const ang = Math.atan2(o.y2 - o.y, o.x2 - o.x);
      this.endMark(c, o.x2, o.y2, ang, o.endStyle, o);
      this.endMark(c, o.x, o.y, ang + Math.PI, o.startStyle, o);
      c.setLineDash([]);
    }
    drawText(c, text, x, y, size, color) {
      if (!text) return;
      c.save(); c.font = `${size || 18}px sans-serif`;
      const w = c.measureText(text).width;
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(x - 3, y - (size || 18), w + 6, (size || 18) + 8);
      c.fillStyle = color || '#111'; c.fillText(text, x, y); c.restore();
    }
    drawObj(c, o) {
      c.save();
      switch (o.type) {
        case 'pin': {
          c.fillStyle = o.color; c.beginPath(); c.arc(o.x, o.y, 15, 0, Math.PI * 2); c.fill();
          c.fillStyle = '#fff'; c.font = 'bold 16px sans-serif'; c.textAlign = 'center'; c.fillText(String(o.number || 1), o.x, o.y + 5); c.textAlign = 'left';
          break;
        }
        case 'arrow': this.lineWithEnds(c, o); break;
        case 'leader': {
          this.lineWithEnds(c, o);
          this.drawText(c, o.text, Math.max(o.x, o.x2) + 8, Math.min(o.y, o.y2), 18, '#111');
          break;
        }
        case 'range': case 'dimension': {
          this.lineWithEnds(c, { ...o, startStyle: o.startStyle === 'none' ? 'slash' : o.startStyle, endStyle: o.endStyle === 'none' ? 'slash' : o.endStyle });
          this.drawText(c, o.text, (o.x + o.x2) / 2, Math.min(o.y, o.y2) - 8, 18, '#111');
          break;
        }
        case 'balloon': {
          this.strokeSetup(c, o); c.fillStyle = '#fff';
          const w = Math.max(90, (o.text || '').length * 19 + 20), h = 40;
          c.beginPath(); c.roundRect(o.x, o.y - h, w, h, 10); c.fill(); c.stroke();
          c.fillStyle = '#111'; c.font = '17px sans-serif'; c.fillText(o.text || 'メモ', o.x + 9, o.y - 14);
          break;
        }
        case 'cloud': {
          this.strokeSetup(c, o);
          const x = Math.min(o.x, o.x2), y = Math.min(o.y, o.y2), w = Math.abs(o.x2 - o.x), h = Math.abs(o.y2 - o.y);
          c.beginPath();
          const r = 16;
          for (let t = 0; t <= w; t += r) { c.arc(x + t + r / 2, y, r / 2 + 4, Math.PI, 0); }
          for (let t = 0; t <= h; t += r) { c.arc(x + w, y + t + r / 2, r / 2 + 4, -Math.PI / 2, Math.PI / 2); }
          for (let t = w; t >= 0; t -= r) { c.arc(x + t - r / 2, y + h, r / 2 + 4, 0, Math.PI); }
          for (let t = h; t >= 0; t -= r) { c.arc(x, y + t - r / 2, r / 2 + 4, Math.PI / 2, Math.PI * 1.5); }
          c.stroke();
          this.drawText(c, o.text, x + 6, y + h + 24, 17, '#111');
          break;
        }
        case 'hatch': {
          const x = Math.min(o.x, o.x2), y = Math.min(o.y, o.y2), w = Math.abs(o.x2 - o.x), h = Math.abs(o.y2 - o.y);
          c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
          c.strokeStyle = o.color; c.lineWidth = 2; c.setLineDash([]);
          const step = 14;
          if (o.pattern === 'diag-up' || o.pattern === 'cross') { for (let t = -h; t < w; t += step) { c.beginPath(); c.moveTo(x + t, y + h); c.lineTo(x + t + h, y); c.stroke(); } }
          if (o.pattern === 'diag-down' || o.pattern === 'cross') { for (let t = 0; t < w + h; t += step) { c.beginPath(); c.moveTo(x + t, y); c.lineTo(x + t - h, y + h); c.stroke(); } }
          if (o.pattern === 'horizontal') { for (let t = 0; t < h; t += step) { c.beginPath(); c.moveTo(x, y + t); c.lineTo(x + w, y + t); c.stroke(); } }
          if (o.pattern === 'dots') { c.fillStyle = o.color; for (let yy = y + 6; yy < y + h; yy += step) for (let xx = x + 6; xx < x + w; xx += step) { c.beginPath(); c.arc(xx, yy, 2.5, 0, Math.PI * 2); c.fill(); } }
          c.restore();
          this.strokeSetup(c, o); c.strokeRect(x, y, w, h);
          break;
        }
        case 'text': c.font = `${o.size || 20}px sans-serif`; c.fillStyle = o.color; c.fillText(o.text || 'テキスト', o.x, o.y); break;
        case 'stamp': c.font = `${o.size || 30}px sans-serif`; c.fillText(o.stamp || 'OK', o.x, o.y); break;
        case 'node': {
          this.strokeSetup(c, o); c.fillStyle = '#fff';
          c.beginPath();
          if (o.kind === 'circle') c.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2);
          else if (o.kind === 'diamond') { c.moveTo(o.x + o.w / 2, o.y); c.lineTo(o.x + o.w, o.y + o.h / 2); c.lineTo(o.x + o.w / 2, o.y + o.h); c.lineTo(o.x, o.y + o.h / 2); c.closePath(); }
          else c.rect(o.x, o.y, o.w, o.h);
          c.fill(); c.stroke();
          c.fillStyle = '#111'; c.font = '16px sans-serif'; c.textAlign = 'center';
          c.fillText(o.text || '', o.x + o.w / 2, o.y + o.h / 2 + 5); c.textAlign = 'left';
          break;
        }
        case 'edge': {
          const a = this.objects.find((n) => n.id === o.from); const b = this.objects.find((n) => n.id === o.to);
          if (a && b) {
            const line = { ...o, x: a.x + (a.w || 0) / 2, y: a.y + (a.h || 0) / 2, x2: b.x + (b.w || 0) / 2, y2: b.y + (b.h || 0) / 2, endStyle: 'arrow' };
            this.lineWithEnds(c, line);
            if (o.label) this.drawText(c, o.label, (line.x + line.x2) / 2, (line.y + line.y2) / 2 - 6, 15, '#111');
          }
          break;
        }
        case 'table': {
          const rows = o.cells || [['']]; const cols = Math.max(...rows.map((r) => r.length));
          const cw = o.w / cols, ch = o.h / rows.length;
          c.fillStyle = '#fff'; c.fillRect(o.x, o.y, o.w, o.h);
          c.strokeStyle = '#333'; c.lineWidth = 1.5; c.setLineDash([]);
          rows.forEach((row, ri) => row.forEach((cell, ci) => {
            c.strokeRect(o.x + ci * cw, o.y + ri * ch, cw, ch);
            c.fillStyle = '#111'; c.font = '13px sans-serif';
            c.fillText(String(cell).slice(0, 12), o.x + ci * cw + 4, o.y + ri * ch + ch / 2 + 4);
          }));
          break;
        }
        case 'freehand': {
          if (o.points && o.points.length > 1) {
            this.strokeSetup(c, o); c.beginPath(); c.moveTo(o.points[0].x, o.points[0].y);
            for (const p of o.points) c.lineTo(p.x, p.y); c.stroke();
          }
          break;
        }
      }
      c.restore();
    }
    toPngDataUrl() { this.draw(); return this.canvas.toDataURL('image/png'); }
  }
  window.MemoEditor = Editor;
})();
