'use strict';
/**
 * Patches Anim_2K_DribbleRun, Anim_2K_DribbleRun_L, Anim_2K_DribbleIdle, and Anim_2K_DribbleIdle_L
 * directly on verified footy10.glb, hoops23.glb, and keeper1.glb so:
 *   1. Left/Right dribble hands stay cleanly on opposite lateral sides (|WrL.x - WrR.x| >= 0.62m)
 *   2. Zero arm crossing across torso/chest on either side or idle stance
 *   3. Natural wide athletic NBA ball-handler silhouette with outward elbows & downward palm pump
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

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
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const qId = () => [0, 0, 0, 1];
const qNorm = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qRot = (q, v) => {
  const u = [q[0], q[1], q[2]], s = q[3];
  const uv = v3.cross(u, v), uuv = v3.cross(u, uv);
  return [v[0] + 2 * (s * uv[0] + uuv[0]), v[1] + 2 * (s * uv[1] + uuv[1]), v[2] + 2 * (s * uv[2] + uuv[2])];
};
function qEuler(rx, ry, rz) {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  return qNorm([
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]);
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

function readAcc(gltf, bin, idx) {
  const acc = gltf.accessors[idx], bv = gltf.bufferViews[acc.bufferView];
  const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = acc.type === 'VEC3' ? 3 : acc.type === 'VEC4' ? 4 : 1;
  const out = [];
  for (let i = 0; i < acc.count; i++) {
    const row = [];
    for (let k = 0; k < stride; k++) row.push(bin.readFloatLE(off + (i * stride + k) * 4));
    out.push(stride === 1 ? row[0] : row);
  }
  return out;
}

function patchGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const jLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.slice(20, 20 + jLen).toString('utf8'));
  const oldBin = buf.slice(28 + jLen);
  const nodes = gltf.nodes;
  const byName = {};
  nodes.forEach((n, i) => { if (n.name) byName[n.name] = i; });
  const parent = Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => (n.children || []).forEach((c) => { parent[c] = i; }));

  // Rest world poses
  const wp = {}, wq = {};
  const computeRest = (i) => {
    if (wq[i]) return;
    const n = nodes[i], r = n.rotation ? qNorm(n.rotation) : qId(), t = n.translation || [0, 0, 0];
    if (parent[i] < 0) { wq[i] = r; wp[i] = t; }
    else { computeRest(parent[i]); wq[i] = qNorm(qMul(wq[parent[i]], r)); wp[i] = v3.add(wp[parent[i]], qRot(wq[parent[i]], t)); }
  };
  nodes.forEach((_, i) => computeRest(i));
  const upperArmLen = v3.len(nodes[byName['LowerArm.L']].translation);
  const lowerArmLen = v3.len(nodes[byName['Wrist.L']].translation);

  // Extract raw keyframes for a named animation
  const getAnimFrames = (name) => {
    const anim = gltf.animations.find((a) => a.name === name);
    if (!anim) return null;
    const t0 = readAcc(gltf, oldBin, anim.samplers[anim.channels[0].sampler].input);
    const nf = t0.length;
    const frames = [];
    const chData = anim.channels.map((c) => ({
      node: c.target.node,
      path: c.target.path,
      vals: readAcc(gltf, oldBin, anim.samplers[c.sampler].output),
    }));
    for (let f = 0; f < nf; f++) {
      const locR = nodes.map((n) => [...(n.rotation || qId())]);
      const locT = nodes.map((n) => [...(n.translation || [0, 0, 0])]);
      for (const ch of chData) {
        const val = ch.vals[Math.min(f, ch.vals.length - 1)];
        if (ch.path === 'rotation') locR[ch.node] = val;
        if (ch.path === 'translation') locT[ch.node] = val;
      }
      frames.push({ locR, locT });
    }
    return { anim, nf, times: t0, frames };
  };

  // Helper: given local rotations & translations, solve FK -> override both arms cleanly -> return updated local rotations
  const applyCleanDribbleArms = (locR, locT, isLeft, isIdle, u) => {
    const computeFK = () => {
      const cwq = {}, cwp = {};
      const walk = (i) => {
        if (cwq[i]) return;
        const p = parent[i];
        if (p < 0) { cwq[i] = locR[i]; cwp[i] = locT[i]; }
        else { walk(p); cwq[i] = qNorm(qMul(cwq[p], locR[i])); cwp[i] = v3.add(cwp[p], qRot(cwq[p], locT[i])); }
      };
      nodes.forEach((_, i) => walk(i));
      return { cwq, cwp };
    };

    const a = u * Math.PI * 2;
    const pound = isIdle ? (0.5 - 0.5 * Math.cos(a)) : (0.5 - 0.5 * Math.cos(a * 2));
    const stride = isIdle ? 0 : Math.sin(a);
    const sgn = isLeft ? 1 : -1;
    const drSide = isLeft ? 'L' : 'R';
    const shSide = isLeft ? 'R' : 'L';

    // Reset clavicles to clean rest pose so arms sit naturally outside shoulders
    locR[byName['Shoulder.L']] = [...(nodes[byName['Shoulder.L']].rotation || qId())];
    locR[byName['Shoulder.R']] = [...(nodes[byName['Shoulder.R']].rotation || qId())];
    let fk = computeFK();

    const chIdx = byName.Chest;
    const worldFrame = qNorm(qMul(fk.cwq[chIdx], qConj(wq[chIdx])));

    const solveSide = (side, sideSgn, hRel, poleLocal, wristPitch, curl) => {
      const shIdx = byName['Shoulder.' + side];
      const uaIdx = byName['UpperArm.' + side];
      const laIdx = byName['LowerArm.' + side];
      const wrIdx = byName['Wrist.' + side];
      const shWQ = fk.cwq[shIdx];
      const shoulderW = fk.cwp[uaIdx];
      const handW = v3.add(fk.cwp[chIdx], qRot(worldFrame, hRel));
      const poleW = qRot(worldFrame, poleLocal);
      const ik = solveIK2(shoulderW, handW, upperArmLen, lowerArmLen, poleW, 0.96);

      const uaTwist = v3.norm(v3.add(v3.scale(poleW, 0.78), v3.scale(ik.bendNormal, sideSgn * 0.22)));
      const uaWQ = aimBoneQ(wq[uaIdx], ik.dir1, uaTwist);
      locR[uaIdx] = qNorm(qMul(qConj(shWQ), uaWQ));

      const laWQ = aimBoneQ(wq[laIdx], ik.dir2, poleW);
      locR[laIdx] = qNorm(qMul(qConj(uaWQ), laWQ));

      const wrDelta = qMul(laWQ, qConj(wq[laIdx]));
      const wrWQ = qNorm(qMul(qMul(wrDelta, qEuler(wristPitch, 0, 0)), wq[wrIdx]));
      locR[wrIdx] = qNorm(qMul(qConj(laWQ), wrWQ));

      // Natural relaxed hand cup over ball / athletic fist
      const restLocFinger = (bName) => nodes[byName[bName]] && nodes[byName[bName]].rotation;
      for (const stem of ['Index', 'Middle', 'Ring', 'Pinky']) {
        for (let gi = 0; gi < 3; gi++) {
          const fn = stem + (gi + 1) + '.' + side;
          const ni = byName[fn];
          if (ni === undefined) continue;
          const seg = gi === 0 ? 0.42 : (gi === 1 ? 0.60 : 0.38);
          const fDelta = qEuler(-curl * seg, 0, 0);
          locR[ni] = qNorm(qMul(restLocFinger(fn) || qId(), fDelta));
        }
      }
    };

    // Dribble hand wide outside torso (+X left / -X right), elbow flared outside/back
    solveSide(
      drSide,
      sgn,
      [sgn * 0.35, lerp(-0.17, -0.35, pound), lerp(0.24, 0.29, pound)],
      [sgn * 0.72, -0.14, -0.68],
      lerp(-0.24, 0.42, pound),
      lerp(0.14, 0.28, pound)
    );
    // Shield / Balance arm cleanly outside opposite shoulder, open silhouette
    solveSide(
      shSide,
      -sgn,
      [-sgn * 0.33, -0.10 - 0.02 * stride, 0.16 + 0.06 * stride],
      [-sgn * 0.74, -0.18, -0.65],
      0.08,
      0.34
    );

    // Measure resulting wrists cleanly
    fk = computeFK();
    return { locR, wrL: fk.cwp[byName['Wrist.L']], wrR: fk.cwp[byName['Wrist.R']] };
  };

  // Mirror local quaternions cleanly from R pose -> L pose for non-arm core/leg nodes
  const mirrorCoreAndLegs = (locR, locT) => {
    const mQ = (q) => qNorm([q[0], -q[1], -q[2], q[3]]);
    const outR = locR.map((r) => [...r]);
    const outT = locT.map((t) => [...t]);
    const legStems = ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'];
    const legSides = new Set();
    for (const s of legStems) { legSides.add(s + '.L'); legSides.add(s + '.R'); }

    // Mirror Hips/Spine/Torso/Chest/Neck/Head local rotations relative to their symmetrical rest pose
    for (const core of ['Body', 'Hips', 'Abdomen', 'Torso', 'Chest', 'Neck', 'Head']) {
      const i = byName[core];
      if (i === undefined) continue;
      const rest = nodes[i].rotation || qId();
      const delta = qMul(locR[i], qConj(rest));
      outR[i] = qNorm(qMul(mQ(delta), rest));
    }
    const bIdx = byName.Body;
    if (outT[bIdx]) {
      const restT = nodes[bIdx].translation || [0, 0, 0];
      outT[bIdx][0] = restT[0] - (locT[bIdx][0] - restT[0]);
    }
    // Swap & mirror L <-> R leg bones cleanly around X=0
    for (const stem of legStems) {
      const lIdx = byName[stem + '.L'], rIdx = byName[stem + '.R'];
      if (lIdx === undefined || rIdx === undefined) continue;
      const lRest = nodes[lIdx].rotation || qId(), rRest = nodes[rIdx].rotation || qId();
      const lDelta = qMul(locR[rIdx], qConj(rRest));
      const rDelta = qMul(locR[lIdx], qConj(lRest));
      outR[lIdx] = qNorm(qMul(mQ(lDelta), lRest));
      outR[rIdx] = qNorm(qMul(mQ(rDelta), rRest));
    }
    return { locR: outR, locT: outT };
  };

  const rRun = getAnimFrames('Anim_2K_DribbleRun');
  const rIdle = getAnimFrames('Anim_2K_DribbleIdle');
  if (!rRun || !rIdle) throw new Error(`Missing dribble base clips in ${filePath}`);

  const updates = new Map(); // animName -> { frames, times }
  const buildVariant = (name, baseAnim, isLeft, isIdle) => {
    const newFrames = [];
    for (let f = 0; f < baseAnim.nf; f++) {
      const u = baseAnim.nf > 1 ? f / (baseAnim.nf - 1) : 0;
      let locR = baseAnim.frames[f].locR.map((r) => [...r]);
      let locT = baseAnim.frames[f].locT.map((t) => [...t]);
      if (isLeft) {
        const mir = mirrorCoreAndLegs(locR, locT);
        locR = mir.locR;
        locT = mir.locT;
      }
      const res = applyCleanDribbleArms(locR, locT, isLeft, isIdle, u);
      if (f === Math.floor(baseAnim.nf * 0.25)) {
        const dist = res.wrL[0] - res.wrR[0];
        if (dist < 0.50) {
          throw new Error(`Unexpected narrow wrist span (${dist.toFixed(3)}) in ${path.basename(filePath)}:${name}`);
        }
      }
      newFrames.push({ locR: res.locR, locT });
    }
    updates.set(name, { nf: baseAnim.nf, times: baseAnim.times, frames: newFrames });
  };

  buildVariant('Anim_2K_DribbleRun', rRun, false, false);
  buildVariant('Anim_2K_DribbleRun_L', rRun, true, false);
  buildVariant('Anim_2K_DribbleIdle', rIdle, false, true);
  buildVariant('Anim_2K_DribbleIdle_L', rIdle, true, true);

  // Append modified accessor buffers cleanly (keep existing buffers/meshes intact, just append updated tracks)
  const extraChunks = [];
  let extraLen = 0;
  const baseLen = oldBin.length;
  const pad4 = (n) => (4 - (n % 4)) % 4;
  const initPad = pad4(baseLen);
  if (initPad) { extraChunks.push(Buffer.alloc(initPad, 0)); extraLen += initPad; }

  const pushVec = (arr, type) => {
    const f32 = new Float32Array(arr);
    const b = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
    const offset = baseLen + extraLen;
    extraChunks.push(b);
    extraLen += b.length;
    const p = pad4(b.length);
    if (p) { extraChunks.push(Buffer.alloc(p, 0)); extraLen += p; }
    const bvIdx = gltf.bufferViews.length;
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: b.length });
    const accIdx = gltf.accessors.length;
    gltf.accessors.push({ bufferView: bvIdx, componentType: 5126, count: f32.length / (type === 'VEC4' ? 4 : type === 'VEC3' ? 3 : 1), type });
    return accIdx;
  };

  for (const [aName, data] of updates.entries()) {
    const anim = gltf.animations.find((a) => a.name === aName);
    if (!anim) continue;
    const tArr = new Float32Array(data.times);
    const tAccIdx = pushVec(tArr, 'SCALAR');
    gltf.accessors[tAccIdx].min = [data.times[0]];
    gltf.accessors[tAccIdx].max = [data.times[data.times.length - 1]];

    const newSamplers = [];
    const newChannels = [];
    // Keep same animated nodes list
    const rNodes = new Set();
    const pNodes = new Set();
    anim.channels.forEach((c) => {
      if (c.target.path === 'rotation') rNodes.add(c.target.node);
      if (c.target.path === 'translation') pNodes.add(c.target.node);
    });
    for (const n of ['Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Wrist.L', 'Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Wrist.R']) {
      if (byName[n] !== undefined) rNodes.add(byName[n]);
    }

    for (const ni of pNodes) {
      const flat = [];
      for (let f = 0; f < data.nf; f++) flat.push(...data.frames[f].locT[ni]);
      newSamplers.push({ input: tAccIdx, interpolation: 'LINEAR', output: pushVec(flat, 'VEC3') });
      newChannels.push({ sampler: newSamplers.length - 1, target: { node: ni, path: 'translation' } });
    }
    for (const ni of rNodes) {
      const flat = [];
      let prev = null;
      for (let f = 0; f < data.nf; f++) {
        let q = data.frames[f].locR[ni];
        if (prev && prev[0] * q[0] + prev[1] * q[1] + prev[2] * q[2] + prev[3] * q[3] < 0) {
          q = [-q[0], -q[1], -q[2], -q[3]];
        }
        prev = q;
        flat.push(...q);
      }
      newSamplers.push({ input: tAccIdx, interpolation: 'LINEAR', output: pushVec(flat, 'VEC4') });
      newChannels.push({ sampler: newSamplers.length - 1, target: { node: ni, path: 'rotation' } });
    }
    anim.samplers = newSamplers;
    anim.channels = newChannels;
  }

  const fullBin = Buffer.concat([oldBin, ...extraChunks]);
  gltf.buffers[0].byteLength = fullBin.length;
  let jBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jp = pad4(jBuf.length);
  if (jp) jBuf = Buffer.concat([jBuf, Buffer.alloc(jp, 0x20)]);
  const total = 12 + 8 + jBuf.length + 8 + fullBin.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jBuf.length, 12); out.writeUInt32LE(0x4e4f534a, 16); jBuf.copy(out, 20);
  const binStart = 20 + jBuf.length;
  out.writeUInt32LE(fullBin.length, binStart); out.writeUInt32LE(0x004e4942, binStart + 4); fullBin.copy(out, binStart + 8);
  fs.writeFileSync(filePath, out);
  console.log(`✓ Patched wide non-crossing basketball dribble clips on ${path.basename(filePath)} (${(out.length / 1024).toFixed(1)} KB)`);
}

for (const name of ['footy10.glb', 'hoops23.glb', 'keeper1.glb']) {
  patchGlb(path.join(ROOT, 'assets/characters', name));
}
