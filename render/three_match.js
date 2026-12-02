/**
 * Footy vs Hoops — Three.js 0.187.0 PBR Match Engine (render/three_match.js)
 *
 * Replaces the custom WebGL software/node renderer during live 3D matches with
 * hardware-accelerated Three.js PBR lighting, soft shadows, reflective varnish
 * hardwood / striped stadium turf, vertex-animated swaying nets, Three.js
 * AnimationMixer skeletons (smooth crossFadeTo), procedural basketball pebble /
 * football panel bump maps, hand-socket dribble sync, underfoot shot timing arc,
 * turf slide scars, and pooled particle FX.
 */
import * as THREE from '../assets/vendor/three/three.module.js';
import { GLTFLoader } from '../assets/vendor/three/GLTFLoader.js';
import * as SkeletonUtils from '../assets/vendor/three/SkeletonUtils.js';
import { RoomEnvironment } from '../assets/vendor/three/RoomEnvironment.js';

const CHAR_GLB_URLS = {
  footy: '/assets/characters/footy10.glb?v=21.0.0-arcade',
  hoops: '/assets/characters/hoops23.glb?v=21.0.0-arcade',
  keeper: '/assets/characters/keeper1.glb?v=21.0.0-arcade'
};

const _gltfLoader = new GLTFLoader();
const _gltfCache = new Map();
const _texCache = new Map();

function loadCachedGLTF(url) {
  if (!_gltfCache.has(url)) {
    const p = _gltfLoader.loadAsync(url).catch((err) => {
      _gltfCache.delete(url);
      throw err;
    });
    _gltfCache.set(url, p);
  }
  return _gltfCache.get(url);
}

function loadCachedKitTexture(url) {
  if (!url) return null;
  if (_texCache.has(url)) return _texCache.get(url);
  const loader = new THREE.TextureLoader();
  const tex = loader.load(url);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set(url, tex);
  return tex;
}

function makeCanvasTexture(canvas, { repeat = false, srgb = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function makeParticleSpriteTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  rad.addColorStop(0, 'rgba(255,255,255,1)');
  rad.addColorStop(0.45, 'rgba(255,255,255,0.82)');
  rad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeBallBumpTexture(isHoops) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#909090';
  g.fillRect(0, 0, 256, 128);
  if (isHoops) {
    // Pebble micro-grain
    for (let i = 0; i < 2400; i++) {
      const x = ((i * 73) % 256);
      const y = ((i * 151) % 128);
      g.fillStyle = (i & 1) ? '#b8b8b8' : '#707070';
      g.fillRect(x, y, 2, 2);
    }
    // Recessed basketball channels
    g.strokeStyle = '#202020';
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(0, 64); g.lineTo(256, 64); g.stroke();
    g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 128); g.stroke();
    g.beginPath(); g.bezierCurveTo(40, 12, 40, 116, 128, 64); g.stroke();
    g.beginPath(); g.bezierCurveTo(216, 12, 216, 116, 128, 64); g.stroke();
  } else {
    // Subtle soccer stitched panel seams
    g.strokeStyle = '#383838';
    g.lineWidth = 3;
    for (let y = 16; y < 128; y += 32) {
      g.beginPath();
      for (let x = 0; x <= 256; x += 32) {
        const yOff = ((x / 32) % 2 === 0) ? -10 : 10;
        if (x === 0) g.moveTo(x, y + yOff);
        else g.lineTo(x, y + yOff);
      }
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function makeDecalScuffTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, 'rgba(12,32,12,0)');
  gr.addColorStop(0.2, 'rgba(14,34,14,0.52)');
  gr.addColorStop(0.8, 'rgba(14,34,14,0.52)');
  gr.addColorStop(1, 'rgba(12,32,12,0)');
  g.fillStyle = gr;
  g.fillRect(10, 0, 44, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function createSkyDome(topHex, botHex) {
  const geo = new THREE.SphereGeometry(210, 28, 16);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(topHex ?? 0x0b1630);
  const cBot = new THREE.Color(botHex ?? 0x1e3a6d);
  const cTmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp((y + 20) / 140, 0, 1);
    cTmp.copy(cBot).lerp(cTop, t);
    cols[i * 3] = cTmp.r;
    cols[i * 3 + 1] = cTmp.g;
    cols[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })
  );
}

// Shared renderer & PMREM cache per host canvas
let _sharedRenderer = null;
let _sharedEnv = null;
let _sharedCanvas = null;

function ensureSharedRenderer(quality) {
  if (_sharedRenderer && _sharedCanvas) return { renderer: _sharedRenderer, canvas: _sharedCanvas, env: _sharedEnv };
  const canvas = document.createElement('canvas');
  canvas.id = 'fvh-three-match-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;z-index:1;';
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: quality !== 'low',
    alpha: false,
    powerPreference: 'high-performance'
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    _sharedEnv = pmrem.fromScene(new RoomEnvironment(), 0.045).texture;
    pmrem.dispose();
  } catch (_) {
    _sharedEnv = null;
  }
  _sharedRenderer = renderer;
  _sharedCanvas = canvas;
  return { renderer, canvas, env: _sharedEnv };
}

class ThreeMatchSession {
  constructor(opts) {
    this.opts = opts;
    this.sim = opts.sim;
    this.mode = this.sim.mode;
    this.stadium = opts.stadium || {};
    this.quality = opts.quality || 'high';
    this.hostParent = opts.hostParent;
    this.legacyCanvas = opts.legacyCanvas;
    this.disposed = false;

    const { renderer, canvas, env } = ensureSharedRenderer(this.quality);
    this.renderer = renderer;
    this.canvas = canvas;
    if (this.hostParent && this.canvas.parentElement !== this.hostParent) {
      this.hostParent.appendChild(this.canvas);
    }

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.stadium.fog ?? 0x0b1630);
    this.scene.fog = new THREE.Fog(this.stadium.fog ?? 0x0b1630, 56, 175);
    if (env) this.scene.environment = env;
    this.scene.environmentIntensity = this.mode === 'hoops' ? 0.55 : 0.42;

    this.camera = new THREE.PerspectiveCamera(this.mode === 'footy' ? 46 : 43, 16 / 9, 0.25, 320);

    // Pre-allocated scratch helpers (zero per-frame GC churn)
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._q1 = new THREE.Quaternion();
    this._col1 = new THREE.Color();
    this._clockTime = 0;

    this.characters = new Map(); // agent.id -> entry
    this.goalNets = [];          // { mesh, origPos, dir, amp, phase }
    this.hoopAssemblies = [];    // { root, rimGroup, netMesh, origPos, baseY, amp, phase }
    this.ledMeshes = [];
    this.ledBoards = [];         // { mat, repX }
    this.ledSlideTexs = [];      // [CanvasTexture, ...]
    this.ledCompactTexs = [];
    this.ledSlideIdx = 0;
    this.ledClock = 0;
    this.ledFlashT = 0;
    this.ledLastScoreKey = '';
    this.ledScoreTex = null;
    this.turfMarks = [];
    this.nextMarkIdx = 0;
    this.crowdInst = null;
    this.crowdBaseY = [];
    this.crowdCount = 0;
    this.chargeArc = null;
    this.ballGroup = null;
    this.ballMesh = null;
    this.ballShadow = null;
    this.ballQuat = new THREE.Quaternion();
    this.ballRollAxis = new THREE.Vector3();
    this.timingFlashT = 0;
    this.timingFlashKind = '';

    this._setupLighting();
    this._buildArenaEnvironment();
    this._buildBall();
    this._buildChargeArc();
    this._buildTurfMarkPool();
    this._buildParticleSystem();
    this._initCharacters();
    this._syncRendererSize();
  }

  _setupLighting() {
    const t = this.stadium;
    const skyHex = t.hemiSky ?? (this.mode === 'footy' ? 0x8cc5ff : 0xa5b4fc);
    const gndHex = t.hemiGround ?? (this.mode === 'footy' ? 0x1e4d28 : 0x452b1a);
    const hemi = new THREE.HemisphereLight(skyHex, gndHex, this.mode === 'footy' ? 0.72 : 0.78);
    this.scene.add(hemi);

    const sd = Array.isArray(t.sunDir) ? t.sunDir : [0.42, 0.82, 0.38];
    const sc = Array.isArray(t.sunColor) ? t.sunColor : [1.08, 1.04, 0.96];
    const keyCol = new THREE.Color(
      Math.min(1.4, sc[0]),
      Math.min(1.4, sc[1]),
      Math.min(1.4, sc[2])
    );
    const sun = new THREE.DirectionalLight(keyCol, this.mode === 'footy' ? 2.15 : 1.95);
    sun.position.set(sd[0] * 38, Math.max(22, sd[1] * 42), sd[2] * 38);
    sun.castShadow = true;
    const res = this.quality === 'low' ? 1024 : 2048;
    sun.shadow.mapSize.set(res, res);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    const spanX = this.mode === 'footy' ? 24 : 13;
    const spanZ = this.mode === 'footy' ? 34 : 19;
    sun.shadow.camera.left = -spanX;
    sun.shadow.camera.right = spanX;
    sun.shadow.camera.top = spanZ;
    sun.shadow.camera.bottom = -spanZ;
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 110;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x9ec5ff, 0.58);
    fill.position.set(-18, 14, -20);
    this.scene.add(fill);

    // Corner Arena Spotlights (accent color per stadium)
    const lights = Array.isArray(t.lights) && t.lights.length ? t.lights : [0xffffff, 0xe2e8f0];
    const bw = this.mode === 'footy' ? 19 : 9.5;
    const bl = this.mode === 'footy' ? 26 : 13;
    [[-bw, -bl], [bw, -bl], [-bw, bl], [bw, bl]].forEach(([px, pz], idx) => {
      const col = lights[idx % lights.length] ?? 0xffffff;
      const pt = new THREE.PointLight(col, this.quality === 'low' ? 12 : 22, 62, 1.45);
      pt.position.set(px, 16.5, pz);
      this.scene.add(pt);
    });
  }

  _buildArenaEnvironment() {
    const t = this.stadium;
    this.scene.add(createSkyDome(t.skyTop, t.skyBottom));

    const texHelpers = this.opts.texHelpers || {};
    const accentHex = t.accent ?? t.glow ?? (this.mode === 'footy' ? 0x00e5ff : 0xf97316);

    // Deep floor apron below court/pitch
    const floorMat = new THREE.MeshStandardMaterial({
      color: t.floor ?? (this.mode === 'footy' ? 0x10351d : 0x111a2e),
      roughness: 0.92,
      metalness: 0.02
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.04;
    floor.receiveShadow = true;
    this.scene.add(floor);

    if (this.mode === 'footy') {
      const FB = this.opts.FB;
      const { W, L, GW, GH, GD, POST_R } = FB;
      const [pw, pd] = texHelpers.pitchPlaneSize ? texHelpers.pitchPlaneSize() : [2 * (W + 4), 2 * (L + 5)];
      const pitchTex = texHelpers.makePitchTexture ? makeCanvasTexture(texHelpers.makePitchTexture(t)) : null;
      const pitchMat = new THREE.MeshStandardMaterial({
        map: pitchTex,
        color: pitchTex ? 0xffffff : (t.pitchA ?? 0x1e843d),
        roughness: 0.85,
        metalness: 0.02
      });
      const pitch = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), pitchMat);
      pitch.rotation.x = -Math.PI / 2;
      pitch.receiveShadow = true;
      this.scene.add(pitch);

      // Glowing Arcade Cushion Walls along bounds (reflecting rapid arcade bounces)
      const wallH = 0.72;
      const wallMat = new THREE.MeshStandardMaterial({ color: t.boards ?? 0x111c32, roughness: 0.42, metalness: 0.35 });
      const stripMat = new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.85,
        roughness: 0.25
      });
      this.ledMeshes.push(stripMat);

      for (const sx of [-1, 1]) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(0.28, wallH, 2 * L + 0.4), wallMat);
        wall.position.set(sx * (W + 0.65), wallH / 2, 0);
        wall.castShadow = true;
        wall.receiveShadow = true;
        const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.10, 2 * L + 0.42), stripMat);
        glowStrip.position.set(sx * (W + 0.65), wallH - 0.10, 0);
        this.scene.add(wall, glowStrip);
      }
      const endSeg = W - GW - 0.2;
      if (endSeg > 0.5) {
        for (const sz of [-1, 1]) {
          for (const sx of [-1, 1]) {
            const ew = new THREE.Mesh(new THREE.BoxGeometry(endSeg, wallH, 0.28), wallMat);
            ew.position.set(sx * (GW + endSeg / 2 + 0.22), wallH / 2, sz * (L + 0.22));
            ew.castShadow = true;
            const es = new THREE.Mesh(new THREE.BoxGeometry(endSeg, 0.10, 0.32), stripMat);
            es.position.set(sx * (GW + endSeg / 2 + 0.22), wallH - 0.10, sz * (L + 0.22));
            this.scene.add(ew, es);
          }
        }
      }

      // 3D Goals with Metallic Posts + Vertex-Displaced Swaying Nets
      const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.24, metalness: 0.68 });
      const netTex = texHelpers.makeNetTexture ? makeCanvasTexture(texHelpers.makeNetTexture(), { repeat: true }) : null;
      if (netTex) netTex.repeat.set(10, 5);
      const netMat = new THREE.MeshStandardMaterial({
        map: netTex,
        color: 0xf1f5f9,
        emissive: 0x1e293b,
        emissiveIntensity: 0.35,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
        roughness: 0.75
      });

      for (const s of [-1, 1]) {
        const goal = new THREE.Group();
        goal.position.set(0, 0, s * L);
        const pr = GW + POST_R;
        const postGeo = new THREE.CylinderGeometry(POST_R, POST_R, GH + POST_R, 14);
        const backPostGeo = new THREE.CylinderGeometry(POST_R * 0.65, POST_R * 0.65, GH * 0.92, 10);
        for (const sx of [-1, 1]) {
          const p = new THREE.Mesh(postGeo, postMat);
          p.position.set(sx * pr, (GH + POST_R) / 2, 0);
          p.castShadow = true;
          const bp = new THREE.Mesh(backPostGeo, postMat);
          bp.position.set(sx * pr, GH * 0.46, s * GD);
          bp.castShadow = true;
          const topStanch = new THREE.Mesh(new THREE.CylinderGeometry(POST_R * 0.65, POST_R * 0.65, GD, 10), postMat);
          topStanch.rotation.x = Math.PI / 2;
          topStanch.position.set(sx * pr, GH * 0.92, s * GD * 0.5);
          goal.add(p, bp, topStanch);
        }
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(POST_R, POST_R, 2 * pr + POST_R, 14), postMat);
        bar.rotation.z = Math.PI / 2;
        bar.position.set(0, GH + POST_R * 0.5, 0);
        bar.castShadow = true;
        const backBar = new THREE.Mesh(new THREE.CylinderGeometry(POST_R * 0.65, POST_R * 0.65, 2 * pr, 10), postMat);
        backBar.rotation.z = Math.PI / 2;
        backBar.position.set(0, GH * 0.92, s * GD);
        goal.add(bar, backBar);

        // Subdivided back net for authentic vertex ripple on goal impact
        const backGeo = new THREE.PlaneGeometry(2 * GW, GH * 0.92, 16, 10);
        const backNet = new THREE.Mesh(backGeo, netMat);
        backNet.position.set(0, GH * 0.46, s * GD);
        if (s > 0) backNet.rotation.y = Math.PI;
        const origPos = new Float32Array(backGeo.attributes.position.array);

        const topNet = new THREE.Mesh(new THREE.PlaneGeometry(2 * GW, GD, 8, 4), netMat);
        topNet.rotation.x = Math.PI / 2;
        topNet.position.set(0, GH * 0.92, s * GD * 0.5);
        goal.add(backNet, topNet);

        for (const sx of [-1, 1]) {
          const sNet = new THREE.Mesh(new THREE.PlaneGeometry(GD, GH * 0.92, 6, 8), netMat);
          sNet.rotation.y = Math.PI / 2;
          sNet.position.set(sx * GW, GH * 0.46, s * GD * 0.5);
          goal.add(sNet);
        }
        this.goalNets.push({ mesh: backNet, origPos, dir: s, amp: 0, phase: 0 });
        this.scene.add(goal);
      }

      // Corner Flags
      const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.5 });
      const flagClothMat = new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0x9f1239, emissiveIntensity: 0.25, side: THREE.DoubleSide });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const fp = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 8), flagPoleMat);
          fp.position.set(sx * W, 0.75, sz * L);
          const fc = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.24), flagClothMat);
          fc.position.set(sx * (W - sx * 0.18), 1.36, sz * L);
          fc.rotation.y = sx > 0 ? 0.35 : -0.35;
          this.scene.add(fp, fc);
        }
      }

      // Stadium Tiered Stands & Crowd + 4 Broadcast Floodlight Pylons + Animated 3D LED Perimeter
      this._buildStandsAndCrowd(W + 3.2, L + 4.2, 5, 1.65, t);
      this._buildFloodlights(W + 5.8, L + 5.0, accentHex);
      this._buildLedPerimeter('footy', { W, L, GW, GD }, accentHex, t);
    } else {
      // BASKETBALL COURT
      const BB = this.opts.BB;
      const { W, L, APRON, HOOP_Z, RIM_H, RIM_R, RIM_TUBE, BOARD_OFFSET, BOARD_W, BOARD_TOP, BOARD_BOTTOM, BOARD_T } = BB;
      const [pw, pd] = texHelpers.courtPlaneSize ? texHelpers.courtPlaneSize() : [2 * (W + APRON + 2), 2 * (L + APRON + 2)];
      const courtTex = texHelpers.makeCourtTexture ? makeCanvasTexture(texHelpers.makeCourtTexture(t)) : null;
      const courtMat = new THREE.MeshPhysicalMaterial({
        map: courtTex,
        color: courtTex ? 0xffffff : (t.woodA ?? 0xc98a4a),
        roughness: 0.30,
        metalness: 0.04,
        clearcoat: 0.72,
        clearcoatRoughness: 0.20
      });
      const court = new THREE.Mesh(new THREE.PlaneGeometry(pw, pd), courtMat);
      court.rotation.x = -Math.PI / 2;
      court.receiveShadow = true;
      this.scene.add(court);

      // Sleek Courtside Neon Perimeter Cushion
      const wallMat = new THREE.MeshStandardMaterial({ color: t.boards ?? 0x0f172a, roughness: 0.35, metalness: 0.35 });
      const stripMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 0.9, roughness: 0.2 });
      this.ledMeshes.push(stripMat);
      for (const sx of [-1, 1]) {
        const w = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 2 * (L + APRON) + 0.4), wallMat);
        w.position.set(sx * (W + APRON + 0.32), 0.28, 0);
        const sStrip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 2 * (L + APRON) + 0.4), stripMat);
        sStrip.position.set(sx * (W + APRON + 0.32), 0.48, 0);
        this.scene.add(w, sStrip);
      }

      // 3D Pro Tournament Hoops (Tempered Glass Backboard + Orange Breakaway Rim + Swaying Tapered Net)
      const rimMat = new THREE.MeshStandardMaterial({ color: t.rim ?? 0xf97316, roughness: 0.26, metalness: 0.52 });
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.65 });
      const frameMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.28, metalness: 0.7 });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.1,
        reflectivity: 0.9,
        clearcoat: 1.0
      });
      const netTex = texHelpers.makeNetTexture ? makeCanvasTexture(texHelpers.makeNetTexture(), { repeat: true }) : null;
      if (netTex) netTex.repeat.set(6, 3);
      const netMat = new THREE.MeshStandardMaterial({
        map: netTex,
        color: 0xffffff,
        emissive: 0x334155,
        emissiveIntensity: 0.3,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false
      });

      const NET_H = 0.68;
      for (const s of [-1, 1]) {
        const hz = s * HOOP_Z;
        const bz = hz + s * BOARD_OFFSET;
        const bh = BOARD_TOP - BOARD_BOTTOM;
        const bcy = (BOARD_TOP + BOARD_BOTTOM) / 2;

        const hoopGroup = new THREE.Group();

        // Frame & Backboard materials (South near-camera hoop fades cleanly when between lens & court)
        const isSouth = (s === 1);
        const hGlassMat = isSouth
          ? new THREE.MeshPhysicalMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.14, roughness: 0.12, metalness: 0.05, depthWrite: false })
          : glassMat;
        const hFrameMat = isSouth
          ? new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.45, roughness: 0.35, transparent: true, opacity: 0.28, depthWrite: false })
          : frameMat;
        const hRimMat = isSouth
          ? new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0x7c2d12, emissiveIntensity: 0.25, roughness: 0.35, metalness: 0.45, transparent: true, opacity: 0.42, depthWrite: false })
          : rimMat;

        // Tempered glass backboard + frame
        const board = new THREE.Mesh(new THREE.BoxGeometry(2 * BOARD_W, bh, 2 * BOARD_T), hGlassMat);
        board.position.set(0, bcy, bz);
        hoopGroup.add(board);

        // Shooter square outline on glass
        const sqMat = new THREE.MeshBasicMaterial({ color: accentHex, transparent: isSouth, opacity: isSouth ? 0.28 : 1.0, depthWrite: !isSouth });
        const sqTop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.04, 0.02), sqMat);
        sqTop.position.set(0, RIM_H + 0.52, bz - s * (BOARD_T + 0.01));
        const sqL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.02), sqMat);
        sqL.position.set(-0.32, RIM_H + 0.28, bz - s * (BOARD_T + 0.01));
        const sqR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.02), sqMat);
        sqR.position.set(0.32, RIM_H + 0.28, bz - s * (BOARD_T + 0.01));
        hoopGroup.add(sqTop, sqL, sqR);

        // Board outer frame
        const frameParts = [
          [2 * BOARD_W + 0.08, 0.06, 0, BOARD_TOP],
          [2 * BOARD_W + 0.08, 0.06, 0, BOARD_BOTTOM],
          [0.06, bh, -BOARD_W, bcy],
          [0.06, bh, BOARD_W, bcy]
        ];
        for (const [fw, fh, fx, fy] of frameParts) {
          const frMesh = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 2 * BOARD_T + 0.025), hFrameMat);
          frMesh.position.set(fx, fy, bz);
          frMesh.castShadow = !isSouth;
          hoopGroup.add(frMesh);
        }

        // Breakaway Rim + Spring Box + Tapered Subdivided Net
        const rimGroup = new THREE.Group();
        const rim = new THREE.Mesh(new THREE.TorusGeometry(RIM_R, RIM_TUBE, 12, 28), hRimMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(0, RIM_H, hz);
        rim.castShadow = !isSouth;

        const mountLen = Math.max(0.1, Math.abs(bz - hz) - RIM_R);
        const mount = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, mountLen), hFrameMat);
        mount.position.set(0, RIM_H, (hz + bz + s * RIM_R) / 2);

        const springBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.14), hRimMat);
        springBox.position.set(0, RIM_H, hz + s * (RIM_R - 0.04));

        const netGeo = new THREE.CylinderGeometry(RIM_R * 0.96, RIM_R * 0.54, NET_H, 16, 6, true);
        const netOrig = new Float32Array(netGeo.attributes.position.array);
        const hNetMat = isSouth
          ? new THREE.MeshStandardMaterial({ map: netMat.map, transparent: true, opacity: 0.25, alphaTest: 0.08, side: THREE.DoubleSide, roughness: 0.85, depthWrite: false })
          : netMat;
        const netMesh = new THREE.Mesh(netGeo, hNetMat);
        netMesh.position.set(0, RIM_H - NET_H / 2, hz);

        rimGroup.add(rim, mount, springBox, netMesh);
        hoopGroup.add(rimGroup);

        // Stanchion & Safety Pad (auto-hidden when camera is behind South stanchion so pole never blocks court!)
        const stanchionGrp = new THREE.Group();
        const poleZ = s * (L + APRON + 1.1);
        const poleH = BOARD_TOP + 0.35;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, poleH, 12), poleMat);
        pole.position.set(0, poleH / 2, poleZ);
        pole.castShadow = true;
        const armLen = Math.hypot(bz - poleZ, 0.25);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, armLen, 10), poleMat);
        arm.position.set(0, bcy, (bz + poleZ) / 2);
        arm.rotation.x = s * Math.atan2(Math.abs(bz - poleZ), 0.25);
        const padCol = s === -1 ? 0x0284c7 : 0xea580c;
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 1.4), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7 }));
        base.position.set(0, 0.36, poleZ);
        const safetyPad = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.55, 0.55), new THREE.MeshStandardMaterial({ color: padCol, roughness: 0.6 }));
        safetyPad.position.set(0, 0.78, poleZ - s * 0.38);
        stanchionGrp.add(pole, arm, base, safetyPad);
        if (isSouth) stanchionGrp.visible = false;
        hoopGroup.add(stanchionGrp);

        this.scene.add(hoopGroup);
        this.hoopAssemblies.push({ root: hoopGroup, rimGroup, netMesh, stanchionGrp, isSouth, origPos: netOrig, hz, amp: 0, phase: 0 });
      }

      this._buildStandsAndCrowd(W + APRON + 2.8, L + APRON + 2.8, 5, 1.45, t);
      this._buildLedPerimeter('hoops', { W, L, APRON }, accentHex, t);
    }
  }

  _makeLedCanvasTex(slideObj, repX = 1, twoLine = false) {
    const texHelpers = this.opts.texHelpers || {};
    let canvas = null;
    if (!twoLine && typeof texHelpers.makeLedTexture === 'function') {
      canvas = texHelpers.makeLedTexture([slideObj], 0x050914);
    } else {
      canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = twoLine ? 256 : 128;
      const g = canvas.getContext('2d');
      const W = canvas.width, H = canvas.height;
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#0c162e');
      grad.addColorStop(0.5, '#070d1e');
      grad.addColorStop(1, '#040814');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);

      const accentHex = '#' + ((slideObj.accent || 0x38bdf8).toString(16).padStart(6, '0'));
      g.fillStyle = accentHex;
      g.fillRect(10, 6, W - 20, twoLine ? 10 : 6);
      g.fillRect(10, H - (twoLine ? 16 : 12), W - 20, twoLine ? 10 : 6);

      g.textAlign = 'center';
      g.textBaseline = 'middle';
      if (twoLine) {
        g.font = '900 72px system-ui, -apple-system, sans-serif';
        g.lineWidth = 10;
        g.strokeStyle = '#020610';
        g.strokeText('ЗДЕСЬ МОЖЕТ БЫТЬ', W / 2, H * 0.35);
        g.fillStyle = '#ffffff';
        g.fillText('ЗДЕСЬ МОЖЕТ БЫТЬ', W / 2, H * 0.35);

        g.font = '900 76px system-ui, -apple-system, sans-serif';
        g.strokeText('ВАША РЕКЛАМА', W / 2, H * 0.69);
        g.fillStyle = accentHex;
        g.fillText('ВАША РЕКЛАМА', W / 2, H * 0.69);
      } else {
        g.fillStyle = '#ffffff';
        g.font = '900 50px system-ui, -apple-system, sans-serif';
        g.fillText(slideObj.text || 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА', W / 2, H / 2);
      }
    }
    const tex = makeCanvasTexture(canvas, { repeat: true, anisotropy: 4 });
    tex.repeat.set(Math.max(1, repX), 1);
    return tex;
  }

  _buildLedPerimeter(mode, dims, accentHex, t) {
    const adCfg = this.opts.adConfig || {};
    if (adCfg.enabled === false) return;

    const cfgSlides = (mode === 'hoops' ? adCfg.hoopsSlides : adCfg.footySlides) || adCfg.slides || [];
    const slides = (cfgSlides && cfgSlides.length)
      ? cfgSlides.map((s) => Object.assign({}, s, { text: 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА' }))
      : [
          { text: 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА', accent: accentHex, color: 0xffffff },
          { text: 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА', accent: 0xfacc15, color: 0xffffff },
          { text: 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА', accent: 0x38bdf8, color: 0xffffff }
        ];

    this.ledSlideTexs = slides.map((s) => this._makeLedCanvasTex(s, 1, false));
    this.ledCompactTexs = slides.map((s) => this._makeLedCanvasTex(s, 1, true));
    this.ledScoreTex = null;
    this.ledLastScoreKey = '';

    const cabinetMat = new THREE.MeshStandardMaterial({ color: t.boards ?? 0x070b14, roughness: 0.42, metalness: 0.48 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.5 });
    const mkLedBoard = (len, height, x, y, z, rotY, tiltX, repX = 1, twoLine = false) => {
      const bank = twoLine ? this.ledCompactTexs : this.ledSlideTexs;
      const tex = bank[0].clone();
      tex.needsUpdate = true;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.repeat.set(repX, 1);
      tex.offset.set(0, 0);

      const screenMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 1.05,
        roughness: 0.20,
        metalness: 0.06
      });

      const grp = new THREE.Group();
      grp.position.set(x, y, z);
      grp.rotation.y = rotY;

      const tiltPivot = new THREE.Group();
      tiltPivot.rotation.x = tiltX;

      const body = new THREE.Mesh(new THREE.BoxGeometry(len, height, 0.22), cabinetMat);
      body.castShadow = true;
      tiltPivot.add(body);

      const face = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.12, height - 0.08), screenMat);
      face.position.set(0, 0, 0.125);
      tiltPivot.add(face);
      grp.add(tiltPivot);

      const legCount = Math.max(2, Math.round(len / 4.5));
      const postBottom = -y;
      const postTop = -height * 0.45;
      const postH = Math.max(0.18, postTop - postBottom);
      const postCenterY = postBottom + postH * 0.5;
      for (let li = 0; li < legCount; li++) {
        const lx = legCount === 1 ? 0 : (-len * 0.40 + (li / (legCount - 1)) * (len * 0.80));
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, postH, 0.24), legMat);
        leg.position.set(lx, postCenterY, -0.02);
        grp.add(leg);
      }

      this.scene.add(grp);
      this.ledBoards.push({ mat: screenMat, repX, twoLine, slideText: (slides[0] && slides[0].text) || 'ЗДЕСЬ МОЖЕТ БЫТЬ ВАША РЕКЛАМА' });
    };

    if (mode === 'footy') {
      const { W, L, GW } = dims;
      const sideX = W + 1.15;
      const sideLen = 2 * L;
      // Mount Football LED boards right above the 0.72m arcade bounce cushion walls so full screen reads unblocked
      const fy = 1.22;
      mkLedBoard(sideLen, 0.96, -sideX, fy, 0, Math.PI / 2, -0.08, 3, false);
      mkLedBoard(sideLen, 0.96, sideX, fy, 0, -Math.PI / 2, -0.08, 3, false);
      const innerLen = 2.95;
      const innerX = GW + 0.24 + innerLen * 0.5;
      const endZ = -(L + 1.05);
      mkLedBoard(innerLen, 0.96, -innerX, fy, endZ, 0, -0.10, 1, true);
      mkLedBoard(innerLen, 0.96, innerX, fy, endZ, 0, -0.10, 1, true);
      const outerLen = Math.max(2.2, W - (GW + 0.24 + innerLen));
      const outerX = GW + 0.24 + innerLen + outerLen * 0.5 + 0.18;
      mkLedBoard(outerLen, 0.96, -outerX, fy, endZ, 0, -0.10, 1, true);
      mkLedBoard(outerLen, 0.96, outerX, fy, endZ, 0, -0.10, 1, true);
    } else {
      const { W, L, APRON } = dims;
      const sideX = W + APRON + 0.65;
      const sideLen = 2 * (L + APRON);
      mkLedBoard(sideLen, 0.86, -sideX, 0.45, 0, Math.PI / 2, -0.10, 3, false);
      mkLedBoard(sideLen, 0.86, sideX, 0.45, 0, -Math.PI / 2, -0.10, 3, false);
      // Inner compact 2-line baseline boards squarely inside mobile view + outer wing boards
      const innerLen = 3.45;
      const innerX = 1.45 + innerLen * 0.5;
      const endZ = -(L + APRON + 0.72);
      mkLedBoard(innerLen, 0.90, -innerX, 0.47, endZ, 0, -0.14, 1, true);
      mkLedBoard(innerLen, 0.90, innerX, 0.47, endZ, 0, -0.14, 1, true);
      const outerLen = Math.max(2.4, (W + APRON) - (1.45 + innerLen) + 0.2);
      const outerX = 1.45 + innerLen + outerLen * 0.5 + 0.16;
      mkLedBoard(outerLen, 0.90, -outerX, 0.47, endZ, 0, -0.14, 1, true);
      mkLedBoard(outerLen, 0.90, outerX, 0.47, endZ, 0, -0.14, 1, true);
    }
  }

  _buildStandsAndCrowd(offX, offZ, rows, stepRise, t) {
    const standMat = new THREE.MeshStandardMaterial({ color: t.stand ?? 0x161f33, roughness: 0.85, metalness: 0.1 });
    const rowDepth = 1.35;
    const lenX = offX * 2 + rows * rowDepth * 2;
    const lenZ = offZ * 2 + rows * rowDepth * 2;
    const fanPositions = [];

    for (let r = 0; r < rows; r++) {
      const y = 0.55 + r * stepRise;
      const sxDist = offX + r * rowDepth;
      const szDist = offZ + r * rowDepth;

      // Side bleachers along X = +/- sxDist
      for (const s of [-1, 1]) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(rowDepth, stepRise * 0.9, offZ * 2 + r * 2), standMat);
        tier.position.set(s * sxDist, y, 0);
        tier.receiveShadow = true;
        this.scene.add(tier);

        const stepZ = this.quality === 'low' ? 1.85 : 1.15;
        for (let z = -(offZ - 1); z <= (offZ - 1); z += stepZ) {
          if (((Math.round(z * 10) + r) % 3) === 0) continue;
          fanPositions.push([s * (sxDist - 0.15), y + stepRise * 0.55, z + (Math.random() - 0.5) * 0.3]);
        }
      }
      // North endline bleachers behind the goal/hoop (omit foreground s=+1 bleachers to never occlude camera!)
      const endZ = -(szDist + (this.mode === 'footy' ? 2.4 : 0.4));
      const endW = lenX * 0.88;
      const tier = new THREE.Mesh(new THREE.BoxGeometry(endW, stepRise * 0.9, rowDepth), standMat);
      tier.position.set(0, y + (this.mode === 'footy' ? 0.5 : 0), endZ);
      this.scene.add(tier);

      const stepX = this.quality === 'low' ? 1.85 : 1.15;
      for (let x = -endW * 0.44; x <= endW * 0.44; x += stepX) {
        if (((Math.round(x * 10) + r) % 3) === 0) continue;
        fanPositions.push([x + (Math.random() - 0.5) * 0.25, y + (this.mode === 'footy' ? 0.5 : 0) + stepRise * 0.55, endZ + 0.15]);
      }
    }

    // Glowing North Endline Stadium Fascia Ribbon behind far goal/hoop
    const ribbonCol = t.accent ?? t.glow ?? (this.mode === 'footy' ? 0x00e5ff : 0xf97316);
    const ribbonMat = new THREE.MeshStandardMaterial({ color: ribbonCol, emissive: ribbonCol, emissiveIntensity: 0.72, roughness: 0.3 });
    const rib = new THREE.Mesh(new THREE.BoxGeometry(offX * 1.9, 0.34, 0.22), ribbonMat);
    rib.position.set(0, 1.35, -(offZ + (this.mode === 'footy' ? 2.1 : 0.2)));
    this.scene.add(rib);

    if (fanPositions.length > 0) {
      const fanGeo = new THREE.CapsuleGeometry(0.24, 0.36, 4, 6);
      const fanMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72 });
      const inst = new THREE.InstancedMesh(fanGeo, fanMat, fanPositions.length);
      const palette = (Array.isArray(t.crowd) && t.crowd.length) ? t.crowd : [0x38bdf8, 0xf97316, 0xfacc15, 0xf8fafc, 0x22c55e];
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      this.crowdBaseY = [];
      for (let i = 0; i < fanPositions.length; i++) {
        const [x, y, z] = fanPositions[i];
        this.crowdBaseY.push({ x, y, z, ph: i * 0.73 });
        dummy.position.set(x, y, z);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        col.setHex(palette[i % palette.length]);
        inst.setColorAt(i, col);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.crowdInst = inst;
      this.crowdCount = fanPositions.length;
      this.scene.add(inst);
    }
  }

  _buildFloodlights(fx, fz, accentHex) {
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.6 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: accentHex, emissiveIntensity: 0.75 });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.42, 18.5, 8), towerMat);
      mast.position.set(sx * fx, 9.25, sz * fz);
      const rack = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 0.6), headMat);
      rack.position.set(sx * fx, 18.8, sz * fz);
      rack.lookAt(0, 0, 0);
      this.scene.add(mast, rack);
    }
  }

  _buildBall() {
    // Bold heroic sports visual ball radius (0.27m soccer, 0.24m basketball) matching scaled-up athletes
    const r = this.mode === 'footy' ? 0.27 : 0.24;
    this.visualBallR = r;
    const bv = this.opts.ballVisual || {};
    const texHelpers = this.opts.texHelpers || {};
    const ballTex = texHelpers.makeBallTexture ? makeCanvasTexture(texHelpers.makeBallTexture(bv), { anisotropy: 4 }) : null;
    const bumpTex = makeBallBumpTexture(this.mode === 'hoops');

    this.ballGroup = new THREE.Group();
    const geo = new THREE.SphereGeometry(r, 32, 24);
    const mat = new THREE.MeshPhysicalMaterial({
      map: ballTex,
      bumpMap: bumpTex,
      bumpScale: this.mode === 'hoops' ? 0.018 : 0.014,
      color: ballTex ? 0xffffff : (bv.primary ?? (this.mode === 'hoops' ? 0xea580c : 0xf8fafc)),
      roughness: this.mode === 'hoops' ? 0.56 : 0.36,
      metalness: 0.04,
      clearcoat: this.mode === 'hoops' ? 0.12 : 0.34,
      clearcoatRoughness: 0.30
    });
    this.ballMesh = new THREE.Mesh(geo, mat);
    this.ballMesh.castShadow = true;
    this.ballGroup.add(this.ballMesh);
    this.scene.add(this.ballGroup);

    // Crisp ground contact shadow disc right under the ball (helps height perception in hoops!)
    const shadGeo = new THREE.CircleGeometry(r * 1.18, 24);
    const shadMat = new THREE.MeshBasicMaterial({ color: 0x050814, transparent: true, opacity: 0.42, depthWrite: false });
    this.ballShadow = new THREE.Mesh(shadGeo, shadMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.015;
    this.scene.add(this.ballShadow);
  }

  _buildChargeArc() {
    // Underfoot dynamic power/timing arc hovering cleanly at y = 0.032m
    const group = new THREE.Group();
    group.visible = false;

    const rIn = 0.96;
    const rOut = 1.24;
    const arcSpan = Math.PI * 1.15; // sweeping semicircle in front/under player

    // Dark base track ring
    const trackGeo = new THREE.RingGeometry(rIn, rOut, 40, 1, -arcSpan / 2, arcSpan);
    const trackMat = new THREE.MeshBasicMaterial({ color: 0x070d1c, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false });
    const track = new THREE.Mesh(trackGeo, trackMat);
    track.rotation.x = -Math.PI / 2;

    // Green sweet-spot zone (0.68 .. 0.88 of full charge arc)
    const gStart = -arcSpan / 2 + arcSpan * 0.68;
    const gLen = arcSpan * (0.88 - 0.68);
    const greenGeo = new THREE.RingGeometry(rIn - 0.02, rOut + 0.03, 18, 1, gStart, gLen);
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false });
    const greenZone = new THREE.Mesh(greenGeo, greenMat);
    greenZone.rotation.x = -Math.PI / 2;
    greenZone.position.y = 0.004;

    // Dynamic fill indicator (rebuilt quickly with RingGeometry scale / custom arc segment)
    const fillMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.94, side: THREE.DoubleSide, depthWrite: false });
    const fillGeo = new THREE.RingGeometry(rIn + 0.03, rOut - 0.03, 36, 1, -arcSpan / 2, 0.05);
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.rotation.x = -Math.PI / 2;
    fillMesh.position.y = 0.008;

    group.add(track, greenZone, fillMesh);
    group.position.y = 0.032;
    this.scene.add(group);
    this.chargeArc = { group, fillMesh, fillMat, greenZone, rIn: rIn + 0.03, rOut: rOut - 0.03, arcSpan, lastCharge: -1 };
  }

  _buildTurfMarkPool() {
    if (this.mode !== 'footy') return;
    const tex = makeDecalScuffTexture();
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.65, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    const geo = new THREE.PlaneGeometry(0.46, 1.35);
    for (let i = 0; i < 36; i++) {
      const m = new THREE.Mesh(geo, mat.clone());
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.018;
      m.visible = false;
      m.userData.life = 0;
      this.scene.add(m);
      this.turfMarks.push(m);
    }
  }

  addTurfScuff(x, z, fx, fz) {
    if (!this.turfMarks.length) return;
    const m = this.turfMarks[this.nextMarkIdx++ % this.turfMarks.length];
    m.position.set(x, 0.018, z);
    m.rotation.z = Math.atan2(fx || 0, fz || 1);
    m.material.opacity = 0.62;
    m.userData.life = 5.5;
    m.visible = true;
  }

  _buildParticleSystem() {
    this.maxPt = this.quality === 'low' ? 600 : 1400;
    const geo = new THREE.BufferGeometry();
    this.ptPos = new Float32Array(this.maxPt * 3);
    this.ptCol = new Float32Array(this.maxPt * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.ptPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.ptCol, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size: 0.42,
      map: makeParticleSpriteTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      sizeAttenuation: true
    });
    this.ptCloud = new THREE.Points(geo, mat);
    this.ptCloud.frustumCulled = false;
    this.scene.add(this.ptCloud);
  }

  _initCharacters() {
    const equipped = this.opts.equipped || {};
    const getKitUrl = (charType, skId) => {
      if (window.CharactersGLB && typeof window.CharactersGLB.getKitAtlasUrl === 'function') {
        return window.CharactersGLB.getKitAtlasUrl(charType, skId);
      }
      if (charType === 'keeper') return 'assets/kits/keeper_kit_0_volt.png';
      return charType === 'hoops' ? 'assets/kits/hoops_kit_classic.png' : 'assets/kits/footy_kit_classic.png';
    };

    const playerFaction = this.opts.playerChar === 'hoops' ? 'hoops' : 'footy';
    const oppFaction = this.opts.oppChar || (playerFaction === 'footy' ? 'hoops' : 'footy');
    this.playerFaction = playerFaction;
    this.oppFaction = oppFaction;

    for (const ag of this.sim.agents) {
      const isTeam0 = (ag.team === 0);
      const charType = ag.role === 'keeper' ? 'keeper' : (isTeam0 ? playerFaction : oppFaction);
      const root = new THREE.Group();

      // Team ring at athlete's feet
      const ringCol = ag.human ? 0x00e5ff : (isTeam0 ? 0x38bdf8 : 0xf97316);
      const ringGeo = new THREE.RingGeometry(0.56, 0.70, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: ringCol,
        transparent: true,
        opacity: ag.human ? 0.88 : 0.62,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = -Math.PI / 2;
      ringMesh.position.y = 0.022;
      root.add(ringMesh);

      // Soft ground contact shadow disc
      const sh = new THREE.Mesh(
        new THREE.CircleGeometry(0.55, 20),
        new THREE.MeshBasicMaterial({ color: 0x050814, transparent: true, opacity: 0.38, depthWrite: false })
      );
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.012;
      root.add(sh);

      // Determine skin kit ID strictly by Faction (so FOOTY always plays Footballer vs Basketballer in BOTH modes!)
      const slot = charType === 'footy' ? 'skin.footy' : 'skin.hoops';
      const defaultKit = charType === 'footy' ? 'footy_classic' : 'hoops_classic';
      let kitId;
      if (ag.role === 'keeper') {
        kitId = isTeam0 ? 'keeper_0_volt' : 'footy_6_crimson';
      } else if (isTeam0) {
        kitId = equipped[slot] || this.opts.playerSkinId || defaultKit;
      } else {
        // Distinct contrasting rival uniform in opponent faction
        const oppDefault = charType === 'hoops' ? 'hoops_2_chicago' : 'footy_6_crimson';
        kitId = oppDefault;
      }

      this.scene.add(root);
      const entry = {
        agent: ag,
        charType,
        kitId,
        root,
        ringMesh,
        model: null,
        mixer: null,
        actions: new Map(),
        activeAction: null,
        activeName: '',
        bodyBone: null,
        wristR: null,
        wristL: null,
        baseOffsetY: 0,
        dribbleSide: 1,
        prevVelAngle: Math.atan2(ag.fx || 0, ag.fz || 1),
        crossoverFlashT: 0
      };
      this.characters.set(ag.id, entry);

      const url = CHAR_GLB_URLS[charType] || CHAR_GLB_URLS.footy;
      loadCachedGLTF(url).then((gltf) => {
        if (this.disposed) return;
        const cloned = SkeletonUtils.clone(gltf.scene);
        // Heroic stylized athlete scale (~2.46m–2.58m so characters read boldly on mobile portrait screens!)
        cloned.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(cloned);
        const h = Math.max(0.2, box.max.y - box.min.y);
        const targetH = charType === 'hoops' ? 2.58 : (charType === 'keeper' ? 2.52 : 2.46);
        const s = targetH / h;
        cloned.scale.setScalar(s);
        // CharacterArmature exported from Blender faces -Y -> +Z/-Z match facing calibration:
        // Facing +Z when root.rotation.y = yaw means local forward must be +Z!
        // Blender -Y turned into Three.js -Z after glTF (+Z forward in glTF vs -Y Blender -> glTF exporter turns Blender -Y to +Z!).
        cloned.rotation.y = 0;

        // Ground baseline accurately
        cloned.updateMatrixWorld(true);
        const b2 = new THREE.Box3().setFromObject(cloned);
        entry.baseOffsetY = -b2.min.y;
        cloned.position.y = entry.baseOffsetY;

        const kitTex = loadCachedKitTexture(getKitUrl(charType, kitId));
        cloned.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.frustumCulled = false;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            obj.material = mats.map((srcMat) => {
              const m = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial();
              if (kitTex) {
                m.map = kitTex;
                m.color.setHex(0xffffff);
              }
              const mn = (m.name || '').toLowerCase();
              if (mn.includes('eye')) { m.roughness = 0.14; m.metalness = 0.02; }
              else if (mn.includes('hair')) { m.roughness = 0.68; m.metalness = 0.0; }
              else if (mn.includes('skin')) { m.roughness = 0.62; m.metalness = 0.0; }
              else if (mn.includes('red') || mn.includes('white')) { m.roughness = 0.34; m.metalness = 0.06; }
              else { m.roughness = 0.78; m.metalness = 0.0; }
              m.needsUpdate = true;
              return m;
            });
            if (obj.material.length === 1) obj.material = obj.material[0];
          } else if (obj.isBone) {
            if (obj.name === 'Body') entry.bodyBone = obj;
            else if (obj.name === 'Wrist.R' || obj.name === 'WristR') entry.wristR = obj;
            else if (obj.name === 'Wrist.L' || obj.name === 'WristL') entry.wristL = obj;
          }
        });

        const mixer = new THREE.AnimationMixer(cloned);
        for (const clip of gltf.animations) {
          if (!entry.actions.has(clip.name)) {
            entry.actions.set(clip.name, mixer.clipAction(clip));
          }
        }
        entry.model = cloned;
        entry.mixer = mixer;
        root.add(cloned);

        const idle = entry.actions.get('Idle') || gltf.animations[0];
        if (idle) {
          idle.play();
          entry.activeAction = idle;
          entry.activeName = 'Idle';
        }
      }).catch((e) => {
        console.warn('[ThreeMatch] GLB load failed', charType, e);
      });
    }
  }

  _pickClipName(entry, a) {
    const acts = entry.actions;
    const pick = (...names) => names.find((n) => acts.has(n)) || 'Idle';
    const sp = Math.hypot(a.vx || 0, a.vz || 0);
    const owns = this.sim.ball && this.sim.ball.owner === a;

    if (a.diveT > 0 && entry.charType === 'keeper') {
      const divingLeft = (a.vx || 0) < -0.5;
      return pick(divingLeft ? 'Anim_EA_KeeperDive_L' : 'Anim_EA_KeeperDive', 'Anim_EA_KeeperLowDive');
    }
    if (a.celebrateT > 0) return pick('Anim_Celebration', 'Anim_Celeb_V1', 'Wave');
    if (a.tackle && a.tackle.phase === 'lunge') {
      return this.mode === 'hoops' ? pick('Anim_2K_Steal', 'Anim_FB_Steal', 'Anim_Steal_V1') : pick('Anim_EA_SlideTackle', 'Anim_Slide_V1');
    }
    if (a.dunk && a.dunk.active) return pick('Anim_2K_SlamDunk', 'Anim_Dunk_V1');
    if (a.shotT > 0.14) {
      return this.mode === 'hoops' ? pick('Anim_2K_JumpShot', 'Anim_Shot_V1') : pick('Anim_EA_PowerStrike', 'Anim_Kick_V1');
    }
    if (a.kickT > 0.08 && this.mode === 'footy') {
      return pick('Kick_Right', 'Anim_Kick_V1', 'Anim_EA_PowerStrike');
    }
    if (a.jumpT > 0.12 && this.mode === 'hoops') return pick('Anim_2K_BlockJump', 'Anim_2K_JumpShot');
    if (a.shootCharging) {
      return this.mode === 'hoops' ? pick('Anim_2K_ShotGather', 'Anim_2K_DribbleIdle') : pick('Anim_EA_StrikeCharge', 'Run');
    }
    if (this.mode === 'hoops' && owns) {
      const left = entry.dribbleSide < 0;
      if (sp > 1.15) return pick(left ? 'Anim_2K_DribbleRun_L' : 'Anim_2K_DribbleRun', 'Run');
      return pick(left ? 'Anim_2K_DribbleIdle_L' : 'Anim_2K_DribbleIdle', 'Idle');
    }
    if (a.sprint && sp > 7.2) return pick('Anim_EA_SprintDrive', 'Run');
    if (sp > 2.2) return pick('Run', 'Walk');
    if (sp > 0.45) return pick('Walk', 'Run');
    return pick('Idle');
  }

  _crossfadeClip(entry, nextName, duration = 0.14) {
    if (!entry.mixer || entry.activeName === nextName) return;
    const nextAction = entry.actions.get(nextName);
    if (!nextAction) return;
    const isOneShot = nextName.includes('PowerStrike') || nextName.includes('JumpShot') ||
                      nextName.includes('SlamDunk') || nextName.includes('SlideTackle') ||
                      nextName.includes('KeeperDive') || nextName.includes('Steal') ||
                      nextName.includes('Kick_');
    nextAction.reset();
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.setLoop(isOneShot ? THREE.LoopOnce : THREE.LoopRepeat, isOneShot ? 1 : Infinity);
    nextAction.clampWhenFinished = isOneShot;
    nextAction.play();
    if (entry.activeAction && entry.activeAction !== nextAction) {
      entry.activeAction.crossFadeTo(nextAction, duration, true);
    }
    entry.activeAction = nextAction;
    entry.activeName = nextName;
  }

  _updateChargeArc() {
    const arc = this.chargeArc;
    if (!arc) return;
    const hu = this.sim.human;
    if (!hu || (!hu.shootCharging && this.timingFlashT <= 0)) {
      arc.group.visible = false;
      return;
    }
    arc.group.visible = true;
    arc.group.position.set(hu.x, 0.032, hu.z);
    // Point arc toward player's facing direction
    arc.group.rotation.y = Math.atan2(hu.fx || 0, hu.fz || 1) - Math.PI / 2;

    if (this.timingFlashT > 0) {
      arc.fillMat.color.setHex(this.timingFlashKind === 'green' ? 0x22c55e : 0xf59e0b);
      arc.fillMat.opacity = Math.min(1, this.timingFlashT * 2.5);
      return;
    }

    const ch = THREE.MathUtils.clamp(hu.shootCharge || 0, 0.02, 1);
    const inGreen = ch >= 0.68 && ch <= 0.88;
    arc.fillMat.color.setHex(inGreen ? 0x22c55e : (ch > 0.88 ? 0xf97316 : 0x38bdf8));
    arc.fillMat.opacity = 0.95;

    if (Math.abs(ch - arc.lastCharge) > 0.015) {
      arc.lastCharge = ch;
      const old = arc.fillMesh.geometry;
      arc.fillMesh.geometry = new THREE.RingGeometry(arc.rIn, arc.rOut, 32, 1, -arc.arcSpan / 2, Math.max(0.05, arc.arcSpan * ch));
      old.dispose();
    }
  }

  triggerNetImpulse(sideIdx, amp = 1.0) {
    this.ledFlashT = 1.35;
    if (this.mode === 'footy') {
      const n = this.goalNets[sideIdx];
      if (n) { n.amp = Math.max(n.amp, amp); n.phase = 0; }
    } else {
      const h = this.hoopAssemblies[sideIdx];
      if (h) { h.amp = Math.max(h.amp, amp); h.phase = 0; }
    }
  }

  _updateLedPerimeter(h) {
    if (!this.ledBoards || !this.ledBoards.length || !this.ledSlideTexs.length) return;
    this.ledClock += h;
    if (this.ledFlashT > 0) this.ledFlashT = Math.max(0, this.ledFlashT - h);

    const nextSlide = Math.floor(this.ledClock / 4.8) % this.ledSlideTexs.length;
    if (nextSlide !== this.ledSlideIdx) {
      this.ledSlideIdx = nextSlide;
      const srcWide = this.ledSlideTexs[nextSlide];
      const srcCompact = (this.ledCompactTexs && this.ledCompactTexs[nextSlide]) || srcWide;
      for (const b of this.ledBoards) {
        const src = b.twoLine ? srcCompact : srcWide;
        if (src && b.mat.map) {
          b.mat.map.image = src.image;
          b.mat.map.needsUpdate = true;
        }
      }
    }

    const flashGlow = this.ledFlashT > 0 ? (0.45 * Math.abs(Math.sin(this.ledFlashT * 9))) : 0;
    const pulse = 0.90 + 0.14 * Math.sin(this.ledClock * 2.2) + flashGlow;
    for (const b of this.ledBoards) {
      b.mat.emissiveIntensity = pulse;
    }
  }

  triggerTimingFeedback(grade) {
    this.timingFlashKind = grade || 'good';
    this.timingFlashT = 0.45;
  }

  _syncRendererSize() {
    if (!this.hostParent) return;
    const w = Math.max(1, this.hostParent.clientWidth || 390);
    const h = Math.max(1, this.hostParent.clientHeight || 640);
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality === 'low' ? 1.35 : 2.0);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }
    const aspect = w / h;
    if (Math.abs(this.camera.aspect - aspect) > 0.002) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  render(dt, rig, particles) {
    if (this.disposed) return;
    const h = Math.min(0.05, Math.max(0.001, dt || 0.016));
    this._clockTime += h;
    if (this.timingFlashT > 0) this.timingFlashT = Math.max(0, this.timingFlashT - h);

    this._syncRendererSize();

    // Hide legacy 2D-GL canvas softly once ThreeMatch canvas is mounted
    if (this.legacyCanvas && this.legacyCanvas.style.opacity !== '0') {
      this.legacyCanvas.style.opacity = '0';
    }

    // 1. Sync Perspective Camera directly from CameraRig
    if (rig && rig.cam) {
      const rc = rig.cam;
      const p = rc.position || rc.pos || [0, 14, 18];
      const tgt = rc.target || [0, 0.9, 0];
      this.camera.position.set(p[0], p[1], p[2]);
      this.camera.lookAt(tgt[0], tgt[1], tgt[2]);
      if (Math.abs(this.camera.fov - rc.fov) > 0.05) {
        this.camera.fov = rc.fov;
        this.camera.updateProjectionMatrix();
      }
    }

    // 2. Update Athletes + AnimationMixer + Crossovers + Turf Scuff Trails
    for (const ag of this.sim.agents) {
      const entry = this.characters.get(ag.id);
      if (!entry) continue;
      entry.root.position.set(ag.x, ag.y || 0, ag.z);
      const yaw = Math.atan2(ag.fx || 0, ag.fz || 1);
      if (entry.model) {
        entry.model.rotation.y = yaw;
      }

      // Track dribble hand changes smoothly on crossovers/cuts
      if (typeof ag.dribbleSide === 'number' && ag.dribbleSide !== 0) {
        entry.dribbleSide = ag.dribbleSide;
      }
      if (ag.tackle && ag.tackle.phase === 'lunge' && (ag.tackle.power || 0) > 0.14 && this.mode === 'footy' && Math.random() < 0.45) {
        this.addTurfScuff(ag.x, ag.z, ag.fx, ag.fz);
      }

      if (entry.mixer) {
        const nextClip = this._pickClipName(entry, ag);
        this._crossfadeClip(entry, nextClip, 0.13);
        const sp = Math.hypot(ag.vx || 0, ag.vz || 0);
        if (entry.activeAction && (entry.activeName.includes('Run') || entry.activeName.includes('Walk') || entry.activeName.includes('DribbleRun'))) {
          entry.activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(sp / 6.2, 0.65, 1.45));
        }
        entry.mixer.update(h);
      }

      // Highlight ring pulse when charging shot
      if (entry.ringMesh) {
        const isCh = Boolean(ag.shootCharging);
        const pulse = isCh ? (1.06 + Math.sin(this._clockTime * 16) * 0.05) : 1.0;
        entry.ringMesh.scale.set(pulse, pulse, 1);
      }
    }

    // 3. Update 3D Ball (with Hand/Foot Socket Dribble Parity + Squash/Stretch + Spin)
    const b = this.sim.ball;
    if (b && this.ballGroup) {
      const vr = this.visualBallR || (this.mode === 'footy' ? 0.24 : 0.21);
      let bx = b.x, by = b.y, bz = b.z;
      const owner = b.owner;
      let sx = 1, sy = 1, sz = 1;

      if (owner && this.mode === 'hoops') {
        const entry = this.characters.get(owner.id);
        const socketBone = entry ? (entry.dribbleSide >= 0 ? entry.wristR : entry.wristL) : null;
        const bounceCycle = Math.abs(Math.sin((owner.runPhase || 0) * 1.15 + this._clockTime * 4.5));
        if (socketBone) {
          socketBone.getWorldPosition(this._v1);
          const handY = Math.max(vr + 0.08, this._v1.y - vr - 0.03);
          bx = THREE.MathUtils.lerp(b.x, this._v1.x + (owner.fx || 0) * 0.09, 0.88);
          bz = THREE.MathUtils.lerp(b.z, this._v1.z + (owner.fz || 1) * 0.09, 0.88);
          by = THREE.MathUtils.lerp(vr, handY, Math.pow(bounceCycle, 0.65));
          if (bounceCycle < 0.14) { sx = 1.11; sy = 0.84; sz = 1.11; }
        }
      } else if (owner && this.mode === 'footy') {
        const fx = owner.fx || 0;
        const fz = owner.fz || 1;
        const rx = fz;
        const rz = -fx;
        const sp = Math.hypot(owner.vx || 0, owner.vz || 0);
        const stride = sp > 0.6 ? Math.sin(owner.runPhase || 0) * 0.14 : 0;
        const lat = (owner.dribbleSide || 1) * 0.22;
        bx = owner.x + fx * (0.64 + stride) + rx * lat;
        bz = owner.z + fz * (0.64 + stride) + rz * lat;
        by = vr;
      } else if (!owner && by <= b.r + 0.14 && Math.abs(b.vy || 0) > 2.5) {
        sx = 1.10; sy = 0.85; sz = 1.10;
      }

      const physR = b.r || 0.34;
      const drawY = by <= physR + 0.04 ? vr : Math.max(vr, by - (physR - vr));
      this.ballGroup.position.set(bx, drawY, bz);
      this.ballGroup.scale.set(sx, sy, sz);

      // Spin ball smoothly from linear velocity
      const bvx = b.vx || (owner ? owner.vx || 0 : 0);
      const bvz = b.vz || (owner ? owner.vz || 0 : 0);
      const horSp = Math.hypot(bvx, bvz);
      if (horSp > 0.15) {
        this.ballRollAxis.set(bvz / horSp, 0, -bvx / horSp).normalize();
        const angle = (horSp * h) / Math.max(0.18, vr);
        this._q1.setFromAxisAngle(this.ballRollAxis, angle);
        this.ballMesh.quaternion.premultiply(this._q1).normalize();
      }
      if (this.ballShadow) {
        this.ballShadow.position.set(bx, 0.016, bz);
        const hRatio = THREE.MathUtils.clamp((drawY - vr) / 4.2, 0, 1);
        const sSc = 1 - hRatio * 0.48;
        this.ballShadow.scale.set(sSc, sSc, 1);
        this.ballShadow.material.opacity = 0.45 * (1 - hRatio * 0.65);
      }
    }

    // 4. Update Underfoot Charge & Timing Arc + Animated LED Boards
    this._updateChargeArc();
    this._updateLedPerimeter(h);

    // 5. Update Goal Nets & Hoop Rim/Net Sway
    for (const n of this.goalNets) {
      if (n.amp > 0.005) {
        n.phase += h * 18;
        n.amp *= Math.exp(-h * 3.8);
        const pos = n.mesh.geometry.attributes.position;
        const arr = pos.array;
        const orig = n.origPos;
        const bulge = Math.sin(n.phase) * n.amp * 0.55;
        for (let i = 0; i < pos.count; i++) {
          const x = orig[i * 3];
          const y = orig[i * 3 + 1];
          const env = Math.cos((x / 3.5) * 1.2) * Math.max(0, 1 - Math.abs(y) / 1.3);
          arr[i * 3 + 2] = orig[i * 3 + 2] + bulge * Math.max(0, env);
        }
        pos.needsUpdate = true;
      }
    }
    for (let i = 0; i < this.hoopAssemblies.length; i++) {
      const ha = this.hoopAssemblies[i];
      if (ha.isSouth && ha.stanchionGrp) {
        ha.stanchionGrp.visible = (this.camera.position.z < ha.hz - 2.0);
      }
      const simH = this.sim.hoops && this.sim.hoops[i === 0 ? 1 : 0];
      const netImpulse = Math.max(ha.amp, simH ? Math.min(1, simH.net || 0) : 0);
      if (netImpulse > 0.01) {
        ha.phase += h * 16;
        ha.amp = Math.max(0, ha.amp * Math.exp(-h * 4.0));
        ha.netMesh.scale.set(1 - netImpulse * 0.16, 1 + netImpulse * 0.34, 1 - netImpulse * 0.16);
        ha.rimGroup.position.y = -Math.sin(ha.phase) * ha.amp * 0.055;
      } else {
        ha.netMesh.scale.set(1, 1, 1);
        ha.rimGroup.position.y = 0;
      }
    }

    // 6. Animate Crowd Wave, Turf Scuff Fade & Particles
    if (this.crowdInst && this.crowdCount > 0) {
      const excite = (this.sim.goalLocked || this.sim.phase === 'celebrate' || (b && Math.hypot(b.vx || 0, b.vz || 0) > 16)) ? 1 : 0;
      const bounceAmp = excite ? 0.22 : 0.045;
      const bounceSpd = excite ? 9.5 : 3.2;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < this.crowdCount; i++) {
        const c = this.crowdBaseY[i];
        dummy.position.set(c.x, c.y + Math.abs(Math.sin(this._clockTime * bounceSpd + c.ph)) * bounceAmp, c.z);
        dummy.updateMatrix();
        this.crowdInst.setMatrixAt(i, dummy.matrix);
      }
      this.crowdInst.instanceMatrix.needsUpdate = true;
    }

    for (const tm of this.turfMarks) {
      if (!tm.visible) continue;
      tm.userData.life -= h;
      if (tm.userData.life <= 0) tm.visible = false;
      else tm.material.opacity = Math.min(0.62, tm.userData.life * 0.22);
    }

    if (particles && Array.isArray(particles.list)) {
      const list = particles.list;
      const n = Math.min(list.length, this.maxPt);
      for (let i = 0; i < n; i++) {
        const p = list[i];
        this.ptPos[i * 3] = p.x;
        this.ptPos[i * 3 + 1] = p.y;
        this.ptPos[i * 3 + 2] = p.z;
        const fade = Math.min(1, (p.life || 0.2) / Math.max(0.05, p.max || 0.5));
        this.ptCol[i * 3] = (p.r ?? 1) * fade;
        this.ptCol[i * 3 + 1] = (p.g ?? 1) * fade;
        this.ptCol[i * 3 + 2] = (p.b ?? 1) * fade;
      }
      this.ptCloud.geometry.attributes.position.needsUpdate = true;
      this.ptCloud.geometry.attributes.color.needsUpdate = true;
      this.ptCloud.geometry.setDrawRange(0, n);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.characters.values()) {
      if (entry.mixer) entry.mixer.stopAllAction();
    }
    this.characters.clear();
    if (this.canvas && this.canvas.parentElement === this.hostParent) {
      this.hostParent.removeChild(this.canvas);
    }
    if (this.legacyCanvas) {
      this.legacyCanvas.style.opacity = '1';
    }
    for (const st of (this.ledSlideTexs || [])) {
      if (st) st.dispose();
    }
    for (const ct of (this.ledCompactTexs || [])) {
      if (ct) ct.dispose();
    }
    this.ledSlideTexs = [];
    this.ledCompactTexs = [];
    this.ledBoards = [];
    this.scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.dispose();
      }
    });
  }
}

window.ThreeMatchEngine = {
  isSupported() {
    return typeof window !== 'undefined' && typeof document !== 'undefined' && !!window.WebGLRenderingContext;
  },
  preload(mode) {
    const urls = mode === 'hoops' ? [CHAR_GLB_URLS.footy, CHAR_GLB_URLS.hoops] : [CHAR_GLB_URLS.footy, CHAR_GLB_URLS.hoops, CHAR_GLB_URLS.keeper];
    return Promise.all(urls.map((u) => loadCachedGLTF(u).catch(() => null)));
  },
  createSession(opts) {
    if (!this.isSupported()) return null;
    try {
      return new ThreeMatchSession(opts);
    } catch (err) {
      console.warn('[ThreeMatch] Session init fallback:', err);
      return null;
    }
  }
};
