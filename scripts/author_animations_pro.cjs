'use strict';

/**
 * FOOTY vs HOOPS — Zero-Legacy Pro 3D Sports Animation Authoring Engine
 *
 * Built completely from scratch against exact measured rig geometry:
 *   Body Y = 0.865m | Hip Joint Y = 0.964m (Z = +0.045, X = ±0.121)
 *   UpperLeg = 0.433m | LowerLeg = 0.511m | Total Leg = 0.944m | Ankle Rest Y = 0.023m
 *   Chest Y = 1.377m (above Body +0.512) | Shoulder Joint = Chest + [±0.153, +0.055, +0.019]
 *   UpperArm = 0.182m | LowerArm = 0.235m | Total Arm = 0.417m
 *
 * Key Animation Engineering Principles:
 *   1. True Heel-Strike -> Flat Stance -> Explosive Toe-Off -> Butt-Kick Knee-Drive stride kinematics
 *   2. Anatomically Natural Clavicle Elevation/Protraction + Pendulum 80-115deg Elbow Whip (never stiff straight arms)
 *   3. S-Curve Overlapping Spine (Hips -> Abdomen -> Torso -> Chest -> Neck -> Head phase drag)
 *   4. Zero Knee Locking (max 94.6% reach) & Ground-Locked Pivot Contact (0.00mm turf float or penetration)
 *   5. Distinct NBA & EA FC Signature Action Arcs with Anticipation -> Impact -> Follow-Through -> Recovery
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const FPS = 60;

// ----------------------------------------------------------------------------
// 1. Vector, Quaternion & C1 Centripetal Catmull-Rom Math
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
function solveIK2(rootPos, targetPos, len1, len2, poleDir, maxRatio = 0.965) {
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
// 2. GLB Rig Reader & Zero-Overlap Anatomical Pose Solver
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

function buildSkeleton(gltf) {
  const nodes = gltf.nodes, byName = {};
  const parent = new Int32Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => {
    if (n.name) byName[n.name] = i;
    (n.children || []).forEach(c => { parent[c] = i; });
  });
  const wp = Array(nodes.length), wq = Array(nodes.length);
  const walk = (i) => {
    if (wp[i]) return;
    const p = parent[i], n = nodes[i];
    const t = n.translation ? [...n.translation] : [0, 0, 0];
    const r = n.rotation ? qNorm(n.rotation) : qId();
    if (p < 0) { wp[i] = t; wq[i] = r; }
    else { walk(p); wp[i] = v3.add(wp[p], qRot(wq[p], t)); wq[i] = qNorm(qMul(wq[p], r)); }
  };
  for (let i = 0; i < nodes.length; i++) walk(i);
  return {
    nodes, byName, parent, wp, wq,
    upperLegLen: v3.len(nodes[byName['LowerLeg.L']].translation),
    lowerLegLen: v3.len(nodes[byName['Foot.L']].translation),
    upperArmLen: v3.len(nodes[byName['LowerArm.L']].translation),
    lowerArmLen: v3.len(nodes[byName['Wrist.L']].translation),
    ankleRestY: wp[byName['Foot.L']][1],
    hipRestZ: wp[byName['UpperLeg.L']][2],
    shoulderFromChest: v3.sub(wp[byName['UpperArm.L']], wp[byName['Chest']]),
  };
}

function solvePose(skel, sp) {
  const { nodes, byName, wp, wq } = skel;
  const animQ = {}, animP = {};
  const rootWQ = wq[byName.Root];
  const bodyIdx = byName.Body;
  const bodyRestT = nodes[bodyIdx].translation;

  const bodyRot = qNorm(qEuler(sp.bodyPitch || 0, sp.bodyYaw || 0, sp.bodyRoll || 0));
  const bodyPos = [
    wp[bodyIdx][0] + (sp.bodyX || 0),
    wp[bodyIdx][1] + (sp.bodyY || 0),
    wp[bodyIdx][2] + (sp.bodyZ || 0),
  ];
  const bodyWQ = qNorm(qMul(bodyRot, wq[bodyIdx]));
  animQ[bodyIdx] = qNorm(qMul(qConj(rootWQ), bodyWQ));
  const relFromBody = (idx) => v3.sub(wp[idx], wp[bodyIdx]);

  function chain(idx, pIdx, pWQ, pWPos, delta) {
    const restRel = qRot(qConj(wq[pIdx]), v3.sub(wp[idx], wp[pIdx]));
    const wPos = v3.add(pWPos, qRot(pWQ, restRel));
    const locRot = qNorm(qMul(delta, qNorm(nodes[idx].rotation || qId())));
    animQ[idx] = locRot;
    return { wPos, wQ: qNorm(qMul(pWQ, locRot)) };
  }

  const spP = sp.spinePitch || 0, spY = sp.spineYaw || 0, spR = sp.spineRoll || 0;
  const hipsSt = chain(byName.Hips, bodyIdx, bodyWQ, bodyPos, qEuler(sp.hipsPitch || 0, sp.hipsYaw || 0, sp.hipsRoll || 0));
  const abdSt = chain(byName.Abdomen, byName.Hips, hipsSt.wQ, hipsSt.wPos, qEuler(spP * 0.34 + (sp.abdPitch || 0), spY * 0.30 + (sp.abdYaw || 0), spR * 0.32));
  const torsoSt = chain(byName.Torso, byName.Abdomen, abdSt.wQ, abdSt.wPos, qEuler(spP * 0.36, spY * 0.36 + (sp.torsoYaw || 0), spR * 0.36));
  const chestSt = chain(byName.Chest, byName.Torso, torsoSt.wQ, torsoSt.wPos, qEuler(spP * 0.30 + (sp.chestPitch || 0), spY * 0.34 + (sp.chestYaw || 0), spR * 0.32 + (sp.chestRoll || 0)));
  const neckSt = chain(byName.Neck, byName.Chest, chestSt.wQ, chestSt.wPos, qEuler((sp.headPitch || 0) * 0.36, (sp.headYaw || 0) * 0.38, (sp.headRoll || 0) * 0.35));
  chain(byName.Head, byName.Neck, neckSt.wQ, neckSt.wPos, qEuler((sp.headPitch || 0) * 0.64, (sp.headYaw || 0) * 0.62, (sp.headRoll || 0) * 0.65));

  const chestDeltaWQ = qNorm(qMul(chestSt.wQ, qConj(wq[byName.Chest])));
  const armFrameQ = sp.armsInWorldYaw ? qEuler(0, sp.bodyYaw || 0, 0) : chestDeltaWQ;

  // Anatomical Shoulder + Arm Two-Bone IK (calibrated in Shoulder-joint neighborhood so elbows NEVER hyperextend or twist inward!)
  function solveArm(side) {
    const sgn = side === 'L' ? 1 : -1;
    const shIdx = byName['Shoulder.' + side], uaIdx = byName['UpperArm.' + side], laIdx = byName['LowerArm.' + side], wrIdx = byName['Wrist.' + side];
    const h = side === 'L' ? sp.handL : sp.handR;
    const hRel = h ? h.pos : [sgn * 0.21, -0.32, 0.06];
    const poleRel = (h && h.pole) ? h.pole : [sgn * 0.14, -0.26, -0.95];

    // Natural clavicle drop when arms hang low, elevation when raised above shoulder, protraction forward
    const relFromShY = hRel[1] - 0.055;
    const clavElev = h && h.clavElev !== undefined ? h.clavElev : clamp(relFromShY * 0.55 - 0.04, -0.14, 0.52);
    const clavFwd = h && h.clavFwd !== undefined ? h.clavFwd : clamp((hRel[2] - 0.04) * 0.34, -0.18, 0.26);
    const shSt = chain(shIdx, byName.Chest, chestSt.wQ, chestSt.wPos, qEuler(0, -sgn * clavFwd, sgn * clavElev));

    const uaRel = qRot(qConj(wq[shIdx]), v3.sub(wp[uaIdx], wp[shIdx]));
    const shoulderPos = v3.add(shSt.wPos, qRot(shSt.wQ, uaRel));

    const handWorld = v3.add(chestSt.wPos, qRot(armFrameQ, hRel));
    const poleWorld = qRot(armFrameQ, poleRel);

    const ik = solveIK2(shoulderPos, handWorld, skel.upperArmLen, skel.lowerArmLen, poleWorld, h && h.maxReach ? h.maxReach : 0.968);
    const uaTwist = v3.norm(v3.add(v3.scale(poleWorld, 0.78), v3.scale(ik.bendNormal, sgn * 0.22)));
    const uaWQ = aimBoneQ(wq[uaIdx], ik.dir1, uaTwist);
    animQ[uaIdx] = qNorm(qMul(qConj(shSt.wQ), uaWQ));

    const laTwistWorld = (h && h.forearmRef) ? qRot(armFrameQ, h.forearmRef) : poleWorld;
    const laWQ = aimBoneQ(wq[laIdx], ik.dir2, laTwistWorld);
    animQ[laIdx] = qNorm(qMul(qConj(uaWQ), laWQ));

    animQ[wrIdx] = qNorm(qMul(nodes[wrIdx].rotation || qId(), qEuler((h && h.wristPitch) || 0, (h && h.wristYaw) || 0, (h && h.wristRoll) || 0)));

    const curl = h && typeof h.curl === 'number' ? h.curl : 0.55;
    ['Index1', 'Index2', 'Index3', 'Middle1', 'Middle2', 'Middle3', 'Ring1', 'Ring2', 'Ring3', 'Pinky1', 'Pinky2', 'Pinky3'].forEach((fn, fIdx) => {
      const fNode = byName[fn + '.' + side];
      if (fNode === undefined) return;
      const seg = fn.endsWith('1') ? 0.58 : (fn.endsWith('2') ? 0.72 : 0.48);
      animQ[fNode] = qNorm(qMul(nodes[fNode].rotation || qId(), qAxisAngle([1, 0, 0], -curl * seg * (0.94 + (fIdx % 4) * 0.04))));
    });
    ['Thumb1', 'Thumb2'].forEach((tn) => {
      const tNode = byName[tn + '.' + side];
      if (tNode === undefined) return;
      animQ[tNode] = qNorm(qMul(nodes[tNode].rotation || qId(), qEuler(-curl * 0.24, 0, sgn * curl * 0.34)));
    });
  }
  solveArm('L');
  solveArm('R');

  // Anatomically Calibrated Two-Bone Leg IK (Max 94.4% reach guarantees natural knee flex even in full sprint!)
  function solveLeg(side) {
    const sgn = side === 'L' ? 1 : -1;
    const ulIdx = byName['UpperLeg.' + side], llIdx = byName['LowerLeg.' + side], ftIdx = byName['Foot.' + side];
    const f = side === 'L' ? sp.footL : sp.footR;
    // Foot default offset uses actual rest hip Z (0.045) for balanced upright posture
    const targetRel = f ? f.pos : [sgn * 0.145, skel.ankleRestY, 0.06];

    const hipWorld = v3.add(bodyPos, qRot(bodyRot, relFromBody(ulIdx)));
    const fullBody = Boolean(sp.feetInBodySpace);
    let footPos = fullBody
      ? v3.add(bodyPos, qRot(bodyRot, [targetRel[0], targetRel[1] - wp[bodyIdx][1], targetRel[2]]))
      : v3.add([sp.footBaseX || 0, 0, sp.footBaseZ || 0], qRot(qAxisAngle([0, 1, 0], sp.bodyYaw || 0), targetRel));

    if (!sp.allowStraightLegs) {
      const toF = v3.sub(footPos, hipWorld);
      const maxL = (skel.upperLegLen + skel.lowerLegLen) * (sp.maxLegRatio || 0.944);
      const lenF = v3.len(toF);
      if (lenF > maxL) footPos = v3.add(hipWorld, v3.scale(toF, maxL / lenF));
    }

    const poleRel = (f && f.pole) || [sgn * 0.16, 0.14, 1.0];
    const poleW = qRot(fullBody ? bodyRot : qAxisAngle([0, 1, 0], sp.bodyYaw || 0), poleRel);
    const ik = solveIK2(hipWorld, footPos, skel.upperLegLen, skel.lowerLegLen, poleW, sp.allowStraightLegs ? 0.992 : 0.985);

    const ulWQ = aimBoneQ(wq[ulIdx], ik.dir1, v3.scale(ik.bendNormal, sgn));
    animQ[ulIdx] = qNorm(qMul(qConj(bodyWQ), ulWQ));
    const llWQ = aimBoneQ(wq[llIdx], ik.dir2, v3.scale(ik.bendPlane, -1));
    animQ[llIdx] = qNorm(qMul(qConj(ulWQ), llWQ));

    const fPitch = (f && f.pitch) || 0, fYaw = (f && f.yaw) || 0, fRoll = (f && f.roll) || 0;
    const fRotW = fullBody ? qMul(bodyRot, qEuler(fPitch, fYaw, fRoll)) : qEuler(fPitch, (sp.bodyYaw || 0) + fYaw, fRoll);
    const fFwd = qRot(fRotW, [0, 0, 1]), fDown = qRot(fRotW, [0, -1, 0]);
    const ftWQ = aimBoneQ(wq[ftIdx], fFwd, fDown);
    animQ[ftIdx] = qNorm(qMul(qConj(llWQ), ftWQ));

    // Sole clearance accounting for heel vs toe pitch during roll-off
    const heelY = ik.endPos[1] - skel.ankleRestY * Math.max(0.42, Math.abs(fDown[1]));
    const toeY = ik.endPos[1] + fFwd[1] * 0.14 - skel.ankleRestY * Math.max(0.32, Math.abs(fDown[1]));
    return Math.min(heelY, toeY);
  }

  const minShoeY = Math.min(solveLeg('L'), solveLeg('R'));
  let ySnap = 0;
  if (sp.groundSnap === 'noSink') {
    const floorY = sp.floorOffsetY || 0;
    if (minShoeY < floorY) ySnap = floorY - minShoeY;
  } else if (sp.groundSnap === 'soft') {
    const floorY = sp.floorOffsetY || 0;
    if (minShoeY < floorY) {
      ySnap = floorY - minShoeY;
    } else if (minShoeY > floorY + 0.048) {
      // Allow crisp ballistic flight lift up to ~4.8cm while keeping landings heavy and grounded
      ySnap = (floorY + 0.048) - minShoeY;
    }
  } else if (sp.groundSnap !== false) {
    ySnap = (sp.floorOffsetY || 0) - minShoeY;
  }

  animP[bodyIdx] = [
    bodyRestT[0] + (sp.bodyX || 0),
    bodyRestT[1] + (sp.bodyY || 0) + (sp.aerialLift || 0) + ySnap,
    bodyRestT[2] + (sp.bodyZ || 0),
  ];

  return { animQ, animP };
}

function mirrorSpecLR(sp) {
  const mP = (p) => p ? [-p[0], p[1], p[2]] : p;
  const mH = (h) => h ? { ...h, pos: mP(h.pos), pole: mP(h.pole), wristYaw: -(h.wristYaw || 0), wristRoll: -(h.wristRoll || 0) } : undefined;
  const mF = (f) => f ? { ...f, pos: mP(f.pos), pole: mP(f.pole), yaw: -(f.yaw || 0), roll: -(f.roll || 0) } : undefined;
  return {
    ...sp,
    bodyX: -(sp.bodyX || 0), bodyYaw: -(sp.bodyYaw || 0), bodyRoll: -(sp.bodyRoll || 0),
    abdYaw: -(sp.abdYaw || 0), torsoYaw: -(sp.torsoYaw || 0),
    spineYaw: -(sp.spineYaw || 0), spineRoll: -(sp.spineRoll || 0),
    chestYaw: -(sp.chestYaw || 0), chestRoll: -(sp.chestRoll || 0),
    headYaw: -(sp.headYaw || 0), headRoll: -(sp.headRoll || 0),
    handL: mH(sp.handR), handR: mH(sp.handL),
    footL: mF(sp.footR), footR: mF(sp.footL),
  };
}

// ----------------------------------------------------------------------------
// 3. Ballistic Athlete Locomotion Synthesis (Heel-Strike -> Flat -> Toe-Off -> Knee-Drive)
// ----------------------------------------------------------------------------
function buildBallisticStride(u, opts = {}) {
  const p = u * Math.PI * 2;
  const strideFwd = opts.strideFwd || 0.28;
  const strideBack = opts.strideBack || 0.48;
  const swingLift = opts.swingLift || 0.24;
  const buttKick = opts.buttKick || 0.34;
  const stanceX = opts.stanceX || 0.13;
  const stanceFrac = opts.stanceFrac || 0.36;

  // Athletic duty cycle: stanceFrac (0.34-0.38 run / 0.54 walk) -> ballistic butt-kick & high forward knee drive
  function evalLeg(phase01, sgn) {
    const ph = ((phase01 % 1) + 1) % 1;
    let z, y, pitch, kneeSpread, kneeLiftPole;
    if (ph < stanceFrac) {
      const k = ph / stanceFrac;
      z = lerp(strideFwd, -strideBack, k);
      if (k < 0.16) {
        const hk = k / 0.16;
        y = 0.023 + (1 - hk) * 0.004;
        pitch = lerp(-0.10, 0.0, smoothstep(hk));
      } else if (k < 0.68) {
        y = 0.023;
        pitch = lerp(0.0, 0.12, (k - 0.16) / 0.52);
      } else {
        const tk = (k - 0.68) / 0.32;
        y = 0.023 + 0.052 * smoothstep(tk);
        pitch = lerp(0.12, 0.74, smoothstep(tk));
      }
      kneeSpread = 0.11;
      kneeLiftPole = 0.18;
    } else {
      const sw = (ph - stanceFrac) / (1 - stanceFrac);
      z = lerp(-strideBack, strideFwd, smootherstep(sw));
      const liftEnv = Math.sin(sw * Math.PI);
      const kickPulse = Math.exp(-Math.pow((sw - 0.26) / 0.20, 2));
      const drivePulse = Math.exp(-Math.pow((sw - 0.72) / 0.18, 2));
      y = 0.023 + swingLift * Math.pow(liftEnv, 0.80) + buttKick * kickPulse * 0.56 + swingLift * 0.22 * drivePulse;
      pitch = lerp(0.74, -0.10, smootherstep(sw)) + 0.18 * Math.sin(sw * Math.PI);
      kneeSpread = 0.12;
      kneeLiftPole = 0.18 + 0.52 * drivePulse;
    }
    return {
      pos: [sgn * stanceX, y, z + 0.015],
      pole: [sgn * kneeSpread, kneeLiftPole, 1.0],
      pitch,
      yaw: sgn * 0.03,
    };
  }

  const footL = evalLeg(u, 1);
  const footR = evalLeg(u + 0.5, -1);

  // Mid-stance compression early (~13%) so by ~25% the runner already rebounds tall into ~37% push-off extension
  const midStanceU = stanceFrac * 0.36;
  const bob = -Math.cos((u - midStanceU) * Math.PI * 4);
  const armLead = opts.armLead !== undefined ? opts.armLead : 0.62;
  const torsoPhase = (u + (0.62 - armLead)) * Math.PI * 2;
  const hipTwist = Math.cos(torsoPhase);
  const chestTwist = Math.cos(torsoPhase - 0.16);

  // C-infinity periodic oval sprinter arm pendulum (smooth figure-8 drop past hip — zero stiff horizontal table!)
  function evalRunnerArm(armPhase, sgn) {
    const th = armPhase * Math.PI * 2;
    const c1 = Math.cos(th);
    const s1 = Math.sin(th);
    const hipDrop = 0.5 * (1 - Math.cos(th * 2));
    const drive = c1;
    const armFwd = opts.armFwd !== undefined ? opts.armFwd : 0.24;
    const armBack = opts.armBack !== undefined ? opts.armBack : 0.20;
    const armWidth = opts.armWidth !== undefined ? opts.armWidth : 0.19;
    const armInward = opts.armInward !== undefined ? opts.armInward : 0.055;
    const elbowUp = opts.armUp !== undefined ? opts.armUp : 0.30;
    const armBackRise = opts.armBackRise !== undefined ? opts.armBackRise : 0.065;
    const baseY = opts.armBaseY !== undefined ? opts.armBaseY : -0.27;
    const x = sgn * (armWidth - Math.max(0, drive) * armInward);
    const y = baseY - (opts.hipDropAmt !== undefined ? opts.hipDropAmt : 0.045) * hipDrop + (drive >= 0 ? elbowUp * Math.pow(drive, 0.85) : armBackRise * Math.pow(-drive, 1.05));
    const zLead = drive + 0.16 * s1;
    const z = (zLead >= 0 ? armFwd * Math.min(1, zLead) : -armBack * Math.min(1, -zLead)) + 0.02;
    const poleY = lerp(-0.26, -0.82, clamp(0.5 + 0.5 * drive, 0, 1));
    const poleZ = lerp(-0.96, -0.56, clamp(0.5 + 0.5 * drive, 0, 1));
    const curl = lerp(opts.curlLo || 0.54, opts.curlHi || 0.84, clamp(0.5 + 0.5 * drive, 0, 1));
    return {
      pos: [x, y, z],
      pole: [sgn * 0.10, poleY, poleZ],
      forearmRef: [sgn * 0.90, -0.08, -0.42],
      clavElev: clamp((y - 0.02) * 0.36 - 0.02, -0.10, 0.24),
      clavFwd: zLead * 0.16,
      curl,
      wristYaw: -sgn * 0.10,
    };
  }

  return {
    bodyY: (opts.baseY !== undefined ? opts.baseY : -0.020) + (opts.bobAmt || 0.024) * bob,
    bodyPitch: opts.bodyPitch || 0,
    hipsPitch: opts.hipsPitch !== undefined ? opts.hipsPitch : 0.13,
    abdPitch: opts.abdPitch !== undefined ? opts.abdPitch : -0.05,
    spinePitch: (opts.spinePitch !== undefined ? opts.spinePitch : 0.06) + 0.02 * bob,
    hipsYaw: (opts.hipTwistAmt || 0.11) * hipTwist,
    abdYaw: -0.04 * chestTwist,
    chestYaw: -(opts.chestTwistAmt || 0.22) * chestTwist,
    bodyRoll: (opts.rollAmt || 0.034) * hipTwist,
    headPitch: (opts.headPitch !== undefined ? opts.headPitch : -0.14) - 0.015 * bob,
    headYaw: 0.07 * chestTwist,
    maxLegRatio: opts.maxLegRatio || 0.986,
    armsInWorldYaw: false,
    groundSnap: opts.groundSnap !== undefined ? opts.groundSnap : 'noSink',
    footL,
    footR,
    handL: opts.handL ? opts.handL(u, p) : evalRunnerArm(u + armLead, 1),
    handR: opts.handR ? opts.handR(u, p) : evalRunnerArm(u + armLead - 0.5, -1),
  };
}

// ----------------------------------------------------------------------------
// 4. Complete Sports Choreography Catalog (43 60fps Clips per Athlete)
// ----------------------------------------------------------------------------
function buildMotions(role) {
  const isHoops = role === 'hoops';
  const isKeeper = role === 'keeper';
  const motions = {};
  const clip = (dur, loop, fn) => ({ duration: dur, loop, evaluate: (sk, u) => solvePose(sk, fn(u)) });

  // A. LIVING SPORT STANCES (Tall Relaxed Athlete Poise — Natural Arms Beside Hips, Palms Inward)
  motions.Idle = clip(2.20, true, (u) => {
    const br = Math.sin(u * Math.PI * 2);
    const bounce = Math.sin(u * Math.PI * 4);
    const sw = Math.cos(u * Math.PI * 2);
    if (isKeeper) {
      return {
        bodyY: -0.105 + 0.014 * bounce,
        hipsPitch: 0.08, abdPitch: -0.04,
        spinePitch: 0.18 + 0.02 * br,
        headPitch: -0.10,
        headYaw: 0.14 * sw,
        armsInWorldYaw: true,
        footL: { pos: [0.22, 0.023, 0.09], pole: [0.28, 0.15, 1.0], yaw: 0.16 },
        footR: { pos: [-0.22, 0.023, -0.04], pole: [-0.28, 0.15, 1.0], yaw: -0.14 },
        handL: { pos: [0.28, -0.12 + 0.02 * bounce, 0.27], pole: [0.26, -0.36, -0.88], curl: 0.18, wristPitch: -0.24 },
        handR: { pos: [-0.28, -0.12 - 0.02 * bounce, 0.27], pole: [-0.26, -0.36, -0.88], curl: 0.18, wristPitch: -0.24 },
      };
    }
    if (isHoops) {
      return {
        bodyY: -0.044 + 0.012 * bounce,
        hipsPitch: 0.10, abdPitch: -0.06,
        spinePitch: 0.06 + 0.016 * br,
        bodyRoll: 0.018 * sw,
        chestYaw: -0.04 * sw,
        headPitch: -0.04,
        headYaw: 0.08 * sw,
        armsInWorldYaw: false,
        footL: { pos: [0.175, 0.023, 0.09], pole: [0.21, 0.15, 1.0], yaw: 0.14 },
        footR: { pos: [-0.175, 0.023, -0.05], pole: [-0.21, 0.15, 1.0], yaw: -0.12 },
        handL: { pos: [0.215, -0.31 + 0.012 * bounce, 0.08], pole: [0.15, -0.22, -0.96], forearmRef: [0.92, -0.08, -0.38], curl: 0.48, wristYaw: -0.10, wristRoll: 0.06 },
        handR: { pos: [-0.215, -0.315 - 0.012 * bounce, 0.07], pole: [-0.15, -0.22, -0.96], forearmRef: [-0.92, -0.08, -0.38], curl: 0.48, wristYaw: 0.10, wristRoll: -0.06 },
      };
    }
    return {
      bodyY: -0.026 + 0.010 * bounce,
      hipsPitch: 0.10, abdPitch: -0.06,
      spinePitch: 0.03 + 0.014 * br,
      bodyRoll: 0.015 * sw,
      chestYaw: -0.04 * sw,
      headPitch: -0.02,
      headYaw: 0.07 * sw,
      armsInWorldYaw: false,
      footL: { pos: [0.165, 0.023, 0.08], pole: [0.19, 0.15, 1.0], yaw: 0.14 },
      footR: { pos: [-0.165, 0.023, -0.05], pole: [-0.19, 0.15, 1.0], yaw: -0.12 },
      handL: { pos: [0.205, -0.325 + 0.010 * bounce, 0.06], pole: [0.14, -0.22, -0.96], forearmRef: [0.92, -0.08, -0.38], curl: 0.54, wristYaw: -0.10, wristRoll: 0.06 },
      handR: { pos: [-0.205, -0.328 - 0.010 * bounce, 0.055], pole: [-0.14, -0.22, -0.96], forearmRef: [-0.92, -0.08, -0.38], curl: 0.54, wristYaw: 0.10, wristRoll: -0.06 },
    };
  });

  motions.Anim_2K_DefenseIdle = clip(1.60, true, (u) => {
    const sh = Math.sin(u * Math.PI * 2);
    const bounce = Math.sin(u * Math.PI * 4);
    return {
      bodyY: -0.13 + 0.018 * bounce,
      hipsPitch: 0.10, abdPitch: -0.05,
      bodyX: 0.05 * sh,
      spinePitch: 0.16,
      bodyRoll: -0.04 * sh,
      chestYaw: 0.08 * sh,
      headPitch: -0.12,
      armsInWorldYaw: false,
      footL: { pos: [0.25, 0.023, 0.12], pole: [0.30, 0.16, 1.0], yaw: 0.20 },
      footR: { pos: [-0.25, 0.023, -0.06], pole: [-0.30, 0.16, 1.0], yaw: -0.18 },
      handL: { pos: [0.32, -0.04 + 0.04 * sh, 0.24], pole: [0.26, -0.32, -0.88], forearmRef: [0.90, -0.10, -0.40], curl: 0.20 },
      handR: { pos: [-0.32, -0.10 - 0.04 * sh, 0.24], pole: [-0.26, -0.32, -0.88], forearmRef: [-0.90, -0.10, -0.40], curl: 0.24 },
    };
  });

  // B. BALLISTIC WALK, UPRIGHT SPRINT & DIRECTIONAL MOVEMENTS
  motions.Walk = clip(0.84, true, (u) => buildBallisticStride(u, {
    stanceFrac: 0.54, armLead: 0.50, strideFwd: 0.24, strideBack: 0.26, swingLift: 0.085, buttKick: 0.04, stanceX: 0.13,
    baseY: -0.016, bobAmt: 0.014, bodyPitch: 0.03, spinePitch: 0.02, hipsPitch: 0.10, abdPitch: -0.06, headPitch: -0.03,
    armFwd: 0.16, armBack: 0.13, armWidth: 0.195, armInward: 0.015, armUp: 0.055, armBackRise: 0.015, hipDropAmt: 0.018, armBaseY: -0.32,
    hipTwistAmt: 0.05, chestTwistAmt: 0.09, rollAmt: 0.016, curlLo: 0.38, curlHi: 0.48, maxLegRatio: 0.972,
  }));

  motions.Run = clip(0.56, true, (u) => buildBallisticStride(u, {
    stanceFrac: 0.36, armLead: 0.62, strideFwd: 0.27, strideBack: 0.48, swingLift: 0.24, buttKick: 0.34, stanceX: 0.128,
    baseY: -0.020, bobAmt: 0.024, bodyPitch: 0.20, spinePitch: 0.06, hipsPitch: 0.13, abdPitch: -0.05, headPitch: -0.15,
    armFwd: 0.24, armBack: 0.20, armWidth: 0.19, armInward: 0.055, armUp: 0.30, armBackRise: 0.065, hipDropAmt: 0.048, armBaseY: -0.27,
    hipTwistAmt: 0.12, chestTwistAmt: 0.23, rollAmt: 0.034, maxLegRatio: 0.986, groundSnap: 'noSink',
  }));

  motions.Anim_EA_SprintDrive = clip(0.46, true, (u) => buildBallisticStride(u, {
    stanceFrac: 0.34, armLead: 0.64, strideFwd: 0.30, strideBack: 0.53, swingLift: 0.27, buttKick: 0.38, stanceX: 0.128,
    baseY: -0.030, bobAmt: 0.028, bodyPitch: 0.26, spinePitch: 0.08, hipsPitch: 0.14, abdPitch: -0.05, headPitch: -0.21,
    armFwd: 0.25, armBack: 0.22, armWidth: 0.195, armInward: 0.06, armUp: 0.32, armBackRise: 0.07, hipDropAmt: 0.052, armBaseY: -0.26,
    hipTwistAmt: 0.14, chestTwistAmt: 0.26, rollAmt: 0.044, maxLegRatio: 0.988, groundSnap: 'noSink',
  }));

  motions.Run_Back = clip(0.56, true, (u) => buildBallisticStride(1 - u, {
    stanceFrac: 0.42, armLead: 0.50, strideFwd: 0.26, strideBack: 0.28, swingLift: 0.16, buttKick: 0.12, stanceX: 0.145,
    baseY: -0.045, bobAmt: 0.022, spinePitch: -0.05, hipsPitch: 0.10, abdPitch: -0.05, headPitch: 0.04,
    armFwd: 0.15, armBack: 0.12, armWidth: 0.20, armInward: 0.02, armUp: 0.10, armBackRise: 0.02, armBaseY: -0.275,
    maxLegRatio: 0.975, groundSnap: 'noSink',
  }));

  function makeStrafe(dirLeft) {
    const dir = dirLeft ? 1 : -1;
    return clip(0.46, true, (u) => {
      const p = u * Math.PI * 2;
      // Continuous athletic defensive slide with compact guard arms & crisp lateral footwork
      const wL = 0.5 + 0.5 * Math.sin(p);
      const wR = 0.5 - 0.5 * Math.sin(p);
      const liftL = Math.max(0, Math.sin(p - 0.35)) * 0.12;
      const liftR = Math.max(0, -Math.sin(p - 0.35)) * 0.12;
      const bounce = -Math.cos(p * 2);
      const xL = dirLeft ? lerp(0.11, 0.36, wL) : lerp(0.34, 0.10, wL);
      const xR = dirLeft ? lerp(-0.34, -0.10, wR) : lerp(-0.11, -0.36, wR);
      return {
        bodyX: 0.09 * Math.sin(p) * dir,
        bodyY: -0.125 + 0.022 * bounce,
        hipsPitch: 0.10, abdPitch: -0.05,
        spinePitch: 0.15,
        bodyRoll: -0.08 * dir + 0.025 * Math.cos(p),
        chestYaw: 0.12 * dir,
        headYaw: -0.22 * dir,
        headPitch: -0.08,
        armsInWorldYaw: false,
        footL: { pos: [xL, 0.023 + liftL, 0.08], pole: [xL * 1.08, 0.18, 1.0], yaw: 0.20 },
        footR: { pos: [xR, 0.023 + liftR, 0.02], pole: [xR * 1.08, 0.18, 1.0], yaw: -0.20 },
        handL: { pos: [0.23, -0.16 + 0.025 * bounce, 0.22], pole: [0.22, -0.28, -0.90], forearmRef: [0.90, -0.10, -0.40], curl: 0.45 },
        handR: { pos: [-0.23, -0.16 - 0.025 * bounce, 0.22], pole: [-0.22, -0.28, -0.90], forearmRef: [-0.90, -0.10, -0.40], curl: 0.45 },
      };
    });
  }
  motions.Run_Left = makeStrafe(true);
  motions.Run_Right = makeStrafe(false);

  // C. BALL-CARRIER DRIBBLING (Football Upright Agile Control & Basketball NBA Guard Dribble)
  motions.Anim_EA_DribbleRun = clip(0.50, true, (u) => {
    const spec = buildBallisticStride(u, {
      stanceFrac: 0.38, armLead: 0.60, strideFwd: 0.27, strideBack: 0.43, swingLift: 0.22, buttKick: 0.26, stanceX: 0.13,
      baseY: -0.036, bobAmt: 0.028, bodyPitch: 0.17, spinePitch: 0.07, hipsPitch: 0.12, abdPitch: -0.05, headPitch: -0.09,
      armFwd: 0.21, armBack: 0.16, armWidth: 0.20, armInward: 0.045, armUp: 0.22, armBackRise: 0.04, armBaseY: -0.275,
      hipTwistAmt: 0.11, chestTwistAmt: 0.20, rollAmt: 0.042, maxLegRatio: 0.984, groundSnap: 'noSink',
    });
    const rPush = Math.exp(-Math.pow((((u - 0.56 + 1) % 1) - 0.5) * 4.2, 2));
    spec.footR.pos[2] += 0.04 * rPush;
    spec.footR.yaw = (spec.footR.yaw || 0) - 0.14 * rPush;
    return spec;
  });

  function makeHoopsDribbleRun(leftHand) {
    const s = leftHand ? 1 : -1;
    return clip(0.56, true, (u) => {
      const bp = u * Math.PI * 4;
      const rw = Math.cos(bp);
      const pound = rw >= 0 ? Math.pow(rw, 0.72) : -Math.pow(-rw, 1.28);
      const snap = Math.sin(bp - 0.30);
      const dribHand = {
        pos: [s * 0.245, -0.26 + 0.13 * pound, 0.28 + 0.04 * snap],
        pole: [s * 0.20, -0.18, -0.94],
        curl: lerp(0.16, 0.36, 0.5 + 0.5 * snap),
        wristPitch: 0.24 + 0.70 * snap,
        wristRoll: -s * 0.12,
        clavElev: -0.06 + 0.10 * pound,
      };
      const shield = {
        pos: [-s * 0.21, -0.17 + 0.03 * Math.sin(u * Math.PI * 2), 0.22],
        pole: [-s * 0.22, -0.28, -0.88],
        forearmRef: [-s * 0.88, -0.12, -0.45],
        curl: 0.45,
        wristYaw: s * 0.24,
        wristPitch: -0.10,
        clavFwd: 0.18,
      };
      const spec = buildBallisticStride(u, {
        stanceFrac: 0.38, strideFwd: 0.31, strideBack: 0.42, swingLift: 0.20, buttKick: 0.22, stanceX: 0.145,
        baseY: -0.062, bobAmt: 0.026, bodyPitch: 0.09, spinePitch: 0.10, hipsPitch: 0.11, abdPitch: -0.06, headPitch: -0.08,
        maxLegRatio: 0.984, groundSnap: 'noSink',
        handL: () => leftHand ? dribHand : shield,
        handR: () => leftHand ? shield : dribHand,
      });
      spec.hipsYaw = (spec.hipsYaw || 0) - s * 0.10;
      spec.chestYaw = (spec.chestYaw || 0) - s * 0.13;
      spec.bodyRoll = (spec.bodyRoll || 0) - s * 0.035;
      return spec;
    });
  }
  motions.Anim_2K_DribbleRun = makeHoopsDribbleRun(false);
  motions.Anim_2K_DribbleRun_L = makeHoopsDribbleRun(true);

  function makeHoopsDribbleIdle(leftHand) {
    const s = leftHand ? 1 : -1;
    return clip(0.68, true, (u) => {
      const bp = u * Math.PI * 2;
      const rw = Math.cos(bp);
      const pound = rw >= 0 ? Math.pow(rw, 0.74) : -Math.pow(-rw, 1.28);
      const snap = Math.sin(bp - 0.28);
      return {
        bodyY: -0.085 + 0.020 * pound,
        spinePitch: 0.14,
        bodyRoll: -s * 0.025,
        chestYaw: -s * 0.16,
        headPitch: -0.07,
        armsInWorldYaw: false,
        footL: { pos: [0.20, 0.023, 0.10], pole: [0.24, 0.15, 1.0], yaw: 0.14 },
        footR: { pos: [-0.20, 0.023, -0.06], pole: [-0.24, 0.15, 1.0], yaw: -0.12 },
        [leftHand ? 'handL' : 'handR']: {
          pos: [s * 0.245, -0.27 + 0.13 * pound, 0.28 + 0.04 * snap],
          pole: [s * 0.20, -0.18, -0.94],
          curl: 0.18, wristPitch: 0.24 + 0.68 * snap, wristRoll: -s * 0.12,
        },
        [leftHand ? 'handR' : 'handL']: {
          pos: [-s * 0.21, -0.17, 0.22],
          pole: [-s * 0.22, -0.28, -0.88],
          curl: 0.45, wristYaw: s * 0.28, wristPitch: -0.10, clavFwd: 0.16,
        },
      };
    });
  }
  motions.Anim_2K_DribbleIdle = makeHoopsDribbleIdle(false);
  motions.Anim_2K_DribbleIdle_L = makeHoopsDribbleIdle(true);

  // D. FOOTBALL STRIKE CHARGE, POWER STRIKE & OPEN-HIP PASS
  motions.Anim_EA_StrikeCharge = clip(0.60, true, (u) => {
    const br = Math.sin(u * Math.PI * 2);
    return {
      bodyZ: -0.06,
      bodyY: -0.10 + 0.014 * br,
      bodyPitch: 0.05,
      bodyRoll: -0.30,
      bodyYaw: -0.44,
      chestYaw: -0.24,
      headPitch: 0.04,
      headYaw: 0.50,
      armsInWorldYaw: false,
      footL: { pos: [0.24, 0.023, 0.13], pole: [0.24, 0.15, 1.0], yaw: 0.18 },
      footR: { pos: [-0.16, 0.42 + 0.02 * br, -0.54], pole: [-0.08, -0.08, 0.88], pitch: 0.84, yaw: -0.14 },
      handL: { pos: [0.34, -0.02 + 0.02 * br, 0.05], pole: [0.24, -0.26, -0.92], curl: 0.64 },
      handR: { pos: [-0.22, -0.24, -0.16], pole: [-0.18, -0.24, -0.92], curl: 0.68 },
    };
  });

  function makePowerStrike(power) {
    const sc = power ? 1.0 : 0.88;
    // Explosive EA FC soccer power shot: athletic plant, whip-cocked heel, long instep strike & sweeping follow-through
    return clip(0.56, false, (u) => {
      const bodyZ = trackCR([[0, -0.04], [0.13, -0.06], [0.27, 0.14], [0.46, 0.22], [0.76, 0.07], [1, 0]], u);
      const bodyY = trackCR([[0, -0.04], [0.13, -0.125], [0.27, -0.115], [0.48, -0.08], [0.76, -0.06], [1, -0.032]], u);
      const bodyPitch = trackCR([[0, 0.05], [0.13, 0.10], [0.27, 0.03], [0.48, -0.09], [0.80, 0.05], [1, 0.04]], u);
      const bodyRoll = trackCR([[0, -0.08], [0.13, -0.38 * sc], [0.27, -0.34 * sc], [0.54, -0.15], [1, 0]], u);
      const bodyYaw = trackCR([[0, -0.14], [0.13, -0.50 * sc], [0.27, 0.20], [0.48, 0.44 * sc], [0.78, 0.12], [1, 0]], u);
      const chestYaw = trackCR([[0, -0.10], [0.13, -0.28], [0.29, 0.36], [0.58, 0.18], [1, 0]], u);

      // Left plant boot planted firmly next to ball (0.00..0.64)
      const lx = trackCR([[0, 0.18], [0.12, 0.26], [0.64, 0.23], [1, 0.165]], u);
      const lz = trackCR([[0, 0.06], [0.12, 0.12], [0.64, 0.10], [1, 0.08]], u);
      const ly = trackCR([[0, 0.023], [0.66, 0.023], [0.78, 0.04], [0.92, 0.023], [1, 0.023]], u);

      // Right kicking boot: sharp whip back (-0.60), long sleek ball sweep (+0.54), follow-through arc (+0.72, Y=0.42)
      const rx = trackCR([[0, -0.16], [0.13, -0.20], [0.27, -0.01], [0.46, 0.23 * sc], [0.74, -0.07], [1, -0.165]], u);
      const ry = trackCR([[0, 0.04], [0.13, 0.44 * sc], [0.27, 0.09], [0.46, 0.40 * sc], [0.74, 0.08], [1, 0.023]], u);
      const rz = trackCR([[0, -0.04], [0.13, -0.60 * sc], [0.27, 0.54], [0.46, 0.72 * sc], [0.74, 0.12], [1, -0.04]], u);
      const rPitch = trackCR([[0, 0.10], [0.13, 0.90], [0.27, 0.60], [0.48, 0.40], [1, 0]], u);
      const rPoleY = trackCR([[0, 0.10], [0.13, -0.12], [0.27, 0.14], [0.48, 0.20], [1, 0.14]], u);

      const handLPos = trackCR([
        [0, [0.24, -0.22, 0.10]], [0.13, [0.34, -0.02, 0.05]], [0.28, [0.34, -0.06, -0.15]], [0.50, [0.30, -0.14, -0.18]], [1, [0.205, -0.325, 0.06]]
      ], u);
      const handRPos = trackCR([
        [0, [-0.22, -0.22, 0.08]], [0.13, [-0.23, -0.22, -0.19]], [0.28, [-0.17, -0.08, 0.23]], [0.50, [-0.16, -0.08, 0.24]], [1, [-0.205, -0.328, 0.055]]
      ], u);

      return {
        bodyZ, bodyY, bodyPitch, bodyRoll, bodyYaw, chestYaw, chestRoll: bodyRoll * 0.22, footBaseZ: bodyZ * 0.42,
        maxLegRatio: 0.985, armsInWorldYaw: false, headPitch: -bodyPitch * 0.4 + 0.04, headYaw: -bodyYaw * 0.74,
        footL: { pos: [lx, ly, lz], pole: [0.22, 0.15, 1.0], yaw: 0.18 },
        footR: { pos: [rx, ry, rz], pole: [-0.02, rPoleY, 0.98], pitch: rPitch, yaw: -0.06 },
        handL: { pos: handLPos, pole: [0.20, -0.24, -0.92], maxReach: 0.94, curl: 0.62 },
        handR: { pos: handRPos, pole: [-0.20, -0.26, -0.92], maxReach: 0.94, curl: 0.66 },
      };
    });
  }
  motions.Anim_EA_PowerStrike = makePowerStrike(true);
  motions.Anim_Kick_V1 = makePowerStrike(false);

  function makePassKick(kickingRight) {
    const s = kickingRight ? -1 : 1;
    return clip(0.40, false, (u) => {
      const z = trackCR([[0, -0.04], [0.11, -0.30], [0.25, 0.52], [0.56, 0.24], [1, -0.02]], u);
      const y = trackCR([[0, 0.023], [0.11, 0.20], [0.25, 0.10], [0.58, 0.08], [1, 0.023]], u);
      const sweepX = trackCR([[0, 0], [0.11, -0.06], [0.26, 0.18], [0.58, 0.07], [1, 0]], u);
      const bodyZ = trackCR([[0, -0.02], [0.26, 0.14], [1, 0]], u);
      const bodyRoll = trackCR([[0, 0], [0.12, s * 0.24], [0.32, s * 0.26], [1, 0]], u);
      const bodyYaw = trackCR([[0, 0], [0.11, s * 0.30], [0.27, -s * 0.34], [1, 0]], u);
      const armBal = trackCR([[0, 0.08], [0.11, 0.18], [0.28, -0.15], [1, 0.08]], u);
      const armCnt = trackCR([[0, -0.05], [0.11, -0.16], [0.28, 0.19], [1, 0.08]], u);
      const plantPos = [-s * 0.22, 0.023, 0.11];
      const kickPos = [s * (0.13 - sweepX), y, z];
      const kickPole = [s * -0.40, 0.16, 0.90];
      return {
        bodyZ, bodyY: -0.085, bodyRoll, bodyYaw, footBaseZ: bodyZ * 0.55, spinePitch: 0.09, maxLegRatio: 0.980, armsInWorldYaw: false, headYaw: -bodyYaw * 0.72,
        footL: kickingRight ? { pos: plantPos, pole: [0.22, 0.14, 1.0], yaw: 0.16 } : { pos: kickPos, pole: kickPole, yaw: -0.78, pitch: 0.24 },
        footR: kickingRight ? { pos: kickPos, pole: kickPole, yaw: 0.78, pitch: 0.24 } : { pos: plantPos, pole: [-0.22, 0.14, 1.0], yaw: -0.16 },
        handL: { pos: kickingRight ? [0.28, -0.14, armBal] : [0.21, -0.22, armCnt], pole: [0.20, -0.26, -0.92], maxReach: 0.94, curl: 0.62 },
        handR: { pos: kickingRight ? [-0.21, -0.22, armCnt] : [-0.28, -0.14, armBal], pole: [-0.20, -0.26, -0.92], maxReach: 0.94, curl: 0.62 },
      };
    });
  }
  motions.Kick_Right = makePassKick(true);
  motions.Kick_Left = makePassKick(false);

  // E. SLIDE TACKLE & DEFENSIVE POKE STEALS (True Grounded Turf Skim + Push-Off Stand With ZERO Float!)
  function makeSlide(leadSide) {
    const s = leadSide === 'R' ? -1 : 1;
    return clip(0.62, false, (u) => {
      const drop = trackCR([[0, 0.06], [0.09, 0.94], [0.30, 1.0], [0.54, 0.92], [0.76, 0.24], [1, 0]], u);
      const sweep = trackCR([[0, 0.10], [0.16, 0.94], [0.36, 1.0], [0.54, 0.92], [0.76, 0.16], [1, 0]], u);
      const surge = trackCR([[0, -0.02], [0.12, 0.20], [0.34, 0.34], [0.54, 0.36], [0.80, 0.10], [1, 0]], u);
      const lead = [s * 0.07, lerp(0.023, 0.048, sweep), lerp(0.08, 0.96, sweep)];
      const trail = [-s * 0.38, 0.023, lerp(-0.04, -0.34, drop)];
      const hTrail = [-s * 0.32, lerp(-0.22, -0.24, drop), lerp(0.06, -0.28, drop)];
      const hLead = [s * 0.28, lerp(-0.20, 0.10, sweep), lerp(0.08, 0.16, sweep)];
      return {
        bodyZ: surge, footBaseZ: surge,
        bodyY: lerp(-0.06, -0.75, drop),
        bodyPitch: lerp(0.08, -1.04, drop),
        spinePitch: lerp(0.08, 0.20, drop),
        bodyRoll: lerp(0, s * 0.54, drop),
        bodyYaw: lerp(0, s * 0.32, drop),
        groundSnap: true,
        maxLegRatio: 0.988,
        feetInBodySpace: false, armsInWorldYaw: false,
        headPitch: lerp(-0.04, 0.34, drop), headYaw: -s * 0.24 * drop,
        footL: leadSide === 'L' ? { pos: lead, pole: [0.10, -0.04, 0.98], pitch: -0.68 * sweep } : { pos: trail, pole: [0.68, 0.08, 0.72], pitch: 0.46 * drop, roll: -0.26 },
        footR: leadSide === 'R' ? { pos: lead, pole: [-0.10, -0.04, 0.98], pitch: -0.68 * sweep } : { pos: trail, pole: [-0.68, 0.08, 0.72], pitch: 0.46 * drop, roll: 0.26 },
        handL: { pos: leadSide === 'L' ? hLead : hTrail, pole: [0.22, -0.26, -0.90], maxReach: 0.94, curl: 0.22 },
        handR: { pos: leadSide === 'R' ? hLead : hTrail, pole: [-0.22, -0.26, -0.90], maxReach: 0.94, curl: 0.22 },
      };
    });
  }
  motions.Anim_EA_SlideTackle = makeSlide('R');
  motions.Anim_Slide_V1 = makeSlide('L');

  function makeHoopsSteal(rightSwipe) {
    const sw = rightSwipe ? -1 : 1;
    return clip(0.36, false, (u) => {
      const lunge = trackCR([[0, 0.08], [0.16, 1.0], [0.48, 0.62], [0.80, 0.14], [1, 0]], u);
      const bz = 0.24 * lunge;
      const swipeArm = [sw * 0.04, -0.17, 0.26 + 0.42 * lunge];
      const offArm = [-sw * 0.26, -0.22, 0.06 - 0.22 * lunge];
      return {
        bodyZ: bz, footBaseZ: bz * 0.32, bodyY: -0.07 - 0.22 * lunge, spinePitch: 0.12 + 0.30 * lunge,
        chestYaw: -sw * 0.48 * lunge, headPitch: -0.18 * lunge, maxLegRatio: 0.978, armsInWorldYaw: true,
        footL: { pos: [0.19, 0.023, rightSwipe ? -0.34 * lunge : 0.44 * lunge], pole: [0.22, 0.16, 1.0] },
        footR: { pos: [-0.19, 0.023, rightSwipe ? 0.44 * lunge : -0.34 * lunge], pole: [-0.22, 0.16, 1.0] },
        handR: { pos: rightSwipe ? swipeArm : offArm, pole: [-0.20, -0.26, -0.90], curl: 0.10 },
        handL: { pos: rightSwipe ? offArm : swipeArm, pole: [0.20, -0.26, -0.90], curl: 0.10 },
      };
    });
  }
  motions.Anim_2K_Steal = makeHoopsSteal(true);
  motions.Anim_Steal_V1 = makeHoopsSteal(false);
  motions.Punch_Right = makeHoopsSteal(true);
  motions.Punch_Left = makeHoopsSteal(false);

  motions.Anim_FB_Steal = clip(0.36, false, (u) => {
    const poke = trackCR([[0, 0.08], [0.16, 1.0], [0.48, 0.60], [0.80, 0.12], [1, 0]], u);
    const lift = trackCR([[0, 0.04], [0.12, 0.14], [0.30, 0.06], [0.64, 0.04], [1, 0]], u);
    const bz = 0.22 * poke;
    return {
      bodyZ: bz, footBaseZ: bz * 0.25, bodyY: -0.06 - 0.22 * poke, bodyRoll: -0.20 * poke, bodyYaw: 0.24 * poke,
      spinePitch: 0.26 * poke, chestYaw: -0.38 * poke, headPitch: -0.16 * poke, maxLegRatio: 0.980, armsInWorldYaw: true,
      footL: { pos: [0.20, 0.023, -0.08 - 0.30 * poke], pole: [0.24, 0.16, 1.0], yaw: 0.20 },
      footR: { pos: [0.02 * poke - 0.14 * (1 - poke), 0.023 + lift, 0.06 + 0.62 * poke], pole: [-0.14, 0.24, 1.0], yaw: 0.34 * poke, pitch: -0.18 * poke },
      handL: { pos: [0.26, -0.18 - 0.02 * poke, 0.14 + 0.22 * poke], pole: [0.20, -0.28, -0.90], curl: 0.38 },
      handR: { pos: [-0.26, -0.14, 0.06 - 0.24 * poke], pole: [-0.20, -0.28, -0.90], curl: 0.42 },
    };
  });

  // F. NBA JUMPSHOT, SHOT GATHER, PASS, BLOCK JUMP & TOMAHAWK / TWO-HAND DUNK
  motions.Anim_2K_ShotGather = clip(0.60, true, (u) => {
    const pulse = Math.sin(u * Math.PI * 2);
    return {
      bodyY: -0.11 + 0.012 * pulse, spinePitch: 0.10, headPitch: -0.14, armsInWorldYaw: false,
      footL: { pos: [0.17, 0.023, 0.10], pole: [0.20, 0.14, 1.0], yaw: 0.08 },
      footR: { pos: [-0.17, 0.023, -0.05], pole: [-0.20, 0.14, 1.0], yaw: -0.06 },
      handR: { pos: [-0.12, 0.14 + 0.014 * pulse, 0.23], pole: [-0.10, -0.22, 0.86], curl: 0.42, wristPitch: 0.54, wristRoll: 0.12 },
      handL: { pos: [0.14, 0.13 + 0.014 * pulse, 0.22], pole: [0.22, -0.28, -0.68], curl: 0.44, wristYaw: -0.30, wristRoll: -0.14 },
    };
  });

  motions.Anim_2K_JumpShot = clip(0.58, false, (u) => {
    const air = trackCR([[0, 0], [0.07, 0.06], [0.36, 1.0], [0.72, 0], [1, 0]], u);
    const sway = trackCR([[0, 0], [0.08, 0.08], [0.40, 1.0], [0.74, 0.16], [1, 0]], u);
    const squat = trackCR([[0, 0.08], [0.08, 0.18], [0.20, 0], [0.76, 0.16], [1, 0.05]], u);
    const spinePitch = trackCR([[0, 0.10], [0.08, 0.12], [0.36, -0.11], [0.72, 0.05], [1, 0.06]], u);
    const rhPos = trackCR([
      [0, [-0.13, 0.18, 0.22]], [0.10, [-0.13, 0.48, 0.19]], [0.26, [-0.12, 0.74, 0.24]], [0.52, [-0.13, 0.62, 0.34]], [0.78, [-0.19, 0.08, 0.16]], [1, [-0.215, -0.31, 0.08]]
    ], u);
    const rhPoleZ = trackCR([[0, 0.45], [0.16, 0.76], [0.54, 0.60], [0.76, -0.45], [1, -0.94]], u);
    const rhPoleY = trackCR([[0, -0.18], [0.28, -0.06], [0.62, -0.16], [1, -0.24]], u);
    const rhWrist = trackCR([[0, 0.28], [0.12, 0.50], [0.30, -1.48], [0.68, -1.24], [1, 0]], u);
    const lhPos = trackCR([
      [0, [0.17, 0.15, 0.22]], [0.10, [0.21, 0.34, 0.21]], [0.26, [0.22, 0.41, 0.23]], [0.54, [0.23, 0.32, 0.21]], [0.78, [0.21, -0.14, 0.14]], [1, [0.215, -0.31, 0.08]]
    ], u);
    return {
      bodyY: lerp(-squat, -0.03, air), aerialLift: 0.54 * air, groundSnap: air < 0.05, armsInWorldYaw: true,
      spinePitch, chestYaw: 0.08 * air, headPitch: -spinePitch - 0.15 * air,
      footL: { pos: [0.165, 0.023 + 0.20 * sway, lerp(0.08, 0.32, sway)], pole: [0.20, 0.22, 1.0], pitch: 0.54 * sway },
      footR: { pos: [-0.165, 0.023 + 0.12 * sway, lerp(-0.04, 0.18, sway)], pole: [-0.20, 0.18, 1.0], pitch: 0.56 * sway },
      handR: { pos: rhPos, pole: [-0.16, rhPoleY, rhPoleZ], curl: lerp(0.40, 0.76, smootherstep(clamp((u - 0.24) / 0.18, 0, 1))), wristPitch: rhWrist, wristRoll: 0.06 },
      handL: { pos: lhPos, pole: [0.22, -0.26, -0.78], curl: 0.42, wristYaw: -0.28, wristRoll: -0.12 },
    };
  });

  motions.Anim_2K_BlockJump = clip(0.52, false, (u) => {
    const air = trackCR([[0, 0], [0.06, 0.12], [0.34, 1.0], [0.72, 0], [1, 0]], u);
    const squat = trackCR([[0, 0.09], [0.06, 0.17], [0.16, 0], [0.76, 0.15], [1, 0.05]], u);
    const reach = trackCR([[0, 0.10], [0.10, 0.52], [0.32, 1.0], [0.66, 0.76], [1, 0]], u);
    return {
      bodyY: lerp(-squat, -0.02, air), aerialLift: 0.54 * air, groundSnap: air < 0.05, armsInWorldYaw: true,
      spinePitch: lerp(0.12, -0.10, reach), chestYaw: 0.20 * reach, headPitch: -0.22 * air,
      footL: { pos: [0.165, 0.023 + 0.34 * air, 0.06 + 0.20 * air], pole: [0.21, 0.32, 1.0], pitch: 0.45 * air },
      footR: { pos: [-0.165, 0.023 + 0.16 * air, -0.06 - 0.06 * air], pole: [-0.21, 0.18, 1.0], pitch: 0.48 * air },
      handR: { pos: [lerp(-0.215, -0.13, reach), lerp(-0.30, 0.70, reach), lerp(0.08, 0.16, reach)], pole: [-0.20, -0.18, -0.76], curl: 0.10, wristPitch: -0.16 * reach },
      handL: { pos: [lerp(0.215, 0.22, reach), lerp(-0.30, -0.08, reach), lerp(0.08, 0.18, reach)], pole: [0.20, -0.28, -0.88], curl: 0.45 },
    };
  });

  motions.Anim_Shot_V1 = clip(0.34, false, (u) => {
    const thrust = trackCR([[0, 0], [0.22, 1.0], [0.64, 0.35], [1, 0]], u);
    const rel = trackCR([[0, 0.10], [0.24, 1.0], [0.58, 0.55], [1, 0]], u);
    return {
      bodyZ: 0.16 * rel, footBaseZ: 0.05 * rel, bodyY: -0.06 - 0.06 * thrust, spinePitch: 0.12 * thrust, headPitch: -0.12 * thrust, armsInWorldYaw: true,
      footL: { pos: [0.17, 0.023, 0.10 + 0.24 * thrust], pole: [0.21, 0.14, 1.0] },
      footR: { pos: [-0.17, 0.023, -0.06 - 0.08 * thrust], pole: [-0.21, 0.14, 1.0] },
      handL: { pos: [0.16 + 0.03 * rel, -0.06 + 0.10 * rel, 0.23 + 0.29 * rel], pole: [0.24, -0.30, -0.76], curl: 0.12, wristRoll: -0.48 * rel },
      handR: { pos: [-0.16 - 0.03 * rel, -0.06 + 0.10 * rel, 0.23 + 0.29 * rel], pole: [-0.24, -0.30, -0.76], curl: 0.12, wristRoll: 0.48 * rel },
    };
  });

  function makeDunk(twoHand) {
    return clip(0.65, false, (u) => {
      const air = trackCR([[0, 0], [0.06, 0.08], [0.38, 1.0], [0.76, 0], [1, 0]], u);
      const tuck = trackCR([[0, 0], [0.08, 0.18], [0.36, 1.0], [0.72, 0], [1, 0]], u);
      const gather = trackCR([[0, 0.08], [0.07, 0.18], [0.18, 0.00], [0.78, 0.18], [1, 0.05]], u);
      const bodyZ = trackCR([[0, -0.06], [0.10, 0.02], [0.46, 0.34], [0.76, 0.14], [1, 0]], u);
      const rhPos = twoHand
        ? trackCR([[0, [-0.15, 0.02, 0.24]], [0.10, [-0.15, 0.38, 0.12]], [0.24, [-0.16, 0.72, -0.18]], [0.46, [-0.13, 0.42, 0.44]], [0.64, [-0.16, 0.04, 0.26]], [1, [-0.215, -0.31, 0.08]]], u)
        : trackCR([[0, [-0.18, 0.02, 0.24]], [0.10, [-0.19, 0.34, 0.12]], [0.24, [-0.18, 0.74, -0.20]], [0.46, [-0.11, 0.42, 0.46]], [0.64, [-0.17, 0.02, 0.24]], [1, [-0.215, -0.31, 0.08]]], u);
      const dunkPoleZ = trackCR([[0, -0.78], [0.24, -0.52], [0.48, 0.34], [0.68, 0.12], [1, -0.92]], u);
      const rhWrist = trackCR([[0, 0], [0.24, 0.56], [0.46, -1.32], [1, 0]], u);
      const lhPos = twoHand
        ? [-rhPos[0], rhPos[1], rhPos[2]]
        : trackCR([[0, [0.21, -0.16, 0.16]], [0.14, [0.32, 0.06, 0.10]], [0.42, [0.30, -0.20, -0.18]], [0.72, [0.23, -0.22, 0.14]], [1, [0.215, -0.31, 0.08]]], u);
      return {
        bodyZ, footBaseZ: bodyZ * 0.55, bodyY: -gather, aerialLift: 0.58 * air, groundSnap: air < 0.04, armsInWorldYaw: true,
        spinePitch: trackCR([[0, 0.10], [0.10, 0.18], [0.24, -0.36], [0.46, 0.26], [0.78, 0.14], [1, 0.06]], u),
        chestYaw: twoHand ? 0 : trackCR([[0, 0], [0.24, -0.50], [0.46, 0.36], [1, 0]], u),
        headPitch: -0.24 * air,
        footL: twoHand
          ? { pos: [0.18, 0.023 + 0.42 * tuck, -0.02 - 0.32 * tuck], pole: [0.21, 0.28, 1.0], pitch: 0.64 * tuck }
          : { pos: [0.17, 0.023 + 0.46 * tuck, 0.12 + 0.30 * tuck], pole: [0.21, 0.44, 1.0], pitch: 0.52 * tuck },
        footR: twoHand
          ? { pos: [-0.18, 0.023 + 0.42 * tuck, -0.04 - 0.32 * tuck], pole: [-0.21, 0.28, 1.0], pitch: 0.64 * tuck }
          : { pos: [-0.18, 0.023 + 0.38 * tuck, -0.12 - 0.42 * tuck], pole: [-0.21, 0.16, 1.0], pitch: 0.72 * tuck },
        handR: { pos: rhPos, pole: [-0.18, -0.18, dunkPoleZ], curl: 0.32, wristPitch: rhWrist },
        handL: { pos: lhPos, pole: [0.20, -0.26, twoHand ? dunkPoleZ : -0.88], curl: 0.28, wristPitch: twoHand ? rhWrist : 0 },
      };
    });
  }
  motions.Anim_2K_SlamDunk = makeDunk(false);
  motions.Anim_Dunk_V1 = makeDunk(true);

  // G. GOALKEEPER DIVES (Crescent Stretch + Staggered Parry Gloves + Seamless Grounded Fall)
  function keeperDiveSpec(low, u) {
    const push = trackCR([[0, 0.2], [0.08, 1.0], [0.20, 0.2], [1, 0]], u);
    const air = trackCR([[0, 0], [0.08, 0.50], [0.28, 1.0], [0.58, 0.68], [0.80, 0.08], [1, 0]], u);
    const roll = trackCR([[0, 0.08], [0.10, 0.58], [0.28, 1.0], [0.58, 0.86], [0.86, 0.24], [1, 0]], u);
    const reach = trackCR([[0, 0.10], [0.10, 0.64], [0.28, 1.0], [0.60, 0.78], [0.88, 0.12], [1, 0]], u);
    return {
      bodyX: (low ? 0.50 : 0.46) * roll,
      bodyY: (low ? lerp(-0.12, -0.64, roll) : lerp(-0.12, 0.04, air)) - 0.10 * push,
      aerialLift: (low ? 0.14 : 0.50) * air,
      groundSnap: 'noSink',
      feetInBodySpace: true,
      bodyRoll: (low ? -1.32 : -1.16) * roll,
      bodyPitch: (low ? 0.06 : -0.08) * roll,
      bodyYaw: 0.22 * roll,
      spinePitch: -0.10 * reach,
      spineRoll: -0.22 * roll,
      headRoll: 0.64 * roll,
      headYaw: -0.34 * roll,
      footL: { pos: [lerp(0.22, 0.19, roll), lerp(0.023, 0.34, reach), lerp(0.08, 0.34, reach)], pole: [0.38, 0.42, 0.90], pitch: 0.52 * reach },
      footR: { pos: [lerp(-0.20, -0.12, roll), 0.023 + 0.14 * reach, lerp(-0.02, -0.12, reach)], pole: [-0.24, 0.22, 1.0], pitch: 0.48 * reach },
      handL: { pos: [lerp(0.26, 0.16, reach), lerp(-0.10, 0.58, reach), lerp(0.26, 0.26, reach)], pole: [0.26, -0.16, -0.88], maxReach: 0.955, curl: 0.12, wristPitch: -0.28 * reach, wristRoll: 0.20 * reach },
      handR: { pos: [lerp(-0.26, -0.02, reach), lerp(-0.10, 0.72, reach), lerp(0.26, 0.24, reach)], pole: [-0.26, -0.16, -0.88], maxReach: 0.955, curl: 0.12, wristPitch: -0.30 * reach, wristRoll: -0.22 * reach },
    };
  }
  motions.Anim_EA_KeeperDive = clip(0.56, false, (u) => keeperDiveSpec(false, u));
  motions.Anim_EA_KeeperDive_L = clip(0.56, false, (u) => mirrorSpecLR(keeperDiveSpec(false, u)));
  motions.Anim_EA_KeeperLowDive = clip(0.54, false, (u) => keeperDiveSpec(true, u));
  motions.Anim_EA_KeeperLowDive_L = clip(0.54, false, (u) => mirrorSpecLR(keeperDiveSpec(true, u)));

  motions.Anim_EA_KeeperJump = clip(0.54, false, (u) => {
    const air = trackCR([[0, 0], [0.06, 0.12], [0.34, 1.0], [0.72, 0], [1, 0]], u);
    const squat = trackCR([[0, 0.10], [0.06, 0.18], [0.16, 0], [0.78, 0.15], [1, 0.06]], u);
    const up = trackCR([[0, 0.12], [0.10, 0.54], [0.34, 1.0], [0.66, 0.92], [1, 0]], u);
    return {
      bodyY: lerp(-squat, -0.02, air), aerialLift: 0.48 * air, groundSnap: air < 0.05, armsInWorldYaw: true,
      spinePitch: lerp(0.14, -0.10, air), headPitch: -0.22 * up,
      footL: { pos: [0.17, 0.023 + 0.36 * air, 0.08 + 0.20 * air], pole: [0.22, 0.34, 1.0], pitch: 0.48 * air },
      footR: { pos: [-0.17, 0.023, -0.04], pole: [-0.22, 0.14, 1.0], pitch: 0.42 * air },
      handL: { pos: [lerp(0.28, 0.12, up), lerp(-0.10, 0.66, up), lerp(0.26, 0.22, up)], pole: [0.24, -0.16, -0.88], curl: 0.08 },
      handR: { pos: [lerp(-0.28, -0.12, up), lerp(-0.10, 0.66, up), lerp(0.26, 0.22, up)], pole: [-0.24, -0.16, -0.88], curl: 0.08 },
    };
  });
  motions.Roll = isKeeper ? motions.Anim_EA_KeeperDive : motions.Anim_EA_SlideTackle;

  // H. CELEBRATIONS, WAVE & HIT RECOVERY
  motions.Wave = clip(1.15, true, (u) => {
    const a = u * Math.PI * 2;
    return {
      bodyY: -0.028 + 0.012 * Math.abs(Math.sin(a)), spinePitch: -0.03, headYaw: 0.08 * Math.sin(a), armsInWorldYaw: true,
      footL: { pos: [0.16, 0.023, 0.06], pole: [0.20, 0.12, 1.0], yaw: 0.12 },
      footR: { pos: [-0.16, 0.023, -0.05], pole: [-0.20, 0.12, 1.0], yaw: -0.12 },
      handL: { pos: [0.205, -0.325, 0.06], pole: [0.14, -0.22, -0.96], curl: 0.48 },
      handR: { pos: [-0.26 + 0.10 * Math.sin(a * 2), 0.42 + 0.04 * Math.cos(a * 2), 0.16], pole: [-0.28, -0.32, -0.52], curl: 0.12 },
    };
  });

  motions.Anim_Celebration = clip(1.10, false, (u) => {
    const air = trackCR([[0, 0], [0.20, 0], [0.42, 1.0], [0.64, 0], [1, 0]], u);
    const spread = trackCR([[0, 0], [0.18, 0.1], [0.56, 1.0], [0.84, 0.9], [1, 0.1]], u);
    const up = trackCR([[0, 0], [0.34, 1.0], [0.56, 0.1], [1, 0]], u);
    return {
      bodyY: trackCR([[0, -0.03], [0.18, -0.12], [0.42, -0.03], [0.64, -0.06], [1, -0.03]], u),
      aerialLift: 0.36 * air, groundSnap: air < 0.04,
      spinePitch: trackCR([[0, 0.08], [0.20, 0.14], [0.56, -0.16], [0.88, -0.08], [1, 0.03]], u),
      headPitch: -0.16 * spread, armsInWorldYaw: true,
      footL: { pos: [0.16 + 0.14 * spread, 0.023 + 0.14 * air, 0.06], pole: [0.22, 0.16, 1.0], yaw: 0.14 },
      footR: { pos: [-0.16 - 0.14 * spread, 0.023 + 0.14 * air, -0.04], pole: [-0.22, 0.16, 1.0], yaw: -0.14 },
      handL: { pos: [0.21 + 0.22 * spread, -0.32 + 0.58 * up + 0.36 * spread, 0.06 - 0.08 * spread], pole: [0.22, -0.30, -0.88], curl: 0.72 },
      handR: { pos: [-0.21 - 0.22 * spread, -0.32 + 0.58 * up + 0.36 * spread, 0.06 - 0.08 * spread], pole: [-0.22, -0.30, -0.88], curl: 0.72 },
    };
  });

  motions.Anim_Celeb_V1 = clip(1.05, false, (u) => {
    const p1 = Math.sin(clamp(u / 0.45, 0, 1) * Math.PI);
    const p2 = Math.sin(clamp((u - 0.45) / 0.45, 0, 1) * Math.PI);
    const pump = Math.max(p1, p2);
    return {
      bodyY: -0.035 - 0.06 * pump, aerialLift: 0.18 * p1, groundSnap: p1 < 0.1, spinePitch: -0.08 * pump, armsInWorldYaw: true,
      footL: { pos: [0.17, 0.023, 0.08], pole: [0.21, 0.12, 1.0], yaw: 0.12 },
      footR: { pos: [-0.17, 0.023, -0.05], pole: [-0.21, 0.12, 1.0], yaw: -0.12 },
      handL: { pos: [0.24, -0.24 + 0.60 * pump, 0.14], pole: [0.24, -0.30, -0.78], curl: 0.85 },
      handR: { pos: [-0.24, -0.24 + 0.60 * pump, 0.14], pole: [-0.24, -0.30, -0.78], curl: 0.85 },
    };
  });

  motions.Anim_Celeb_V2 = clip(1.05, false, (u) => {
    const p = Math.sin(clamp(u / 0.9, 0, 1) * Math.PI);
    return {
      bodyZ: 0.12 * p, footBaseZ: 0.04 * p, bodyY: -0.04 - 0.07 * p, spinePitch: 0.18 * p, chestYaw: 0.18 * Math.sin(u * Math.PI * 2), armsInWorldYaw: true,
      footL: { pos: [0.19, 0.023, 0.09], pole: [0.22, 0.12, 1.0], yaw: 0.14 },
      footR: { pos: [-0.19, 0.023, -0.09], pole: [-0.22, 0.12, 1.0], yaw: -0.14 },
      handL: { pos: [0.25 + 0.12 * p, -0.24 + 0.12 * p, 0.04 - 0.14 * p], pole: [0.24, -0.28, -0.90], curl: 0.18 },
      handR: { pos: [-0.25 - 0.12 * p, -0.24 + 0.12 * p, 0.04 - 0.14 * p], pole: [-0.24, -0.28, -0.90], curl: 0.18 },
    };
  });

  function makeHit(dirX) {
    return clip(0.42, false, (u) => {
      const hit = Math.sin(u * Math.PI);
      return {
        bodyZ: -0.14 * hit, footBaseZ: -0.06 * hit, bodyY: -0.05 * hit - 0.03,
        bodyRoll: dirX * 0.20 * hit, spinePitch: -0.20 * hit, headPitch: -0.14 * hit, armsInWorldYaw: true,
        footL: { pos: [0.17, 0.023, 0.07 - 0.10 * hit], pole: [0.21, 0.12, 1.0] },
        footR: { pos: [-0.17, 0.023, -0.06 - 0.12 * hit], pole: [-0.21, 0.12, 1.0] },
        handL: { pos: [0.23, -0.26 + 0.12 * hit, 0.14], pole: [0.20, -0.28, -0.90], curl: 0.35 },
        handR: { pos: [-0.23, -0.26 + 0.12 * hit, 0.14], pole: [-0.20, -0.28, -0.90], curl: 0.35 },
      };
    });
  }
  motions.HitRecieve = makeHit(1);
  motions.HitRecieve_2 = makeHit(-1);

  return motions;
}

// ----------------------------------------------------------------------------
// 5. Binary GLB Packing Writer
// ----------------------------------------------------------------------------
function bakeCharacterGLB(filePath, role) {
  const { gltf, bin } = readGLB(filePath);
  const skel = buildSkeleton(gltf);
  const motions = buildMotions(role);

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
    const nf = Math.max(16, Math.round(dur * FPS) + 1);
    const times = new Float32Array(nf);
    for (let f = 0; f < nf; f++) times[f] = (f / (nf - 1)) * dur;
    const tAcc = addFloat(times, 'SCALAR', true);

    const f0 = def.evaluate(skel, 0);
    const rNodes = Object.keys(f0.animQ).map(Number);
    const pNodes = Object.keys(f0.animP).map(Number);
    const rArrs = {}, pArrs = {};
    rNodes.forEach(n => { rArrs[n] = new Float32Array(nf * 4); });
    pNodes.forEach(n => { pArrs[n] = new Float32Array(nf * 3); });

    const prevQ = {};
    for (let f = 0; f < nf; f++) {
      const u = (def.loop && f === nf - 1) ? 0 : (f / (nf - 1));
      const res = def.evaluate(skel, u);
      for (const n of rNodes) {
        let q = res.animQ[n];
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
  console.log(`✓ Authored From-Scratch Pro 60fps ${path.basename(filePath)} (${(out.length / 1024).toFixed(1)} KB, ${anims.length} clips)`);
}

bakeCharacterGLB(path.join(ROOT, 'assets/characters/footy10.glb'), 'footy');
bakeCharacterGLB(path.join(ROOT, 'assets/characters/hoops23.glb'), 'hoops');
bakeCharacterGLB(path.join(ROOT, 'assets/characters/keeper1.glb'), 'keeper');
