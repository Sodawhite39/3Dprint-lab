export class TurnaroundViewer2D {
  constructor() {
    this.stage = document.getElementById('refStage');
    this.viewport = document.getElementById('refViewport');
    this.transformEl = document.getElementById('refTransform');
    this.img = document.getElementById('refImg');
    this.rulerSvg = document.getElementById('refRuler');
    this.placeholder = document.getElementById('refPlaceholder');
    this.slotKanji = document.getElementById('slotKanji');
    this.slotTitle = document.getElementById('slotTitle');
    this.slotDesc = document.getElementById('slotDesc');
    this.slotNotes = document.getElementById('slotNotes');
    this.captionTitle = document.getElementById('refImgTitle');
    this.zoomBadge = document.getElementById('refZoomBadge');
    this.thumbsEl = document.getElementById('refThumbs');
    this.ghostOverlay = document.getElementById('ghostOverlay');
    this.ghostImg = document.getElementById('ghostImg');

    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.rulerEnabled = false;
    this.nominalHeightMm = 160;
    this.gallery = [];
    this.activeIdx = 0;
    this.dragging = false;
    this.lastPt = { x: 0, y: 0 };

    this._bindEvents();
  }

  _bindEvents() {
    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || this.placeholder.hidden === false) return;
      this.dragging = true;
      this.lastPt = { x: e.clientX, y: e.clientY };
      this.transformEl.classList.add('dragging');
      this.viewport.setPointerCapture(e.pointerId);
    });

    this.viewport.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPt.x;
      const dy = e.clientY - this.lastPt.y;
      this.lastPt = { x: e.clientX, y: e.clientY };
      this.tx += dx;
      this.ty += dy;
      this._applyTransform();
    });

    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.transformEl.classList.remove('dragging');
    };
    this.viewport.addEventListener('pointerup', endDrag);
    this.viewport.addEventListener('pointercancel', endDrag);

    this.viewport.addEventListener('wheel', (e) => {
      if (this.stage.hidden || !this.placeholder.hidden) return;
      e.preventDefault();
      const factor = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022);
      this.scale = Math.max(0.65, Math.min(5.0, this.scale * factor));
      this._applyTransform();
    }, { passive: false });

    this.img.addEventListener('load', () => this._drawRuler());
    window.addEventListener('resize', () => this._drawRuler());
  }

  setCharacter(char, initialIndex = 0) {
    this.gallery = char.gallery || [];
    this.nominalHeightMm = char.nominalHeightMm || 160;
    this.activeIdx = Math.min(initialIndex, Math.max(0, this.gallery.length - 1));

    if (!this.gallery.length) {
      this.img.hidden = true;
      this.thumbsEl.innerHTML = '';
      this.captionTitle.textContent = `${char.rankLabel} · ${char.name}`;
      this.placeholder.hidden = false;
      this.slotKanji.textContent = char.rankKanji;
      this.slotTitle.textContent = `${char.rankLabel} · ${char.name}`;
      this.slotDesc.textContent = `该席位尚未检出本地三视图或 3D 工程。直接把设计图或 .glb 拖入窗口，即可立即点亮「${char.name}」无限城展台。`;
      this.slotNotes.innerHTML = (char.designNotes || []).map(
        (n) => `<div class="slot-note"><b>${n.title}</b><span>${n.detail}</span></div>`
      ).join('');
      this.rulerSvg.setAttribute('hidden', '');
      return;
    }

    this.placeholder.hidden = true;
    this.img.hidden = false;
    this._renderThumbs();
    this.selectImage(this.activeIdx);
  }

  _renderThumbs() {
    if (this.gallery.length <= 1) {
      this.thumbsEl.innerHTML = '';
      return;
    }
    this.thumbsEl.innerHTML = '';
    this.gallery.forEach((g, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ref-thumb' + (idx === this.activeIdx ? ' active' : '');
      btn.title = g.title;
      btn.innerHTML = `<img src="${g.src}" alt="${g.title}">`;
      btn.addEventListener('click', () => this.selectImage(idx));
      this.thumbsEl.appendChild(btn);
    });
  }

  selectImage(idx) {
    if (!this.gallery[idx]) return;
    this.activeIdx = idx;
    const item = this.gallery[idx];
    this.img.src = item.src;
    this.ghostImg.src = item.src;
    this.captionTitle.textContent = item.title;
    this.thumbsEl.querySelectorAll('.ref-thumb').forEach((el, i) => {
      el.classList.toggle('active', i === idx);
    });
    this.setPresetView('full');
  }

  setPresetView(preset) {
    // Focus Front / Side / Back column of 3-view turnaround sheets cleanly
    const rect = this.img.getBoundingClientRect();
    const baseW = rect.width / (this.scale || 1) || 720;
    if (preset === 'full') {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
    } else if (preset === 'front') {
      this.scale = 2.05;
      this.tx = baseW * 0.62;
      this.ty = 0;
    } else if (preset === 'side') {
      this.scale = 2.05;
      this.tx = 0;
      this.ty = 0;
    } else if (preset === 'back') {
      this.scale = 2.05;
      this.tx = -baseW * 0.62;
      this.ty = 0;
    }
    this._applyTransform();
  }

  setRuler(enabled) {
    this.rulerEnabled = enabled;
    this._drawRuler();
  }

  setGhost(visible, alpha = 0.48) {
    this.ghostOverlay.hidden = !visible;
    this.ghostImg.style.opacity = String(alpha);
  }

  _applyTransform() {
    this.transformEl.style.transform = `translate3d(${this.tx.toFixed(1)}px, ${this.ty.toFixed(1)}px, 0) scale(${this.scale.toFixed(3)})`;
    this.zoomBadge.textContent = `${Math.round(this.scale * 100)}%`;
    this._drawRuler();
  }

  _drawRuler() {
    if (!this.rulerEnabled || this.stage.hidden || !this.placeholder.hidden || !this.img.complete) {
      this.rulerSvg.setAttribute('hidden', '');
      return;
    }
    const vp = this.viewport.getBoundingClientRect();
    const ir = this.img.getBoundingClientRect();
    if (ir.height < 20 || vp.width < 20) return;

    this.rulerSvg.removeAttribute('hidden');
    this.rulerSvg.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);

    // Calibrated figure height occupies ~78% of turnaround sheet height
    const figTop = ir.top - vp.top + ir.height * 0.08;
    const figBot = ir.top - vp.top + ir.height * 0.86;
    const xLine = Math.max(28, ir.left - vp.left - 24);
    const midY = (figTop + figBot) * 0.5;
    const xLeft = ir.left - vp.left + ir.width * 0.06;
    const xRight = ir.left - vp.left + ir.width * 0.94;

    const label = `${this.nominalHeightMm.toFixed(1)} mm 标定`;
    const pw = label.length * 7.6 + 18;

    this.rulerSvg.innerHTML = `
      <line class="m-ext" x1="${xLine - 6}" y1="${figTop.toFixed(1)}" x2="${xRight.toFixed(1)}" y2="${figTop.toFixed(1)}"/>
      <line class="m-ext" x1="${xLine - 6}" y1="${figBot.toFixed(1)}" x2="${xRight.toFixed(1)}" y2="${figBot.toFixed(1)}"/>
      <line class="m-ext" x1="${xLeft.toFixed(1)}" y1="${midY.toFixed(1)}" x2="${xRight.toFixed(1)}" y2="${midY.toFixed(1)}" opacity="0.28"/>
      <line class="m-line" x1="${xLine.toFixed(1)}" y1="${figTop.toFixed(1)}" x2="${xLine.toFixed(1)}" y2="${figBot.toFixed(1)}"/>
      <line class="m-tick" x1="${(xLine - 5).toFixed(1)}" y1="${(figTop + 5).toFixed(1)}" x2="${(xLine + 5).toFixed(1)}" y2="${(figTop - 5).toFixed(1)}"/>
      <line class="m-tick" x1="${(xLine - 5).toFixed(1)}" y1="${(figBot + 5).toFixed(1)}" x2="${(xLine + 5).toFixed(1)}" y2="${(figBot - 5).toFixed(1)}"/>
      <rect class="m-pill" x="${(xLine + 10).toFixed(1)}" y="${(midY - 11).toFixed(1)}" width="${pw}" height="22" rx="11"/>
      <text class="m-txt" x="${(xLine + 10 + pw / 2).toFixed(1)}" y="${midY.toFixed(1)}">${label}</text>
    `;
  }
}
