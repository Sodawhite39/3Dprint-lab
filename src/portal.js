const $ = (sel) => document.querySelector(sel);

export class PortalController {
  constructor(catalog, callbacks) {
    this.catalog = catalog;
    this.cb = callbacks; // { openStudio(charId, mode?, presetId?), toggleTheme(), showToast(msg), getStudioState() }
    this.activeSeriesFilter = 'all';
    this.activeDesignVer = {}; // charId -> version index
    this.activePrintCharId = catalog.characters[0]?.id || 'gyutaro';
    this.activePhotoIdx = 0;
    this.selectedEdition = {};

    // Lightbox pan/zoom + version state
    this.lbScale = 1;
    this.lbTx = 0;
    this.lbTy = 0;
    this.lbDragging = false;
    this.lbLast = { x: 0, y: 0 };
    this.lbVersionsList = [];
    this.lbVersionIdx = 0;

    for (const ch of catalog.characters) {
      const def = ch.presets?.find((p) => p.id === (ch.defaultPreset || 'default')) || ch.presets?.[0];
      this.selectedEdition[ch.id] = def?.name || ch.finishedPhotos?.[0]?.edition || '标准原色版';
    }

    this._renderHeroShowcase();
    this._renderOriginalsGrid();
    this._renderSeriesShowcase();
    this._renderDesignFilterBar();
    this._renderDesignGrid();
    this._renderStudioCards();
    this._renderPrintTabs();
    this._renderPrintCenter();
    this._renderContact();
    this._bindEvents();
    this._loadSavedReceipt();
  }

  _seriesOf(ch) {
    return (this.catalog.series || []).find((s) => s.id === ch.series) || this.catalog.series?.[0];
  }

  _originalBlueprintSvg(kind) {
    // Architectural isometric CAD blueprints rendered cleanly in Warm Museum / Dark Titanium modes
    if (kind === 'organizer') {
      return `
        <svg viewBox="0 0 320 200" class="orig-cad-svg" aria-hidden="true">
          <defs><pattern id="gOrg" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="0.8"/></pattern></defs>
          <rect width="320" height="200" fill="url(#gOrg)"/>
          <!-- Dimension lines -->
          <path d="M54 166H266M54 161v10M266 161v10" stroke="#cf5628" stroke-width="1" opacity="0.7"/>
          <text x="160" y="182" text-anchor="middle" fill="#cf5628" font-size="10" font-family="JetBrains Mono,monospace">180 mm · MODULAR TRAY</text>
          <!-- Base Tray -->
          <rect x="54" y="114" width="212" height="36" rx="8" fill="#f3efe6" stroke="#181a1f" stroke-width="1.6"/>
          <rect x="64" y="122" width="112" height="18" rx="4" fill="#e6dfd2" stroke="#181a1f" stroke-width="1"/>
          <!-- Pen Cup (Terracotta + Cream) -->
          <rect x="74" y="54" width="56" height="62" rx="8" fill="#cf5628" stroke="#181a1f" stroke-width="1.6"/>
          <rect x="74" y="54" width="56" height="14" rx="5" fill="#faf8f3" stroke="#181a1f" stroke-width="1.4"/>
          <line x1="88" y1="74" x2="88" y2="108" stroke="#faf8f3" stroke-width="1.4" opacity="0.5"/>
          <line x1="102" y1="74" x2="102" y2="108" stroke="#faf8f3" stroke-width="1.4" opacity="0.5"/>
          <line x1="116" y1="74" x2="116" y2="108" stroke="#faf8f3" stroke-width="1.4" opacity="0.5"/>
          <!-- Teal Card / Sticky Dock -->
          <rect x="142" y="76" width="52" height="40" rx="7" fill="#1a7d74" stroke="#181a1f" stroke-width="1.6"/>
          <rect x="150" y="64" width="36" height="18" rx="3" fill="#ffffff" stroke="#181a1f" stroke-width="1.2"/>
          <!-- Charcoal Module -->
          <rect x="204" y="90" width="48" height="26" rx="6" fill="#23262e" stroke="#181a1f" stroke-width="1.6"/>
          <circle cx="228" cy="103" r="5" fill="#cf5628"/>
          <!-- Height tick -->
          <path d="M38 54v96M34 54h8M34 150h8" stroke="currentColor" stroke-width="0.9" opacity="0.45"/>
          <text x="32" y="105" text-anchor="end" fill="currentColor" opacity="0.55" font-size="9" font-family="JetBrains Mono,monospace">95</text>
        </svg>`;
    }
    if (kind === 'piggybank') {
      return `
        <svg viewBox="0 0 320 200" class="orig-cad-svg" aria-hidden="true">
          <defs><pattern id="gBank" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="0.8"/></pattern></defs>
          <rect width="320" height="200" fill="url(#gBank)"/>
          <!-- Front + Side Orthographic Duo -->
          <!-- Front view body -->
          <rect x="64" y="48" width="84" height="96" rx="38" fill="#1a7d74" stroke="#181a1f" stroke-width="1.6"/>
          <rect x="80" y="76" width="52" height="54" rx="22" fill="#f3efe6" stroke="#181a1f" stroke-width="1.4"/>
          <circle cx="94" cy="96" r="5" fill="#181a1f"/><circle cx="92.5" cy="94.5" r="1.6" fill="#fff"/>
          <circle cx="118" cy="96" r="5" fill="#181a1f"/><circle cx="116.5" cy="94.5" r="1.6" fill="#fff"/>
          <rect x="92" y="54" width="28" height="5" rx="2.5" fill="#cf5628"/>
          <path d="M84 144v8h16v-8M112 144v8h16v-8" fill="#d9a441" stroke="#181a1f" stroke-width="1.4"/>
          <!-- Side/Back cross section showing coin slot & twist cap -->
          <rect x="180" y="48" width="80" height="96" rx="34" fill="#f3efe6" stroke="#181a1f" stroke-width="1.6"/>
          <rect x="196" y="64" width="48" height="62" rx="18" fill="none" stroke="#1a7d74" stroke-width="1.3" stroke-dasharray="4 3"/>
          <rect x="206" y="44" width="28" height="7" rx="3" fill="#cf5628" stroke="#181a1f" stroke-width="1.2"/>
          <path d="M220 32v10m-4-4 4 4 4-4" stroke="#cf5628" stroke-width="1.5" fill="none"/>
          <rect x="202" y="138" width="36" height="10" rx="3" fill="#23262e" stroke="#181a1f" stroke-width="1.2"/>
          <text x="160" y="178" text-anchor="middle" fill="#cf5628" font-size="10" font-family="JetBrains Mono,monospace">150 mm · COIN SLOT + TWIST CAP</text>
        </svg>`;
    }
    if (kind === 'vase') {
      return `
        <svg viewBox="0 0 320 200" class="orig-cad-svg" aria-hidden="true">
          <defs><pattern id="gVase" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="0.8"/></pattern></defs>
          <rect width="320" height="200" fill="url(#gVase)"/>
          <!-- Ribbed Vase -->
          <path d="M126 42h44l8 22c10 26 12 52 2 76H116c-10-24-8-50 2-76l8-22Z" fill="#f6f2ea" stroke="#181a1f" stroke-width="1.6"/>
          <path d="M134 42l-4 98M144 42l-1 98M154 42l1 98M164 42l4 98" stroke="#cf5628" stroke-width="1.15" opacity="0.65"/>
          <rect x="114" y="136" width="68" height="16" rx="5" fill="#cf5628" stroke="#181a1f" stroke-width="1.5"/>
          <!-- Mini Aroma Diffuser Base beside it -->
          <rect x="202" y="102" width="54" height="50" rx="12" fill="#6b7e73" stroke="#181a1f" stroke-width="1.5"/>
          <ellipse cx="229" cy="102" rx="22" ry="6" fill="#f6f2ea" stroke="#181a1f" stroke-width="1.3"/>
          <circle cx="229" cy="102" r="7" fill="#23262e"/>
          <!-- Dimension -->
          <path d="M90 42v110M85 42h10M85 152h10" stroke="#cf5628" stroke-width="1"/>
          <text x="80" y="100" text-anchor="end" fill="#cf5628" font-size="10" font-family="JetBrains Mono,monospace">165</text>
          <text x="166" y="178" text-anchor="middle" fill="#cf5628" font-size="10" font-family="JetBrains Mono,monospace">Ø96 mm · RIBBED VASE + BASE</text>
        </svg>`;
    }
    return `
      <svg viewBox="0 0 320 200" class="orig-cad-svg" aria-hidden="true">
        <defs><pattern id="gDock" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="currentColor" stroke-opacity="0.06" stroke-width="0.8"/></pattern></defs>
        <rect width="320" height="200" fill="url(#gDock)"/>
        <!-- Multi-device Desk Stand -->
        <rect x="56" y="128" width="208" height="22" rx="7" fill="#23262e" stroke="#181a1f" stroke-width="1.6"/>
        <!-- Angled Phone Dock (60 deg) -->
        <path d="M74 128L104 54h42l-26 74Z" fill="#f2ede3" stroke="#181a1f" stroke-width="1.6"/>
        <path d="M98 70h26l-14 42H84Z" fill="#1a7d74" opacity="0.22" stroke="#1a7d74" stroke-width="1.1"/>
        <!-- Headphone Arch Stand -->
        <path d="M188 128V66c0-14 10-22 24-22s24 8 24 22" fill="none" stroke="#cf5628" stroke-width="8" stroke-linecap="round"/>
        <path d="M188 128V66c0-14 10-22 24-22s24 8 24 22" fill="none" stroke="#181a1f" stroke-width="1.5" stroke-linecap="round"/>
        <!-- Key Tray Recess -->
        <rect x="136" y="114" width="44" height="14" rx="4" fill="#cf5628" stroke="#181a1f" stroke-width="1.3"/>
        <text x="160" y="176" text-anchor="middle" fill="#cf5628" font-size="10" font-family="JetBrains Mono,monospace">148 × 140 mm · 60° PHONE + CABLE CHANNEL</text>
      </svg>`;
  }

  _renderOriginalsGrid() {
    const host = $('#originalsGrid');
    if (!host) return;
    host.innerHTML = '';
    for (const item of this.catalog.originals || []) {
      const card = document.createElement('article');
      card.className = 'orig-card';
      card.innerHTML = `
        <div class="orig-vis">
          ${this._originalBlueprintSvg(item.svgKind)}
          <span class="orig-code">${item.code}</span>
          <span class="orig-dims">${item.dims}</span>
        </div>
        <div class="orig-body">
          <div class="orig-top">
            <span class="orig-badge">${item.badge}</span>
            <span class="design-swatches">${item.swatches.map((c) => `<i style="background:${c}"></i>`).join('')}</span>
          </div>
          <h3>${item.name}</h3>
          <p>${item.spec}</p>
          <div class="orig-tags">${item.tags.map((t) => `<span>${t}</span>`).join('')}</div>
          <div class="orig-actions">
            <button type="button" class="act-primary" data-orig-order="personal">选色定制 / 预约首发</button>
            <button type="button" data-orig-order="b2b">企业批量报价</button>
          </div>
        </div>
      `;
      card.querySelector('[data-orig-order="personal"]').addEventListener('click', () => {
        $('#cfChar').value = item.formValue;
        $('#cfService').value = '自有原创器物选色 / 刻字直印';
        $('#cfColorway').value = item.defaultColorway;
        $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
        this.cb.showToast(`已带入自有原创款「${item.name}」选色定制`);
      });
      card.querySelector('[data-orig-order="b2b"]').addEventListener('click', () => {
        $('#cfChar').value = item.formValue;
        $('#cfService').value = '企业/活动小批量伴手礼定制（10–500 件免开模）';
        $('#cfColorway').value = `${item.defaultColorway}（可按企业 VI 定制配色与 LOGO 浮雕）`;
        $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
        this.cb.showToast(`已带入「${item.name}」企业小批量定制报价单`);
      });
      host.appendChild(card);
    }
  }

  _renderHeroShowcase() {
    const host = $('#heroShowcase');
    host.innerHTML = '';
    const gyutaro = this.catalog.characters.find((c) => c.id === 'gyutaro');
    const tanjiro = this.catalog.characters.find((c) => c.id === 'tanjiro');
    const lifeSpotlight = this.catalog.characters.find((c) => c.series === 'pokemon-life');
    const demonList = this.catalog.characters.filter((c) => c.series === 'demon-labubu' && c.id !== 'gyutaro');

    // Card 1 (Top-Left): Studio Originals Flagship Card (Autonomous IP Everyday Objects)
    const origCard = document.createElement('article');
    origCard.className = 'hero-card hero-orig-card';
    origCard.style.setProperty('--card-accent', '#cf5628');
    origCard.innerHTML = `
      <div class="hero-card-media orig-hero-media">
        ${this._originalBlueprintSvg('organizer')}
        <span class="hero-card-badge is-brand">自有原创 · 自主版权</span>
      </div>
      <div class="hero-card-body">
        <div>
          <b>原创实用生活器物</b>
          <span>收纳 · 存钱罐 · 花器 · 支架（可批可改色）</span>
        </div>
        <span class="hero-card-pill">查看 4 款</span>
      </div>
    `;
    origCard.addEventListener('click', () => {
      $('#originals').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    host.appendChild(origCard);

    // Card 2 (Top-Right): Live 3D Pre-Print Inspection Demo (Gyutaro V2.1)
    if (gyutaro) {
      const card = document.createElement('article');
      card.className = 'hero-card';
      card.style.setProperty('--card-accent', '#187a71');
      card.innerHTML = `
        <div class="hero-card-media">
          <img src="${gyutaro.designSheet.src}" alt="${gyutaro.name}">
          <span class="hero-card-badge is-teal">3D 在线拆解验货样机</span>
        </div>
        <div class="hero-card-body">
          <div>
            <b>网页 3D 拆解与换色</b>
            <span>妓夫太郎 V2.1 · 29 件实心插销实时拆看</span>
          </div>
          <span class="hero-card-pill">进入 3D</span>
        </div>
      `;
      card.addEventListener('click', () => this.cb.openStudio(gyutaro.id, 'assembled'));
      host.appendChild(card);
    }

    // Card 3 (Bottom-Left): Pokémon × Lifestyle Craft Demo (Squirtle Piggy Bank)
    if (lifeSpotlight) {
      const card = document.createElement('article');
      card.className = 'hero-card';
      card.style.setProperty('--card-accent', '#287eb8');
      card.innerHTML = `
        <div class="hero-card-media">
          <img src="${lifeSpotlight.designSheet.src}" alt="${lifeSpotlight.name}">
          <span class="hero-card-badge">IP 工艺实验 · 生活器物</span>
        </div>
        <div class="hero-card-body">
          <div>
            <b>杰尼龟存钱罐</b>
            <span>背壳隐藏投币口 · 造型与功能融合演示</span>
          </div>
          <span class="hero-card-pill">看原图</span>
        </div>
      `;
      card.addEventListener('click', () => {
        this.openLightbox(lifeSpotlight.designSheet.src, lifeSpotlight.designSheet.title, lifeSpotlight.designSheet.spec, lifeSpotlight.designSheet.downloadUrl);
      });
      host.appendChild(card);
    }

    // Card 4 (Bottom-Right): Tanjiro V5 3D + Demon Slayer Craft Mosaic
    if (demonList.length) {
      const mosaic = document.createElement('article');
      mosaic.className = 'hero-card hero-mosaic-card';
      mosaic.style.setProperty('--card-accent', '#a96d22');
      const featured4 = [tanjiro, ...demonList.filter((c) => c.id !== 'tanjiro')].filter(Boolean).slice(0, 4);
      const tiles = featured4.map((ch) => {
        const src = ch.id === 'tanjiro' ? (ch.finishedPhotos?.[0]?.src || ch.designSheet.src) : ch.designSheet.src;
        return `
          <button type="button" class="mosaic-tile" data-mosaic-id="${ch.id}" title="${ch.has3D ? '进入 3D 拆解：' : '点击放大查看：'}${ch.name}">
            <img src="${src}" alt="${ch.name}">
            <span>${ch.name.replace('灶门', '').replace('我妻', '').replace('嘴平', '')}${ch.has3D ? ' · 3D' : ''}</span>
          </button>
        `;
      }).join('');
      mosaic.innerHTML = `
        <div class="mosaic-grid">${tiles}</div>
        <div class="hero-card-body">
          <div>
            <b>IP 工艺实验档案</b>
            <span>炭治郎 V5 (3D) + ${demonList.filter((c) => !c.has3D).length} 款高精分色三视图</span>
          </div>
          <a href="#designs" class="hero-card-pill" id="mosaicAllLink">全部档案</a>
        </div>
      `;
      mosaic.querySelectorAll('[data-mosaic-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const ch = featured4.find((c) => c.id === btn.dataset.mosaicId);
          if (!ch) return;
          if (ch.has3D) this.cb.openStudio(ch.id, 'assembled');
          else this.openLightbox(ch.designSheet.src, ch.designSheet.title, ch.designSheet.spec, ch.designSheet.downloadUrl, ch.designVersions || [], 0);
        });
      });
      host.appendChild(mosaic);
    }
  }

  _renderSeriesShowcase() {
    const host = $('#seriesShowcase');
    if (!host) return;
    host.innerHTML = '';

    for (const ser of this.catalog.series || []) {
      const items = this.catalog.characters.filter((c) => c.series === ser.id);
      const count3D = items.filter((c) => c.has3D).length;
      const isPokemon = ser.id === 'pokemon-life';
      const card = document.createElement('article');
      card.className = `series-card ${isPokemon ? 'is-lifestyle' : 'is-figure'}`;
      card.style.setProperty('--series-accent', ser.accent);
      card.style.setProperty('--series-accent2', ser.accent2);

      const previewHtml = isPokemon
        ? `
          <div class="series-life-stage">
            <button type="button" class="series-life-hero" data-s-open="${items[0]?.id || ''}">
              <img src="${items[0]?.designSheet.src || ''}" alt="${items[0]?.name || ''}">
              <span class="series-life-tag">首发实用款 · 背部硬币投币口</span>
            </button>
            <div class="series-roadmap">
              <div class="roadmap-title">生活实用器物矩阵</div>
              <div class="roadmap-pills">
                <span class="rm-live">硬币存钱罐 · 已定稿</span>
                <span>桌面笔筒 · 规划中</span>
                <span>耳机/钥匙收纳 · 规划中</span>
                <span>抽纸盒 / 手机支架 · 可定制</span>
              </div>
            </div>
          </div>
        `
        : `
          <div class="series-thumb-strip">
            ${items.map((ch) => {
              const src = ch.id === 'tanjiro' ? (ch.finishedPhotos?.[0]?.src || ch.designSheet.src) : ch.designSheet.src;
              return `
                <button type="button" class="series-mini-thumb" data-s-open="${ch.id}" title="${ch.rankLabel} · ${ch.name}">
                  <img src="${src}" alt="${ch.name}">
                  <span class="smt-label">${ch.name.replace('灶门', '').replace('我妻', '').replace('嘴平', '')}</span>
                  ${ch.has3D ? '<i class="smt-3d">3D</i>' : ''}
                </button>
              `;
            }).join('')}
            ${items.length % 4 !== 0 ? `<button type="button" class="series-mini-thumb series-mini-more" style="grid-column: span ${4 - (items.length % 4)}; aspect-ratio: auto;" data-s-filter-more="${ser.id}"><b>共 ${items.length} 款三视图档案</b><span>点击筛选浏览全部高清原图 →</span></button>` : ''}
          </div>
        `;

      card.innerHTML = `
        <div class="series-card-head">
          <span class="series-badge">${ser.badge}</span>
          <span class="series-count">${items.length} 款档案${count3D ? ` · ${count3D} 款 3D 可拆` : ' · 持续上新'}</span>
        </div>
        <h3>${ser.name}</h3>
        <div class="series-sub">${ser.subtitle}</div>
        <p class="series-desc">${ser.desc}</p>
        ${previewHtml}
        <div class="series-highlights">
          ${ser.highlights.map((h) => `<span>${h}</span>`).join('')}
        </div>
        <div class="series-actions">
          <button type="button" class="cta-gold" data-s-filter="${ser.id}">筛选查看本系列原图 (${items.length})</button>
          ${isPokemon
            ? `<button type="button" class="cta-ghost" data-s-custom="pokemon">定制宝可梦生活用品</button>`
            : `<button type="button" class="cta-ghost" data-s-studio="gyutaro">进入 3D 拆解展台</button>`
          }
        </div>
      `;

      card.querySelectorAll('[data-s-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const ch = items.find((c) => c.id === btn.dataset.sOpen);
          if (!ch) return;
          if (ch.has3D) this.cb.openStudio(ch.id, 'assembled');
          else this.openLightbox(ch.designSheet.src, ch.designSheet.title, ch.designSheet.spec, ch.designSheet.downloadUrl, ch.designVersions || [], 0);
        });
      });
      const filterMoreBtn = card.querySelector('[data-s-filter-more]');
      if (filterMoreBtn) {
        filterMoreBtn.addEventListener('click', () => {
          this.activeSeriesFilter = ser.id;
          this._renderDesignFilterBar();
          this._renderDesignGrid();
          $('#designs').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
      card.querySelector('[data-s-filter]').addEventListener('click', () => {
        this.activeSeriesFilter = ser.id;
        this._renderDesignFilterBar();
        this._renderDesignGrid();
        $('#designs').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      const studioBtn = card.querySelector('[data-s-studio]');
      if (studioBtn) {
        studioBtn.addEventListener('click', () => this.cb.openStudio(studioBtn.dataset.sStudio, 'assembled'));
      }
      const customBtn = card.querySelector('[data-s-custom]');
      if (customBtn) {
        customBtn.addEventListener('click', () => {
          $('#cfChar').value = '自有原创 · BANK-02 原创几何治愈系桌面存钱罐';
          $('#cfService').value = '私人来图 3D 建模 + 网页验货 + 成品直印';
          $('#cfColorway').value = '自定义专属配色 / 可按自有形象改款';
          $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
          this.cb.showToast('已为你带入「同款生活器物定制」委托入口');
        });
      }
      host.appendChild(card);
    }
  }

  _renderDesignFilterBar() {
    const host = $('#designSeriesFilter');
    if (!host) return;
    host.innerHTML = '';
    const total = this.catalog.characters.length;
    const filters = [
      { id: 'all', label: '全部实验档案', count: total, accent: '#cf5628' },
      ...(this.catalog.series || []).map((s) => ({
        id: s.id,
        label: s.shortName,
        count: this.catalog.characters.filter((c) => c.series === s.id).length,
        accent: s.accent,
      })),
    ];

    for (const f of filters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'series-filter-pill' + (this.activeSeriesFilter === f.id ? ' active' : '');
      btn.style.setProperty('--pill-accent', f.accent);
      btn.innerHTML = `<i class="sf-dot"></i><span>${f.label}</span><b>${f.count}</b>`;
      btn.addEventListener('click', () => {
        this.activeSeriesFilter = f.id;
        this._renderDesignFilterBar();
        this._renderDesignGrid();
      });
      host.appendChild(btn);
    }
  }

  _renderDesignGrid() {
    const grid = $('#designGrid');
    grid.innerHTML = '';
    const list = this.activeSeriesFilter === 'all'
      ? this.catalog.characters
      : this.catalog.characters.filter((c) => c.series === this.activeSeriesFilter);

    for (const ch of list) {
      const ds = ch.designSheet;
      const versions = ch.designVersions?.length ? ch.designVersions : [ds];
      const vIdx = Math.min(this.activeDesignVer[ch.id] || 0, versions.length - 1);
      const curVer = versions[vIdx] || ds;
      const ser = this._seriesOf(ch);
      const card = document.createElement('article');
      card.className = 'design-card';
      card.style.setProperty('--card-accent', ch.accent);
      const dlFilename = curVer.filename || `${ch.rankLabel}-${ch.name}-高清设计原图.jpg`;
      const verBarHtml = versions.length > 1
        ? `
          <div class="design-ver-bar" role="group" aria-label="切换设计原图版本">
            <span class="dv-count">共 ${versions.length} 版</span>
            ${versions.map((v, i) => `
              <button type="button" class="dv-pill${i === vIdx ? ' active' : ''}" data-ver-idx="${i}">${v.short || `V${versions.length - i}`}</button>
            `).join('')}
          </div>
        `
        : '';

      card.innerHTML = `
        <div class="design-media" data-zoom-char="${ch.id}">
          <img src="${curVer.src}" alt="${curVer.title || ds.title}">
          ${versions.length > 1 ? `<span class="design-multi-badge">${versions.length} 版原图可切换</span>` : ''}
          <span class="design-zoom-tag">
            <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/></svg>
            高清放大原图
          </span>
        </div>
        <div class="design-body">
          <div class="design-top">
            <span class="design-series-tag" style="--tag-accent:${ser?.accent || ch.accent}">${ser?.shortName || ch.rankLabel} · ${ch.categoryTag || '设计稿'}</span>
            <span class="design-swatches">${(ds.palette || []).map((c) => `<i style="background:${c}"></i>`).join('')}</span>
          </div>
          <div class="design-name-row">
            <h3>${ch.name}</h3>
            <span class="design-rank">${ch.rankLabel}</span>
          </div>
          ${verBarHtml}
          <p>${curVer.spec || ds.spec}</p>
          <div class="design-actions">
            <button type="button" class="act-primary" data-act="zoom">看原图</button>
            <button type="button" data-act="studio">${ch.has3D ? '3D 对照' : '标尺检视'}</button>
            <a href="${curVer.downloadUrl || ds.downloadUrl}" download="${dlFilename}">下载 (${curVer.downloadSize || ds.downloadSize})</a>
          </div>
        </div>
      `;
      card.querySelectorAll('[data-ver-idx]').forEach((vb) => {
        vb.addEventListener('click', (e) => {
          e.stopPropagation();
          this.activeDesignVer[ch.id] = Number(vb.dataset.verIdx);
          this._renderDesignGrid();
        });
      });
      const openVerLightbox = () => {
        this.openLightbox(
          curVer.src,
          curVer.title || ds.title,
          curVer.spec || ds.spec,
          curVer.downloadUrl || ds.downloadUrl,
          versions,
          vIdx
        );
      };
      card.querySelector('.design-media').addEventListener('click', openVerLightbox);
      card.querySelector('[data-act="zoom"]').addEventListener('click', openVerLightbox);
      card.querySelector('[data-act="studio"]').addEventListener('click', () => {
        this.cb.openStudio(ch.id, ch.has3D ? 'compare' : 'full');
      });
      grid.appendChild(card);
    }

    // Balance 3-column Design Originals grid cleanly with a contextual Custom/Upcoming slot
    const rem = list.length % 3;
    if (rem !== 0) {
      const fillCols = 3 - rem;
      const isLifeOnly = this.activeSeriesFilter === 'pokemon-life';
      const slot = document.createElement('article');
      slot.className = `design-card design-custom-slot span-cols-${fillCols}${isLifeOnly ? ' is-life-slot' : ''}`;
      slot.innerHTML = isLifeOnly
        ? `
          <div class="custom-slot-inner">
            <div class="custom-slot-badge">POKÉMON × LIFESTYLE · 持续扩展</div>
            <h3>更多宝可梦实用生活器物开发中</h3>
            <p>除首发「坐姿杰尼龟存钱罐」外，本系列正围绕桌面与居家实用场景拓展多色 3D 打印器物。想把你最爱的宝可梦做成日常好物？可直接发起点单定制。</p>
            <div class="custom-slot-tags">
              <span>皮卡丘 / 妙蛙种子桌面笔筒</span>
              <span>卡比兽 / 耿鬼小物收纳盒</span>
              <span>可达鸭抽纸盒 / 手机支架</span>
              <span>免手涂多色分件直印</span>
            </div>
            <button type="button" class="cta-gold" id="lifeSlotCta">预约宝可梦生活用品定制 →</button>
          </div>
        `
        : `
          <div class="custom-slot-inner">
            <div class="custom-slot-badge">CUSTOM COMMISSION SLOT</div>
            <h3>你的专属角色 / 生活器物席位</h3>
            <p>支持鬼灭 × LABUBU 新角色、宝可梦生活用品（存钱罐 / 笔筒 / 收纳盒 / 纸巾盒）或任意原创 IP 来图建模，全套输出免手涂多色 3MF 与 PDF 图纸。</p>
            <div class="custom-slot-tags">
              <span>正/侧/背来图即建</span>
              <span>潮玩手办 &amp; 实用生活器物</span>
              <span>支持改尺寸与配色</span>
            </div>
            <a href="#custom" class="cta-gold">预约来图定制 →</a>
          </div>
        `;
      const lifeBtn = slot.querySelector('#lifeSlotCta');
      if (lifeBtn) {
        lifeBtn.addEventListener('click', () => {
          $('#cfChar').value = '宝可梦 × 生活用品定制（笔筒/收纳盒/纸巾盒/支架）';
          $('#cfService').value = 'IP × 生活实用器物定制（存钱罐/收纳/笔筒等）';
          $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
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
    let lastSeries = null;
    for (const ch of this.catalog.characters) {
      if (ch.series !== lastSeries) {
        const ser = this._seriesOf(ch);
        const tag = document.createElement('span');
        tag.className = 'print-series-chip';
        tag.style.setProperty('--chip-accent', ser?.accent || '#dfb04c');
        tag.textContent = ser?.shortName || ch.rankLabel;
        host.appendChild(tag);
        lastSeries = ch.series;
      }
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
      : [{ id: 'default', name: ch.finishedPhotos?.[0]?.edition || '标准原画配色', desc: `${ch.nominalHeightMm}mm 原画设定色（支持预约首发）`, swatches: ch.designSheet.palette }];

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
      kokushibo: '上弦之壹 · 黑死牟（三视图参考）',
      douma: '上弦之贰 · 童磨（三视图参考）',
      akaza: '上弦之叁 · 猗窝座 (预约 3D 建模/打印)',
      zohakuten: '上弦之肆 · 憎珀天（三视图参考）',
      gyokko: '上弦之伍 · 玉壶（三视图参考）',
      nezuko: '灶门祢豆子 (预约 3D 建模/打印)',
      zenitsu: '我妻善逸 (预约 3D 建模/打印)',
      inosuke: '嘴平伊之助 (预约 3D 建模/打印)',
      squirtle: '宝可梦 · 杰尼龟存钱罐 (预约 3D 建模/打印)',
    };
    if (map[charId]) $('#cfChar').value = map[charId];
    if (colorwayName) $('#cfColorway').value = colorwayName;
    $('#custom').scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.cb.showToast(`已为你带入「${map[charId] || charId} · ${colorwayName || '默认配色'}」定制配置`);
  }

  openLightbox(src, title, sub, downloadUrl, versions = [], activeIdx = 0) {
    this.lbVersionsList = Array.isArray(versions) && versions.length > 1 ? versions : [];
    this.lbVersionIdx = Math.max(0, Math.min(activeIdx || 0, Math.max(0, this.lbVersionsList.length - 1)));
    this._applyLightboxItem({ src, title, spec: sub, downloadUrl }, true);
    this._renderLightboxVersions();
    $('#lightbox').hidden = false;
  }

  _applyLightboxItem(item, resetZoom = false) {
    $('#lbImg').src = item.src;
    $('#lbTitle').textContent = item.title || '高清原图预览';
    $('#lbSub').textContent = item.spec || item.sub || '滚轮缩放 · 拖拽平移 · 按 ESC 关闭';
    const dl = $('#lbDownload');
    if (item.downloadUrl) {
      dl.href = item.downloadUrl;
      if (item.filename) dl.setAttribute('download', item.filename);
      else dl.removeAttribute('download');
      dl.hidden = false;
    } else {
      dl.hidden = true;
    }
    if (resetZoom) this._setLbView('full');
  }

  _renderLightboxVersions() {
    const host = $('#lbVersions');
    if (!host) return;
    if (!this.lbVersionsList.length) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = '';
    this.lbVersionsList.forEach((v, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lb-ver-pill' + (idx === this.lbVersionIdx ? ' active' : '');
      btn.textContent = v.short || `V${this.lbVersionsList.length - idx}`;
      btn.title = v.label || v.title || '';
      btn.addEventListener('click', () => {
        this.lbVersionIdx = idx;
        // Keep current zoom/pan so user can directly A/B compare details across versions!
        this._applyLightboxItem(v, false);
        this._renderLightboxVersions();
      });
      host.appendChild(btn);
    });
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
    const csDemo = $('#csTry3DDemo');
    if (csDemo) csDemo.addEventListener('click', () => this.cb.openStudio('tanjiro', 'exploded'));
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
      const code = `PL-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
      const summary = [
        `【造物工坊 3DPRINT LAB · 定制委托单】`,
        `委托编号：${code}`,
        `定制作品：${$('#cfChar').value}`,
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
    const sections = ['hero', 'originals', 'series', 'designs', 'prints', 'custom'];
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
