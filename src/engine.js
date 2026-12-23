import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'meshoptimizer/meshopt_decoder.module.js';
import { renderMeasures, CalloutManager } from './overlay.js';

const DEG = Math.PI / 180;
const ISO_POSE = { yaw: 26 * DEG, pitch: 12 * DEG };

export class ShowcaseEngine {
  constructor(canvas, measuresSvg, tagsContainer, callbacks) {
    this.canvas = canvas;
    this.measuresSvg = measuresSvg;
    this.callbacks = callbacks || {};

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-120, 120, 120, -120, -1600, 3200);
    this.camera.position.set(0, 80, 500);

    // PMREM RoomEnvironment (same studio reflection technique as Tutti)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(env, 0.045).texture;
    this.scene.environmentIntensity = 0.42;
    env.dispose();
    pmrem.dispose();

    // Three-point studio rig tuned for dark Infinity Castle + matte/silk PLA sculptures
    this.hemi = new THREE.HemisphereLight(0xf2eaff, 0x3b2d47, 0.95);
    this.keyLight = new THREE.DirectionalLight(0xfff5e4, 1.45);
    this.keyLight.position.set(-190, 340, 260);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -160;
    this.keyLight.shadow.camera.right = 160;
    this.keyLight.shadow.camera.top = 220;
    this.keyLight.shadow.camera.bottom = -100;
    this.keyLight.shadow.camera.near = 20;
    this.keyLight.shadow.camera.far = 900;
    this.keyLight.shadow.radius = 3.5;
    this.keyLight.shadow.bias = -0.00025;
    this.keyLight.shadow.normalBias = 0.4;

    this.rimLight = new THREE.DirectionalLight(0xb99cff, 0.9);
    this.rimLight.position.set(220, 190, -240);

    this.fillLight = new THREE.DirectionalLight(0xffe1b8, 0.48);
    this.fillLight.position.set(180, 90, 190);

    this.scene.add(this.hemi, this.keyLight, this.rimLight, this.fillLight);

    // Analytical SDF Contact Shadow + Subtle Infinity Castle Accent Plinth Ring
    this.groundUniforms = {
      uAlpha: { value: 1.0 },
      uAccent: { value: new THREE.Color('#9d6bff') },
      uPaper: { value: 0.0 },
      uRadius: { value: 64.0 },
    };
    const groundGeo = new THREE.PlaneGeometry(340, 340);
    const groundMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.groundUniforms,
      vertexShader: `
        varying vec2 vPos;
        void main() {
          vPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vPos;
        uniform float uAlpha;
        uniform vec3 uAccent;
        uniform float uPaper;
        uniform float uRadius;
        void main() {
          float r = length(vPos);
          // Multi-gaussian analytical contact shadow (inspired by Tutti _6())
          float s = 0.36 * exp(-pow(r / (uRadius * 0.52), 2.0))
                  + 0.24 * exp(-pow(r / (uRadius * 0.92), 2.0))
                  + 0.11 * exp(-pow(r / (uRadius * 1.55), 2.0));
          // Razor-thin architectural plinth ring in dark mode
          float ring1 = smoothstep(1.3, 0.0, abs(r - uRadius * 1.06)) * 0.38;
          float ring2 = smoothstep(1.0, 0.0, abs(r - uRadius * 1.24)) * 0.14;
          float halo  = 0.16 * exp(-pow(r / (uRadius * 1.18), 2.0));

          vec3 shadowCol = mix(vec3(0.02, 0.01, 0.05), vec3(0.16, 0.12, 0.08), uPaper);
          float ringAmt = (ring1 + ring2) * (1.0 - uPaper * 0.72);
          vec3 col = mix(shadowCol, uAccent, clamp(ringAmt * 2.2 + halo * (1.0 - uPaper), 0.0, 1.0));
          float alpha = clamp(s * mix(0.95, 0.65, uPaper) + ringAmt + halo * 0.35 * (1.0 - uPaper), 0.0, 0.92) * uAlpha;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.position.y = -0.35;
    this.scene.add(this.groundMesh);

    // Full-screen dim quad for Tutti's two-pass Part Focus isolation (Ke())
    this.dimScene = new THREE.Scene();
    this.dimCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.dimMat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color('#0c0816') },
        uAmount: { value: 0.0 },
      },
      vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uAmount; void main(){ gl_FragColor = vec4(uColor, uAmount); }',
    });
    const dimQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.dimMat);
    dimQuad.frustumCulled = false;
    this.dimScene.add(dimQuad);

    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.cache = new Map();

    // Model state
    this.modelRoot = null;
    this.partRecords = []; // { name, code, object, basePos, targetOffset, curOffset, meshes, baseBox, isPin }
    this.partByName = new Map();
    this.partByCode = new Map();
    this.materialRegistry = new Map(); // matName -> [{ mat, origHex, nodeName, earUniforms? }]
    this.charData = null;

    // Mode & camera state
    this.mode = 'assembled'; // 'assembled' | 'grouped' | 'exploded' | 'compare'
    this.rulerEnabled = false;
    this.paperMode = false;
    this.drawerOpen = false;
    this.pinsVisible = true;
    this.highlightPlateCodes = null;

    // Orbit & zoom targets (orthographic)
    this.yaw = ISO_POSE.yaw;
    this.pitch = ISO_POSE.pitch;
    this.targetYaw = ISO_POSE.yaw;
    this.targetPitch = ISO_POSE.pitch;
    this.zoom = 1.0;
    this.targetZoom = 1.0;
    this.pan = new THREE.Vector2(0, 0);
    this.targetPan = new THREE.Vector2(0, 0);
    this.camTarget = new THREE.Vector3(0, 80, 0);
    this.targetCamTarget = new THREE.Vector3(0, 80, 0);
    this.baseFitHalfH = 120;
    this.baseFitHalfW = 96;

    // Focus state
    this.focusedPart = null;
    this.focusProgress = 0;
    this.focusFlipped = false;
    this.preFocusPose = null;

    // Interaction state
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.hoveredPart = null;
    this.isDragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0 };
    this.dragLast = { x: 0, y: 0 };
    this.pointers = new Map();
    this.pinchDist = 0;

    this.callouts = new CalloutManager(tagsContainer, (nodeName) => {
      const rec = this.resolvePart(nodeName);
      if (rec) this.focusPart(rec.name);
    });

    this.width = 1;
    this.height = 1;
    this.paused = true;
    this.lastTime = performance.now();
    this._bindEvents();
    this.resize();
    this._loop(this.lastTime);
  }

  setPaused(paused) {
    this.paused = paused;
    if (!paused) {
      this.lastTime = performance.now();
      this.resize();
    }
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.resize());

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.canvas.setPointerCapture(e.pointerId);
      if (this.pointers.size === 1) {
        this.isDragging = true;
        this.dragMoved = false;
        this.dragStart = { x: e.clientX, y: e.clientY };
        this.dragLast = { x: e.clientX, y: e.clientY };
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.pinchDist > 4) {
          this.targetZoom = THREE.MathUtils.clamp(this.targetZoom * (dist / this.pinchDist), 0.45, 5.5);
        }
        this.pinchDist = dist;
        this.dragMoved = true;
        return;
      }

      if (this.isDragging) {
        const dx = e.clientX - this.dragLast.x;
        const dy = e.clientY - this.dragLast.y;
        this.dragLast = { x: e.clientX, y: e.clientY };
        if (Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y) > 4) {
          this.dragMoved = true;
        }
        if (e.shiftKey || e.buttons === 2) {
          const scale = (this.baseFitHalfH * 2) / (this.height * this.zoom);
          this.targetPan.x -= dx * scale;
          this.targetPan.y += dy * scale;
        } else {
          this.targetYaw -= dx * 0.0082;
          this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + dy * 0.0072, -1.42, 1.42);
        }
        this.callbacks.onHoverPart?.(null, e.clientX, e.clientY);
        return;
      }

      this._updateHover(e.clientX - rect.left, e.clientY - rect.top);
    });

    const onUp = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0 && this.isDragging) {
        const wasClick = !this.dragMoved;
        this.isDragging = false;
        if (wasClick) this._handleClick();
      }
    };
    this.canvas.addEventListener('pointerup', onUp);
    this.canvas.addEventListener('pointercancel', onUp);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerleave', () => {
      this._setHoveredPart(null);
      this.callbacks.onHoverPart?.(null, 0, 0);
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = THREE.MathUtils.clamp(e.deltaY, -130, 130);
      const factor = Math.exp(-delta * (e.ctrlKey ? 0.0085 : 0.002));
      this.targetZoom = THREE.MathUtils.clamp(this.targetZoom * factor, 0.45, 5.5);
    }, { passive: false });
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.renderer.setSize(this.width, this.height, false);
    this._updateCameraProjection();
  }

  _updateCameraProjection() {
    const aspect = this.width / Math.max(1, this.height);
    const z = Math.max(0.2, this.zoom);
    const halfH = Math.max(this.baseFitHalfH / z, (this.baseFitHalfW / z) / Math.max(0.35, aspect));
    const halfW = halfH * aspect;
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  setTheme(paperMode, accentHex) {
    this.paperMode = paperMode;
    if (accentHex) {
      this.groundUniforms.uAccent.value.set(accentHex);
      this.rimLight.color.set(accentHex).lerp(new THREE.Color('#ffffff'), 0.45);
    }
    this.groundUniforms.uPaper.value = paperMode ? 1.0 : 0.0;
    this.dimMat.uniforms.uColor.value.set(paperMode ? '#f4f0e8' : '#12151b');
    this.hemi.intensity = paperMode ? 1.15 : 0.98;
    this.hemi.groundColor.set(paperMode ? 0xf2ebe0 : 0x2a2f3a);
    this.keyLight.intensity = paperMode ? 1.32 : 1.5;
    this.rimLight.intensity = paperMode ? 0.45 : 0.95;
    this.scene.environmentIntensity = paperMode ? 0.34 : 0.46;
  }

  setDrawerOpen(open) {
    this.drawerOpen = open;
  }

  setRuler(enabled) {
    this.rulerEnabled = enabled;
    if (!enabled) {
      this.measuresSvg.setAttribute('hidden', '');
      this.measuresSvg.innerHTML = '';
    }
  }

  async loadModel(url, charData, { onProgress } = {}) {
    this.charData = charData;
    this.exitFocus(true);
    this.highlightPlateCodes = null;
    this.pinsVisible = true;

    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      this.modelRoot = null;
    }

    let gltfScene;
    if (this.cache.has(url)) {
      gltfScene = this.cache.get(url).clone(true);
    } else {
      const gltf = await new Promise((resolve, reject) => {
        this.loader.load(url, resolve, onProgress, reject);
      });
      this.cache.set(url, gltf.scene);
      gltfScene = gltf.scene.clone(true);
    }

    // Wrap & scale from meters to mm (or normalize if dropped custom GLB is already in mm)
    const root = new THREE.Group();
    root.name = 'FigureRoot';
    const rawBox = new THREE.Box3().setFromObject(gltfScene);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z);
    // X2D GLBs are in meters (~0.16); if a user drops an mm-scale GLB (~160), keep scale 1
    const scaleFactor = maxDim < 2.5 ? 1000 : (maxDim > 300 ? 160 / maxDim : 1);
    this.scaleFactor = scaleFactor;
    gltfScene.scale.setScalar(scaleFactor);
    gltfScene.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(gltfScene);
    const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
    // Center X/Z and rest feet at Y = 0
    gltfScene.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
    root.add(gltfScene);
    root.updateMatrixWorld(true);

    this.modelRoot = root;
    this.scene.add(root);

    // Index every named part node & clone materials for independent per-node tint/ghosting/ear-split
    this.partRecords = [];
    this.partByName.clear();
    this.partByCode.clear();
    this.materialRegistry.clear();

    const collectParts = (parent) => {
      for (const child of parent.children) {
        const hasMesh = child.isMesh || child.children.some((c) => c.isMesh);
        if (hasMesh) {
          const name = child.name || `Part_${this.partRecords.length + 1}`;
          const code = (name.match(/^[A-Z]\d{2}/i)?.[0] || name.split(/[\s_]+/)[0]).toUpperCase();
          const isPin = /^P\d+/i.test(code) || /销|方块|方柱|支架/.test(name);
          const meshes = [];
          child.traverse((obj) => {
            if (!obj.isMesh) return;
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.userData.partName = name;
            obj.userData.partCode = code;
            const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const clonedMats = srcMats.map((m) => {
              const cm = m.clone();
              cm.roughness = Math.min(0.86, Math.max(0.32, cm.roughness ?? 0.58));
              cm.metalness = cm.metalness ?? 0.04;
              const matName = m.name || 'default';
              const origHex = '#' + cm.color.getHexString();
              const rec = { mat: cm, origHex, nodeName: name, code, earUniforms: null };
              if (!this.materialRegistry.has(matName)) this.materialRegistry.set(matName, []);
              this.materialRegistry.get(matName).push(rec);
              return cm;
            });
            obj.material = Array.isArray(obj.material) ? clonedMats : clonedMats[0];
            meshes.push(obj);
          });

          const baseBox = new THREE.Box3().setFromObject(child);
          const record = {
            name,
            code,
            isPin,
            object: child,
            basePos: child.position.clone(),
            curOffset: new THREE.Vector3(),
            targetOffset: new THREE.Vector3(),
            meshes,
            baseBox,
            earUniformsList: [],
          };
          this.partRecords.push(record);
          this.partByName.set(name, record);
          this.partByCode.set(code, record);
        } else {
          collectParts(child);
        }
      }
    };
    collectParts(gltfScene);

    // Compute overall assembled bounds for framing & ground shadow sizing
    this.assembledBox = new THREE.Box3().setFromObject(root);
    const fullSize = this.assembledBox.getSize(new THREE.Vector3());
    this.groundUniforms.uRadius.value = Math.max(46, Math.max(fullSize.x, fullSize.z) * 0.58);
    this.baseFitHalfH = Math.max(108, fullSize.y * 0.72);
    this.baseFitHalfW = Math.max(88, Math.max(fullSize.x, fullSize.z) * 0.86);

    this.callouts.setCallouts(charData?.callouts || []);
    this.setMode(this.mode === 'compare' ? 'assembled' : this.mode, true);
    this.setCameraPreset('iso', true);

    return {
      parts: this.partRecords.map((p) => p.name),
      materials: [...this.materialRegistry.entries()].map(([name, list]) => ({
        name,
        hex: list[0]?.origHex || '#cccccc',
      })),
    };
  }

  _installEarSplitShader(mat, record) {
    if (mat.userData.__earHooked) return mat.userData.__earUniforms;
    const uniforms = {
      uUseEarSplit: { value: 0.0 },
      uEarSplitY: { value: 123.5 },
      uEarColor: { value: new THREE.Color('#202126') },
      uExplodeY: { value: 0.0 },
    };
    mat.userData.__earHooked = true;
    mat.userData.__earUniforms = uniforms;
    record.earUniformsList.push(uniforms);
    mat.customProgramCacheKey = () => 'uppermoon-ear-split-v1';
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vWorldYmm;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvWorldYmm = (modelMatrix * vec4(transformed, 1.0)).y;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying float vWorldYmm;\nuniform float uUseEarSplit;\nuniform float uEarSplitY;\nuniform vec3 uEarColor;\nuniform float uExplodeY;'
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           if (uUseEarSplit > 0.5) {
             float yAsm = vWorldYmm - uExplodeY;
             float earMask = smoothstep(uEarSplitY - 1.3, uEarSplitY + 1.3, yAsm);
             diffuseColor.rgb = mix(diffuseColor.rgb, uEarColor, earMask);
           }`
        );
    };
    mat.needsUpdate = true;
    return uniforms;
  }

  resolvePart(nameOrCode) {
    if (!nameOrCode) return null;
    if (this.partByName.has(nameOrCode)) return this.partByName.get(nameOrCode);
    const code = (String(nameOrCode).match(/^[A-Z]\d{2}/i)?.[0] || String(nameOrCode).split(/[\s_]+/)[0]).toUpperCase();
    if (this.partByCode.has(code)) return this.partByCode.get(code);
    const norm = String(nameOrCode).replace(/[\s_·]+/g, '');
    return this.partRecords.find((r) => r.name.replace(/[\s_·]+/g, '') === norm) || null;
  }

  _lookupByPart(mapObj, rec) {
    if (!mapObj || !rec) return undefined;
    if (mapObj[rec.name] !== undefined) return mapObj[rec.name];
    if (mapObj[rec.code] !== undefined) return mapObj[rec.code];
    for (const [k, v] of Object.entries(mapObj)) {
      const kCode = (k.match(/^[A-Z]\d{2}/i)?.[0] || k.split(/[\s_]+/)[0]).toUpperCase();
      if (kCode === rec.code) return v;
    }
    return undefined;
  }

  applyColors(globalOverrides = {}, nodeOverrides = {}) {
    // Reset all ear-split shaders first
    for (const rec of this.partRecords) {
      for (const u of rec.earUniformsList) u.uUseEarSplit.value = 0.0;
    }

    // Build code-indexed map for nodeOverrides so Three.js sanitized names match 100%
    const nodeRulesByCode = new Map();
    for (const [k, v] of Object.entries(nodeOverrides || {})) {
      const kCode = (k.match(/^[A-Z]\d{2}/i)?.[0] || k.split(/[\s_]+/)[0]).toUpperCase();
      nodeRulesByCode.set(kCode, v);
    }

    for (const [matName, list] of this.materialRegistry.entries()) {
      for (const entry of list) {
        let targetHex = globalOverrides[matName] || entry.origHex;
        const nRule = nodeOverrides[entry.nodeName] || nodeRulesByCode.get(entry.code);
        if (nRule && nRule[matName]) {
          targetHex = nRule[matName];
        }
        entry.mat.color.set(targetHex);

        // Handle Gyutaro height-split ear shader when preset asks for black outer ears + green hair
        if (nRule && nRule.__earSplitY && (matName === 'ink' || matName === 'lime')) {
          const rec = this.resolvePart(entry.nodeName);
          if (rec) {
            const u = this._installEarSplitShader(entry.mat, rec);
            u.uUseEarSplit.value = 1.0;
            u.uEarSplitY.value = nRule.__earSplitY;
            u.uEarColor.value.set(nRule.__earColor || '#202126');
          }
        }
      }
    }
  }

  setMode(mode, instant = false) {
    this.mode = mode;

    const gMap = this.charData?.offsetsGrouped || {};
    const eMap = this.charData?.offsetsExploded || {};

    for (const rec of this.partRecords) {
      let off = [0, 0, 0];
      if (mode === 'grouped') {
        off = this._lookupByPart(gMap, rec) || this._fallbackExplode(rec, 0.55);
      } else if (mode === 'exploded') {
        off = this._lookupByPart(eMap, rec) || this._fallbackExplode(rec, 1.0);
      }
      const parentScale = this.scaleFactor || 1;
      rec.targetOffset.set(off[0] / parentScale, off[1] / parentScale, off[2] / parentScale);
      if (instant) {
        rec.curOffset.copy(rec.targetOffset);
        rec.object.position.copy(rec.basePos).add(rec.curOffset);
      }
    }

    if (!this.focusedPart) {
      if (mode === 'exploded') {
        this.targetZoom = 0.66;
        this.targetCamTarget.set(0, 108, 0);
      } else if (mode === 'grouped') {
        this.targetZoom = 0.78;
        this.targetCamTarget.set(0, 96, 0);
      } else {
        this.targetZoom = 1.0;
        this.targetCamTarget.set(0, 82, 0);
      }
      this.targetPan.set(0, 0);
      if (instant) {
        this.zoom = this.targetZoom;
        this.camTarget.copy(this.targetCamTarget);
        this.pan.copy(this.targetPan);
      }
    }
  }

  _fallbackExplode(rec, mult) {
    // Graceful radial + vertical CAD explosion for user-dropped custom GLBs
    const c = rec.baseBox.getCenter(new THREE.Vector3());
    return [c.x * 0.85 * mult, (c.y - 70) * 0.75 * mult + 26 * mult, c.z * 0.9 * mult];
  }

  setCameraPreset(preset, instant = false) {
    if (preset === 'front') {
      this.targetYaw = 0;
      this.targetPitch = 0;
    } else if (preset === 'back') {
      this.targetYaw = Math.PI;
      this.targetPitch = 0;
    } else if (preset === 'side') {
      this.targetYaw = Math.PI / 2;
      this.targetPitch = 0;
    } else if (preset === 'top') {
      this.targetYaw = 0;
      this.targetPitch = 1.38;
    } else {
      this.targetYaw = ISO_POSE.yaw;
      this.targetPitch = ISO_POSE.pitch;
    }
    this.targetPan.set(0, 0);
    if (!this.focusedPart) {
      this.targetZoom = this.mode === 'exploded' ? 0.66 : (this.mode === 'grouped' ? 0.78 : 1.0);
    }
    if (instant) {
      this.yaw = this.targetYaw;
      this.pitch = this.targetPitch;
      this.pan.copy(this.targetPan);
      this.zoom = this.targetZoom;
    }
  }

  setPinsVisible(visible) {
    this.pinsVisible = visible;
    for (const rec of this.partRecords) {
      if (rec.isPin) rec.object.visible = visible;
    }
  }

  setHighlightPlate(partCodes) {
    this.highlightPlateCodes = partCodes && partCodes.length ? new Set(partCodes) : null;
    for (const rec of this.partRecords) {
      const highlighted = !this.highlightPlateCodes || this.highlightPlateCodes.has(rec.code);
      for (const m of rec.meshes) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          mat.transparent = !highlighted;
          mat.opacity = highlighted ? 1.0 : 0.13;
          mat.depthWrite = highlighted;
          mat.needsUpdate = true;
        }
      }
    }
  }

  focusPart(nodeName) {
    const rec = this.resolvePart(nodeName);
    if (!rec) return;
    if (!this.focusedPart) {
      this.preFocusPose = {
        yaw: this.targetYaw,
        pitch: this.targetPitch,
        zoom: this.targetZoom,
        camTarget: this.targetCamTarget.clone(),
        pan: this.targetPan.clone(),
      };
    }
    this.focusedPart = rec;
    this.focusFlipped = false;

    const box = new THREE.Box3().setFromObject(rec.object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 18);

    this.targetCamTarget.copy(center);
    this.targetPan.set(0, 0);
    this.targetZoom = THREE.MathUtils.clamp((this.baseFitHalfH * 1.15) / maxDim, 1.1, 4.8);
    this.targetYaw = 18 * DEG;
    this.targetPitch = 10 * DEG;

    this.callbacks.onFocusChange?.(rec.name, this.focusFlipped);
  }

  flipFocused() {
    if (!this.focusedPart) return;
    this.focusFlipped = !this.focusFlipped;
    this.targetYaw += Math.PI;
    this.callbacks.onFocusChange?.(this.focusedPart.name, this.focusFlipped);
  }

  exitFocus(silent = false) {
    if (!this.focusedPart) return;
    this.focusedPart = null;
    this.focusFlipped = false;
    if (this.preFocusPose) {
      this.targetYaw = this.preFocusPose.yaw;
      this.targetPitch = this.preFocusPose.pitch;
      this.targetZoom = this.preFocusPose.zoom;
      this.targetCamTarget.copy(this.preFocusPose.camTarget);
      this.targetPan.copy(this.preFocusPose.pan);
      this.preFocusPose = null;
    }
    if (!silent) this.callbacks.onFocusChange?.(null, false);
  }

  _updateHover(px, py) {
    if (!this.modelRoot || this.focusedPart) {
      this._setHoveredPart(null);
      return;
    }
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const visibleMeshes = [];
    for (const rec of this.partRecords) {
      if (rec.object.visible) visibleMeshes.push(...rec.meshes);
    }
    const hits = this.raycaster.intersectObjects(visibleMeshes, false);
    const hitName = hits[0]?.object?.userData?.partName || null;
    this._setHoveredPart(hitName);
    this.callbacks.onHoverPart?.(hitName, px, py);
  }

  _setHoveredPart(partName) {
    if (this.hoveredPart === partName) return;
    if (this.hoveredPart) {
      const prev = this.partByName.get(this.hoveredPart);
      if (prev) this._setEmissive(prev, 0x000000);
    }
    this.hoveredPart = partName;
    this.canvas.classList.toggle('pointer-hover', Boolean(partName));
    if (partName) {
      const rec = this.partByName.get(partName);
      if (rec) this._setEmissive(rec, 0x2a1f42);
    }
  }

  _setEmissive(rec, hex) {
    for (const m of rec.meshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        if (mat.emissive) mat.emissive.setHex(hex);
      }
    }
  }

  _handleClick() {
    if (!this.modelRoot) return;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const visibleMeshes = [];
    for (const rec of this.partRecords) {
      if (rec.object.visible) visibleMeshes.push(...rec.meshes);
    }
    const hits = this.raycaster.intersectObjects(visibleMeshes, false);
    const hitName = hits[0]?.object?.userData?.partName || null;
    if (hitName) {
      if (!this.focusedPart || this.focusedPart.name !== hitName) {
        this.focusPart(hitName);
      }
    } else if (this.focusedPart) {
      this.exitFocus();
    }
  }

  _getCurrentMeasureBox() {
    if (!this.modelRoot) return null;
    if (this.focusedPart) {
      return new THREE.Box3().setFromObject(this.focusedPart.object);
    }
    return new THREE.Box3().setFromObject(this.modelRoot);
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));
    if (this.paused) return;
    const dt = Math.min(0.05, (now - this.lastTime) * 0.001);
    this.lastTime = now;
    const ease = 1 - Math.exp(-9.5 * dt);

    // Smooth camera & focus interpolation
    this.yaw += (this.targetYaw - this.yaw) * ease;
    this.pitch += (this.targetPitch - this.pitch) * ease;
    this.zoom += (this.targetZoom - this.zoom) * ease;
    this.pan.lerp(this.targetPan, ease);
    this.camTarget.lerp(this.targetCamTarget, ease);

    const targetFocus = this.focusedPart ? 1.0 : 0.0;
    this.focusProgress += (targetFocus - this.focusProgress) * (1 - Math.exp(-8 * dt));
    if (Math.abs(this.focusProgress - targetFocus) < 0.002) this.focusProgress = targetFocus;

    // Smooth per-part explode interpolation
    let maxDisp = 0;
    for (const rec of this.partRecords) {
      rec.curOffset.lerp(rec.targetOffset, ease);
      rec.object.position.copy(rec.basePos).add(rec.curOffset);
      const scale = this.scaleFactor || 1;
      const worldDispY = rec.curOffset.y * scale;
      maxDisp = Math.max(maxDisp, rec.curOffset.length() * scale);
      for (const u of rec.earUniformsList) {
        u.uExplodeY.value = worldDispY;
      }
    }

    // Fade ground shadow cleanly during explode or part focus
    const explodeFade = THREE.MathUtils.clamp(1 - maxDisp / 42, 0, 1);
    this.groundUniforms.uAlpha.value = explodeFade * (1 - this.focusProgress);

    // Update orthographic camera transform
    const dist = 520;
    const cp = Math.cos(this.pitch);
    const cx = Math.sin(this.yaw) * cp * dist;
    const cy = Math.sin(this.pitch) * dist;
    const cz = Math.cos(this.yaw) * cp * dist;

    // Subtle right shift away from open drawer
    const drawerShiftPx = this.drawerOpen && this.width > 820 ? -Math.min(372, this.width * 0.35) * 0.44 : 0;
    const mmPerPx = (this.baseFitHalfH * 2) / (this.height * Math.max(0.2, this.zoom));

    const lookAt = this.camTarget.clone();
    this.camera.position.set(lookAt.x + cx, lookAt.y + cy, lookAt.z + cz);
    this.camera.lookAt(lookAt);

    // Apply screen-space pan + drawer framing compensation
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const shift = rightVec.multiplyScalar(this.pan.x - drawerShiftPx * mmPerPx).add(upVec.multiplyScalar(this.pan.y));
    this.camera.position.add(shift);
    this.camera.lookAt(lookAt.add(shift));
    this._updateCameraProjection();

    // Render: Exact Tutti two-pass Part Focus dimming (Ke())
    this.renderer.clear();
    if (this.focusedPart && this.focusProgress > 0.01) {
      const targetObj = this.focusedPart.object;
      const prevVis = targetObj.visible;
      targetObj.visible = false;
      this.groundMesh.visible = false;
      this.renderer.render(this.scene, this.camera);

      this.dimMat.uniforms.uAmount.value = this.focusProgress * (this.paperMode ? 0.84 : 0.80);
      this.renderer.render(this.dimScene, this.dimCamera);
      this.renderer.clearDepth();

      // Render ONLY the focused part crisp on top
      const visBackup = this.partRecords.map((r) => r.object.visible);
      for (const r of this.partRecords) r.object.visible = r.object === targetObj;
      targetObj.visible = true;
      this.renderer.render(this.scene, this.camera);

      // Restore visibility
      this.partRecords.forEach((r, i) => { r.object.visible = visBackup[i]; });
      targetObj.visible = prevVis;
      this.groundMesh.visible = true;
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Update SVG CAD Measures & 3D Floating Callouts
    if (this.modelRoot) {
      const containerRect = this.canvas.getBoundingClientRect();
      renderMeasures(this.measuresSvg, {
        enabled: this.rulerEnabled,
        box3: this._getCurrentMeasureBox(),
        camera: this.camera,
        width: this.width,
        height: this.height,
        containerRect,
      });

      const showTags = (this.mode === 'grouped' || this.mode === 'exploded') && !this.focusedPart;
      this.callouts.update({
        visible: showTags,
        getAnchorWorldPos: (nodeName) => {
          const rec = this.resolvePart(nodeName);
          if (!rec || !rec.object.visible) return null;
          return new THREE.Box3().setFromObject(rec.object).getCenter(new THREE.Vector3());
        },
        camera: this.camera,
        width: this.width,
        height: this.height,
        drawerOpen: this.drawerOpen,
      });
    }
  }
}
