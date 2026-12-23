import './styles.css';
import './portal.css';
import { ShowcaseEngine } from './engine.js';
import { TurnaroundViewer2D } from './viewer2d.js';
import { PortalController } from './portal.js';

const $ = (sel) => document.querySelector(sel);

const MODE_3D = [
  { id: 'assembled', label: '整装', icon: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M12 12 20 7.5M12 12v9M12 12 4 7.5"/>' },
  { id: 'grouped',   label: '拆组', icon: '<rect x="5" y="3" width="14" height="5" rx="1.2"/><rect x="4" y="10" width="16" height="5" rx="1.2"/><rect x="6" y="17" width="12" height="4" rx="1.2"/>' },
  { id: 'exploded',  label: '分解', icon: '<path d="m12 2 8 4.5-8 4.5-8-4.5L12 2Z"/><path d="m4 12 8 4.5 8-4.5"/><path d="m4 17 8 4.5 8-4.5"/>' },
  { id: 'compare',   label: '原画对照', icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/><circle cx="7.5" cy="10" r="1.5"/>' },
];

const MODE_2D = [
  { id: 'full',  label: '三视全景', icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14M15 5v14"/>' },
  { id: 'front', label: '正面特写', icon: '<circle cx="12" cy="9" r="3.5"/><path d="M6 20c1.2-3.2 3.5-5 6-5s4.8 1.8 6 5"/>' },
  { id: 'side',  label: '侧面特写', icon: '<path d="M8 5h5a5 5 0 0 1 5 5v4a5 5 0 0 1-5 5H8V5Z"/>' },
  { id: 'back',  label: '背面特写', icon: '<rect x="5" y="4" width="14" height="16" rx="3"/><path d="M9 9h6M9 13h6"/>' },
];

const state = {
  catalog: null,
  char: null,
  versionId: null,
  mode3D: 'assembled',
  mode2D: 'full',
  compareKind: 'split', // 'split' | 'overlay'
  overlayAlpha: 0.48,
  ruler: false,
  paperMode: true,
  drawerOpen: false,
  drawerTab: 'palette',
  activePresetId: 'default',
  colorOverrides: {},
  nodeOverrides: {},
  colorHistory: [],
  loadedMaterials: [],
  activePlateIdx: null,
  pinsVisible: true,
  partSearch: '',
  focusedNode: null,
  inStudio: false,
  toastTimer: null,
};

let portal = null;

function findPartMeta(partName) {
  const parts = state.char?.parts || [];
  const direct = parts.find((p) => p.nodeName === partName);
  if (direct) return direct;
  const code = (String(partName).match(/^[A-Z]\d{2}/i)?.[0] || String(partName).split(/[\s_]+/)[0]).toUpperCase();
  return parts.find((p) => p.code.toUpperCase() === code) || null;
}

const engine = new ShowcaseEngine(
  $('#world'),
  $('#measures'),
  $('#tags'),
  {
    onHoverPart(partName, x, y) {
      const tip = $('#hoverTip');
      if (!partName || state.focusedNode) {
        tip.hidden = true;
        return;
      }
      const meta = findPartMeta(partName);
      const code = meta?.code || partName.split(/[\s_]+/)[0];
      const label = meta?.label || partName;
      const plate = meta?.plate ? `${meta.plate}` : '';
      tip.innerHTML = `<b>${code}</b>${label}${plate ? `<span>${plate}</span>` : ''}`;
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
      tip.hidden = false;
    },
    onFocusChange(nodeName, flipped) {
      state.focusedNode = nodeName;
      document.body.classList.toggle('focusing', Boolean(nodeName));
      $('#return').hidden = !nodeName;
      $('#detail').hidden = !nodeName;
      $('#hoverTip').hidden = true;
      if (!nodeName) return;

      const meta = findPartMeta(nodeName);
      const code = meta?.code || nodeName.split(/[\s_]+/)[0];
      const label = meta?.label || nodeName.replace(code, '').replace(/^[\s_]+/, '').trim() || nodeName;
      $('#detailCode').textContent = code;
      $('#detailName').textContent = label;
      $('#detailPlate').textContent = meta?.plate ? `盘号 ${meta.plate}` : '独立分件';
      $('#detailDims').textContent = meta?.sizeMm
        ? `${meta.sizeMm[0]} × ${meta.sizeMm[1]} × ${meta.sizeMm[2]} mm`
        : '';
      $('#detailTip').textContent = meta?.tip || (meta?.filament ? `耗材：${meta.filament}` : '拖动可 360° 审视结构与卡榫细节，点击右侧标尺查看零件精确毫米尺寸。');
      $('#flip span').textContent = flipped ? '翻回正面' : '翻到背面';
    },
  }
);

const viewer2D = new TurnaroundViewer2D();

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function setAccentTheme(char) {
  const r = document.documentElement.style;
  r.setProperty('--accent', char.accent || '#dfb04c');
  r.setProperty('--accent-2', char.accent2 || '#9d6bff');
  // Convert accent hex to soft glow rgba
  const hex = (char.accent || '#dfb04c').replace('#', '');
  const rv = parseInt(hex.slice(0, 2), 16) || 223;
  const gv = parseInt(hex.slice(2, 4), 16) || 176;
  const bv = parseInt(hex.slice(4, 6), 16) || 76;
  r.setProperty('--accent-glow', `rgba(${rv}, ${gv}, ${bv}, 0.28)`);
  // Determine readable foreground on accent pill
  const lum = (0.299 * rv + 0.587 * gv + 0.114 * bv) / 255;
  r.setProperty('--accent-ink', lum > 0.54 ? '#120d1b' : '#ffffff');
  engine.setTheme(state.paperMode, char.accent);
}

function renderRoster() {
  const nav = $('#roster');
  nav.innerHTML = '';
  let lastFaction = null;
  for (const ch of state.catalog.characters) {
    if (lastFaction && ch.faction !== lastFaction) {
      const sep = document.createElement('i');
      sep.className = 'roster-sep';
      nav.appendChild(sep);
    }
    lastFaction = ch.faction;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seat-btn' + (state.char?.id === ch.id ? ' active' : '');
    btn.dataset.charId = ch.id;
    const tagCls = ch.has3D ? 'seat-tag is3d' : 'seat-tag';
    const tagText = ch.has3D ? '3D' : (ch.placeholder ? '待补' : '2D');
    btn.innerHTML = `<span class="seat-kanji">${ch.rankKanji}</span><span>${ch.name}</span><span class="${tagCls}">${tagText}</span>`;
    btn.addEventListener('click', () => selectCharacter(ch.id));
    nav.appendChild(btn);
  }
}

function renderModes() {
  const bar = $('#modes');
  bar.innerHTML = '';
  const list = state.char.has3D ? MODE_3D : MODE_2D;
  const activeId = state.char.has3D ? state.mode3D : state.mode2D;

  for (const m of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = m.id === activeId ? 'active' : '';
    btn.dataset.mode = m.id;
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${m.icon}</svg><span>${m.label}</span>`;
    btn.addEventListener('click', () => {
      if (state.char.has3D) set3DMode(m.id);
      else set2DMode(m.id);
    });
    bar.appendChild(btn);
  }
}

function renderVersionPicker() {
  const versions = state.char.versions || [];
  const cur = versions.find((v) => v.id === state.versionId) || versions[0];
  $('#versionBtn').textContent = cur ? `Ver. ${cur.short}` : 'Ver. 1';
  const menu = $('#releaseChoices');
  menu.innerHTML = '';
  for (const v of versions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ver-item' + (v.id === cur?.id ? ' active' : '');
    btn.innerHTML = `<b>${v.label}</b><span>${v.note || ''}</span>`;
    btn.addEventListener('click', () => {
      menu.hidden = true;
      $('#versionBtn').setAttribute('aria-expanded', 'false');
      if (v.id !== state.versionId && v.model) {
        loadCharacterVersion(v.id);
      }
    });
    menu.appendChild(btn);
  }
}

function renderQuickBar() {
  const bar = $('#quickBar');
  bar.innerHTML = '';
  const ch = state.char;

  if (ch.has3D && ch.presets?.length) {
    for (const p of ch.presets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-chip' + (state.activePresetId === p.id ? ' active' : '');
      btn.title = `${p.name} · ${p.desc}`;
      const shortName = p.name.split('·')[0].trim();
      const dots = (p.swatches || []).slice(0, 2).map((c) => `<i style="background:${c}"></i>`).join('');
      btn.innerHTML = `<span class="q-dots">${dots}</span><span>${shortName}</span>`;
      btn.addEventListener('click', () => applyPreset(p.id, true));
      bar.appendChild(btn);
    }
  } else {
    const s = ch.stats || {};
    bar.innerHTML = `<span class="q-stat">${ch.rankLabel} · ${ch.nominalHeightMm || 160} mm · ${s.time || '设计档案'}</span>`;
  }
}

function updateDrawerDots() {
  const dots = $('#drawerDots').querySelectorAll('i');
  const preset = (state.char?.presets || []).find((p) => p.id === state.activePresetId);
  const sw = preset?.swatches || [state.char?.accent || '#9d6bff', state.char?.accent2 || '#dfb04c', '#f3ead9'];
  dots.forEach((d, idx) => { d.style.background = sw[idx] || sw[0]; });
}

function renderDrawer() {
  const ch = state.char;
  if (!ch) return;

  // Tab 1: Palette
  const pal = $('#tab-palette');
  if (ch.has3D) {
    const presetsHtml = (ch.presets || []).map((p) => `
      <button type="button" class="preset-card${state.activePresetId === p.id ? ' active' : ''}" data-preset="${p.id}">
        <span class="preset-swatches">${(p.swatches || []).map((s) => `<i style="background:${s}"></i>`).join('')}</span>
        <span class="preset-name">${p.name}</span>
        <span class="preset-desc">${p.desc}</span>
      </button>
    `).join('');

    const mats = state.loadedMaterials.length ? state.loadedMaterials : (ch.materials || []);
    const matNames = ch.materialNames || {};
    const matRowsHtml = mats.map((m) => {
      const curHex = state.colorOverrides[m.name] || m.hex;
      const cn = matNames[m.name] || m.name;
      return `
        <div class="mat-row">
          <div class="mat-info"><b>${cn}</b><span>${m.name}</span></div>
          <label class="mat-picker">
            <code>${curHex.toUpperCase()}</code>
            <input type="color" data-mat="${m.name}" value="${curHex}">
          </label>
        </div>
      `;
    }).join('');

    pal.innerHTML = `
      <div class="drawer-sec-title">耗材配色预设 <span>一键实时重染 3D 彩模</span></div>
      <div class="preset-grid">${presetsHtml}</div>
      <div class="drawer-divider"></div>
      <div class="drawer-sec-title">拓竹 X2D 逐通道微调 <span>${mats.length} 组材质</span></div>
      <div class="mat-list">${matRowsHtml}</div>
    `;

    pal.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyPreset(btn.dataset.preset, true));
    });
    pal.querySelectorAll('input[data-mat]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const mn = inp.dataset.mat;
        const val = e.target.value;
        pushColorHistory();
        state.activePresetId = 'custom';
        state.colorOverrides[mn] = val;
        // Also clear per-node conflict for that channel if user manually edits
        for (const k of Object.keys(state.nodeOverrides)) {
          if (state.nodeOverrides[k]?.[mn]) {
            state.nodeOverrides[k] = { ...state.nodeOverrides[k], [mn]: val };
          }
        }
        inp.previousElementSibling.textContent = val.toUpperCase();
        engine.applyColors(state.colorOverrides, state.nodeOverrides);
        renderQuickBar();
        pal.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
      });
    });
  } else {
    pal.innerHTML = `
      <div class="drawer-sec-title">设计要点档案 <span>${ch.rankLabel}</span></div>
      <div class="slot-notes">
        ${(ch.designNotes || []).map((n) => `<div class="slot-note"><b>${n.title}</b><span>${n.detail}</span></div>`).join('')}
      </div>
      <div class="drawer-divider"></div>
      <div class="drawer-sec-title">升级为三维拆解展台</div>
      <button type="button" class="gold-btn" style="width:100%" id="drawerImportGlb">导入 .glb 模型解锁 3D 调色与拆解</button>
    `;
    pal.querySelector('#drawerImportGlb')?.addEventListener('click', () => $('#fileInput').click());
  }

  // Tab 2: Plates
  const pl = $('#tab-plates');
  const plates = ch.plates || [];
  if (plates.length) {
    pl.innerHTML = `
      <div class="drawer-sec-title">拓竹 X2D 逐盘装料表 <span>点击盘号高亮 3D 零件</span></div>
      <div class="q-stat" style="padding:0 0 10px">共 ${ch.stats?.parts || '—'} 件 · ${ch.stats?.plates || plates.length} 盘 · 预估 ${ch.stats?.weight || '—'} · ${ch.stats?.time || '—'}</div>
      ${plates.map((p, idx) => `
        <button type="button" class="plate-card${state.activePlateIdx === idx ? ' active' : ''}" data-plate-idx="${idx}">
          <div class="plate-top">
            <span class="plate-id">${p.plate}</span>
            <span class="plate-title">${p.title || '打印盘'}</span>
          </div>
          <div class="plate-codes">${p.parts || '—'}</div>
          <div class="plate-meta">
            ${p.colors ? `<span>料：${p.colors}</span>` : ''}
            ${p.weight ? `<span>重：${p.weight}</span>` : ''}
            ${p.time ? `<span>时：${p.time}</span>` : ''}
          </div>
        </button>
      `).join('')}
    `;
    pl.querySelectorAll('[data-plate-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.plateIdx);
        if (state.activePlateIdx === idx) {
          state.activePlateIdx = null;
          engine.setHighlightPlate(null);
          showToast('已恢复全部零件显示');
        } else {
          state.activePlateIdx = idx;
          const p = plates[idx];
          engine.setHighlightPlate(p.partCodes);
          showToast(`高亮 ${p.plate}：${p.parts || p.title}`);
        }
        renderDrawer();
      });
    });
  } else {
    pl.innerHTML = `<div class="drawer-sec-title">打印分盘信息</div><p style="font-size:12.5px;color:var(--ink-dim);line-height:1.6">当前角色暂无 X2D 切片分盘清单。完成分件建模后，将 3D 模型与分盘表导入即可在此按盘高亮排查。</p>`;
  }

  // Tab 3: Parts
  const pt = $('#tab-parts');
  const parts = ch.parts || [];
  if (parts.length) {
    const q = state.partSearch.trim().toLowerCase();
    const filtered = parts.filter((p) => !q || p.nodeName.toLowerCase().includes(q) || (p.filament || '').toLowerCase().includes(q));
    const grouped = new Map();
    for (const p of filtered) {
      if (!grouped.has(p.groupLabel)) grouped.set(p.groupLabel, []);
      grouped.get(p.groupLabel).push(p);
    }
    let listHtml = '';
    for (const [gLabel, items] of grouped.entries()) {
      listHtml += `<div class="part-group-hd">${gLabel} (${items.length})</div>`;
      for (const item of items) {
        listHtml += `
          <button type="button" class="part-item" data-node="${item.nodeName}">
            <span class="part-item-l"><span class="part-code">${item.code}</span><span class="part-label">${item.label}</span></span>
            <span class="part-dim">${item.sizeMm ? `${Math.round(item.sizeMm[0])}×${Math.round(item.sizeMm[1])}mm` : ''}</span>
          </button>
        `;
      }
    }
    pt.innerHTML = `
      <div class="parts-toolbar">
        <input type="search" class="parts-search" id="partSearchInput" placeholder="搜索零件编号或名称…" value="${state.partSearch}">
        <button type="button" class="toggle-pins-btn${state.pinsVisible ? ' active' : ''}" id="togglePinsBtn">${state.pinsVisible ? '插销显' : '插销隐'}</button>
      </div>
      ${listHtml || '<p style="font-size:12px;color:var(--ink-dim)">无匹配零件</p>'}
    `;
    pt.querySelector('#partSearchInput').addEventListener('input', (e) => {
      state.partSearch = e.target.value;
      renderDrawer();
      const inp = pt.querySelector('#partSearchInput');
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    });
    pt.querySelector('#togglePinsBtn').addEventListener('click', () => {
      state.pinsVisible = !state.pinsVisible;
      engine.setPinsVisible(state.pinsVisible);
      renderDrawer();
    });
    pt.querySelectorAll('[data-node]').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.focusPart(btn.dataset.node);
      });
    });
  } else {
    pt.innerHTML = `<div class="drawer-sec-title">分件目录</div><p style="font-size:12.5px;color:var(--ink-dim);line-height:1.6">当前为 2D 三视图档案模式；拖入包含独立分件节点的 .glb 后将自动生成完整可交互零件树。</p>`;
  }

  // Tab 4: Gallery
  const gal = $('#tab-gallery');
  const gList = ch.gallery || [];
  gal.innerHTML = `
    <div class="drawer-sec-title">2D 设计图与工程实拍 <span>${gList.length} 张</span></div>
    <div class="gal-grid">
      ${gList.map((g, i) => `
        <button type="button" class="gal-card" data-gal-idx="${i}">
          <img src="${g.src}" alt="${g.title}">
          <div>${g.title}</div>
        </button>
      `).join('')}
    </div>
    <div class="drawer-divider"></div>
    <button type="button" class="gold-btn" style="width:100%" id="galUploadBtn">添加/替换本地设计图或 .glb</button>
  `;
  gal.querySelectorAll('[data-gal-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.galIdx);
      viewer2D.selectImage(idx);
      if (ch.has3D) set3DMode('compare');
    });
  });
  gal.querySelector('#galUploadBtn').addEventListener('click', () => $('#fileInput').click());
}

function pushColorHistory() {
  state.colorHistory.push({
    preset: state.activePresetId,
    overrides: { ...state.colorOverrides },
    nodeOverrides: JSON.parse(JSON.stringify(state.nodeOverrides)),
  });
  if (state.colorHistory.length > 25) state.colorHistory.shift();
}

function applyPreset(presetId, recordUndo = false) {
  const preset = (state.char?.presets || []).find((p) => p.id === presetId);
  if (!preset) return;
  if (recordUndo) pushColorHistory();
  state.activePresetId = preset.id;
  state.colorOverrides = { ...(preset.overrides || {}) };
  state.nodeOverrides = JSON.parse(JSON.stringify(preset.nodeOverrides || {}));
  engine.applyColors(state.colorOverrides, state.nodeOverrides);
  updateDrawerDots();
  renderQuickBar();
  renderDrawer();
}

function set3DMode(modeId) {
  state.mode3D = modeId;
  engine.exitFocus();
  const isCompare = modeId === 'compare';
  $('#compareControls').hidden = !isCompare;

  if (isCompare) {
    applyCompareSubMode(state.compareKind);
    engine.setMode('assembled');
  } else {
    document.body.classList.remove('mode-compare-split');
    $('#refStage').hidden = true;
    viewer2D.setGhost(false);
    engine.setMode(modeId);
    engine.resize();
  }
  renderModes();
}

function applyCompareSubMode(kind) {
  state.compareKind = kind;
  $('#compareControls').querySelectorAll('[data-cmp]').forEach((b) => {
    b.classList.toggle('active', b.dataset.cmp === kind);
  });
  const isSplit = kind === 'split';
  $('#overlayAlphaWrap').hidden = isSplit;
  document.body.classList.toggle('mode-compare-split', isSplit);
  $('#refStage').hidden = !isSplit;
  viewer2D.setGhost(!isSplit, state.overlayAlpha);
  if (!isSplit) {
    engine.setCameraPreset('front');
  }
  requestAnimationFrame(() => engine.resize());
}

function set2DMode(preset) {
  state.mode2D = preset;
  viewer2D.setPresetView(preset);
  renderModes();
}

async function loadCharacterVersion(verId) {
  const ch = state.char;
  const ver = (ch.versions || []).find((v) => v.id === verId) || ch.versions?.[0];
  if (!ver || !ver.model) return;
  state.versionId = ver.id;
  renderVersionPicker();

  const curtain = $('#load');
  $('#loadTitle').textContent = `${ch.rankLabel} · ${ch.name}`;
  $('#loadSub').textContent = `正在加载 ${ver.label} 三维分件彩模…`;
  curtain.classList.remove('done');

  try {
    const res = await engine.loadModel(ver.model, ch);
    state.loadedMaterials = res.materials;
    state.activePlateIdx = null;
    state.colorHistory = [];
    const defaultPreset = ch.defaultPreset || ch.presets?.[0]?.id || 'default';
    applyPreset(defaultPreset, false);
    set3DMode(state.mode3D === 'compare' ? 'compare' : 'assembled');
    renderDrawer();
    curtain.classList.add('done');
  } catch (err) {
    console.error(err);
    $('#loadTitle').textContent = '模型加载失败';
    $('#loadSub').textContent = String(err?.message || err);
  }
}

async function selectCharacter(charId) {
  const ch = state.catalog.characters.find((c) => c.id === charId);
  if (!ch) return;

  state.char = ch;
  state.versionId = ch.defaultVersion;
  state.activePlateIdx = null;
  state.partSearch = '';
  state.pinsVisible = true;
  state.mode3D = 'assembled';
  state.mode2D = 'full';
  if (state.inStudio) {
    history.replaceState(null, '', `#studio/${ch.id}`);
  }

  $('#brandName').textContent = `${ch.rankLabel} · ${ch.name}`;
  $('#brandSub').textContent = ch.subtitle;
  setAccentTheme(ch);
  renderRoster();
  renderVersionPicker();
  viewer2D.setCharacter(ch, 0);

  document.body.classList.toggle('is-2d', !ch.has3D);
  document.body.classList.remove('mode-compare-split');
  $('#compareControls').hidden = true;
  viewer2D.setGhost(false);

  if (ch.has3D) {
    $('#refStage').hidden = true;
    $('#viewFront').hidden = false;
    $('#viewSide').hidden = false;
    $('#viewTop').hidden = false;
    $('#viewIso').hidden = false;
    await loadCharacterVersion(ch.defaultVersion);
  } else {
    engine.exitFocus(true);
    $('#refStage').hidden = false;
    $('#load').classList.add('done');
    $('#viewFront').hidden = true;
    $('#viewSide').hidden = true;
    $('#viewTop').hidden = true;
    $('#viewIso').hidden = true;
    viewer2D.setRuler(state.ruler);
    updateDrawerDots();
    renderQuickBar();
    renderModes();
    renderDrawer();
  }
}

async function handleLocalFiles(files) {
  const file = files?.[0];
  if (!file || !state.char) return;
  const name = file.name.toLowerCase();
  const url = URL.createObjectURL(file);

  if (name.endsWith('.glb') || name.endsWith('.gltf')) {
    const ch = state.char;
    ch.has3D = true;
    ch.placeholder = false;
    const customVer = {
      id: `local-${Date.now()}`,
      label: `本地导入 · ${file.name}`,
      short: '本地',
      model: url,
      note: '浏览器本地加载的自定义 GLB 模型',
    };
    ch.versions = [customVer, ...(ch.versions || []).filter((v) => v.model)];
    ch.defaultVersion = customVer.id;
    document.body.classList.remove('is-2d');
    $('#refStage').hidden = true;
    $('#viewFront').hidden = false;
    $('#viewSide').hidden = false;
    $('#viewTop').hidden = false;
    $('#viewIso').hidden = false;
    renderRoster();
    await loadCharacterVersion(customVer.id);
    // Build basic part entries from loaded nodes if character had no CSV
    if (!ch.parts?.length && engine.partRecords.length) {
      ch.parts = engine.partRecords.map((r) => {
        const dx = r.baseBox.max.x - r.baseBox.min.x;
        const dy = r.baseBox.max.y - r.baseBox.min.y;
        const dz = r.baseBox.max.z - r.baseBox.min.z;
        return {
          nodeName: r.name,
          code: r.code,
          label: r.name.replace(r.code, '').trim() || r.name,
          group: 'custom',
          groupLabel: '导入零件',
          sizeMm: [Number(dx.toFixed(1)), Number(dy.toFixed(1)), Number(dz.toFixed(1))],
        };
      });
      renderDrawer();
    }
    showToast(`已载入三维模型：${file.name}`);
  } else if (file.type.startsWith('image/')) {
    const ch = state.char;
    ch.placeholder = false;
    ch.gallery = [{ id: `local-${Date.now()}`, title: `本地导入 · ${file.name}`, src: url, kind: 'turnaround' }, ...(ch.gallery || [])];
    viewer2D.setCharacter(ch, 0);
    renderRoster();
    renderDrawer();
    if (ch.has3D) set3DMode('compare');
    else set2DMode('full');
    showToast(`已载入设计图：${file.name}`);
  } else {
    showToast('请拖入 .glb 模型或 PNG / JPG / WebP 图片');
  }
}

function toggleTheme() {
  state.paperMode = !state.paperMode;
  document.body.classList.toggle('paper-mode', state.paperMode);
  engine.setTheme(state.paperMode, state.char?.accent || '#cf5628');
  showToast(state.paperMode ? '已切换至暖白美术馆画纸风' : '已切换至钛灰工业暗夜展台');
}

async function openStudio(charId = 'gyutaro', initialMode = 'assembled', presetId = null) {
  state.inStudio = true;
  document.body.classList.add('in-studio');
  $('#studioApp').hidden = false;
  engine.setPaused(false);
  history.replaceState(null, '', `#studio/${charId}`);

  if (!state.char || state.char.id !== charId) {
    await selectCharacter(charId);
  } else {
    engine.resize();
  }

  if (presetId && state.char?.has3D) {
    applyPreset(presetId, false);
  }
  if (state.char?.has3D && initialMode) {
    set3DMode(initialMode);
  } else if (state.char && !state.char.has3D && initialMode) {
    set2DMode(initialMode);
  }
}

function exitStudio(targetSection = 'hero') {
  state.inStudio = false;
  engine.exitFocus(true);
  engine.setPaused(true);
  document.body.classList.remove('in-studio');
  $('#studioApp').hidden = true;
  // Reset ambient halo accent to warm brand gold on Portal Home
  document.documentElement.style.setProperty('--accent', '#dfb04c');
  document.documentElement.style.setProperty('--accent-glow', 'rgba(223, 176, 76, 0.22)');
  history.replaceState(null, '', targetSection === 'hero' ? '#home' : `#${targetSection}`);
  requestAnimationFrame(() => {
    const el = document.getElementById(targetSection);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function bindUI() {
  // Back to Portal Home & Cross-Jump Buttons inside Studio
  $('#backToHome').addEventListener('click', () => exitStudio('hero'));
  $('#studioToPrint').addEventListener('click', () => {
    if (state.char && portal) portal.selectPrintCharacter(state.char.id);
    exitStudio('prints');
  });
  $('#studioToCustom').addEventListener('click', () => {
    const ch = state.char;
    const preset = ch?.presets?.find((p) => p.id === state.activePresetId);
    exitStudio('custom');
    if (ch && portal) {
      setTimeout(() => portal.prefillCustomForm(ch.id, preset?.name || '自定义配色方案'), 160);
    }
  });

  // Camera presets & CAD ruler
  $('#viewFront').addEventListener('click', () => engine.setCameraPreset('front'));
  $('#viewSide').addEventListener('click', () => engine.setCameraPreset('side'));
  $('#viewTop').addEventListener('click', () => engine.setCameraPreset('top'));
  $('#viewIso').addEventListener('click', () => engine.setCameraPreset('iso'));

  $('#ruler').addEventListener('click', () => {
    state.ruler = !state.ruler;
    $('#ruler').setAttribute('aria-pressed', String(state.ruler));
    engine.setRuler(state.ruler);
    viewer2D.setRuler(state.ruler);
  });

  // Theme toggle (Infinity Castle Dark <-> Tutti Paper Studio)
  $('#themeToggle').addEventListener('click', toggleTheme);

  // Drawer toggle & tabs
  $('#drawerToggle').addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    $('#drawer').hidden = !state.drawerOpen;
    $('#drawerToggle').setAttribute('aria-expanded', String(state.drawerOpen));
    document.body.classList.toggle('drawer-open', state.drawerOpen);
    engine.setDrawerOpen(state.drawerOpen);
  });

  $('#drawerBar').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.drawerTab = btn.dataset.tab;
      $('#drawerBar').querySelectorAll('button').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      document.querySelectorAll('.drawer-page').forEach((sec) => {
        sec.hidden = sec.id !== `tab-${state.drawerTab}`;
      });
    });
  });

  // Undo & Reset Colors
  $('#undoColor').addEventListener('click', () => {
    const prev = state.colorHistory.pop();
    if (!prev) {
      showToast('没有可撤销的配色记录');
      return;
    }
    state.activePresetId = prev.preset;
    state.colorOverrides = prev.overrides;
    state.nodeOverrides = prev.nodeOverrides;
    engine.applyColors(state.colorOverrides, state.nodeOverrides);
    updateDrawerDots();
    renderQuickBar();
    renderDrawer();
  });

  $('#resetColor').addEventListener('click', () => {
    const def = state.char?.defaultPreset || state.char?.presets?.[0]?.id;
    if (def) applyPreset(def, true);
    else {
      state.colorOverrides = {};
      state.nodeOverrides = {};
      engine.applyColors({}, {});
      renderDrawer();
    }
    showToast('已恢复默认耗材配色');
  });

  // Part Focus Controls
  $('#return').addEventListener('click', () => engine.exitFocus());
  $('#flip').addEventListener('click', () => engine.flipFocused());
  const stepPart = (delta) => {
    const list = engine.partRecords;
    if (!list.length || !state.focusedNode) return;
    const idx = list.findIndex((r) => r.name === state.focusedNode);
    const next = list[(idx + delta + list.length) % list.length];
    if (next) engine.focusPart(next.name);
  };
  $('#prevPart').addEventListener('click', () => stepPart(-1));
  $('#nextPart').addEventListener('click', () => stepPart(1));

  // Compare Controls
  $('#compareControls').querySelectorAll('[data-cmp]').forEach((btn) => {
    btn.addEventListener('click', () => applyCompareSubMode(btn.dataset.cmp));
  });
  $('#overlayAlpha').addEventListener('input', (e) => {
    state.overlayAlpha = Number(e.target.value) / 100;
    $('#overlayAlphaVal').textContent = `${e.target.value}%`;
    viewer2D.setGhost(true, state.overlayAlpha);
  });

  // Version Picker popover
  $('#versionBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('#releaseChoices');
    const open = menu.hidden;
    menu.hidden = !open;
    $('#versionBtn').setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#releasePicker')) {
      $('#releaseChoices').hidden = true;
      $('#versionBtn').setAttribute('aria-expanded', 'false');
    }
  });

  // File Import & Drag-and-Drop
  $('#importBtn').addEventListener('click', () => $('#fileInput').click());
  $('#slotImportBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => {
    handleLocalFiles(e.target.files);
    e.target.value = '';
  });

  let dragCounter = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    $('#dropZone').hidden = false;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) $('#dropZone').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    $('#dropZone').hidden = true;
    if (!state.inStudio) {
      openStudio('gyutaro', 'assembled').then(() => handleLocalFiles(e.dataTransfer?.files));
    } else {
      handleLocalFiles(e.dataTransfer?.files);
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (!state.inStudio || e.target.matches('input, textarea, select')) return;
    if (e.key === 'Escape' && state.focusedNode) engine.exitFocus();
    if (e.key.toLowerCase() === 'r') $('#ruler').click();
    if (e.key.toLowerCase() === 'f' && state.focusedNode) engine.flipFocused();
    if (['1', '2', '3', '4'].includes(e.key)) {
      const idx = Number(e.key) - 1;
      const list = state.char?.has3D ? MODE_3D : MODE_2D;
      if (list[idx]) {
        if (state.char.has3D) set3DMode(list[idx].id);
        else set2DMode(list[idx].id);
      }
    }
  });
}

async function boot() {
  document.body.classList.toggle('paper-mode', state.paperMode);
  bindUI();
  const resp = await fetch(`./data/catalog.json?t=${Date.now()}`, { cache: 'no-store' });
  state.catalog = await resp.json();

  portal = new PortalController(state.catalog, {
    openStudio,
    toggleTheme,
    showToast,
    getStudioState: () => {
      if (!state.char) return null;
      const preset = state.char.presets?.find((p) => p.id === state.activePresetId);
      return { charId: state.char.id, presetName: preset?.name || '自定义配色方案' };
    },
  });

  // Support deep links: #studio/gyutaro, #studio/tanjiro, #studio/nezuko, or portal sections (#designs, #prints, #custom)
  const rawHash = location.hash.replace('#', '').trim();
  if (rawHash.startsWith('studio/')) {
    const cid = rawHash.slice('studio/'.length);
    const valid = state.catalog.characters.some((c) => c.id === cid) ? cid : 'gyutaro';
    await openStudio(valid, 'assembled');
  } else if (state.catalog.characters.some((c) => c.id === rawHash)) {
    await openStudio(rawHash, 'assembled');
  } else {
    // Default arrival: Welcome Brand Home Portal!
    engine.setPaused(true);
    engine.setTheme(state.paperMode, '#cf5628');
    document.body.classList.remove('in-studio');
    $('#studioApp').hidden = true;
    document.documentElement.style.setProperty('--accent', '#cf5628');
    document.documentElement.style.setProperty('--accent-glow', 'rgba(207, 86, 40, 0.16)');
    if (rawHash && document.getElementById(rawHash)) {
      setTimeout(() => document.getElementById(rawHash).scrollIntoView({ behavior: 'smooth' }), 80);
    }
  }
}

boot().catch((err) => {
  console.error(err);
  showToast('站点初始化失败：' + String(err?.message || err));
});
