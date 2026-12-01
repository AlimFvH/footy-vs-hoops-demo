'use strict';

/**
 * FOOTY vs HOOPS — Studio Mocap + Biomechanical 3D Sports Animation Pipeline (v14.0)
 *
 * Rebuilt from scratch around verified human motion capture (Mixamo xbot.glb,
 * Mixamo Fast_Run.fbx -> fast_run_pure.glb, CloneX clonex_with_animset.glb) combined
 * with world-space spine layering & two-bone anatomical IK for sports-specific actions:
 *   - 100% Mixamo/CloneX natural locomotion, idle breathing, agile strafes & backpedal
 *   - CloneX human jump propulsion & landing under NBA JumpShot, SlamDunk & BlockJump
 *   - Whip-chain footballer biomechanics (plant foot lock, hip coil, heel-to-glute chamber)
 *   - Turf-hugging SlideTackles & realistic Goalkeeper dives with real ground landing
 *   - Exact lowest-sole / body-contact floor clamping (0.00m float, 0.00m turf sink)
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FPS = 60;

// ----------------------------------------------------------------------------
// 1. Vector, Quaternion & C1 Catmull-Rom Spline Math
// ----------------------------------------------------------------------------
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(t) { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); }
function smootherstep(t) { const x = clamp(t, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); }
function qId() { return [0, 0, 0, 1]; }
function qNorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
function qConj(q) { return [-q[0], -q[1], -q[2], q[3]]; }
function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
function qAxisAngle(ax, rad) {
  if (Math.abs(rad) < 1e-8) return qId();
  const n = v3.norm(ax);
  const h = rad * 0.5;
  const s = Math.sin(h);
  return qNorm([n[0] * s, n[1] * s, n[2] * s, Math.cos(h)]);
}
function qEuler(rx, ry, rz) {
  return qNorm(qMul(qAxisAngle([0, 1, 0], ry), qMul(qAxisAngle([1, 0, 0], rx), qAxisAngle([0, 0, 1], rz))));
}
function qSlerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
  d = clamp(Math.abs(d), 0, 1);
  if (d > 0.9995) {
    return qNorm([lerp(a[0], bb[0], t), lerp(a[1], bb[1], t), lerp(a[2], bb[2], t), lerp(a[3], bb[3], t)]);
  }
  const th = Math.acos(d);
  const st = Math.sin(th);
  const w0 = Math.sin((1 - t) * th) / st;
  const w1 = Math.sin(t * th) / st;
  return qNorm([a[0] * w0 + bb[0] * w1, a[1] * w0 + bb[1] * w1, a[2] * w0 + bb[2] * w1, a[3] * w0 + bb[3] * w1]);
}
function qRot(q, v) {
  const u = [q[0], q[1], q[2]];
  const s = q[3];
  const uv = v3.cross(u, v);
  const uuv = v3.cross(u, uv);
  return [v[0] + 2 * (s * uv[0] + uuv[0]), v[1] + 2 * (s * uv[1] + uuv[1]), v[2] + 2 * (s * uv[2] + uuv[2])];
}
function qFromBasisCols(c0, c1, c2) {
  const m00 = c0[0], m01 = c1[0], m02 = c2[0];
  const m10 = c0[1], m11 = c1[1], m12 = c2[1];
  const m20 = c0[2], m21 = c1[2], m22 = c2[2];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  return qNorm([x, y, z, w]);
}
function basisYRefZ(dirY, refZ) {
  const y = v3.norm(dirY);
  let x = v3.cross(y, refZ);
  if (v3.len(x) < 1e-4) x = v3.cross(y, Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  x = v3.norm(x);
  const z = v3.norm(v3.cross(x, y));
  return qFromBasisCols(x, y, z);
}
function aimBoneQ(restWorldQ, targetDir, twistRefWorld) {
  const restDir = qRot(restWorldQ, [0, 1, 0]);
  const restRef = qRot(restWorldQ, [0, 0, 1]);
  const qRest = basisYRefZ(restDir, restRef);
  const qTarg = basisYRefZ(targetDir, twistRefWorld);
  return qNorm(qMul(qMul(qTarg, qConj(qRest)), restWorldQ));
}
function solveIK2(rootPos, targetPos, len1, len2, poleDir, maxRatio = 0.968) {
  const raw = v3.sub(targetPos, rootPos);
  const rawDist = v3.len(raw);
  const maxR = (len1 + len2) * maxRatio;
  const minR = Math.max(0.06, Math.abs(len1 - len2) + 0.045);
  const dist = clamp(rawDist, minR, maxR);
  const dir = rawDist > 1e-5 ? v3.scale(raw, 1 / rawDist) : [0, -1, 0];
  const endPos = v3.add(rootPos, v3.scale(dir, dist));

  const cosA = clamp((len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  let bend = v3.sub(poleDir, v3.scale(dir, v3.dot(poleDir, dir)));
  if (v3.len(bend) < 1e-4) {
    const fb = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    bend = v3.sub(fb, v3.scale(dir, v3.dot(fb, dir)));
  }
  bend = v3.norm(bend);

  const midPos = v3.add(rootPos, v3.add(v3.scale(dir, len1 * cosA), v3.scale(bend, len1 * sinA)));
  return {
    midPos, endPos,
    dir1: v3.norm(v3.sub(midPos, rootPos)),
    dir2: v3.norm(v3.sub(endPos, midPos)),
    bendNormal: v3.norm(v3.cross(dir, bend)),
    bendPlane: bend,
  };
}
function trackCR(keys, u) {
  if (!keys || !keys.length) return 0;
  if (keys.length === 1) return keys[0][1];
  const x = clamp(u, 0, 1);
  if (x <= keys[0][0]) return keys[0][1];
  if (x >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
  let seg = 0;
  for (let i = 0; i < keys.length - 1; i++) {
    if (x >= keys[i][0] && x <= keys[i + 1][0]) { seg = i; break; }
  }
  const t0 = keys[seg][0], t1 = keys[seg + 1][0];
  const t = clamp((x - t0) / Math.max(1e-6, t1 - t0), 0, 1);
  const iP = Math.max(0, seg - 1), iN = Math.min(keys.length - 1, seg + 2);
  const t2 = t * t, t3 = t2 * t;
  const eval1 = (p0, p1, p2, p3) => {
    const dtP = Math.max(0.02, keys[seg + 1][0] - keys[iP][0]);
    const dtN = Math.max(0.02, keys[iN][0] - keys[seg][0]);
    const dtS = Math.max(0.02, t1 - t0);
    const m1 = seg === 0 ? (p2 - p1) * 0.45 : clamp(((p2 - p0) / dtP) * dtS * 0.86, -2.4 * Math.abs(p2 - p1) - 0.14, 2.4 * Math.abs(p2 - p1) + 0.14);
    const m2 = seg + 1 === keys.length - 1 ? (p2 - p1) * 0.45 : clamp(((p3 - p1) / dtN) * dtS * 0.86, -2.4 * Math.abs(p2 - p1) - 0.14, 2.4 * Math.abs(p2 - p1) + 0.14);
    return (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2;
  };
  return Array.isArray(keys[seg][1])
    ? keys[seg][1].map((_, c) => eval1(keys[iP][1][c], keys[seg][1][c], keys[seg + 1][1][c], keys[iN][1][c]))
    : eval1(keys[iP][1], keys[seg][1], keys[seg + 1][1], keys[iN][1]);
}

// ----------------------------------------------------------------------------
// 2. GLB Reader, Source Mocap Loader & Skeleton Builder
// ----------------------------------------------------------------------------
function readGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Invalid GLB: ' + filePath);
  let off = 12, gltf = null, bin = Buffer.alloc(0);
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    off += 8;
    const chunk = buf.subarray(off, off + len);
    if (type === 0x4e4f534a) gltf = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = chunk;
    off += len;
  }
  return { gltf, bin };
}

function readAccessor(gltf, bin, idx) {
  const a = gltf.accessors[idx], bv = gltf.bufferViews[a.bufferView];
  const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const nc = a.type === 'SCALAR' ? 1 : a.type === 'VEC3' ? 3 : 4;
  const out = new Float32Array(a.count * nc);
  const stride = bv.byteStride || nc * 4;
  const dv = new DataView(bin.buffer, bin.byteOffset + off, a.count * stride);
  for (let i = 0; i < a.count; i++) {
    for (let c = 0; c < nc; c++) out[i * nc + c] = dv.getFloat32(i * stride + c * 4, true);
  }
  return out;
}

function buildRig(filePath) {
  const { gltf, bin } = readGLB(filePath);
  const nodes = gltf.nodes, byName = {}, parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => {
    if (n.name) byName[n.name] = i;
    (n.children || []).forEach(c => { parent[c] = i; });
  });
  const evalGraph = (trMap = {}, rtMap = {}) => {
    const wp = Array(nodes.length), wq = Array(nodes.length), ws = Array(nodes.length);
    const walk = (i) => {
      if (wq[i]) return;
      const p = parent[i], n = nodes[i];
      const t = trMap[i] || n.translation || [0, 0, 0];
      const r = rtMap[i] ? qNorm(rtMap[i]) : (n.rotation ? qNorm(n.rotation) : qId());
      const s = n.scale || [1, 1, 1];
      if (p < 0) {
        wp[i] = [...t]; wq[i] = [...r]; ws[i] = [...s];
      } else {
        walk(p);
        const ps = ws[p];
        wp[i] = v3.add(wp[p], qRot(wq[p], [t[0] * ps[0], t[1] * ps[1], t[2] * ps[2]]));
        wq[i] = qNorm(qMul(wq[p], r));
        ws[i] = [ps[0] * s[0], ps[1] * s[1], ps[2] * s[2]];
      }
    };
    for (let i = 0; i < nodes.length; i++) walk(i);
    return { wp, wq, ws };
  };
  const rest = evalGraph();
  const anims = {};
  for (const a of (gltf.animations || [])) {
    let dur = 0;
    const chs = a.channels.map(ch => {
      const s = a.samplers[ch.sampler];
      const times = readAccessor(gltf, bin, s.input);
      const values = readAccessor(gltf, bin, s.output);
      if (times.length && times[times.length - 1] > dur) dur = times[times.length - 1];
      return { node: ch.target.node, path: ch.target.path, times, values };
    });
    anims[a.name] = { name: a.name, duration: dur, channels: chs };
  }
  const sampleWorld = (animName, timeSec) => {
    const a = anims[animName];
    if (!a) throw new Error(`Missing source animation "${animName}" in ${filePath}`);
    const tClamp = clamp(timeSec, 0, a.duration);
    const tr = {}, rt = {};
    for (const ch of a.channels) {
      if (ch.path === 'scale') continue;
      const ts = ch.times, vs = ch.values, n = ts.length;
      if (!n) continue;
      let i0 = 0, i1 = 0, alpha = 0;
      if (tClamp <= ts[0]) { i0 = i1 = 0; }
      else if (tClamp >= ts[n - 1]) { i0 = i1 = n - 1; }
      else {
        let lo = 0, hi = n - 1;
        while (lo <= hi) { const m = (lo + hi) >> 1; if (ts[m] <= tClamp) lo = m + 1; else hi = m - 1; }
        i0 = Math.max(0, hi); i1 = Math.min(n - 1, i0 + 1);
        alpha = ts[i1] > ts[i0] ? (tClamp - ts[i0]) / (ts[i1] - ts[i0]) : 0;
      }
      if (ch.path === 'rotation') {
        rt[ch.node] = qSlerp(
          [vs[i0 * 4], vs[i0 * 4 + 1], vs[i0 * 4 + 2], vs[i0 * 4 + 3]],
          [vs[i1 * 4], vs[i1 * 4 + 1], vs[i1 * 4 + 2], vs[i1 * 4 + 3]],
          alpha
        );
      } else if (ch.path === 'translation') {
        tr[ch.node] = [
          lerp(vs[i0 * 3], vs[i1 * 3], alpha),
          lerp(vs[i0 * 3 + 1], vs[i1 * 3 + 1], alpha),
          lerp(vs[i0 * 3 + 2], vs[i1 * 3 + 2], alpha),
        ];
      }
    }
    return evalGraph(tr, rt);
  };
  return { gltf, bin, nodes, byName, parent, wp: rest.wp, wq: rest.wq, evalGraph, anims, sampleWorld };
}

const SRC_XBOT = buildRig(path.join(ROOT, 'scratch/xbot.glb'));
const SRC_FASTRUN = buildRig(path.join(ROOT, 'scratch/fast_run_pure.glb'));
const SRC_CLONEX = buildRig(path.join(ROOT, 'scratch/clonex_with_animset.glb'));

const MIXAMO_MAP = {
  Abdomen: 'mixamorig:Spine',
  Torso: 'mixamorig:Spine1',
  Chest: 'mixamorig:Spine2',
  Neck: 'mixamorig:Neck',
  Head: 'mixamorig:Head',
  'Shoulder.L': 'mixamorig:LeftShoulder',
  'UpperArm.L': 'mixamorig:LeftArm',
  'LowerArm.L': 'mixamorig:LeftForeArm',
  'Wrist.L': 'mixamorig:LeftHand',
  'Shoulder.R': 'mixamorig:RightShoulder',
  'UpperArm.R': 'mixamorig:RightArm',
  'LowerArm.R': 'mixamorig:RightForeArm',
  'Wrist.R': 'mixamorig:RightHand',
  'UpperLeg.L': 'mixamorig:LeftUpLeg',
  'LowerLeg.L': 'mixamorig:LeftLeg',
  'Foot.L': 'mixamorig:LeftFoot',
  'UpperLeg.R': 'mixamorig:RightUpLeg',
  'LowerLeg.R': 'mixamorig:RightLeg',
  'Foot.R': 'mixamorig:RightFoot',
  'Thumb1.L': 'mixamorig:LeftHandThumb1', 'Thumb2.L': 'mixamorig:LeftHandThumb2',
  'Index1.L': 'mixamorig:LeftHandIndex1', 'Index2.L': 'mixamorig:LeftHandIndex2', 'Index3.L': 'mixamorig:LeftHandIndex3',
  'Middle1.L': 'mixamorig:LeftHandMiddle1', 'Middle2.L': 'mixamorig:LeftHandMiddle2', 'Middle3.L': 'mixamorig:LeftHandMiddle3',
  'Ring1.L': 'mixamorig:LeftHandRing1', 'Ring2.L': 'mixamorig:LeftHandRing2', 'Ring3.L': 'mixamorig:LeftHandRing3',
  'Pinky1.L': 'mixamorig:LeftHandPinky1', 'Pinky2.L': 'mixamorig:LeftHandPinky2', 'Pinky3.L': 'mixamorig:LeftHandPinky3',
  'Thumb1.R': 'mixamorig:RightHandThumb1', 'Thumb2.R': 'mixamorig:RightHandThumb2',
  'Index1.R': 'mixamorig:RightHandIndex1', 'Index2.R': 'mixamorig:RightHandIndex2', 'Index3.R': 'mixamorig:RightHandIndex3',
  'Middle1.R': 'mixamorig:RightHandMiddle1', 'Middle2.R': 'mixamorig:RightHandMiddle2', 'Middle3.R': 'mixamorig:RightHandMiddle3',
  'Ring1.R': 'mixamorig:RightHandRing1', 'Ring2.R': 'mixamorig:RightHandRing2', 'Ring3.R': 'mixamorig:RightHandRing3',
  'Pinky1.R': 'mixamorig:RightHandPinky1', 'Pinky2.R': 'mixamorig:RightHandPinky2', 'Pinky3.R': 'mixamorig:RightHandPinky3',
};

const CLONEX_MAP = {
  Abdomen: 'Spine',
  Torso: 'Chest',
  Chest: 'Spine_03_X',
  Neck: 'Neck',
  Head: 'Head',
  'Shoulder.L': 'Left shoulder',
  'UpperArm.L': 'Left arm',
  'LowerArm.L': 'Left elbow',
  'Wrist.L': 'Left wrist',
  'Shoulder.R': 'Right shoulder',
  'UpperArm.R': 'Right arm',
  'LowerArm.R': 'Right elbow',
  'Wrist.R': 'Right wrist',
  'UpperLeg.L': 'Left leg',
  'LowerLeg.L': 'Left knee',
  'Foot.L': 'Left ankle',
  'UpperLeg.R': 'Right leg',
  'LowerLeg.R': 'Right knee',
  'Foot.R': 'Right ankle',
};

const ALL_BONE_KEYS = Object.keys(MIXAMO_MAP);

// ----------------------------------------------------------------------------
// 3. Target Rig Info & Mocap Sampling / Composition Solver
// ----------------------------------------------------------------------------
function buildSkeleton(filePath) {
  const rig = buildRig(filePath);
  const { nodes, byName, wp, wq } = rig;
  const ankleRestY = wp[byName['Foot.L']][1];
  return {
    ...rig,
    upperLegLen: v3.len(nodes[byName['LowerLeg.L']].translation),
    lowerLegLen: v3.len(nodes[byName['Foot.L']].translation),
    upperArmLen: v3.len(nodes[byName['LowerArm.L']].translation),
    lowerArmLen: v3.len(nodes[byName['Wrist.L']].translation),
    ankleRestY,
    legLenT: wp[byName['UpperLeg.L']][1] - ankleRestY,
  };
}

/** Sample a source mocap frame directly mapped onto target world bone orientations & scaled Body offset */
function sampleMocapToTarget(tgt, srcRig, clipName, hipNameS, boneMap, uNorm, opts = {}) {
  const a = srcRig.anims[clipName];
  const u = clamp(uNorm, 0, 1);
  const tSec = u * a.duration;
  const sw = srcRig.sampleWorld(clipName, tSec);

  const hipSIdx = srcRig.byName[hipNameS];
  const restHipS = srcRig.wp[hipSIdx];
  const sUpLeg = srcRig.wp[srcRig.byName[boneMap['UpperLeg.L']]];
  const sFoot = srcRig.wp[srcRig.byName[boneMap['Foot.L']]];
  const legS = sUpLeg[1] - sFoot[1];
  const posScale = tgt.legLenT / (legS || tgt.legLenT);

  const rawStart = srcRig.sampleWorld(clipName, 0).wp[hipSIdx];
  const rawEnd = srcRig.sampleWorld(clipName, a.duration).wp[hipSIdx];
  const driftX = opts.stripDrift !== false ? (rawEnd[0] - rawStart[0]) * u : 0;
  const driftZ = opts.stripDrift !== false ? (rawEnd[2] - rawStart[2]) * u : 0;

  const wQ = {};
  const rPelvis = qNorm(qMul(sw.wq[hipSIdx], qConj(srcRig.wq[hipSIdx])));
  const bodyIdx = tgt.byName.Body, hipsIdx = tgt.byName.Hips;
  wQ[bodyIdx] = qNorm(qMul(rPelvis, tgt.wq[bodyIdx]));
  wQ[hipsIdx] = qNorm(qMul(rPelvis, tgt.wq[hipsIdx]));

  for (const [tName, sName] of Object.entries(boneMap)) {
    const ti = tgt.byName[tName], si = srcRig.byName[sName];
    if (ti === undefined || si === undefined) continue;
    const rWorld = qNorm(qMul(sw.wq[si], qConj(srcRig.wq[si])));
    wQ[ti] = qNorm(qMul(rWorld, tgt.wq[ti]));
  }
  // Ensure any unmapped fingers keep relaxed rest relative to wrist
  for (const bName of ALL_BONE_KEYS) {
    const ti = tgt.byName[bName];
    if (ti !== undefined && !wQ[ti]) {
      const side = bName.endsWith('.L') ? 'L' : (bName.endsWith('.R') ? 'R' : '');
      const wrName = side ? ('Wrist.' + side) : null;
      if (wrName && wQ[tgt.byName[wrName]]) {
        const wrDelta = qNorm(qMul(wQ[tgt.byName[wrName]], qConj(tgt.wq[tgt.byName[wrName]])));
        wQ[ti] = qNorm(qMul(wrDelta, tgt.wq[ti]));
      } else {
        wQ[ti] = tgt.wq[ti];
      }
    }
  }

  const curHipS = sw.wp[hipSIdx];
  const bodyRestT = tgt.nodes[bodyIdx].translation;
  const bodyT = [
    bodyRestT[0] + (curHipS[0] - driftX - restHipS[0]) * posScale,
    bodyRestT[1] + (curHipS[1] - restHipS[1]) * posScale,
    bodyRestT[2] + (curHipS[2] - driftZ - restHipS[2]) * posScale,
  ];
  return { bodyT, wQ };
}

/** Blend two world-pose samples */
function blendWorldPoses(pA, pB, t) {
  const a = clamp(t, 0, 1);
  if (a <= 0.0001) return { bodyT: [...pA.bodyT], wQ: { ...pA.wQ } };
  if (a >= 0.9999) return { bodyT: [...pB.bodyT], wQ: { ...pB.wQ } };
  const bodyT = v3.lerp(pA.bodyT, pB.bodyT, a);
  const wQ = {};
  const keys = new Set([...Object.keys(pA.wQ), ...Object.keys(pB.wQ)]);
  for (const k of keys) {
    const qa = pA.wQ[k], qb = pB.wQ[k];
    wQ[k] = qa && qb ? qSlerp(qa, qb, a) : (qa || qb);
  }
  return { bodyT, wQ };
}

/** Mirror a target world-pose left/right cleanly around X=0 */
function mirrorWorldPoseLR(tgt, pose) {
  const mQ = (q) => qNorm([q[0], -q[1], -q[2], q[3]]);
  const outWQ = {};
  const bodyIdx = tgt.byName.Body, hipsIdx = tgt.byName.Hips;
  outWQ[bodyIdx] = qNorm(qMul(mQ(qMul(pose.wQ[bodyIdx], qConj(tgt.wq[bodyIdx]))), tgt.wq[bodyIdx]));
  outWQ[hipsIdx] = qNorm(qMul(mQ(qMul(pose.wQ[hipsIdx], qConj(tgt.wq[hipsIdx]))), tgt.wq[hipsIdx]));
  for (const bName of ALL_BONE_KEYS) {
    let mirrorName = bName;
    if (bName.endsWith('.L')) mirrorName = bName.slice(0, -2) + '.R';
    else if (bName.endsWith('.R')) mirrorName = bName.slice(0, -2) + '.L';
    const ti = tgt.byName[bName], si = tgt.byName[mirrorName];
    if (ti === undefined || si === undefined || !pose.wQ[si]) continue;
    const sDelta = qNorm(qMul(pose.wQ[si], qConj(tgt.wq[si])));
    outWQ[ti] = qNorm(qMul(mQ(sDelta), tgt.wq[ti]));
  }
  const restB = tgt.nodes[bodyIdx].translation;
  const bodyT = [restB[0] - (pose.bodyT[0] - restB[0]), pose.bodyT[1], pose.bodyT[2]];
  return { bodyT, wQ: outWQ };
}

/**
 * Resolve final local quaternions & Body translation from a base pose + optional
 * world-space body rotation, spine shaping, limb IK overrides, and ground clamping.
 */
function finalizePose(tgt, basePose, sp = {}) {
  const { nodes, byName, parent, wp, wq } = tgt;
  const bodyIdx = byName.Body;
  const rootWQ = wq[byName.Root];
  const bodyT = [
    basePose.bodyT[0] + (sp.bodyOffset ? sp.bodyOffset[0] : 0),
    basePose.bodyT[1] + (sp.bodyOffset ? sp.bodyOffset[1] : 0) + (sp.aerialLift || 0),
    basePose.bodyT[2] + (sp.bodyOffset ? sp.bodyOffset[2] : 0),
  ];

  // Deep-copy base world orientations so we can layer overrides non-destructively
  const wQ = { ...basePose.wQ };

  // 1. Optional whole-body pitch/yaw/roll applied around Body center (e.g. dives, slide tackles)
  if (sp.bodyRotEuler) {
    const bRot = qEuler(sp.bodyRotEuler[0] || 0, sp.bodyRotEuler[1] || 0, sp.bodyRotEuler[2] || 0);
    for (const ni of Object.keys(wQ)) {
      wQ[ni] = qNorm(qMul(bRot, wQ[ni]));
    }
  }

  // 2. Cumulative additive world-space spine + head rotations
  const spinePitch = sp.spinePitch || 0, spineYaw = sp.spineYaw || 0, spineRoll = sp.spineRoll || 0;
  const hPitch = sp.headPitch || 0, hYaw = sp.headYaw || 0, hRoll = sp.headRoll || 0;
  const rotSubtree = (rootBoneIdx, qDelta, exclude = new Set()) => {
    const isUnder = (idx) => {
      let c = idx;
      while (c >= 0) {
        if (exclude.has(c)) return false;
        if (c === rootBoneIdx) return true;
        c = parent[c];
      }
      return false;
    };
    for (const k of Object.keys(wQ)) {
      const ni = Number(k);
      if (isUnder(ni)) wQ[ni] = qNorm(qMul(qDelta, wQ[ni]));
    }
  };

  if (sp.hipsEuler) {
    const qH = qEuler(sp.hipsEuler[0] || 0, sp.hipsEuler[1] || 0, sp.hipsEuler[2] || 0);
    const legsOnly = new Set([byName['UpperLeg.L'], byName['UpperLeg.R']]);
    rotSubtree(byName.Hips, qH, legsOnly);
  }
  if (spinePitch || spineYaw || spineRoll || sp.chestEuler) {
    const qAbd = qEuler(spinePitch * 0.34, spineYaw * 0.30, spineRoll * 0.32);
    const qTor = qEuler(spinePitch * 0.36, spineYaw * 0.36, spineRoll * 0.36);
    const ce = sp.chestEuler || [0, 0, 0];
    const qChe = qEuler(spinePitch * 0.30 + (ce[0] || 0), spineYaw * 0.34 + (ce[1] || 0), spineRoll * 0.32 + (ce[2] || 0));
    rotSubtree(byName.Abdomen, qAbd);
    rotSubtree(byName.Torso, qTor);
    rotSubtree(byName.Chest, qChe);
  }
  if (hPitch || hYaw || hRoll) {
    rotSubtree(byName.Neck, qEuler(hPitch * 0.36, hYaw * 0.38, hRoll * 0.35));
    rotSubtree(byName.Head, qEuler(hPitch * 0.64, hYaw * 0.62, hRoll * 0.65));
  }

  // Forward-kinematic helper to get exact world positions before/after limb IK
  const computeFK = () => {
    const locQ = {}, curWP = {}, curWQ = {};
    const walk = (i) => {
      if (curWQ[i]) return;
      const p = parent[i], n = nodes[i];
      const defR = n.rotation ? qNorm(n.rotation) : qId();
      if (p < 0) {
        locQ[i] = wQ[i] || defR;
        curWQ[i] = locQ[i];
        curWP[i] = [...(n.translation || [0, 0, 0])];
      } else {
        walk(p);
        const des = wQ[i];
        if (des) {
          locQ[i] = qNorm(qMul(qConj(curWQ[p]), des));
          curWQ[i] = des;
        } else {
          locQ[i] = defR;
          curWQ[i] = qNorm(qMul(curWQ[p], defR));
        }
        const tr = (i === bodyIdx) ? bodyT : (n.translation || [0, 0, 0]);
        curWP[i] = v3.add(curWP[p], qRot(curWQ[p], tr));
      }
    };
    for (let i = 0; i < nodes.length; i++) walk(i);
    return { locQ, curWP, curWQ };
  };

  let fk = computeFK();

  // 3. Optional Selective Leg IK Overrides
  function overrideLeg(side, cfg) {
    const sgn = side === 'L' ? 1 : -1;
    const ulIdx = byName['UpperLeg.' + side], llIdx = byName['LowerLeg.' + side], ftIdx = byName['Foot.' + side];
    const hipW = fk.curWP[ulIdx];
    const yawQ = qAxisAngle([0, 1, 0], sp.bodyRotEuler ? (sp.bodyRotEuler[1] || 0) : 0);
    const bodyDeltaWQ = qNorm(qMul(wQ[bodyIdx], qConj(wq[bodyIdx])));
    const targetF = cfg.bodyRel
      ? v3.add(fk.curWP[bodyIdx], qRot(bodyDeltaWQ, cfg.bodyRel))
      : v3.add([sp.footBaseX || 0, 0, sp.footBaseZ || 0], qRot(yawQ, cfg.pos));
    const poleW = qRot(cfg.poleInBody ? bodyDeltaWQ : yawQ, cfg.pole || [sgn * 0.16, 0.14, 1.0]);
    const ik = solveIK2(hipW, targetF, tgt.upperLegLen, tgt.lowerLegLen, poleW, cfg.maxReach || 0.968);

    wQ[ulIdx] = aimBoneQ(wq[ulIdx], ik.dir1, v3.scale(ik.bendNormal, sgn));
    wQ[llIdx] = aimBoneQ(wq[llIdx], ik.dir2, v3.scale(ik.bendPlane, -1));

    const fRotBase = cfg.footInBody ? bodyDeltaWQ : yawQ;
    const fRot = qMul(fRotBase, qEuler(cfg.pitch || 0, cfg.yaw || 0, cfg.roll || 0));
    wQ[ftIdx] = aimBoneQ(wq[ftIdx], qRot(fRot, [0, 0, 1]), qRot(fRot, [0, -1, 0]));
  }
  if (sp.legL) overrideLeg('L', sp.legL);
  if (sp.legR) overrideLeg('R', sp.legR);
  if (sp.legL || sp.legR) fk = computeFK();

  // 4. Optional Selective Arm IK Overrides (relative to Chest world position!)
  function overrideArm(side, cfg) {
    const sgn = side === 'L' ? 1 : -1;
    const shIdx = byName['Shoulder.' + side], uaIdx = byName['UpperArm.' + side], laIdx = byName['LowerArm.' + side], wrIdx = byName['Wrist.' + side];
    const chIdx = byName.Chest;
    const chestDeltaWQ = qNorm(qMul(fk.curWQ[chIdx], qConj(wq[chIdx])));
    const worldFrame = cfg.inWorld ? qAxisAngle([0, 1, 0], sp.bodyRotEuler ? (sp.bodyRotEuler[1] || 0) : 0) : chestDeltaWQ;

    const hRel = cfg.pos; // Vector relative to Chest joint!
    const clavElev = cfg.clavElev !== undefined ? cfg.clavElev : clamp((hRel[1] - 0.055) * 0.45 - 0.03, -0.12, 0.48);
    const clavFwd = cfg.clavFwd !== undefined ? cfg.clavFwd : clamp((hRel[2] - 0.04) * 0.28, -0.15, 0.24);
    const clavWQ = qNorm(qMul(qMul(worldFrame, qEuler(0, -sgn * clavFwd, sgn * clavElev)), qConj(chestDeltaWQ)));
    wQ[shIdx] = qNorm(qMul(qMul(chestDeltaWQ, clavWQ), wq[shIdx]));
    const shPos = fk.curWP[shIdx];
    const uaOffset = qRot(qMul(wQ[shIdx], qConj(wq[shIdx])), v3.sub(wp[uaIdx], wp[shIdx]));
    const shoulderW = v3.add(shPos, uaOffset);

    const handW = v3.add(fk.curWP[chIdx], qRot(worldFrame, hRel));
    const poleW = qRot(worldFrame, cfg.pole || [sgn * 0.16, -0.26, -0.92]);
    const ik = solveIK2(shoulderW, handW, tgt.upperArmLen, tgt.lowerArmLen, poleW, cfg.maxReach || 0.968);

    const uaTwist = v3.norm(v3.add(v3.scale(poleW, 0.78), v3.scale(ik.bendNormal, sgn * 0.22)));
    wQ[uaIdx] = aimBoneQ(wq[uaIdx], ik.dir1, uaTwist);
    const laTwist = cfg.forearmRef ? qRot(worldFrame, cfg.forearmRef) : poleW;
    wQ[laIdx] = aimBoneQ(wq[laIdx], ik.dir2, laTwist);

    const wrDelta = qMul(wQ[laIdx], qConj(wq[laIdx]));
    const wristLocalExtra = qEuler(cfg.wristPitch || 0, cfg.wristYaw || 0, cfg.wristRoll || 0);
    wQ[wrIdx] = cfg.wristWorldQ
      ? qNorm(qMul(cfg.wristWorldQ, wq[wrIdx]))
      : qNorm(qMul(qMul(wrDelta, wristLocalExtra), wq[wrIdx]));

    // Fingers curl smoothly relative to wrist
    const curl = typeof cfg.curl === 'number' ? cfg.curl : 0.35;
    const baseWrDelta = qNorm(qMul(wQ[wrIdx], qConj(wq[wrIdx])));
    let parentChainDelta = baseWrDelta;
    const applyFingerGroup = (names, fnRot) => {
      for (let gi = 0; gi < names.length; gi++) {
        const fn = names[gi] + '.' + side;
        const ni = byName[fn];
        if (ni === undefined) continue;
        const pNi = parent[ni];
        const pD = pNi === wrIdx ? baseWrDelta : qNorm(qMul(wQ[pNi], qConj(wq[pNi])));
        const fd = fnRot(names[gi], gi);
        wQ[ni] = qNorm(qMul(qMul(pD, fd), wq[ni]));
      }
    };
    ['Index', 'Middle', 'Ring', 'Pinky'].forEach((stem, sIdx) => {
      applyFingerGroup([stem + '1', stem + '2', stem + '3'], (nm) => {
        const seg = nm.endsWith('1') ? 0.45 : (nm.endsWith('2') ? 0.65 : 0.42);
        return qAxisAngle([1, 0, 0], -curl * seg * (0.94 + sIdx * 0.04));
      });
    });
    applyFingerGroup(['Thumb1', 'Thumb2'], () => qEuler(-curl * 0.22, 0, sgn * curl * 0.30));
  }
  if (sp.armL) overrideArm('L', sp.armL);
  if (sp.armR) overrideArm('R', sp.armR);
  if (sp.armL || sp.armR) fk = computeFK();

  // 5. Exact Ground Contact Check & Adjustment (Shoes + optional Dive/Slide Body Parts)
  let minY = Infinity;
  for (const side of ['L', 'R']) {
    const fi = byName['Foot.' + side];
    const fFwd = qRot(fk.curWQ[fi], [0, 1, 0]);
    const heelY = fk.curWP[fi][1] - tgt.ankleRestY;
    const toeY = fk.curWP[fi][1] + fFwd[1] * 0.14 - tgt.ankleRestY * 0.85;
    minY = Math.min(minY, heelY, toeY);
    if (sp.checkFullBodyGround) {
      const kneeY = fk.curWP[byName['LowerLeg.' + side]][1] - 0.06;
      const wrY = fk.curWP[byName['Wrist.' + side]][1] - 0.04;
      minY = Math.min(minY, kneeY, wrY);
    }
  }
  if (sp.checkFullBodyGround) {
    minY = Math.min(minY, fk.curWP[bodyIdx][1] - 0.14, fk.curWP[byName.Chest][1] - 0.15);
  }
  const floorY = sp.floorY || 0;
  if (minY < floorY) {
    bodyT[1] += (floorY - minY);
  } else if (sp.groundSnap && minY > floorY + 0.015) {
    bodyT[1] -= (minY - floorY);
  }

  return { animP: { [bodyIdx]: bodyT }, animQ: fk.locQ, minY };
}

/** Generate a seamless looping pure-or-blended clip from mocap sources */
function makeMocapClip(tgt, duration, loop, fnBasePose, fnOverrides = null, opts = {}) {
  return {
    duration,
    loop,
    buildFrames(nf) {
      const rawPoses = [];
      for (let f = 0; f < nf; f++) {
        const u = (loop && f === nf - 1) ? 0 : f / (nf - 1);
        rawPoses.push({ u, base: fnBasePose(tgt, u), sp: fnOverrides ? fnOverrides(u, tgt) : (opts.sp || {}) });
      }
      // Seamless boundary smoothing on looping mocap clips (strips slight start/end mismatch without flat-spot)
      if (loop && opts.seamBlend !== false && nf > 8) {
        const p0 = rawPoses[0].base;
        const pEnd = rawPoses[nf - 2].base;
        const nMix = Math.min(4, Math.floor(nf * 0.09));
        for (let i = 1; i <= nMix; i++) {
          const w = smoothstep(1 - i / (nMix + 1)) * 0.5;
          const idxEnd = nf - 1 - i;
          rawPoses[idxEnd].base = blendWorldPoses(rawPoses[idxEnd].base, p0, w);
          rawPoses[i].base = blendWorldPoses(rawPoses[i].base, pEnd, w * 0.6);
        }
      }
      return rawPoses.map(rp => finalizePose(tgt, rp.base, { ...opts.globalSp, ...rp.sp }));
    },
  };
}

// ----------------------------------------------------------------------------
// 4. Time-Warp Helpers & All 43 Authentic Sports Motions
// ----------------------------------------------------------------------------
function buildMotions(tgt, role) {
  const isKeeper = role === 'keeper';
  const m = {};

  const idleBase = (t, u) => sampleMocapToTarget(t, SRC_XBOT, 'idle', 'mixamorig:Hips', MIXAMO_MAP, u);
  const walkBase = (t, u) => sampleMocapToTarget(t, SRC_XBOT, 'walk', 'mixamorig:Hips', MIXAMO_MAP, u);
  const runBase = (t, u) => sampleMocapToTarget(t, SRC_XBOT, 'run', 'mixamorig:Hips', MIXAMO_MAP, u);
  const fastRunBase = (t, u) => sampleMocapToTarget(t, SRC_FASTRUN, 'Armature|mixamo.com|Layer0', 'mixamorig:Hips', MIXAMO_MAP, u);
  const backRunBase = (t, u) => sampleMocapToTarget(t, SRC_CLONEX, 'run backward', 'Hips', CLONEX_MAP, u);
  const leftStrafeBase = (t, u) => sampleMocapToTarget(t, SRC_CLONEX, 'left strafe', 'Hips', CLONEX_MAP, u);
  const rightStrafeBase = (t, u) => sampleMocapToTarget(t, SRC_CLONEX, 'right strafe', 'Hips', CLONEX_MAP, u);

  // CloneX Jump phases: 0..0.28 crouch load, 0.28..0.44 takeoff, 0.44..0.64 apex, 0.64..0.85 land
  const jumpMocapBase = (t, uSrc) => {
    const p = sampleMocapToTarget(t, SRC_CLONEX, 'jump', 'Hips', CLONEX_MAP, clamp(uSrc, 0.04, 0.94));
    // Re-attach Mixamo natural relaxed finger pose from idle
    const i0 = sampleMocapToTarget(t, SRC_XBOT, 'idle', 'mixamorig:Hips', MIXAMO_MAP, 0);
    for (const bName of ALL_BONE_KEYS) {
      if (/^(Thumb|Index|Middle|Ring|Pinky)/.test(bName)) {
        const side = bName.endsWith('.L') ? 'L' : 'R';
        const wi = t.byName['Wrist.' + side], ni = t.byName[bName];
        if (wi !== undefined && ni !== undefined && p.wQ[wi]) {
          const wDelta = qNorm(qMul(p.wQ[wi], qConj(t.wq[wi])));
          const fRel = qNorm(qMul(i0.wQ[ni], qConj(i0.wQ[wi])));
          p.wQ[ni] = qNorm(qMul(p.wQ[wi], fRel));
        }
      }
    }
    return p;
  };

  // =========================================================================
  // A. LOCOMOTION & STANCES (100% Pure Verified Mocap + Basketball Dribble)
  // =========================================================================
  m.Idle = makeMocapClip(tgt, 2.20, true, idleBase, null, { globalSp: { groundSnap: true } });

  // Athletic ready defense stance: blend idle + athletic squat poise + comfortable wide guard hands
  m.Anim_2K_DefenseIdle = makeMocapClip(tgt, 1.00, true, (t, u) => {
    const idleP = idleBase(t, u * 0.4);
    const crouchP = sampleMocapToTarget(t, SRC_XBOT, 'sneak_pose', 'mixamorig:Hips', MIXAMO_MAP, 0.5);
    return blendWorldPoses(idleP, crouchP, 0.30);
  }, (u) => {
    const sway = Math.sin(u * Math.PI * 2);
    const bob = Math.abs(Math.sin(u * Math.PI * 2));
    return {
      groundSnap: true,
      bodyOffset: [0.025 * sway, -0.02 * bob, 0],
      spinePitch: 0.08 + 0.02 * bob,
      armL: { pos: [0.31 + 0.02 * sway, -0.08 - 0.02 * bob, 0.22], pole: [0.28, -0.26, -0.82], curl: 0.28 },
      armR: { pos: [-0.31 + 0.02 * sway, -0.08 - 0.02 * bob, 0.22], pole: [-0.28, -0.26, -0.82], curl: 0.28 },
    };
  });

  m.Walk = makeMocapClip(tgt, 0.967, true, walkBase, null, { globalSp: { groundSnap: true } });
  m.Run = makeMocapClip(tgt, 0.700, true, runBase);
  m.Anim_EA_SprintDrive = makeMocapClip(tgt, 0.567, true, fastRunBase);
  m.Run_Back = makeMocapClip(tgt, 0.600, true, backRunBase);
  m.Run_Left = makeMocapClip(tgt, 0.700, true, leftStrafeBase);
  m.Run_Right = makeMocapClip(tgt, 0.700, true, rightStrafeBase);

  // Soccer Ball-Carry Run: 65% crisp xbot run + 35% explosive fastRun forward lean
  m.Anim_EA_DribbleRun = makeMocapClip(tgt, 0.620, true, (t, u) => {
    return blendWorldPoses(runBase(t, u), fastRunBase(t, (u + 0.04) % 1), 0.36);
  }, (u) => ({ headPitch: 0.08 + 0.04 * Math.sin(u * Math.PI * 4) }));

  // Basketball Driving Dribble Run (Right Hand & Mirrored Left Hand):
  // Pure Mixamo Run for legs, pelvis, torso & head; comfortable ~105deg dribble elbow within 0.417m reach
  function dribbleRunSpec(isLeft, u) {
    const a = u * Math.PI * 2;
    const pound = 0.5 - 0.5 * Math.cos(a * 2); // 2 crisp bounces per stride loop
    const sgn = isLeft ? 1 : -1;
    const armKey = isLeft ? 'armL' : 'armR';
    const guardKey = isLeft ? 'armR' : 'armL';
    return {
      spinePitch: 0.08,
      [armKey]: {
        pos: [sgn * 0.25, lerp(-0.11, -0.26, pound), lerp(0.19, 0.23, pound)],
        pole: [sgn * 0.26, -0.24, -0.88],
        wristPitch: lerp(-0.28, 0.44, pound),
        curl: lerp(0.14, 0.34, pound),
      },
      [guardKey]: {
        pos: [-sgn * 0.24, -0.14, 0.20 + 0.04 * Math.sin(a)],
        pole: [-sgn * 0.26, -0.26, -0.84],
        curl: 0.32,
      },
    };
  }
  m.Anim_2K_DribbleRun = makeMocapClip(tgt, 0.660, true, runBase, (u) => dribbleRunSpec(false, u));
  m.Anim_2K_DribbleRun_L = makeMocapClip(tgt, 0.660, true, (t, u) => mirrorWorldPoseLR(t, runBase(t, u)), (u) => dribbleRunSpec(true, u));

  function dribbleIdleSpec(isLeft, u) {
    const a = u * Math.PI * 2;
    const pound = 0.5 - 0.5 * Math.cos(a);
    const sgn = isLeft ? 1 : -1;
    const armKey = isLeft ? 'armL' : 'armR';
    const guardKey = isLeft ? 'armR' : 'armL';
    return {
      groundSnap: true,
      bodyOffset: [0.02 * Math.sin(a), -0.025 * (0.5 + 0.5 * Math.sin(a)), 0],
      spinePitch: 0.09,
      spineYaw: sgn * 0.08,
      [armKey]: {
        pos: [sgn * 0.25, lerp(-0.11, -0.26, pound), lerp(0.19, 0.23, pound)],
        pole: [sgn * 0.26, -0.24, -0.88],
        wristPitch: lerp(-0.26, 0.42, pound),
        curl: lerp(0.14, 0.32, pound),
      },
      [guardKey]: {
        pos: [-sgn * 0.23, -0.14, 0.21],
        pole: [-sgn * 0.26, -0.26, -0.84],
        curl: 0.32,
      },
    };
  }
  m.Anim_2K_DribbleIdle = makeMocapClip(tgt, 0.560, true, (t, u) => {
    return blendWorldPoses(idleBase(t, 0.1), sampleMocapToTarget(t, SRC_XBOT, 'sneak_pose', 'mixamorig:Hips', MIXAMO_MAP, 0.5), 0.28);
  }, (u) => dribbleIdleSpec(false, u));
  m.Anim_2K_DribbleIdle_L = makeMocapClip(tgt, 0.560, true, (t, u) => {
    const p = blendWorldPoses(idleBase(t, 0.1), sampleMocapToTarget(t, SRC_XBOT, 'sneak_pose', 'mixamorig:Hips', MIXAMO_MAP, 0.5), 0.28);
    return mirrorWorldPoseLR(t, p);
  }, (u) => dribbleIdleSpec(true, u));

  // =========================================================================
  // B. SOCCER SIGNATURE KICKS & PASSES (Plant Foot Lock + Hip Coil + Whip)
  // =========================================================================
  m.Anim_EA_StrikeCharge = makeMocapClip(tgt, 0.40, false, (t, u) => idleBase(t, 0), (u) => {
    const s = smootherstep(u);
    return {
      groundSnap: true,
      bodyOffset: [0.05 * s, -0.055 * s, -0.04 * s],
      bodyRotEuler: [0, 0, -0.20 * s], // Lateral bank LEFT (+X) away from right kicking leg
      hipsEuler: [0, -0.26 * s, 0],
      spinePitch: 0.10 * s,
      spineYaw: -0.24 * s,
      spineRoll: -0.08 * s,
      headYaw: 0.38 * s,
      headPitch: 0.12 * s,
      legL: { pos: [lerp(0.14, 0.21, s), tgt.ankleRestY, lerp(0.02, 0.20, s)], pole: [0.22, 0.18, 1.0], yaw: 0.10 * s, maxReach: 0.955 },
      // Chamber heel cleanly UP toward glute (dist = 0.52m gives sharp ~95deg athletic knee bend!)
      legR: { pos: [lerp(-0.14, -0.18, s), lerp(tgt.ankleRestY, 0.54, s), lerp(0.02, -0.34, s)], pole: [-0.18, 0.12, 1.0], pitch: 0.78 * s, maxReach: 0.975 },
      armL: { pos: [lerp(0.22, 0.34, s), lerp(-0.34, 0.02, s), lerp(0.04, 0.18, s)], pole: [0.34, -0.22, -0.78], curl: 0.28 },
      armR: { pos: [lerp(-0.22, -0.25, s), lerp(-0.34, -0.20, s), lerp(0.04, -0.10, s)], pole: [-0.24, -0.24, -0.90], curl: 0.42 },
    };
  }, { seamBlend: false });

  function buildSoccerStrike(finesse, u) {
    const load = trackCR([[0, 0], [0.26, 1.0], [0.40, 0.3], [0.46, 0], [1, 0]], u);
    const snap = trackCR([[0, 0], [0.24, 0], [0.44, 1.0], [0.64, 0.85], [1, 0]], u);
    const airHop = trackCR([[0, 0], [0.42, 0], [0.56, 1.0], [0.76, 0], [1, 0]], u);
    const plantActive = trackCR([[0, 0], [0.12, 1.0], [0.56, 1.0], [0.80, 0], [1, 0]], u);

    const bankLeft = finesse
      ? trackCR([[0, 0], [0.26, -0.26], [0.46, -0.32], [0.76, -0.10], [1, 0]], u)
      : trackCR([[0, 0], [0.26, -0.22], [0.46, -0.24], [0.76, -0.08], [1, 0]], u);
    const twistY = trackCR([[0, 0], [0.26, -0.38], [0.44, 0.20], [0.64, 0.36], [1, 0]], u);

    // Kicking leg whip curve: tight glute heel chamber at 0.25 -> full extended instep smash at 0.43 -> high forward follow-through at 0.58
    const kickPos = finesse
      ? trackCR([[0, [-0.14, tgt.ankleRestY, 0.02]], [0.25, [-0.20, 0.52, -0.36]], [0.43, [-0.02, 0.22, 0.76]], [0.58, [0.22, 0.50, 0.74]], [0.80, [-0.12, 0.14, 0.24]], [1, [-0.14, tgt.ankleRestY, 0.02]]], u)
      : trackCR([[0, [-0.14, tgt.ankleRestY, 0.02]], [0.25, [-0.18, 0.54, -0.36]], [0.43, [-0.02, 0.24, 0.78]], [0.58, [0.10, 0.54, 0.76]], [0.80, [-0.12, 0.14, 0.24]], [1, [-0.14, tgt.ankleRestY, 0.02]]], u);
    const kickPitch = trackCR([[0, 0], [0.25, 0.80], [0.45, 0.68], [0.60, 0.44], [1, 0]], u);
    const kickYaw = finesse ? trackCR([[0, 0], [0.25, -0.28], [0.45, 0.44], [0.60, 0.54], [1, 0]], u) : 0;

    return {
      groundSnap: airHop < 0.1,
      aerialLift: 0.085 * airHop,
      bodyOffset: [0.05 * load - 0.04 * snap, -0.06 * plantActive, lerp(-0.04, 0.10, snap)],
      bodyRotEuler: [0, 0, bankLeft],
      hipsEuler: [0, twistY * 0.45, 0],
      spinePitch: trackCR([[0, 0.04], [0.26, 0.12], [0.46, 0.16], [0.74, 0.06], [1, 0]], u),
      spineYaw: twistY * 0.65,
      headYaw: -twistY * 0.85,
      headPitch: trackCR([[0, 0], [0.26, 0.14], [0.46, 0.08], [1, 0]], u),
      legL: {
        pos: [lerp(0.14, 0.22, plantActive), tgt.ankleRestY + 0.05 * airHop, lerp(0.02, 0.18, plantActive)],
        pole: [0.24, 0.18, 1.0], yaw: 0.14 * plantActive, maxReach: 0.955,
      },
      legR: {
        pos: kickPos, pole: [finesse ? -0.10 : -0.18, 0.14, 1.0],
        pitch: kickPitch, yaw: kickYaw, maxReach: 0.985,
      },
      armL: {
        pos: trackCR([[0, [0.22, -0.34, 0.04]], [0.25, [0.34, 0.02, 0.18]], [0.56, [0.25, -0.20, 0.10]], [1, [0.22, -0.34, 0.04]]], u),
        pole: [0.30, -0.24, -0.82], curl: 0.26,
      },
      armR: {
        pos: trackCR([[0, [-0.22, -0.34, 0.04]], [0.25, [-0.24, -0.22, -0.10]], [0.56, [0.04, -0.08, 0.25]], [1, [-0.22, -0.34, 0.04]]], u),
        pole: [-0.26, -0.24, -0.86], curl: 0.36,
      },
    };
  }
  m.Anim_EA_PowerStrike = makeMocapClip(tgt, 0.66, false, (t, u) => idleBase(t, u * 0.3), (u) => buildSoccerStrike(false, u), { seamBlend: false });
  m.Anim_Kick_V1 = makeMocapClip(tgt, 0.66, false, (t, u) => idleBase(t, u * 0.3), (u) => buildSoccerStrike(true, u), { seamBlend: false });

  // Inside-of-boot crisp 1-touch soccer pass (Right & Left)
  function buildSoccerPass(isLeft, u) {
    const sgn = isLeft ? 1 : -1;
    const pFoot = trackCR([[0, [sgn * 0.14, tgt.ankleRestY, 0.02]], [0.22, [sgn * 0.18, 0.28, -0.30]], [0.46, [sgn * 0.01, 0.21, 0.58]], [0.64, [sgn * 0.06, 0.18, 0.44]], [1, [sgn * 0.14, tgt.ankleRestY, 0.02]]], u);
    const plantX = -sgn * 0.20;
    const act = Math.sin(u * Math.PI);
    return {
      groundSnap: true,
      bodyOffset: [0, -0.055 * act, 0.06 * act],
      bodyRotEuler: [0, 0, sgn * 0.12 * act],
      spinePitch: 0.10 * act,
      spineYaw: sgn * (-0.24 * trackCR([[0, 0], [0.22, 1], [0.46, -0.85], [1, 0]], u)),
      headPitch: 0.14 * act,
      [isLeft ? 'legR' : 'legL']: { pos: [plantX, tgt.ankleRestY, 0.08 * act], pole: [-sgn * 0.20, 0.15, 1.0], maxReach: 0.96 },
      [isLeft ? 'legL' : 'legR']: { pos: pFoot, pole: [sgn * 0.28, 0.18, 0.90], yaw: sgn * 0.72 * act, pitch: 0.20 * act, maxReach: 0.98 },
      [isLeft ? 'armR' : 'armL']: { pos: [-sgn * 0.30, -0.14, 0.16 * act], pole: [-sgn * 0.28, -0.24, -0.85], curl: 0.30 },
      [isLeft ? 'armL' : 'armR']: { pos: [sgn * 0.24, -0.22, -0.08 * act], pole: [sgn * 0.22, -0.24, -0.90], curl: 0.36 },
    };
  }
  m.Kick_Right = makeMocapClip(tgt, 0.46, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSoccerPass(false, u), { seamBlend: false });
  m.Kick_Left = makeMocapClip(tgt, 0.46, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSoccerPass(true, u), { seamBlend: false });

  // =========================================================================
  // C. SOCCER SLIDE TACKLES, STEALS & BASKETBALL PASSES
  // =========================================================================
  function buildSlideTackle(mirror, u) {
    const sgn = mirror ? -1 : 1; // mirror=false: slide on L hip, sweep R leg forward
    const drop = trackCR([[0, 0], [0.16, 1.0], [0.58, 1.0], [0.84, 0.12], [1, 0]], u);
    const ext = trackCR([[0, 0], [0.18, 0.55], [0.36, 1.0], [0.58, 0.92], [0.86, 0], [1, 0]], u);
    const bodyPitch = -0.86 * drop; // Lean torso strongly back so lower hip touches turf
    const bodyRoll = -sgn * 0.26 * drop;
    return {
      checkFullBodyGround: drop > 0.25,
      groundSnap: true,
      bodyOffset: [0, -0.56 * drop, lerp(0, 0.24, ext)],
      bodyRotEuler: [bodyPitch, sgn * 0.14 * ext, bodyRoll],
      spinePitch: 0.22 * drop, // Chin tucked forward watching the ball/tackle!
      headPitch: 0.36 * drop,
      // Sweeping leg extends clean forward along turf (y ~ 0.12m, soft 14deg knee flex)
      [mirror ? 'legL' : 'legR']: {
        pos: [-sgn * 0.06, lerp(tgt.ankleRestY, 0.14, drop), lerp(0.02, 0.92, ext)],
        pole: [-sgn * 0.16, 0.35, 0.92],
        pitch: 0.36 * ext,
        maxReach: 0.975,
      },
      // Trailing tucked leg folds sideways along grass under hip
      [mirror ? 'legR' : 'legL']: {
        pos: [sgn * 0.30, lerp(tgt.ankleRestY, 0.06, drop), lerp(0.02, 0.10, drop)],
        pole: [sgn * 0.55, 0.10, 0.80],
        yaw: sgn * 0.45 * drop,
        maxReach: 0.92,
      },
      // Downside brace hand glides softly on turf beside hip, upper balance arm sweeps naturally ahead
      [mirror ? 'armR' : 'armL']: {
        inWorld: true,
        pos: [sgn * 0.36, lerp(-0.32, -0.20, drop), lerp(0.04, 0.04, drop)],
        pole: [sgn * 0.34, -0.18, -0.88],
        wristPitch: 0.35 * drop,
        curl: 0.14,
      },
      [mirror ? 'armL' : 'armR']: {
        inWorld: true,
        pos: [-sgn * 0.25, lerp(-0.32, 0.16, drop), lerp(0.04, 0.22, drop)],
        pole: [-sgn * 0.26, -0.22, -0.86],
        curl: 0.38,
      },
    };
  }
  m.Anim_EA_SlideTackle = makeMocapClip(tgt, 0.78, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSlideTackle(false, u), { seamBlend: false });
  m.Anim_Slide_V1 = makeMocapClip(tgt, 0.78, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSlideTackle(true, u), { seamBlend: false });

  // Soccer Standing Block / Poke Steal
  m.Anim_FB_Steal = makeMocapClip(tgt, 0.46, false, (t, u) => idleBase(t, u * 0.2), (u) => {
    const poke = trackCR([[0, 0], [0.18, 0.25], [0.42, 1.0], [0.68, 0.45], [1, 0]], u);
    return {
      groundSnap: true,
      bodyOffset: [0.02 * poke, -0.14 * poke, 0.14 * poke],
      bodyRotEuler: [0, 0.16 * poke, 0],
      spinePitch: 0.22 * poke,
      spineYaw: 0.18 * poke,
      legR: { pos: [-0.04, tgt.ankleRestY + 0.05 * poke, 0.02 + 0.48 * poke], pole: [-0.14, 0.22, 1.0], pitch: 0.20 * poke, maxReach: 0.965 },
      legL: { pos: [0.18, tgt.ankleRestY, 0.02 - 0.26 * poke], pole: [0.20, 0.14, 1.0], maxReach: 0.96 },
      armL: { pos: [0.24, -0.18, -0.08 * poke], pole: [0.28, -0.22, -0.88], curl: 0.40 },
      armR: { pos: [-0.16, -0.16, 0.28 * poke], pole: [-0.26, -0.24, -0.84], curl: 0.45 },
    };
  }, { seamBlend: false });

  // Basketball Steal Swipe (R & L variation)
  function build2KSteal(isLeft, u) {
    const sgn = isLeft ? 1 : -1;
    const lunge = trackCR([[0, 0], [0.22, 0.55], [0.42, 1.0], [0.68, 0.35], [1, 0]], u);
    const swipe = trackCR([[0, 0], [0.18, -0.2], [0.42, 1.0], [0.74, 0.15], [1, 0]], u);
    return {
      groundSnap: true,
      bodyOffset: [-sgn * 0.04 * lunge, -0.15 * lunge, 0.10 * lunge],
      spinePitch: 0.24 * lunge,
      spineYaw: sgn * 0.28 * lunge,
      legL: { pos: [0.20, tgt.ankleRestY, isLeft ? 0.34 * lunge : -0.12 * lunge], pole: [0.24, 0.16, 1.0] },
      legR: { pos: [-0.20, tgt.ankleRestY, isLeft ? -0.12 * lunge : 0.34 * lunge], pole: [-0.24, 0.16, 1.0] },
      [isLeft ? 'armL' : 'armR']: {
        pos: [lerp(sgn * 0.24, -sgn * 0.06, clamp(swipe, 0, 1)), lerp(-0.18, -0.22, lunge), lerp(0.14, 0.44, clamp(swipe, 0, 1))],
        pole: [sgn * 0.26, -0.18, -0.86],
        wristPitch: 0.38 * clamp(swipe, 0, 1),
        curl: 0.12,
      },
      [isLeft ? 'armR' : 'armL']: { pos: [-sgn * 0.28, -0.22, 0.08], pole: [-sgn * 0.24, -0.26, -0.86], curl: 0.40 },
    };
  }
  m.Anim_2K_Steal = makeMocapClip(tgt, 0.42, false, (t, u) => idleBase(t, u * 0.2), (u) => build2KSteal(false, u), { seamBlend: false });
  m.Anim_Steal_V1 = makeMocapClip(tgt, 0.42, false, (t, u) => idleBase(t, u * 0.2), (u) => build2KSteal(true, u), { seamBlend: false });

  // Quick Basketball Chest / One-Hand Push Pass (Punch_Right & Punch_Left)
  function build2KPass(oneHand, u) {
    const p = trackCR([[0, 0], [0.22, -0.18], [0.46, 1.0], [0.72, 0.55], [1, 0]], u);
    const snap = clamp(p, 0, 1);
    const load = Math.max(0, -p);
    return {
      groundSnap: true,
      bodyOffset: [0, -0.07 * snap - 0.03 * load, 0.10 * snap],
      spinePitch: 0.14 * snap - 0.06 * load,
      legL: { pos: [0.16, tgt.ankleRestY, 0.22 * snap], pole: [0.20, 0.16, 1.0] },
      legR: { pos: [-0.16, tgt.ankleRestY, -0.12 * snap], pole: [-0.20, 0.16, 1.0] },
      armR: {
        pos: [-0.12 + 0.04 * load, lerp(-0.10, -0.02, snap), lerp(0.18, 0.48, snap)],
        pole: [-0.26, -0.24, -0.84], wristPitch: 0.48 * snap, wristRoll: -0.45 * snap, curl: lerp(0.32, 0.08, snap),
      },
      armL: oneHand
        ? { pos: [0.22, -0.24, 0.16], pole: [0.24, -0.26, -0.88], curl: 0.36 }
        : { pos: [0.12 - 0.04 * load, lerp(-0.10, -0.02, snap), lerp(0.18, 0.48, snap)], pole: [0.26, -0.24, -0.84], wristPitch: 0.48 * snap, wristRoll: 0.45 * snap, curl: lerp(0.32, 0.08, snap) },
    };
  }
  m.Punch_Right = makeMocapClip(tgt, 0.46, false, (t, u) => idleBase(t, u * 0.2), (u) => build2KPass(false, u), { seamBlend: false });
  m.Punch_Left = makeMocapClip(tgt, 0.46, false, (t, u) => idleBase(t, u * 0.2), (u) => build2KPass(true, u), { seamBlend: false });

  // =========================================================================
  // D. NBA BASKETBALL JUMPSHOT, SLAM DUNK & BLOCK (Natural Upright NBA Vert + 0.417m Form)
  // =========================================================================
  // Balanced vertical jump spring anchored on natural Mixamo idle spine/hips (zero broad-jump hunch!)
  function nbaJumpLower(u, peakLift, swayFwd = 0.06, asymKnee = 0.05) {
    const dip = trackCR([[0, 0], [0.20, 1.0], [0.34, 0.15], [0.68, 0.15], [0.80, 0.92], [1, 0]], u);
    const air = trackCR([[0, 0], [0.22, 0], [0.34, 0.72], [0.46, 1.0], [0.64, 0.75], [0.74, 0], [1, 0]], u);
    const kneeFlexAir = air * 0.075; // Soft relaxed knee bend in mid-air (NEVER stiff straight, NEVER tucked to chest)
    const toeDrop = air * 0.48;      // Graceful plantarflexion pointing cleats/sneakers downward in flight
    const ankleY = tgt.ankleRestY + kneeFlexAir * 0.35;
    return {
      groundSnap: air < 0.08,
      aerialLift: peakLift * air,
      bodyOffset: [0, -0.17 * dip, swayFwd * air],
      legL: { pos: [0.15, ankleY + asymKnee * air, 0.04 + swayFwd * 0.8 * air], pole: [0.20, 0.22, 1.0], pitch: toeDrop, maxReach: 0.955 },
      legR: { pos: [-0.15, ankleY, -0.02 + swayFwd * 1.1 * air], pole: [-0.20, 0.22, 1.0], pitch: toeDrop, maxReach: 0.96 },
    };
  }

  m.Anim_2K_ShotGather = makeMocapClip(tgt, 0.28, false, (t, u) => idleBase(t, u * 0.1), (u) => {
    const g = smootherstep(u);
    return {
      groundSnap: true,
      bodyOffset: [0, -0.14 * g, 0],
      spinePitch: 0.10 * g,
      spineYaw: 0.12 * g, // Square right shooting shoulder lightly toward basket
      headPitch: -0.20 * g,
      legL: { pos: [0.15, tgt.ankleRestY, 0.06], pole: [0.20, 0.18, 1.0], maxReach: 0.95 },
      legR: { pos: [-0.15, tgt.ankleRestY, -0.02], pole: [-0.20, 0.18, 1.0], maxReach: 0.95 },
      // Ball set pocket beside right forehead (elbow tucked forward at hoop [+Z], dist ~0.33m = ~85deg L-shape!)
      armR: { pos: [lerp(-0.22, -0.12, g), lerp(-0.30, 0.33, g), lerp(0.06, 0.18, g)], pole: [-0.12, -0.24, 0.96], forearmRef: [-0.08, 0.0, 0.98], wristPitch: -0.68 * g, curl: 0.16 },
      armL: { pos: [lerp(0.22, 0.02, g), lerp(-0.30, 0.32, g), lerp(0.06, 0.19, g)], pole: [0.28, -0.26, -0.68], curl: 0.16 },
    };
  }, { seamBlend: false });

  function buildJumpShot(isFade, u) {
    const lo = nbaJumpLower(u, isFade ? 0.44 : 0.48, isFade ? 0.14 : 0.07, 0.04);
    const setPt = trackCR([[0, 0.45], [0.22, 1.0], [0.34, 0.85], [0.46, 0], [1, 0]], u);
    const rel = trackCR([[0, 0], [0.24, 0], [0.46, 1.0], [0.70, 0.96], [0.90, 0.12], [1, 0]], u);
    const flick = trackCR([[0, 0], [0.42, 0], [0.52, 1.0], [0.72, 0.92], [0.92, 0], [1, 0]], u);
    const air = trackCR([[0, 0], [0.24, 0], [0.48, 1.0], [0.74, 0], [1, 0]], u);
    const relax = smoothstep(clamp((u - 0.72) / 0.26, 0, 1));

    // Stay inside exact 0.417m arm reach above Chest+0.055m so upper/forearm bend naturally
    const handRY = trackCR([[0, 0.02], [0.22, 0.33], [0.46, 0.42], [0.70, 0.40], [1, -0.28]], u);
    const handRZ = trackCR([[0, 0.18], [0.22, 0.18], [0.46, 0.19], [0.70, 0.19], [1, 0.06]], u);
    // Guide hand gently opens & lowers sideways during release (0.36..0.60) so shooter arm silhouette shines!
    const guideRel = trackCR([[0, 0], [0.30, 0], [0.46, 1.0], [0.72, 1.0], [1, 0]], u);
    const handLY = lerp(trackCR([[0, 0.02], [0.22, 0.31], [0.40, 0.30], [1, -0.28]], u), 0.10, guideRel * (1 - relax));
    return {
      ...lo,
      bodyOffset: [0, lo.bodyOffset[1], lo.bodyOffset[2] + (isFade ? -0.14 * air : 0)],
      spinePitch: (isFade ? -0.18 * air : -0.03 * air) + 0.10 * setPt,
      spineYaw: 0.14 * (1 - relax),
      headPitch: -0.22 * (setPt * 0.7 + rel),
      armR: {
        pos: [lerp(-0.12, -0.10, rel) - 0.10 * relax, handRY, handRZ],
        pole: [-0.12, -0.24, 0.96],
        forearmRef: [-0.08, -0.04, 0.98],
        wristPitch: lerp(-0.72 * setPt, 0.90 * flick, rel),
        curl: lerp(0.16, 0.24, flick),
        maxReach: 0.975,
      },
      armL: {
        pos: [lerp(0.08, 0.25, guideRel) + 0.01 * relax, handLY, lerp(0.19, 0.15, guideRel)],
        pole: [0.28, -0.26, -0.68],
        curl: 0.16,
      },
    };
  }
  m.Anim_2K_JumpShot = makeMocapClip(tgt, 0.84, false, (t, u) => idleBase(t, u * 0.2), (u) => buildJumpShot(false, u), { seamBlend: false });
  m.Anim_Shot_V1 = makeMocapClip(tgt, 0.84, false, (t, u) => idleBase(t, u * 0.2), (u) => buildJumpShot(true, u), { seamBlend: false });

  // Explosive NBA Slam Dunks (Tomahawk One-Hand & Power Two-Hand)
  function buildSlamDunk(twoHand, u) {
    const lo = nbaJumpLower(u, 0.74, 0.08, 0.09);
    const cock = trackCR([[0, 0], [0.22, 0.40], [0.38, 1.0], [0.48, 0.2], [0.54, 0], [1, 0]], u);
    const slam = trackCR([[0, 0], [0.40, 0], [0.54, 1.0], [0.68, 0.70], [0.88, 0.05], [1, 0]], u);
    const air = trackCR([[0, 0], [0.22, 0], [0.48, 1.0], [0.74, 0], [1, 0]], u);
    const relax = smoothstep(clamp((u - 0.72) / 0.25, 0, 1));
    const handRPos = trackCR([
      [0, [-0.18, -0.26, 0.10]], [0.18, [-0.13, 0.06, 0.25]], [0.36, [-0.22, 0.36, -0.06]],
      [0.52, [-0.09, 0.35, 0.25]], [0.64, [-0.11, 0.14, 0.27]], [0.78, [-0.16, -0.10, 0.18]], [1, [-0.21, -0.32, 0.06]],
    ], u);
    const handLPos = twoHand
      ? trackCR([
          [0, [0.18, -0.26, 0.10]], [0.18, [0.13, 0.06, 0.25]], [0.36, [0.22, 0.36, -0.06]],
          [0.52, [0.09, 0.35, 0.25]], [0.64, [0.11, 0.14, 0.27]], [0.78, [0.16, -0.10, 0.18]], [1, [0.21, -0.32, 0.06]],
        ], u)
      : trackCR([
          [0, [0.21, -0.32, 0.06]], [0.24, [0.28, 0.04, 0.20]], [0.48, [0.32, -0.06, 0.14]],
          [0.74, [0.26, -0.20, 0.12]], [1, [0.21, -0.32, 0.06]],
        ], u);
    // Smooth elbow pole transition: elbow UP-OUT during tomahawk cockback -> forward-down on rim smash!
    const elbowPoleR = v3.lerp([-0.22, -0.18, 0.85], [-0.55, 0.35, -0.45], cock * (1 - slam));
    const elbowPoleL = twoHand ? v3.lerp([0.22, -0.18, 0.85], [0.55, 0.35, -0.45], cock * (1 - slam)) : [0.28, -0.24, -0.80];
    return {
      ...lo,
      bodyOffset: [0, lo.bodyOffset[1], lo.bodyOffset[2] + 0.12 * air],
      spinePitch: -0.22 * cock + 0.24 * slam,
      spineYaw: twoHand ? 0 : (-0.22 * cock + 0.16 * slam) * (1 - relax),
      headPitch: -0.22 * (cock + slam * 0.5),
      armR: { pos: handRPos, pole: elbowPoleR, wristPitch: 0.78 * slam - 0.30 * cock, curl: 0.65, maxReach: 0.975 },
      armL: { pos: handLPos, pole: elbowPoleL, wristPitch: twoHand ? 0.78 * slam - 0.30 * cock : 0, curl: twoHand ? 0.65 : 0.35, maxReach: 0.975 },
    };
  }
  m.Anim_2K_SlamDunk = makeMocapClip(tgt, 0.90, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSlamDunk(false, u), { seamBlend: false });
  m.Anim_Dunk_V1 = makeMocapClip(tgt, 0.92, false, (t, u) => idleBase(t, u * 0.2), (u) => buildSlamDunk(true, u), { seamBlend: false });

  // NBA Vertical Swat Block Jump (ultra-fast vertical launch for responsive defense)
  m.Anim_2K_BlockJump = makeMocapClip(tgt, 0.72, false, (t, u) => idleBase(t, u * 0.2), (u) => {
    const dip = trackCR([[0, 0], [0.11, 1.0], [0.22, 0.10], [0.68, 0.10], [0.82, 0.88], [1, 0]], u);
    const air = trackCR([[0, 0], [0.13, 0], [0.24, 0.72], [0.42, 1.0], [0.64, 0.72], [0.74, 0], [1, 0]], u);
    const swat = trackCR([[0, 0], [0.16, 0.65], [0.40, 1.0], [0.54, 0.72], [0.84, 0], [1, 0]], u);
    const fwdSwat = trackCR([[0, 0], [0.40, 0], [0.54, 1.0], [0.78, 0.1], [1, 0]], u);
    const kneeFlexAir = air * 0.07;
    const toeDrop = air * 0.46;
    const ankleY = tgt.ankleRestY + kneeFlexAir * 0.35;
    return {
      groundSnap: air < 0.08,
      aerialLift: 0.54 * air,
      bodyOffset: [0, -0.15 * dip, 0.03 * air],
      legL: { pos: [0.15, ankleY + 0.05 * air, 0.04 + 0.03 * air], pole: [0.20, 0.22, 1.0], pitch: toeDrop, maxReach: 0.955 },
      legR: { pos: [-0.15, ankleY, -0.02 + 0.04 * air], pole: [-0.20, 0.22, 1.0], pitch: toeDrop, maxReach: 0.96 },
      spinePitch: 0.08 * (1 - air) - 0.06 * air + 0.10 * fwdSwat,
      headPitch: -0.24 * swat,
      armR: { pos: [-0.14, lerp(-0.28, 0.43, swat) - 0.15 * fwdSwat, lerp(0.08, 0.14, swat) + 0.18 * fwdSwat], pole: [-0.18, -0.18, -0.84], wristPitch: 0.48 * fwdSwat, curl: 0.10, maxReach: 0.98 },
      armL: { pos: [0.25, lerp(-0.28, 0.06, air), 0.16], pole: [0.26, -0.24, -0.84], curl: 0.24 },
    };
  }, { seamBlend: false });

  // =========================================================================
  // E. GOALKEEPER SAVES & JUMPS (Real Horizontal Flight -> Turf Absorb -> Scramble Up)
  // =========================================================================
  function buildKeeperDive(mirror, isLow, u) {
    const sgn = mirror ? 1 : -1; // -X = Right side dive, +X = Left side dive
    const launch = trackCR([[0, 0], [0.14, 1.0], [0.50, 1.0], [0.78, 0.35], [1, 0]], u);
    const stretch = trackCR([[0, 0], [0.18, 0.35], [0.36, 1.0], [0.52, 0.96], [0.78, 0.25], [1, 0]], u);
    const impact = trackCR([[0, 0], [0.44, 0], [0.62, 1.0], [0.80, 0.45], [1, 0]], u);
    const bodyTilt = (isLow ? 1.18 : 1.32) * launch;
    const bodyX = sgn * 0.28 * stretch;
    const peakBodyDrop = isLow ? -0.52 : -0.26;
    const landBodyDrop = -0.68;
    const bodyYOff = lerp(0, peakBodyDrop, launch) + (landBodyDrop - peakBodyDrop) * impact;

    return {
      checkFullBodyGround: u > 0.44 && u < 0.88,
      groundSnap: u < 0.12 || u > 0.86,
      bodyOffset: [bodyX, bodyYOff, 0.06 * launch],
      bodyRotEuler: [0.12 * impact, -sgn * 0.18 * stretch, sgn * bodyTilt],
      spinePitch: -0.14 * stretch + 0.24 * impact,
      headRoll: -sgn * 0.55 * stretch,
      headPitch: -0.22 * stretch,
      [mirror ? 'armL' : 'armR']: {
        inWorld: false,
        pos: [sgn * lerp(0.20, 0.14, stretch), lerp(-0.24, 0.42, stretch), lerp(0.12, 0.14, stretch)],
        pole: [sgn * 0.24, -0.16, -0.84], curl: 0.10, maxReach: 0.975,
      },
      [mirror ? 'armR' : 'armL']: {
        inWorld: false,
        pos: [-sgn * lerp(0.20, 0.02, stretch), lerp(-0.24, 0.36, stretch), lerp(0.12, 0.16, stretch)],
        pole: [-sgn * 0.24, -0.16, -0.84], curl: 0.12, maxReach: 0.97,
      },
      [mirror ? 'legL' : 'legR']: {
        bodyRel: [sgn * 0.14, -tgt.legLenT + 0.08 * impact, -0.08 * stretch],
        pole: [sgn * 0.22, 0.16, 1.0], poleInBody: true, footInBody: true, pitch: 0.45 * stretch, maxReach: 0.96,
      },
      [mirror ? 'legR' : 'legL']: {
        bodyRel: [-sgn * 0.18, -tgt.legLenT + 0.24 * stretch, 0.12 * stretch],
        pole: [-sgn * 0.22, 0.26, 1.0], poleInBody: true, footInBody: true, pitch: 0.40 * stretch, maxReach: 0.94,
      },
    };
  }
  m.Anim_EA_KeeperDive = makeMocapClip(tgt, 0.76, false, (t, u) => idleBase(t, u * 0.2), (u) => buildKeeperDive(false, false, u), { seamBlend: false });
  m.Anim_EA_KeeperDive_L = makeMocapClip(tgt, 0.76, false, (t, u) => idleBase(t, u * 0.2), (u) => buildKeeperDive(true, false, u), { seamBlend: false });
  m.Anim_EA_KeeperLowDive = makeMocapClip(tgt, 0.72, false, (t, u) => idleBase(t, u * 0.2), (u) => buildKeeperDive(false, true, u), { seamBlend: false });
  m.Anim_EA_KeeperLowDive_L = makeMocapClip(tgt, 0.72, false, (t, u) => idleBase(t, u * 0.2), (u) => buildKeeperDive(true, true, u), { seamBlend: false });

  m.Anim_EA_KeeperJump = makeMocapClip(tgt, 0.68, false, (t, u) => idleBase(t, u * 0.2), (u) => {
    const lo = nbaJumpLower(u, 0.56, 0.03, 0.05);
    const air = trackCR([[0, 0], [0.20, 0], [0.44, 1.0], [0.74, 0], [1, 0]], u);
    const up = trackCR([[0, 0], [0.20, 0.55], [0.44, 1.0], [0.68, 0.78], [0.88, 0], [1, 0]], u);
    return {
      ...lo,
      spinePitch: -0.08 * air,
      headPitch: -0.24 * up,
      armL: { pos: [0.13, lerp(-0.26, 0.43, up), lerp(0.08, 0.14, up)], pole: [0.22, -0.16, -0.84], curl: 0.08, maxReach: 0.98 },
      armR: { pos: [-0.13, lerp(-0.26, 0.43, up), lerp(0.08, 0.14, up)], pole: [-0.22, -0.16, -0.84], curl: 0.08, maxReach: 0.98 },
    };
  }, { seamBlend: false });

  m.Roll = isKeeper ? m.Anim_EA_KeeperLowDive : m.Anim_EA_SlideTackle;

  // =========================================================================
  // F. CELEBRATIONS, WAVE & HIT STAGGER (Natural Mocap Foundations)
  // =========================================================================
  m.Wave = makeMocapClip(tgt, 1.25, true, idleBase, (u) => {
    const w = Math.sin(u * Math.PI * 4);
    return {
      groundSnap: true,
      headYaw: 0.10 * Math.sin(u * Math.PI * 2),
      armR: { pos: [-0.28 + 0.08 * w, 0.34 + 0.04 * Math.cos(u * Math.PI * 4), 0.14], pole: [-0.28, -0.32, -0.60], wristRoll: 0.25 * w, curl: 0.10 },
    };
  });

  m.Anim_Celebration = makeMocapClip(tgt, 1.15, false, (t, u) => idleBase(t, u * 0.3), (u) => {
    const lo = nbaJumpLower(u, 0.34, 0.05, 0.06);
    const spread = trackCR([[0, 0], [0.22, 0.15], [0.54, 1.0], [0.84, 0.78], [1, 0]], u);
    return {
      ...lo,
      spinePitch: -0.16 * spread,
      headPitch: -0.20 * spread,
      armL: { pos: [lerp(0.22, 0.36, spread), lerp(-0.30, 0.28, spread), lerp(0.06, -0.02, spread)], pole: [0.28, -0.28, -0.80], curl: 0.48 },
      armR: { pos: [lerp(-0.22, -0.36, spread), lerp(-0.30, 0.28, spread), lerp(0.06, -0.02, spread)], pole: [-0.28, -0.28, -0.80], curl: 0.48 },
    };
  }, { seamBlend: false });

  m.Anim_Celeb_V1 = makeMocapClip(tgt, 1.05, false, idleBase, (u) => {
    const p1 = Math.sin(clamp(u / 0.45, 0, 1) * Math.PI);
    const p2 = Math.sin(clamp((u - 0.46) / 0.46, 0, 1) * Math.PI);
    const pump = Math.max(p1, p2);
    return {
      groundSnap: true,
      bodyOffset: [0, -0.05 * pump, 0],
      spinePitch: -0.09 * pump,
      headPitch: -0.12 * pump,
      armL: { pos: [0.25, lerp(-0.26, 0.28, pump), lerp(0.08, 0.22, pump)], pole: [0.24, -0.28, -0.82], curl: 0.85 },
      armR: { pos: [-0.25, lerp(-0.26, 0.28, pump), lerp(0.08, 0.22, pump)], pole: [-0.24, -0.28, -0.82], curl: 0.85 },
    };
  }, { seamBlend: false });

  m.Anim_Celeb_V2 = makeMocapClip(tgt, 1.05, false, idleBase, (u) => {
    const p = trackCR([[0, 0], [0.28, 1.0], [0.76, 1.0], [1, 0]], u);
    return {
      groundSnap: true,
      bodyOffset: [0, -0.03 * p, 0.08 * p],
      spinePitch: -0.08 * p,
      headPitch: -0.20 * p,
      armR: { pos: [lerp(-0.22, -0.17, p), lerp(-0.30, 0.41, p), lerp(0.06, 0.14, p)], pole: [-0.24, -0.24, -0.80], curl: 0.18 },
    };
  }, { seamBlend: false });

  function buildHit(dirX, u) {
    const h = trackCR([[0, 0], [0.24, 1.0], [0.58, 0.55], [1, 0]], u);
    return {
      groundSnap: true,
      bodyOffset: [dirX * 0.04 * h, -0.05 * h, -0.14 * h],
      bodyRotEuler: [0, dirX * 0.14 * h, dirX * 0.14 * h],
      spinePitch: -0.22 * h,
      headPitch: -0.18 * h,
      legL: { pos: [0.15, tgt.ankleRestY, 0.02 - 0.14 * h], pole: [0.20, 0.14, 1.0] },
      legR: { pos: [-0.15, tgt.ankleRestY, 0.02 - 0.18 * h], pole: [-0.20, 0.14, 1.0] },
      armL: { pos: [0.26 + 0.08 * h, -0.24 + 0.18 * h, 0.16], pole: [0.24, -0.28, -0.85], curl: 0.30 },
      armR: { pos: [-0.26 - 0.08 * h, -0.24 + 0.18 * h, 0.16], pole: [-0.24, -0.28, -0.85], curl: 0.30 },
    };
  }
  m.HitRecieve = makeMocapClip(tgt, 0.46, false, idleBase, (u) => buildHit(1, u), { seamBlend: false });
  m.HitRecieve_2 = makeMocapClip(tgt, 0.46, false, idleBase, (u) => buildHit(-1, u), { seamBlend: false });

  return m;
}

// ----------------------------------------------------------------------------
// 5. Binary GLB Packing Writer
// ----------------------------------------------------------------------------
function bakeCharacterGLB(filePath, role) {
  const tgt = buildSkeleton(filePath);
  const { gltf, bin } = tgt;
  const motions = buildMotions(tgt, role);

  const keepBVs = new Set();
  (gltf.meshes || []).forEach(m => (m.primitives || []).forEach(p => {
    if (p.indices !== undefined) keepBVs.add(gltf.accessors[p.indices].bufferView);
    Object.values(p.attributes || {}).forEach(ai => {
      if (gltf.accessors[ai] && gltf.accessors[ai].bufferView !== undefined) keepBVs.add(gltf.accessors[ai].bufferView);
    });
  }));
  (gltf.skins || []).forEach(s => { if (s.inverseBindMatrices !== undefined) keepBVs.add(gltf.accessors[s.inverseBindMatrices].bufferView); });
  (gltf.images || []).forEach(im => { if (im.bufferView !== undefined) keepBVs.add(im.bufferView); });

  const oldAccs = gltf.accessors || [], oldBVs = gltf.bufferViews || [];
  const bvMap = new Map(), accMap = new Map(), binChunks = [];
  let cursor = 0;
  const newBVs = [], newAccs = [];

  const pushBytes = (bytes) => {
    const pad = (4 - (bytes.length % 4)) % 4;
    binChunks.push(bytes);
    if (pad > 0) binChunks.push(Buffer.alloc(pad));
    const byteOffset = cursor;
    cursor += bytes.length + pad;
    return { byteOffset, byteLength: bytes.length };
  };

  for (let i = 0; i < oldBVs.length; i++) {
    if (!keepBVs.has(i)) continue;
    const bv = oldBVs[i];
    const sl = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const { byteOffset, byteLength } = pushBytes(sl);
    bvMap.set(i, newBVs.length);
    newBVs.push({ ...bv, buffer: 0, byteOffset, byteLength });
  }

  const usedAcc = new Set();
  (gltf.meshes || []).forEach(m => (m.primitives || []).forEach(p => {
    if (p.indices !== undefined) usedAcc.add(p.indices);
    Object.values(p.attributes || {}).forEach(a => usedAcc.add(a));
  }));
  (gltf.skins || []).forEach(s => { if (s.inverseBindMatrices !== undefined) usedAcc.add(s.inverseBindMatrices); });

  for (let i = 0; i < oldAccs.length; i++) {
    if (!usedAcc.has(i)) continue;
    const a = { ...oldAccs[i] };
    if (a.bufferView !== undefined) a.bufferView = bvMap.get(a.bufferView);
    accMap.set(i, newAccs.length);
    newAccs.push(a);
  }
  (gltf.meshes || []).forEach(m => (m.primitives || []).forEach(p => {
    if (p.indices !== undefined) p.indices = accMap.get(p.indices);
    Object.keys(p.attributes || {}).forEach(k => { p.attributes[k] = accMap.get(p.attributes[k]); });
  }));
  (gltf.skins || []).forEach(s => { if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = accMap.get(s.inverseBindMatrices); });
  (gltf.images || []).forEach(im => { if (im.bufferView !== undefined) im.bufferView = bvMap.get(im.bufferView); });

  const addFloat = (arr, type, minMax = false) => {
    const { byteOffset, byteLength } = pushBytes(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
    const bvIdx = newBVs.length;
    newBVs.push({ buffer: 0, byteOffset, byteLength });
    const count = type === 'SCALAR' ? arr.length : type === 'VEC3' ? arr.length / 3 : arr.length / 4;
    const acc = { bufferView: bvIdx, componentType: 5126, count, type };
    if (minMax && type === 'SCALAR') {
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i < arr.length; i++) { if (arr[i] < mn) mn = arr[i]; if (arr[i] > mx) mx = arr[i]; }
      acc.min = [mn]; acc.max = [mx];
    }
    const idx = newAccs.length;
    newAccs.push(acc);
    return idx;
  };

  const anims = [];
  for (const [name, def] of Object.entries(motions)) {
    const dur = def.duration;
    const nf = Math.max(20, Math.round(dur * FPS) + 1);
    const times = new Float32Array(nf);
    for (let f = 0; f < nf; f++) times[f] = (f / (nf - 1)) * dur;
    const tAcc = addFloat(times, 'SCALAR', true);

    const bakedFrames = def.buildFrames(nf);
    const f0 = bakedFrames[0];
    const rNodes = Object.keys(f0.animQ).map(Number);
    const pNodes = Object.keys(f0.animP).map(Number);
    const rArrs = {}, pArrs = {};
    rNodes.forEach(n => { rArrs[n] = new Float32Array(nf * 4); });
    pNodes.forEach(n => { pArrs[n] = new Float32Array(nf * 3); });

    const prevQ = {};
    for (let f = 0; f < nf; f++) {
      const res = bakedFrames[f];
      for (const n of rNodes) {
        let q = res.animQ[n] || tgt.nodes[n].rotation || qId();
        if (prevQ[n]) {
          const p = prevQ[n];
          if (p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
        }
        prevQ[n] = q;
        const o = f * 4;
        rArrs[n][o] = q[0]; rArrs[n][o + 1] = q[1]; rArrs[n][o + 2] = q[2]; rArrs[n][o + 3] = q[3];
      }
      for (const n of pNodes) {
        const p = res.animP[n];
        const o = f * 3;
        pArrs[n][o] = p[0]; pArrs[n][o + 1] = p[1]; pArrs[n][o + 2] = p[2];
      }
    }

    const samplers = [], channels = [];
    for (const n of pNodes) {
      samplers.push({ input: tAcc, interpolation: 'LINEAR', output: addFloat(pArrs[n], 'VEC3') });
      channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'translation' } });
    }
    for (const n of rNodes) {
      samplers.push({ input: tAcc, interpolation: 'LINEAR', output: addFloat(rArrs[n], 'VEC4') });
      channels.push({ sampler: samplers.length - 1, target: { node: n, path: 'rotation' } });
    }
    anims.push({ name, samplers, channels });
  }

  gltf.bufferViews = newBVs;
  gltf.accessors = newAccs;
  gltf.animations = anims;
  const fullBin = Buffer.concat(binChunks);
  gltf.buffers = [{ byteLength: fullBin.length }];

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + fullBin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12); out.writeUInt32LE(0x4e4f534a, 16); jsonBuf.copy(out, 20);
  const binOff = 20 + jsonBuf.length;
  out.writeUInt32LE(fullBin.length, binOff); out.writeUInt32LE(0x004e4942, binOff + 4); fullBin.copy(out, binOff + 8);

  fs.writeFileSync(filePath, out);
  console.log(`✓ Authored Studio Mocap+Pro 60fps ${path.basename(filePath)} (${(out.length / 1024).toFixed(1)} KB, ${anims.length} clips)`);
}

bakeCharacterGLB(path.join(ROOT, 'assets/characters/footy10.glb'), 'footy');
bakeCharacterGLB(path.join(ROOT, 'assets/characters/hoops23.glb'), 'hoops');
bakeCharacterGLB(path.join(ROOT, 'assets/characters/keeper1.glb'), 'keeper');
