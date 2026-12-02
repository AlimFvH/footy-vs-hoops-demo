import * as THREE from '../assets/vendor/three/three.module.js';
import { GLTFLoader } from '../assets/vendor/three/GLTFLoader.js';
import * as SkeletonUtils from '../assets/vendor/three/SkeletonUtils.js';
import { RoomEnvironment } from '../assets/vendor/three/RoomEnvironment.js';

const MODEL_VER = '20.0.0-arcade';
const ATLAS_VER = '20.0.0-arcade';

const GLB_URLS = {
  footy: `/assets/characters/footy10.glb?v=${MODEL_VER}`,
  hoops: `/assets/characters/hoops23.glb?v=${MODEL_VER}`,
  keeper: `/assets/characters/keeper1.glb?v=${MODEL_VER}`
};

function makeTurfCanvasTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#15803d';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(34, 197, 94, 0.22)' : 'rgba(6, 78, 59, 0.22)';
    ctx.fillRect(0, i * 64, 512, 64);
  }
  const rad = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
  rad.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  rad.addColorStop(0.75, 'rgba(0, 0, 0, 0)');
  rad.addColorStop(1, 'rgba(2, 6, 23, 0.55)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(256, 256, 178, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(40, 256);
  ctx.lineTo(472, 256);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeCourtCanvasTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c98a4b';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(245, 185, 118, 0.18)' : 'rgba(138, 75, 24, 0.16)';
    ctx.fillRect(i * 32, 0, 32, 512);
    ctx.fillStyle = 'rgba(60, 28, 8, 0.14)';
    ctx.fillRect(i * 32, 0, 1, 512);
  }
  const rad = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
  rad.addColorStop(0, 'rgba(251, 146, 60, 0.16)');
  rad.addColorStop(0.78, 'rgba(0, 0, 0, 0)');
  rad.addColorStop(1, 'rgba(12, 8, 5, 0.52)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(255, 247, 237, 0.55)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(256, 256, 180, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

class HeroStageController {
  constructor() {
    this.loader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.glbCache = new Map();
    this.texCache = new Map();
    this.hostEl = null;
    this.posterEl = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.pmrem = null;
    this.charRoot = null;
    this.currentModel = null;
    this.mixer = null;
    this.actions = new Map();
    this.activeAction = null;
    this.activeClipName = '';
    this.curChar = 'footy';
    this.curKit = 'footy_classic';
    this.rigBones = {};
    this.stanceSavedQuats = {};
    this._qRoot = new THREE.Quaternion();
    this._qBonePW = new THREE.Quaternion();
    this._qParentRel = new THREE.Quaternion();
    this._qDeltaW = new THREE.Quaternion();
    this._qLocal = new THREE.Quaternion();
    this._axX = new THREE.Vector3(1, 0, 0);
    this._axY = new THREE.Vector3(0, 1, 0);
    this._axZ = new THREE.Vector3(0, 0, 1);
    this.rafId = 0;
    this.lastTs = 0;
    this.yaw = 0.22;
    this.dragVel = 0;
    this.dragging = false;
    this.lastPtrX = 0;
    this.movedDist = 0;
    this._suppressClick = false;
    this.disposed = false;
    this.oneShotReturnTimer = 0;
    this.turfTex = null;
    this.courtTex = null;
    this.resizeObs = null;
  }

  ensureRenderer() {
    if (this.renderer) return true;
    try {
      const canvas = document.createElement('canvas');
      canvas.className = 'fvh-wardrobe-3d-canvas fvh-three-hero-canvas';
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;z-index:2;transition:opacity 0.18s ease;';

      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;

      this.scene = new THREE.Scene();
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      const envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.28;

      this.camera = new THREE.PerspectiveCamera(33, 1, 0.1, 40);
      this.camera.position.set(0, 1.32, 4.35);
      this.camera.lookAt(0, 0.82, 0);

      // High-Contrast 3-Point Portrait + Stadium Rim Lighting (bright eye catchlights, sculpted kit contrast)
      const hemi = new THREE.HemisphereLight(0xeef4ff, 0x111827, 0.78);
      this.scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.35);
      keyLight.position.set(2.3, 3.1, 3.6);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 12;
      keyLight.shadow.camera.left = -1.8;
      keyLight.shadow.camera.right = 1.8;
      keyLight.shadow.camera.top = 2.6;
      keyLight.shadow.camera.bottom = -1.2;
      keyLight.shadow.bias = -0.0005;
      this.scene.add(keyLight);

      this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.92);
      this.fillLight.position.set(-2.4, 1.45, 3.2);
      this.scene.add(this.fillLight);

      this.rimLight = new THREE.SpotLight(0x00f0ff, 6.2, 12, Math.PI * 0.36, 0.6, 1.2);
      this.rimLight.position.set(-1.7, 2.8, -2.4);
      this.rimLight.target.position.set(0, 1.0, 0);
      this.scene.add(this.rimLight);
      this.scene.add(this.rimLight.target);

      this.rimWarm = new THREE.PointLight(0xffffff, 1.25, 7);
      this.rimWarm.position.set(1.9, 1.7, -2.0);
      this.scene.add(this.rimWarm);

      // Compact Crisp 3D Arena Pedestal (never clips at frame borders)
      this.podiumGroup = new THREE.Group();
      this.scene.add(this.podiumGroup);

      this.turfTex = makeTurfCanvasTexture();
      this.courtTex = makeCourtCanvasTexture();

      const plinthGeo = new THREE.CylinderGeometry(0.84, 0.92, 0.12, 48);
      const plinthMat = new THREE.MeshStandardMaterial({
        color: 0x0b1222,
        roughness: 0.32,
        metalness: 0.82
      });
      this.plinth = new THREE.Mesh(plinthGeo, plinthMat);
      this.plinth.position.y = -0.065;
      this.plinth.receiveShadow = true;
      this.podiumGroup.add(this.plinth);

      const deckGeo = new THREE.CylinderGeometry(0.76, 0.78, 0.025, 48);
      this.deckMat = new THREE.MeshStandardMaterial({
        map: this.turfTex,
        roughness: 0.72,
        metalness: 0.05
      });
      this.deck = new THREE.Mesh(deckGeo, this.deckMat);
      this.deck.position.y = -0.005;
      this.deck.receiveShadow = true;
      this.podiumGroup.add(this.deck);

      const ringGeo = new THREE.TorusGeometry(0.81, 0.02, 12, 64);
      this.ringMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
      this.neonRing = new THREE.Mesh(ringGeo, this.ringMat);
      this.neonRing.rotation.x = Math.PI * 0.5;
      this.neonRing.position.y = 0.004;
      this.podiumGroup.add(this.neonRing);

      const haloGeo = new THREE.RingGeometry(0.81, 0.95, 48);
      this.haloMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide
      });
      this.haloRing = new THREE.Mesh(haloGeo, this.haloMat);
      this.haloRing.rotation.x = -Math.PI * 0.5;
      this.haloRing.position.y = -0.002;
      this.podiumGroup.add(this.haloRing);

      // Rotating segmented accent arc around the podium
      const arcGeo = new THREE.RingGeometry(0.88, 0.92, 48, 1, 0, Math.PI * 0.45);
      this.arcMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
      this.arcMesh = new THREE.Mesh(arcGeo, this.arcMat);
      this.arcMesh.rotation.x = -Math.PI * 0.5;
      this.arcMesh.position.y = 0.005;
      this.podiumGroup.add(this.arcMesh);

      this.charRoot = new THREE.Group();
      this.scene.add(this.charRoot);

      this.bindPointerEvents(canvas);
      return true;
    } catch (err) {
      console.warn('ThreeHeroStage init fallback:', err && err.message ? err.message : err);
      this.renderer = null;
      return false;
    }
  }

  bindPointerEvents(canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastPtrX = e.clientX;
      this.movedDist = 0;
      this._suppressClick = false;
      this.dragVel = 0;
      canvas.style.cursor = 'grabbing';
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPtrX;
      this.lastPtrX = e.clientX;
      this.movedDist += Math.abs(dx);
      if (this.movedDist >= 6) this._suppressClick = true;
      this.yaw += dx * 0.012;
      this.dragVel = dx * 0.012 * 24;
    });
    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      canvas.style.cursor = 'grab';
      if (this._suppressClick) {
        setTimeout(() => { this._suppressClick = false; }, 120);
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('click', (e) => {
      if (this._suppressClick || this.movedDist >= 6) {
        e.preventDefault();
        e.stopPropagation();
        this.movedDist = 0;
        this._suppressClick = false;
      }
    }, true);
  }

  updatePodiumTheme(charId) {
    if (!this.deckMat) return;
    const isHoops = charId === 'hoops';
    const isKeeper = charId === 'keeper';
    const accent = isHoops ? 0xf97316 : (isKeeper ? 0x10b981 : 0x00f0ff);
    this.deckMat.map = isHoops ? this.courtTex : this.turfTex;
    this.deckMat.roughness = isHoops ? 0.34 : 0.78;
    this.deckMat.metalness = isHoops ? 0.12 : 0.04;
    this.deckMat.needsUpdate = true;

    this.ringMat.color.setHex(accent);
    this.haloMat.color.setHex(accent);
    this.arcMat.color.setHex(isHoops ? 0xfbbf24 : 0x38bdf8);
    this.rimLight.color.setHex(accent);
  }

  loadGlb(charId) {
    const key = GLB_URLS[charId] ? charId : 'footy';
    if (this.glbCache.has(key)) return this.glbCache.get(key);
    const p = new Promise((resolve, reject) => {
      this.loader.load(GLB_URLS[key], (gltf) => resolve(gltf), undefined, (err) => reject(err));
    });
    this.glbCache.set(key, p);
    return p;
  }

  getKitTexture(kitUrl) {
    if (!kitUrl) return Promise.resolve(null);
    const fullUrl = kitUrl.includes('?') ? kitUrl : `${kitUrl}?v=${ATLAS_VER}`;
    if (this.texCache.has(fullUrl)) return this.texCache.get(fullUrl);
    const p = new Promise((resolve) => {
      this.texLoader.load(fullUrl, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false;
        tex.anisotropy = 8;
        resolve(tex);
      }, undefined, () => resolve(null));
    });
    this.texCache.set(fullUrl, p);
    return p;
  }

  resolveKitUrl(charId, kitId) {
    if (window.CharactersGLB && typeof window.CharactersGLB.getKitAtlasUrl === 'function') {
      return window.CharactersGLB.getKitAtlasUrl(charId, kitId);
    }
    return charId === 'hoops'
      ? 'assets/kits/hoops_kit_classic.png'
      : (charId === 'keeper' ? 'assets/kits/keeper_kit_0_volt.png' : 'assets/kits/footy_kit_classic.png');
  }

  applyKitToModel(model, charId, kitId, tex) {
    const skLower = String(kitId || '').toLowerCase();
    const isGold = /gold|emperor|pharaoh|monarch|eclipse/.test(skLower);
    model.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = false;
      obj.frustumCulled = false;

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((m) => {
        if (!m) return m;
        const mn = String(m.name || '');
        const clone = m.clone();
        if (mn === 'Eye') {
          clone.roughness = 0.14;
          clone.metalness = 0.05;
        } else if (mn === 'Skin' || mn === 'Skin_Darker') {
          clone.roughness = 0.60;
          clone.metalness = 0.0;
        } else if (mn === 'Hair' || mn === 'Eyebrows') {
          clone.roughness = 0.72;
          clone.metalness = 0.0;
        } else if (mn === 'White') {
          clone.roughness = 0.36;
          clone.metalness = 0.08;
        } else {
          if (tex) {
            clone.map = tex;
            clone.color.setHex(0xffffff);
          }
          clone.roughness = isGold ? 0.30 : 0.62;
          clone.metalness = isGold ? 0.38 : 0.05;
        }
        clone.needsUpdate = true;
        return clone;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });
  }

  async setSubject(charId, kitId) {
    const targetChar = charId || 'footy';
    const targetKit = kitId || (targetChar === 'hoops' ? 'hoops_classic' : 'footy_classic');
    this.curChar = targetChar;
    this.curKit = targetKit;
    this.updatePodiumTheme(targetChar);

    const token = `${targetChar}::${targetKit}::${Date.now()}`;
    this._subjectToken = token;

    const kitUrl = this.resolveKitUrl(targetChar, targetKit);
    const [gltf, tex] = await Promise.all([
      this.loadGlb(targetChar),
      this.getKitTexture(kitUrl)
    ]);

    if (this._subjectToken !== token || !this.charRoot) return;

    // Clear old hero mesh
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.actions.clear();
    this.activeAction = null;
    while (this.charRoot.children.length > 0) {
      this.charRoot.remove(this.charRoot.children[0]);
    }

    const cloned = SkeletonUtils.clone(gltf.scene);
    this.applyKitToModel(cloned, targetChar, targetKit, tex);
    cloned.rotation.y = 0;
    this.currentModel = cloned;
    this.rigBones = {};
    this.stanceSavedQuats = {};
    cloned.traverse((o) => {
      if (o.isBone && o.name) {
        this.rigBones[o.name] = o;
        this.rigBones[o.name.replace(/[^a-zA-Z0-9]/g, '')] = o;
      }
    });
    this.charRoot.add(cloned);

    // Setup AnimationMixer with smooth blending BEFORE measuring bounds so pose is grounded
    this.mixer = new THREE.AnimationMixer(cloned);
    for (const clip of (gltf.animations || [])) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
    this.playAnim('Idle', { loop: true, fade: 0 });
    this.mixer.update(0.016);
    this.applyHeroStanceOverlay(0.016);
    cloned.updateMatrixWorld(true);

    // Normalize scale & center cleanly on pedestal origin (0, 0, 0)
    const box = new THREE.Box3().setFromObject(cloned);
    const sizeY = box.max.y - box.min.y;
    if (Number.isFinite(sizeY) && sizeY > 0.3) {
      const targetH = targetChar === 'hoops' ? 1.82 : 1.76;
      const sc = targetH / sizeY;
      cloned.scale.multiplyScalar(sc);
      cloned.updateMatrixWorld(true);
    }
    const scaledBox = new THREE.Box3().setFromObject(cloned);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    if (Number.isFinite(center.x)) cloned.position.x -= center.x;
    if (Number.isFinite(center.z)) cloned.position.z -= center.z;
    if (Number.isFinite(scaledBox.min.y)) cloned.position.y -= scaledBox.min.y;

    if (this.renderer && this.renderer.domElement) {
      this.renderer.domElement.style.opacity = '1';
    }
    if (this.posterEl) {
      this.posterEl.style.opacity = '0';
      this.posterEl.style.display = 'none';
    }
  }

  findAction(name) {
    if (this.actions.has(name)) return { name, action: this.actions.get(name) };
    const q = String(name || '').toLowerCase();
    for (const [k, act] of this.actions.entries()) {
      if (k.toLowerCase() === q) return { name: k, action: act };
    }
    for (const [k, act] of this.actions.entries()) {
      if (q && k.toLowerCase().includes(q)) return { name: k, action: act };
    }
    if (this.actions.has('Idle')) return { name: 'Idle', action: this.actions.get('Idle') };
    const first = this.actions.entries().next().value;
    return first ? { name: first[0], action: first[1] } : null;
  }

  playAnim(animName, opts = {}) {
    if (!this.mixer) return false;
    const found = this.findAction(animName);
    if (!found) return false;
    const next = found.action;
    const isLoop = opts.loop !== undefined ? opts.loop : !/Kick|Shot|Dunk|Slide|Dive|Steal|PowerStrike|Wave/i.test(found.name);
    const fade = opts.fade !== undefined ? opts.fade : 0.16;

    clearTimeout(this.oneShotReturnTimer);
    if (found.name !== 'Idle') {
      this.restoreStanceQuats();
      this.stanceSavedQuats = {};
    }
    next.reset();
    next.setLoop(isLoop ? THREE.LoopRepeat : THREE.LoopOnce, isLoop ? Infinity : 1);
    next.clampWhenFinished = !isLoop;
    next.timeScale = isLoop ? 1.0 : 1.15;

    if (this.activeAction && this.activeAction !== next) {
      next.play();
      this.activeAction.crossFadeTo(next, fade, true);
    } else {
      next.play();
    }
    this.activeAction = next;
    this.activeClipName = found.name;

    if (!isLoop) {
      const durMs = Math.max(450, (next.getClip().duration / next.timeScale) * 1000);
      this.oneShotReturnTimer = setTimeout(() => {
        if (!this.disposed) this.playAnim('Idle', { loop: true, fade: 0.22 });
      }, durMs - 80);
    }
    return true;
  }

  rotateBoneRootSpace(bone, axisVec, angleRad) {
    if (!bone || !bone.parent || !this.charRoot || Math.abs(angleRad) < 1e-4) return;
    this.charRoot.updateMatrixWorld(true);
    this.charRoot.getWorldQuaternion(this._qRoot);
    bone.parent.getWorldQuaternion(this._qBonePW);
    this._qParentRel.copy(this._qRoot).invert().multiply(this._qBonePW);
    this._qDeltaW.setFromAxisAngle(axisVec, angleRad);
    this._qLocal.copy(this._qParentRel).invert().multiply(this._qDeltaW).multiply(this._qParentRel);
    bone.quaternion.premultiply(this._qLocal);
    bone.updateMatrixWorld(true);
  }

  restoreStanceQuats() {
    if (!this.stanceSavedQuats || !this.rigBones) return;
    for (const key in this.stanceSavedQuats) {
      const bone = this.rigBones[key];
      if (bone) bone.quaternion.copy(this.stanceSavedQuats[key]);
    }
  }

  _poseBone(key) {
    const bone = this.rigBones && this.rigBones[key];
    if (!bone) return null;
    if (!this.stanceSavedQuats[key]) {
      this.stanceSavedQuats[key] = bone.quaternion.clone();
    } else {
      this.stanceSavedQuats[key].copy(bone.quaternion);
    }
    return bone;
  }

  applyHeroStanceOverlay(nowSec) {
    if (!this.currentModel || !this.rigBones || (this.activeClipName && this.activeClipName !== 'Idle')) return;
    const isHoops = (this.curChar === 'hoops');
    const breath = Math.sin(nowSec * 2.1);

    // Capture post-mixer quats cleanly before applying pose once per frame
    const body = this._poseBone('Body');
    const torso = this._poseBone('Torso');
    const chest = this._poseBone('Chest');
    const head = this._poseBone('Head');
    const upLegL = this._poseBone('UpperLegL');
    const loLegL = this._poseBone('LowerLegL');
    const footL = this._poseBone('FootL');
    const upLegR = this._poseBone('UpperLegR');
    const loLegR = this._poseBone('LowerLegR');
    const footR = this._poseBone('FootR');
    const upArmL = this._poseBone('UpperArmL');
    const loArmL = this._poseBone('LowerArmL');
    const upArmR = this._poseBone('UpperArmR');
    const loArmR = this._poseBone('LowerArmR');

    // 3/4 Heroic Stance: rotate Body root so pelvis+legs turn together smoothly, lock eyes on viewer
    if (body) this.rotateBoneRootSpace(body, this._axY, isHoops ? -0.22 : 0.24);
    if (torso) this.rotateBoneRootSpace(torso, this._axX, -0.035 + breath * 0.012);
    if (chest) {
      this.rotateBoneRootSpace(chest, this._axX, -0.04 + breath * 0.014);
      this.rotateBoneRootSpace(chest, this._axY, isHoops ? 0.06 : -0.06);
    }
    if (head) {
      this.rotateBoneRootSpace(head, this._axY, isHoops ? 0.16 : -0.18);
      this.rotateBoneRootSpace(head, this._axX, -0.075 - breath * 0.008);
    }

    // Natural shoulder-width athletic stagger (eliminates stiff wide straddle)
    if (upLegL) {
      this.rotateBoneRootSpace(upLegL, this._axZ, -0.095);
      this.rotateBoneRootSpace(upLegL, this._axX, isHoops ? 0.07 : -0.14);
    }
    if (loLegL) this.rotateBoneRootSpace(loLegL, this._axX, isHoops ? 0.06 : 0.22);
    if (footL) {
      this.rotateBoneRootSpace(footL, this._axX, isHoops ? -0.13 : -0.08);
      this.rotateBoneRootSpace(footL, this._axY, 0.12);
    }
    if (upLegR) {
      this.rotateBoneRootSpace(upLegR, this._axZ, 0.095);
      this.rotateBoneRootSpace(upLegR, this._axX, isHoops ? -0.14 : 0.07);
    }
    if (loLegR) this.rotateBoneRootSpace(loLegR, this._axX, isHoops ? 0.22 : 0.06);
    if (footR) {
      this.rotateBoneRootSpace(footR, this._axX, isHoops ? -0.08 : -0.13);
      this.rotateBoneRootSpace(footR, this._axY, -0.10);
    }

    // Natural athletic portrait arms beside outer thighs (broad shoulders, downward relaxed hands)
    if (upArmL) {
      this.rotateBoneRootSpace(upArmL, this._axZ, -0.04);
      this.rotateBoneRootSpace(upArmL, this._axX, 0.04);
    }
    if (loArmL) {
      this.rotateBoneRootSpace(loArmL, this._axX, isHoops ? 0.14 : 0.22);
      this.rotateBoneRootSpace(loArmL, this._axZ, 0.05);
    }
    if (upArmR) {
      this.rotateBoneRootSpace(upArmR, this._axZ, 0.04);
      this.rotateBoneRootSpace(upArmR, this._axX, 0.04);
    }
    if (loArmR) {
      this.rotateBoneRootSpace(loArmR, this._axX, isHoops ? 0.22 : 0.14);
      this.rotateBoneRootSpace(loArmR, this._axZ, -0.05);
    }

    // Subtle natural finger curl (never hyper-curled forward toward belly)
    const fingers = ['Index', 'Middle', 'Ring', 'Pinky'];
    for (let i = 0; i < fingers.length; i++) {
      const f = fingers[i];
      for (const side of ['L', 'R']) {
        const j1 = this._poseBone(f + '1' + side);
        const j2 = this._poseBone(f + '2' + side);
        if (j1) j1.quaternion.multiply(this._qDeltaW.setFromAxisAngle(this._axX, -0.14));
        if (j2) j2.quaternion.multiply(this._qDeltaW.setFromAxisAngle(this._axX, -0.18));
      }
    }
  }

  resize(containerEl) {
    if (!this.renderer || !containerEl) return;
    const rect = containerEl.getBoundingClientRect();
    const w = Math.max(160, Math.round(rect.width || containerEl.clientWidth || 300));
    const h = Math.max(180, Math.round(rect.height || containerEl.clientHeight || 300));
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    if (aspect < 0.85) {
      this.camera.fov = 36;
      this.camera.position.set(0, 1.32, Math.min(5.2, Math.max(4.15, 3.05 / Math.max(0.56, aspect))));
      this.camera.lookAt(0, 0.82, 0);
    } else {
      this.camera.fov = 33;
      this.camera.position.set(0, 1.32, 4.35);
      this.camera.lookAt(0, 0.82, 0);
    }
    this.camera.updateProjectionMatrix();
  }

  mount(containerEl, charId, kitId) {
    if (!containerEl) return false;
    if (!this.ensureRenderer()) return false;

    if (this.hostEl !== containerEl) {
      this.yaw = 0.14;
      this.dragVel = 0;
    }
    this.hostEl = containerEl;
    this.posterEl = containerEl.querySelector('.fvh-hero-real-img');
    const canvas = this.renderer.domElement;
    if (canvas.parentElement !== containerEl) {
      containerEl.querySelectorAll('canvas.fvh-wardrobe-3d-canvas').forEach((c) => c.remove());
      containerEl.appendChild(canvas);
    }
    canvas.style.opacity = this.currentModel ? '1' : (this.posterEl ? '0' : '1');
    if (this.posterEl && !this.currentModel) this.posterEl.style.opacity = '1';

    if (this.resizeObs) {
      try { this.resizeObs.disconnect(); } catch (_) {}
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        if (this.hostEl && this.hostEl.isConnected) this.resize(this.hostEl);
      });
      this.resizeObs.observe(containerEl);
    }

    this.resize(containerEl);
    this.setSubject(charId, kitId);
    this.start();
    return true;
  }

  start() {
    if (this.rafId) return;
    this.lastTs = performance.now();
    const tick = (now) => {
      if (!this.hostEl || !this.hostEl.isConnected) {
        this.rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      if (!this.dragging) {
        if (Math.abs(this.dragVel) > 0.01) {
          this.yaw += this.dragVel * dt;
          this.dragVel *= Math.exp(-dt * 4.5);
        } else {
          this.dragVel = 0;
          // Gentle broadcast showcase angle breathe around facing hero
          const targetYaw = 0.14 + Math.sin(now * 0.00075) * 0.12;
          this.yaw += (targetYaw - this.yaw) * Math.min(1, dt * 1.4);
        }
      }

      if (this.charRoot) this.charRoot.rotation.y = this.yaw;
      if (this.podiumGroup) {
        this.podiumGroup.rotation.y = this.yaw * 0.25;
        if (this.arcMesh) this.arcMesh.rotation.z += dt * 0.65;
      }
      if (this.mixer) {
        this.restoreStanceQuats();
        this.mixer.update(dt);
        this.applyHeroStanceOverlay(now * 0.001);
      }
      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  unmount() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resizeObs) {
      try { this.resizeObs.disconnect(); } catch (_) {}
    }
    if (this.renderer && this.renderer.domElement && this.renderer.domElement.parentElement) {
      this.renderer.domElement.remove();
    }
    this.hostEl = null;
  }
}

const stageSingleton = new HeroStageController();

window.ThreeHeroStage = {
  isReady: () => true,
  mount: (el, charId, kitId) => stageSingleton.mount(el, charId, kitId),
  setKit: (charId, kitId) => stageSingleton.setSubject(charId, kitId),
  playAnim: (name, opts) => stageSingleton.playAnim(name, opts),
  unmount: () => stageSingleton.unmount(),
  THREE
};

// Upgrade any early synchronous hero host mounted before ES module evaluation completed
const flushPendingMount = () => {
  const pending = window.__fvhPendingHeroMount;
  if (pending && pending.el && pending.el.isConnected) {
    stageSingleton.mount(pending.el, pending.charId, pending.kitId);
    return;
  }
  const host = document.querySelector('.fvh-wardrobe-3d-host');
  if (host && host.isConnected && !host.querySelector('.fvh-three-hero-canvas')) {
    const ch = host.getAttribute('data-char') || (host.dataset && host.dataset.char) || 'footy';
    const kt = host.getAttribute('data-kit') || (host.dataset && host.dataset.kit) || (ch === 'hoops' ? 'hoops_classic' : 'footy_classic');
    stageSingleton.mount(host, ch, kt);
  }
};
flushPendingMount();
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', flushPendingMount, { once: true });
}
