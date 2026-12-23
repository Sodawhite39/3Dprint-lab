const $ = (sel) => document.querySelector(sel);

export class PortalController {
  constructor(catalog, callbacks) {
    this.catalog = catalog;
    this.cb = callbacks; // { openStudio(charId, mode?, presetId?), toggleTheme(), showToast(msg), getStudioState() }
    this.activePrintCharId = catalog.characters[0]?.id || 'gyutaro';
    this.activePhotoIdx = 0;
    this.selectedEdition = {};

    // Lightbox pan/zoom state
    this.lbScale = 1;
    this.lbTx = 0;
    this.lbTy = 0;
    this.lbDragging = false;
    this.lbLast = { x: 0, y: 0 };

    for (const ch of catalog.characters) {
      const def = ch.presets?.find((p) => p.id === (ch.defaultPreset || 'default')) || ch.presets?.[0];
      this.selectedEdition[ch.id] = def?.name || ch.finishedPhotos?.[0]?.edition || '标准原色版';
    }

    this._renderHeroShowcase();
    this._renderDesignGrid();
    this._renderStudioCards();
    this._renderPrintTabs();
    this._renderPrintCenter();
    this._renderContact();
    this._bindEvents();
    this._loadSavedReceipt();
  }

  _renderHeroShowcase() {
    const host = $('#heroShowcase');
    host.innerHTML = '';
    const chars3D = this.catalog.characters.filter((c) => c.has3D);
    const chars2D = this.catalog.characters.filter((c) => !c.has3D);

    const appendCard = (ch, spanClass) => {
      const thumb = ch.id === 'tanjiro'
        ? (ch.finishedPhotos?.[0]?.src || ch.designSheet.src)
        : ch.designSheet.src;
      const card = document.createElement('article');
      card.className = `hero-card ${spanClass}`;
      card.style.setProperty('--card-accent', ch.accent);
      card.innerHTML = `
        <div class="hero-card-media">
          <img src="${thumb}" alt="${ch.name}">
          <span class="hero-card-badge">${ch.rankLabel} · ${ch.has3D ? '3D 可拆解' : '原画定稿'}</span>
        </div>
        <div class="hero-card-body">
          <div>
            <b>${ch.name}</b>
            <span>${ch.has3D ? `${ch.stats.parts} 件分色 · ${ch.stats.plates} 盘图纸` : '高清三视图 · 预约建模'}</span>
          </div>
          <span class="hero-card-pill">${ch.has3D ? '进入 3D' : '看原图'}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        if (ch.has3D) this.cb.openStudio(ch.id, 'assembled');
        else this.openLightbox(ch.designSheet.src, ch.designSheet.title, ch.designSheet.spec, ch.designSheet.downloadUrl);
      });
      host.appendChild(card);
    };

    chars3D.forEach((ch) => appendCard(ch, 'span-3'));
    chars2D.forEach((ch) => appendCard(ch, 'span-2 compact'));

    // Balance bottom 3-col grid with a studio custom-slot card whenever 2D count isn't a multiple of 3
    const rem = chars2D.length % 3;
    if (rem !== 0) {
      const fillSpan = rem === 2 ? 'span-2' : 'span-4';
      const cta = document.createElement('a');
      cta.href = '#custom';
      cta.className = `hero-card hero-cta-slot ${fillSpan}`;
      cta.innerHTML = `
        <div class="hero-cta-slot-inner">
          <span class="cta-slot-plus">＋</span>
          <b>来图新建模</b>
          <span>已收录 ${this.catalog.characters.length} 款 · 支持私人定制</span>
        </div>
      `;
      host.appendChild(cta);
    }
  }

  _renderDesignGrid() {
    const grid = $('#designGrid');
    grid.innerHTML = '';
    for (const ch of this.catalog.characters) {
      const ds = ch.designSheet;
      const card = document.createElement('article');
      card.className = 'design-card';
      card.style.setProperty('--card-accent', ch.accent);
      const dlFilename = `${ch.rankLabel}-${ch.name}-高清设计原图.jpg`;
      card.innerHTML = `
        <div class="design-media" data-zoom-char="${ch.id}">
          <img src="${ds.src}" alt="${ds.title}">
          <span class="design-zoom-tag">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/></svg>
            高清放大原图
          </span>
        </div>
        <div class="design-body">
          <div class="design-top">
            <span class="design-rank">${ch.rankLabel} · ${ch.enName}</span>
            <span class="design-swatches">${(ds.palette || []).map((c) => `<i style="background:${c}"></i>`).join('')}</span>
          </div>
          <h3>${ch.name}</h3>
          <p>${ds.spec}</p>
          <div class="design-actions">
            <button type="button" class="act-primary" data-act="zoom">看原图</button>
            <button type="button" data-act="studio">${ch.has3D ? '3D 对照' : '标尺检视'}</button>
            <a href="${ds.downloadUrl}" download="${dlFilename}">下载 (${ds.downloadSize})</a>
          </div>
        </div>
      `;
      card.querySelector('.design-media').addEventListener('click', () => {
        this.openLightbox(ds.src, ds.title, ds.spec, ds.downloadUrl);
      });
      card.querySelector('[data-act="zoom"]').addEventListener('click', () => {
        this.openLightbox(ds.src, ds.title, ds.spec, ds.downloadUrl);
      });
      card.querySelector('[data-act="studio"]').addEventListener('click', () => {
        this.cb.openStudio(ch.id, ch.has3D ? 'compare' : 'full');
      });
      grid.appendChild(card);
    }

    // Balance 3-column Design Originals grid cleanly with a Custom Commission slot if remainder exists
    const rem = this.catalog.characters.length % 3;
    if (rem !== 0) {
      const fillCols = 3 - rem;
      const slot = document.createElement('article');
      slot.className = `design-card design-custom-slot span-cols-${fillCols}`;
      slot.innerHTML = `
        <div class="custom-slot-inner">
          <div class="custom-slot-badge">CUSTOM COMMISSION SLOT</div>
          <h3>你的专属角色席位 · 来图新建模</h3>
          <p>支持任意动漫 IP、原创潮玩或实用存钱罐三视图转 3D 精密分件建模、拓竹多色切片排盘与成品代打交付。</p>
          <div class="custom-slot-tags">
            <span>正/侧/背来图即建</span>
            <span>免手涂插销分色</span>
            <span>支持改尺寸与配色</span>
          </div>
          <a href="#custom" class="cta-gold">预约来图定制 →</a>
        </div>
      `;
      grid.appendChild(slot);
    }
  }

  _renderStudioCards() {
    const host = $('#studioCards');
    host.innerHTML = '';
    const list = this.catalog.characters.filter((c) => c.has3D);
    for (const ch of list) {
      const heroImg = ch.id === 'tanjiro' ? ch.finishedPhotos[0].src : ch.designSheet.src;
      const card = document.createElement('article');
      card.className = 'studio-card';
      card.style.setProperty('--card-accent', ch.accent);
      card.innerHTML = `
        <div class="studio-card-vis">
          <img src="${heroImg}" alt="${ch.name} 3D 展示">
        </div>
        <div class="studio-card-info">
          <div>
            <span class="design-rank">${ch.rankLabel} · ${ch.versions[0].label}</span>
            <h3>${ch.name} · 3D 分件工作台</h3>
            <p>${ch.tagline}</p>
            <div class="studio-feature-pills">
              <span>${ch.stats.parts} 个独立可点零件</span>
              <span>正交 160mm 标尺</span>
              <span>${ch.presets.length} 套一键配色</span>
              <span>原画分屏/叠影校验</span>
            </div>
          </div>
          <div class="studio-card-btns">
            <button type="button" class="cta-gold" data-open="assembled">进入 3D 整装</button>
            <button type="button" class="cta-ghost" data-open="exploded">直接看爆炸分解</button>
            <button type="button" class="cta-ghost" data-open="compare">原画 3D 对照</button>
          </div>
        </div>
      `;
      card.querySelectorAll('[data-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.cb.openStudio(ch.id, btn.dataset.open);
        });
      });
      host.appendChild(card);
    }
  }

  _renderPrintTabs() {
    const host = $('#printTabs');
    host.innerHTML = '';
    for (const ch of this.catalog.characters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'print-tab' + (ch.id === this.activePrintCharId ? ' active' : '');
      btn.dataset.printChar = ch.id;
      const ver = ch.versions?.[0]?.short || '2D';
      btn.innerHTML = `<span>${ch.rankLabel} · ${ch.name}</span><span class="tab-badge">${ch.printReady ? `${ver} 图纸就绪` : '原图 / 预约'}</span>`;
      btn.addEventListener('click', () => this.selectPrintCharacter(ch.id));
      host.appendChild(btn);
    }
  }

  selectPrintCharacter(charId) {
    this.activePrintCharId = charId;
    this.activePhotoIdx = 0;
    this._renderPrintTabs();
    this._renderPrintCenter();
  }

  _renderPrintCenter() {
    const ch = this.catalog.characters.find((c) => c.id === this.activePrintCharId);
    if (!ch) return;

    // 1. Finished Product Gallery
    const photos = ch.finishedPhotos || [];
    const curPhoto = photos[this.activePhotoIdx] || photos[0];
    if (curPhoto) {
      $('#prodMainImg').src = curPhoto.src;
      $('#prodTitle').textContent = curPhoto.title;
      $('#prodDesc').textContent = curPhoto.desc;
    }

    const thumbs = $('#prodThumbs');
    thumbs.innerHTML = '';
    photos.forEach((ph, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'prod-thumb' + (idx === this.activePhotoIdx ? ' active' : '');
      btn.title = ph.title;
      btn.innerHTML = `<img src="${ph.src}" alt="${ph.title}">`;
      btn.addEventListener('click', () => {
        this.activePhotoIdx = idx;
        this._renderPrintCenter();
      });
      thumbs.appendChild(btn);
    });

    // 2. Selectable Finished Editions / Colorways
    const edGrid = $('#editionGrid');
    edGrid.innerHTML = '';
    const editions = ch.presets?.length
      ? ch.presets
      : [{ id: 'default', name: ch.finishedPhotos?.[0]?.edition || '标准原画配色', desc: '160mm 原画设定色（支持预约首发）', swatches: ch.designSheet.palette }];

    const activeEdName = this.selectedEdition[ch.id] || editions[0].name;
    $('#editionSelectedBadge').textContent = `已选：${activeEdName}`;

    for (const ed of editions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'edition-item' + (activeEdName === ed.name ? ' active' : '');
      const sw = (ed.swatches || []).slice(0, 4).map((c) => `<i style="background:${c}"></i>`).join('');
      btn.innerHTML = `
        <span class="preset-swatches">${sw}</span>
        <b>${ed.name}</b>
        <small>${ed.desc}</small>
      `;
      btn.addEventListener('click', () => {
        this.selectedEdition[ch.id] = ed.name;
        this._renderPrintCenter();
      });
      edGrid.appendChild(btn);
    }

    $('#previewSelectedIn3D').hidden = !ch.has3D;

    // 3. Download Header & Stats
    const ver = ch.versions?.[0];
    $('#dlVerPill').textContent = `${ch.rankLabel} · ${ver?.label || ''}`;
    $('#dlCharTitle').textContent = `${ch.name} · 打印图纸与工程包`;
    const stPill = $('#dlStatusPill');
    stPill.textContent = ch.printReady ? '全套图纸已校验可下载' : '原图已开放 · 3D 排期中';
    stPill.className = 'dl-status-pill' + (ch.printReady ? '' : ' pending');

    $('#dlStatsGrid').innerHTML = `
      <div class="dl-stat"><small>成品高度</small><b>${ch.nominalHeightMm} mm</b></div>
      <div class="dl-stat"><small>分件数量</small><b>${ch.stats.parts}</b></div>
      <div class="dl-stat"><small>打印盘数</small><b>${ch.stats.plates}</b></div>
      <div class="dl-stat"><small>估算料重</small><b>${ch.stats.weight}</b></div>
    `;

    // 4. Downloadable Files List
    const dlHost = $('#downloadList');
    dlHost.innerHTML = '';
    for (const item of ch.downloads || []) {
      const row = document.createElement('div');
      row.className = 'dl-item';
      row.innerHTML = `
        <div class="dl-item-l">
          <span class="dl-fmt">${item.format}</span>
          <div class="dl-item-text">
            <b>${item.title}</b>
            <span>${item.desc}</span>
          </div>
        </div>
        <a class="dl-btn" href="${item.url}" download="${item.filename || ''}">
          <svg viewBox="0 0 24 24"><path d="M12 4v11m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          <span>下载</span>
          <small>${item.size}</small>
        </a>
      `;
      row.querySelector('.dl-btn').addEventListener('click', () => {
        this.cb.showToast(`开始下载：${item.title}`);
      });
      dlHost.appendChild(row);
    }
  }

  _renderContact() {
    const c = this.catalog.brand.contact;
    $('#contactWechat').textContent = c.wechat;
    $('#qrWechatId').textContent = c.wechat;
    $('#receiptWechat').textContent = c.wechat;
    $('#contactEmail').textContent = c.email;
    $('#contactHours').textContent = c.hours;
    $('#contactNote').textContent = c.note;
  }

  prefillCustomForm(charId, colorwayName) {
    const map = {
      gyutaro: '上弦之陆 · 妓夫太郎 (V2.1)',
      tanjiro: '灶门炭治郎 (V5 内耳分件版)',
      akaza: '上弦之叁 · 猗窝座 (预约 3D 建模/打印)',
      nezuko: '灶门祢豆子 (预约 3D 建模/打印)',
      zenitsu: '我妻善逸 (预约 3D 建模/打印)',
      inosuke: '嘴平伊之助 (预约 3D 建模/打印)',
      squirtle: '杰尼龟存钱罐 (预约 3D 建模/打印)',
    };
    if (map[charId]) $('#cfChar').value = map[charId];
    if (colorwayName) $('#cfColorway').value = colorwayName;
    $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.cb.showToast(`已为你带入「${map[charId] || charId} · ${colorwayName || '默认配色'}」定制配置`);
  }

  openLightbox(src, title, sub, downloadUrl) {
    $('#lbImg').src = src;
    $('#lbTitle').textContent = title || '高清原图预览';
    $('#lbSub').textContent = sub || '滚轮缩放 · 拖拽平移 · 按 ESC 关闭';
    const dl = $('#lbDownload');
    if (downloadUrl) {
      dl.href = downloadUrl;
      dl.hidden = false;
    } else {
      dl.hidden = true;
    }
    this._setLbView('full');
    $('#lightbox').hidden = false;
  }

  _setLbView(preset) {
    const rect = $('#lbImg').getBoundingClientRect();
    const baseW = rect.width / (this.lbScale || 1) || 820;
    if (preset === 'full') { this.lbScale = 1; this.lbTx = 0; this.lbTy = 0; }
    else if (preset === 'front') { this.lbScale = 2.05; this.lbTx = baseW * 0.62; this.lbTy = 0; }
    else if (preset === 'side') { this.lbScale = 2.05; this.lbTx = 0; this.lbTy = 0; }
    else if (preset === 'back') { this.lbScale = 2.05; this.lbTx = -baseW * 0.62; this.lbTy = 0; }
    this._applyLbTransform();
  }

  _applyLbTransform() {
    $('#lbTransform').style.transform = `translate3d(${this.lbTx.toFixed(1)}px, ${this.lbTy.toFixed(1)}px, 0) scale(${this.lbScale.toFixed(3)})`;
  }

  _loadSavedReceipt() {
    try {
      const saved = JSON.parse(localStorage.getItem('kizuki_last_order') || 'null');
      if (saved && saved.code && saved.summary) {
        $('#receiptCode').textContent = saved.code;
        $('#receiptSummary').textContent = saved.summary;
        $('#orderReceipt').hidden = false;
      }
    } catch { /* ignore */ }
  }

  async _copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      this.cb.showToast(`已复制${label}：${text}`);
    } catch {
      this.cb.showToast(`${label}：${text}`);
    }
  }

  _bindEvents() {
    const launchDefaultStudio = () => this.cb.openStudio('gyutaro', 'assembled');
    $('#navOpenStudio').addEventListener('click', launchDefaultStudio);
    $('#heroEnterStudio').addEventListener('click', launchDefaultStudio);
    $('#wfOpenStudio').addEventListener('click', launchDefaultStudio);
    $('#footerOpenStudio').addEventListener('click', launchDefaultStudio);
    $('#portalThemeToggle').addEventListener('click', () => this.cb.toggleTheme());

    // Finished photo zoom & edition actions
    $('#prodZoomBtn').addEventListener('click', () => {
      const ch = this.catalog.characters.find((c) => c.id === this.activePrintCharId);
      const ph = ch?.finishedPhotos?.[this.activePhotoIdx];
      if (ph) this.openLightbox(ph.src, ph.title, ph.desc, ph.src);
    });
    $('#prodMainImg').addEventListener('click', () => $('#prodZoomBtn').click());

    $('#orderSelectedEdition').addEventListener('click', () => {
      const chId = this.activePrintCharId;
      this.prefillCustomForm(chId, this.selectedEdition[chId]);
    });

    $('#previewSelectedIn3D').addEventListener('click', () => {
      const ch = this.catalog.characters.find((c) => c.id === this.activePrintCharId);
      if (!ch?.has3D) return;
      const edName = this.selectedEdition[ch.id];
      const preset = ch.presets?.find((p) => p.name === edName);
      this.cb.openStudio(ch.id, 'assembled', preset?.id);
    });

    // Contact buttons & QR modal
    const c = this.catalog.brand.contact;
    $('#copyWechatBtn').addEventListener('click', () => this._copyText(c.wechat, '微信号'));
    $('#qrCopyBtn').addEventListener('click', () => this._copyText(c.wechat, '微信号'));
    $('#copyEmailBtn').addEventListener('click', () => this._copyText(c.email, '邮箱'));
    $('#showQrBtn').addEventListener('click', () => { $('#qrModal').hidden = false; });
    $('#qrClose').addEventListener('click', () => { $('#qrModal').hidden = true; });
    $('#qrModal').addEventListener('click', (e) => {
      if (e.target === $('#qrModal')) $('#qrModal').hidden = true;
    });

    // Custom Commission Form
    $('#cfSyncFromStudio').addEventListener('click', () => {
      const st = this.cb.getStudioState();
      if (st?.charId) {
        this.prefillCustomForm(st.charId, st.presetName || '当前 3D 配色');
      } else {
        this.cb.showToast('当前已使用默认选配方案');
      }
    });

    $('#customForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const now = new Date();
      const code = `KZ-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
      const summary = [
        `【弦月造物 · 定制委托单】`,
        `委托编号：${code}`,
        `定制角色：${$('#cfChar').value}`,
        `服务类型：${$('#cfService').value}`,
        `配色方案：${$('#cfColorway').value || '官方标准配色'}`,
        `高度规格：${$('#cfScale').value}`,
        `客户称呼：${$('#cfName').value.trim()}`,
        `联系方式：${$('#cfContact').value.trim()}`,
        `补充备注：${$('#cfNotes').value.trim() || '无'}`,
      ].join('\n');

      $('#receiptCode').textContent = code;
      $('#receiptSummary').textContent = summary;
      $('#orderReceipt').hidden = false;
      try {
        localStorage.setItem('kizuki_last_order', JSON.stringify({ code, summary }));
      } catch { /* ignore */ }
      $('#orderReceipt').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      this.cb.showToast(`定制委托单 ${code} 已生成！`);
    });

    $('#copyReceiptBtn').addEventListener('click', () => {
      this._copyText($('#receiptSummary').textContent, '定制委托清单');
    });
    $('#newOrderBtn').addEventListener('click', () => {
      $('#orderReceipt').hidden = true;
      $('#cfName').focus();
    });

    // Lightbox Pan/Zoom & Close
    $('#lbClose').addEventListener('click', () => { $('#lightbox').hidden = true; });
    $('#lightbox').querySelectorAll('[data-lb-view]').forEach((b) => {
      b.addEventListener('click', () => this._setLbView(b.dataset.lbView));
    });
    const stage = $('#lbStage');
    stage.addEventListener('pointerdown', (e) => {
      this.lbDragging = true;
      this.lbLast = { x: e.clientX, y: e.clientY };
      $('#lbTransform').classList.add('dragging');
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!this.lbDragging) return;
      this.lbTx += e.clientX - this.lbLast.x;
      this.lbTy += e.clientY - this.lbLast.y;
      this.lbLast = { x: e.clientX, y: e.clientY };
      this._applyLbTransform();
    });
    const stopLb = () => {
      this.lbDragging = false;
      $('#lbTransform').classList.remove('dragging');
    };
    stage.addEventListener('pointerup', stopLb);
    stage.addEventListener('pointercancel', stopLb);
    stage.addEventListener('wheel', (e) => {
      if ($('#lightbox').hidden) return;
      e.preventDefault();
      const f = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022);
      this.lbScale = Math.max(0.65, Math.min(4.8, this.lbScale * f));
      this._applyLbTransform();
    }, { passive: false });

    // Scroll-spy for active top nav link
    const sections = ['hero', 'designs', 'studioPreview', 'prints', 'custom'];
    window.addEventListener('scroll', () => {
      if (document.body.classList.contains('in-studio')) return;
      const y = window.scrollY + 140;
      let cur = 'hero';
      for (const id of sections) {
        const el = document.getElementById(id);
        if (el && el.offsetTop <= y) cur = id;
      }
      document.querySelectorAll('.site-links a').forEach((a) => {
        a.classList.toggle('active', a.dataset.nav === cur);
      });
    }, { passive: true });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('#lightbox').hidden) $('#lightbox').hidden = true;
        if (!$('#qrModal').hidden) $('#qrModal').hidden = true;
      }
    });
  }
}
