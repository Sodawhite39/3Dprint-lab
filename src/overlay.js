import * as THREE from 'three';

const _v = new THREE.Vector3();

function projectPoint(vec3, camera, width, height) {
  _v.copy(vec3).project(camera);
  return {
    x: (_v.x + 1) * 0.5 * width,
    y: (1 - _v.y) * 0.5 * height,
    z: _v.z,
  };
}

function getUIObstacles(containerRect) {
  const selectors = [
    '#topbar', '#quickBar', '#bottomDock', '.tools', '#detail',
    '#return', '#releasePicker', '#compareControls', '#drawer:not([hidden])', '#tags.on .tag'
  ];
  const boxes = [];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.closest('[hidden]')) continue;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || Number(st.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      boxes.push({
        x0: r.left - containerRect.left - 6,
        y0: r.top - containerRect.top - 6,
        x1: r.right - containerRect.left + 6,
        y1: r.bottom - containerRect.top + 6,
      });
    }
  }
  return boxes;
}

function rectHitsObstacles(x, y, w, h, obstacles) {
  const x0 = x - w / 2, y0 = y - h / 2, x1 = x + w / 2, y1 = y + h / 2;
  for (const b of obstacles) {
    if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) return true;
  }
  return false;
}

function segmentMid(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

function segmentDir(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-4 ? { x: dx / len, y: dy / len, len } : { x: 1, y: 0, len: 0 };
}

// SAT-inspired exterior edge selector + SVG CAD dimension line generator (modeled after Tutti's C2())
export function renderMeasures(svgEl, { enabled, box3, camera, width, height, containerRect }) {
  if (!enabled || !box3 || box3.isEmpty() || !camera) {
    svgEl.setAttribute('hidden', '');
    svgEl.innerHTML = '';
    return;
  }
  svgEl.removeAttribute('hidden');
  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);

  const min = box3.min, max = box3.max;
  const size = new THREE.Vector3().subVectors(max, min);
  const corners3 = [];
  for (let i = 0; i < 8; i++) {
    corners3.push(new THREE.Vector3(
      i & 1 ? max.x : min.x,
      i & 2 ? max.y : min.y,
      i & 4 ? max.z : min.z
    ));
  }
  const pts = corners3.map((c) => projectPoint(c, camera, width, height));
  const center = projectPoint(new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5), camera, width, height);

  const obstacles = getUIObstacles(containerRect);
  const placedLabels = [];

  // 3 orthogonal axes: Y (Height), X (Width), Z (Depth)
  const axes = [
    { key: 'y', bit: 2, val: size.y, label: `${size.y.toFixed(1)} mm` },
    { key: 'x', bit: 1, val: size.x, label: `${size.x.toFixed(1)} mm` },
    { key: 'z', bit: 4, val: size.z, label: `${size.z.toFixed(1)} mm` },
  ];

  const offsetPx = width < 640 ? 18 : 26;
  const extPad = 6;
  let markup = '';

  for (const ax of axes) {
    if (ax.val < 0.8) continue;
    const candidates = [];
    for (let i = 0; i < 8; i++) {
      if (i & ax.bit) continue;
      const a = pts[i];
      const b = pts[i | ax.bit];
      const dir = segmentDir(a, b);
      if (dir.len < 22) continue; // foreshortened edge

      const mid = segmentMid(a, b);
      // Two perpendicular normals
      const n1 = { x: -dir.y, y: dir.x };
      const n2 = { x: dir.y, y: -dir.x };
      // Pick normal pointing outward from projected bounding box center
      const toMid = { x: mid.x - center.x, y: mid.y - center.y };
      const dot1 = n1.x * toMid.x + n1.y * toMid.y;
      const out = dot1 >= 0 ? n1 : n2;

      // Measure how far outside the hull this edge sits along `out`
      let maxProj = -Infinity;
      for (const p of pts) {
        const pr = (p.x - center.x) * out.x + (p.y - center.y) * out.y;
        if (pr > maxProj) maxProj = pr;
      }
      const edgeProj = (mid.x - center.x) * out.x + (mid.y - center.y) * out.y;
      const isSilhouette = Math.abs(edgeProj - maxProj) < 4.5;

      const pa = { x: a.x + out.x * offsetPx, y: a.y + out.y * offsetPx };
      const pb = { x: b.x + out.x * offsetPx, y: b.y + out.y * offsetPx };
      const lm = segmentMid(pa, pb);
      const pillW = ax.label.length * 7.2 + 16;
      const pillH = 22;

      const inBounds = lm.x > pillW / 2 + 10 && lm.x < width - pillW / 2 - 10 &&
                       lm.y > 90 && lm.y < height - 102;
      const hitsUI = rectHitsObstacles(lm.x, lm.y, pillW, pillH, obstacles);
      const hitsLabel = rectHitsObstacles(lm.x, lm.y, pillW + 8, pillH + 8, placedLabels);

      let score = dir.len * 0.35 + (isSilhouette ? 180 : 0);
      if (ax.key === 'y' && out.x < -0.2) score += 26;
      if (ax.key === 'x' && out.y > 0.2) score += 22;
      if (!inBounds) score -= 500;
      if (hitsUI) score -= 340;
      if (hitsLabel) score -= 340;

      candidates.push({ a, b, pa, pb, out, dir, lm, pillW, pillH, score });
    }

    candidates.sort((u, v) => v.score - u.score);
    const best = candidates[0];
    if (!best || best.score < -180) continue;

    placedLabels.push({
      x0: best.lm.x - best.pillW / 2,
      y0: best.lm.y - best.pillH / 2,
      x1: best.lm.x + best.pillW / 2,
      y1: best.lm.y + best.pillH / 2,
    });

    const ea0 = { x: best.a.x + best.out.x * 5, y: best.a.y + best.out.y * 5 };
    const ea1 = { x: best.pa.x + best.out.x * extPad, y: best.pa.y + best.out.y * extPad };
    const eb0 = { x: best.b.x + best.out.x * 5, y: best.b.y + best.out.y * 5 };
    const eb1 = { x: best.pb.x + best.out.x * extPad, y: best.pb.y + best.out.y * extPad };

    // 45-degree architectural CAD tick marks
    const tx = (best.dir.x + best.out.x) * 3.8;
    const ty = (best.dir.y + best.out.y) * 3.8;

    markup += `
      <line class="m-ext" x1="${ea0.x.toFixed(1)}" y1="${ea0.y.toFixed(1)}" x2="${ea1.x.toFixed(1)}" y2="${ea1.y.toFixed(1)}"/>
      <line class="m-ext" x1="${eb0.x.toFixed(1)}" y1="${eb0.y.toFixed(1)}" x2="${eb1.x.toFixed(1)}" y2="${eb1.y.toFixed(1)}"/>
      <line class="m-line" x1="${best.pa.x.toFixed(1)}" y1="${best.pa.y.toFixed(1)}" x2="${best.pb.x.toFixed(1)}" y2="${best.pb.y.toFixed(1)}"/>
      <line class="m-tick" x1="${(best.pa.x - tx).toFixed(1)}" y1="${(best.pa.y - ty).toFixed(1)}" x2="${(best.pa.x + tx).toFixed(1)}" y2="${(best.pa.y + ty).toFixed(1)}"/>
      <line class="m-tick" x1="${(best.pb.x - tx).toFixed(1)}" y1="${(best.pb.y - ty).toFixed(1)}" x2="${(best.pb.x + tx).toFixed(1)}" y2="${(best.pb.y + ty).toFixed(1)}"/>
      <rect class="m-pill" x="${(best.lm.x - best.pillW / 2).toFixed(1)}" y="${(best.lm.y - best.pillH / 2).toFixed(1)}" width="${best.pillW.toFixed(1)}" height="${best.pillH}" rx="11"/>
      <text class="m-txt" x="${best.lm.x.toFixed(1)}" y="${best.lm.y.toFixed(1)}">${ax.label}</text>
    `;
  }

  svgEl.innerHTML = markup;
}

// 3D-projected floating leader-line callout tags (Tutti #tags)
export class CalloutManager {
  constructor(containerEl, onSelectNode) {
    this.el = containerEl;
    this.onSelectNode = onSelectNode;
    this.items = [];
  }

  setCallouts(callouts) {
    this.el.innerHTML = '';
    this.items = [];
    for (const c of callouts || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag';
      const code = c.node.split(/\s+/)[0];
      btn.innerHTML = `<span class="tag-code">${code}</span>${c.label}`;
      btn.addEventListener('click', () => this.onSelectNode(c.node));
      this.el.appendChild(btn);
      this.items.push({ ...c, btn });
    }
  }

  update({ visible, getAnchorWorldPos, camera, width, height, drawerOpen }) {
    this.el.classList.toggle('on', Boolean(visible && this.items.length));
    if (!visible || !this.items.length || !camera) return;

    const leftList = [];
    const rightList = [];

    for (const item of this.items) {
      const wp = getAnchorWorldPos(item.node);
      if (!wp) {
        item.btn.style.display = 'none';
        continue;
      }
      item.btn.style.display = 'inline-flex';
      const sp = projectPoint(wp, camera, width, height);
      const isLeft = item.side === 'left' || (item.side !== 'right' && sp.x < width * 0.5);
      const entry = { item, ax: sp.x, ay: sp.y, isLeft };
      if (isLeft) leftList.push(entry);
      else rightList.push(entry);
    }

    const minY = 98;
    const maxY = height - 122;
    const minGap = 42;
    const rightBound = drawerOpen ? width - Math.min(372, width * 0.9) - 110 : width - 102;
    const leftMargin = Math.max(24, width * 0.045);

    const layoutColumn = (list, isLeft) => {
      list.sort((a, b) => a.ay - b.ay);
      let prevY = minY - minGap;
      for (const e of list) {
        e.ty = Math.max(minY, Math.min(maxY, Math.max(e.ay, prevY + minGap)));
        prevY = e.ty;
      }
      // Pull up if overflowing bottom
      for (let i = list.length - 1; i >= 0; i--) {
        const cap = i === list.length - 1 ? maxY : list[i + 1].ty - minGap;
        if (list[i].ty > cap) list[i].ty = Math.max(minY, cap);
      }

      for (const e of list) {
        const btn = e.item.btn;
        btn.classList.toggle('left', isLeft);
        const bw = btn.offsetWidth || 120;
        let tx;
        if (isLeft) {
          tx = Math.max(leftMargin, Math.min(e.ax - bw - 48, width * 0.34 - bw));
          btn.style.left = `${tx.toFixed(1)}px`;
          btn.style.right = 'auto';
          const dx = Math.max(12, e.ax - (tx + bw));
          const dy = e.ay - e.ty;
          const leader = Math.hypot(dx, dy);
          const slope = (Math.atan2(dy, dx) * 180) / Math.PI;
          btn.style.setProperty('--dx', `${dx.toFixed(1)}px`);
          btn.style.setProperty('--dy', `${dy.toFixed(1)}px`);
          btn.style.setProperty('--leader', `${leader.toFixed(1)}px`);
          btn.style.setProperty('--slope', `${slope.toFixed(2)}deg`);
        } else {
          tx = Math.min(rightBound - bw, Math.max(e.ax + 48, width * 0.66));
          btn.style.left = `${tx.toFixed(1)}px`;
          btn.style.right = 'auto';
          const dx = Math.max(12, tx - e.ax);
          const dy = e.ay - e.ty;
          const leader = Math.hypot(dx, dy);
          const slope = (Math.atan2(-dy, dx) * 180) / Math.PI;
          btn.style.setProperty('--dx', `${dx.toFixed(1)}px`);
          btn.style.setProperty('--dy', `${dy.toFixed(1)}px`);
          btn.style.setProperty('--leader', `${leader.toFixed(1)}px`);
          btn.style.setProperty('--slope', `${slope.toFixed(2)}deg`);
        }
        btn.style.top = `${e.ty.toFixed(1)}px`;
      }
    };

    layoutColumn(leftList, true);
    layoutColumn(rightList, false);
  }
}
