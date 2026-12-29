// Lightweight 3D Math, Skeletal IK/FK Solver & Figure Bone Skinning for Diana Cursor
(function (global) {
  const PI = Math.PI;
  const D = PI / 180;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  };

  const V = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ],
    len: (a) => Math.hypot(a[0], a[1], a[2]),
    norm: (a) => {
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      return [a[0] / l, a[1] / l, a[2] / l];
    },
  };

  // Column-major 4x4 matrices (WebGL native layout)
  const M = {
    I: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    T: (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1],
    S: (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1],
    RX: (a) => {
      const c = Math.cos(a), s = Math.sin(a);
      return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
    },
    RY: (a) => {
      const c = Math.cos(a), s = Math.sin(a);
      return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    },
    RZ: (a) => {
      const c = Math.cos(a), s = Math.sin(a);
      return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    },
    mul: (a, b) => {
      const o = new Array(16);
      for (let c = 0; c < 4; c++) {
        const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
        o[c * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
      }
      return o;
    },
    chain: (...ms) => {
      let r = ms[0];
      for (let i = 1; i < ms.length; i++) r = M.mul(r, ms[i]);
      return r;
    },
    pt: (m, x, y, z) => [
      m[0] * x + m[4] * y + m[8] * z + m[12],
      m[1] * x + m[5] * y + m[9] * z + m[13],
      m[2] * x + m[6] * y + m[10] * z + m[14],
    ],
    dir: (m, x, y, z) => [
      m[0] * x + m[4] * y + m[8] * z,
      m[1] * x + m[5] * y + m[9] * z,
      m[2] * x + m[6] * y + m[10] * z,
    ],
    idir: (m, x, y, z) => [
      m[0] * x + m[1] * y + m[2] * z,
      m[4] * x + m[5] * y + m[6] * z,
      m[8] * x + m[9] * y + m[10] * z,
    ],
  };

  const REST = {
    rx: 0, ry: 0, rz: 0, ryaw: 0, rpitch: 0, rroll: 0, rpv: 0,
    hy: 0, hz: 0, hp: 0, hyaw: 0, hr: 0,
    cp: 0, cyaw: 0, cr: 0,
    np: -6, nyaw: 0, nr: 0, sq: 1,
    aLs: 6, aLo: 20, aLe: 14, aRs: 6, aRo: 20, aRe: 14,
    hLx: 0.1, hLy: 0.1, hLz: 0.6, hLw: 0, hRx: -0.1, hRy: 0.1, hRz: 0.6, hRw: 0,
    eLx: 0.9, eLy: 0.1, eLz: -0.5, eRx: -0.9, eRy: 0.1, eRz: -0.5,
    fLx: 0.165, fLy: 0.1, fLz: 0, fLp: 0, fRx: -0.165, fRy: 0.1, fRz: 0, fRp: 0,
    hammerS: 0, hammerP: 0, hammerY: 0, hammerR: 0,
    panS: 0, panP: 0, panY: 0, panR: 0,
    donutS: 0, donutP: 0,
    bowlS: 0, bowlP: 0, bowlR: 0,
    chopS: 0, chopP: 0, chopY: 0, chopR: 0,
    dizzyEyeS: 0, dazeEyeS: 0, droolS: 0, droolR: 0,
  };

  const BASE_DIMS = {
    neck: 1.12, hip: 0.44, waist: 0.8,
    shoulder: [0.225, 0.235], arm: [0.27, 0.25], leg: [0.18, 0.175],
    hipX: 0.155, height: 2.72,
  };

  const SEG = {
    root: 0, hips: 1, chest: 2, head: 3,
    upL: 4, foL: 5, haL: 6, upR: 7, foR: 8, haR: 9,
    thL: 10, shL: 11, ftL: 12, thR: 13, shR: 14, ftR: 15,
    wand: 16, book: 17, leaf: 18,
  };
  const FIXED = 19;
  const MAX_BONES = 40;

  function buildDims(meshDef) {
    const A = meshDef.joints;
    const sh = A.shoulder, el = A.elbow, wr = A.wrist;
    const hip = A.hip[1] + 0.02;
    const waist = lerp(hip, sh[1], 0.42);
    const neck = A.neck[1];
    const a1 = V.len(V.sub(el, sh));
    const a2 = V.len(V.sub(wr, el)) + (A.palm || 0.1);
    const thigh = V.len(V.sub(A.knee, A.hip));
    const shin = V.len(V.sub(A.ankle, A.knee));
    // Exact straight-leg scaling: leg[0] + leg[1] === hip - 0.115 so standing legs are 100% straight!
    const legScale = (hip - 0.115) / Math.max(1e-4, thigh + shin);
    const long = hip / 0.44;
    const fit = Object.assign({
      head: (2.72 - neck) * 0.95,
      wide: clamp((sh[0] + a1 + a2) / 0.745, 0.9, 1.7),
      arm: 0,
      stride: clamp(long * 0.62, 0.8, 1.6),
      foot: Math.max(A.hip[0], 0.09),
      lift: clamp(long * 0.6, 0.9, 1.5),
    }, meshDef.fit || {});
    if (meshDef.belly) {
      const [c, r] = meshDef.belly;
      fit.out = (x, y, z) => {
        const b = Math.max(0, 1 - ((y - c[1]) / r[1]) ** 2);
        if (!b) return [x, z];
        const w = Math.sqrt(b);
        const k = Math.hypot((x - c[0]) / (r[0] * w), (z - c[2]) / (r[2] * w));
        return k < 1 && k > 0.05 ? [c[0] + (x - c[0]) / k, c[2] + (z - c[2]) / k] : [x, z];
      };
    }
    return {
      hip, waist, neck,
      shoulder: [sh[0], sh[1] - waist],
      arm: [a1, a2],
      leg: [thigh * legScale, shin * legScale],
      hipX: A.hip[0],
      height: 2.72,
      fit,
    };
  }

  function makeYMap(G) {
    const B = BASE_DIMS;
    const K = [
      [0, 0],
      [0.1, 0.1],
      [B.hip, G.hip],
      [B.waist + B.shoulder[1], G.waist + G.shoulder[1]],
      [B.neck, G.neck],
      [B.neck + 1.24, G.neck + G.fit.head],
    ];
    return (y) => {
      let i = 1;
      while (i < K.length - 1 && y > K[i][0]) i++;
      const [a, b] = [K[i - 1], K[i]];
      return b[1] + ((y - b[0]) * (b[1] - a[1])) / (b[0] - a[0]);
    };
  }

  function fitPose(p, G) {
    const f = G.fit;
    if (!f) return p;
    const q = Object.assign({}, p);
    const Y = (G._yMap = G._yMap || makeYMap(G));
    const B = BASE_DIMS;
    q.hy = Y(B.hip + p.hy) - G.hip;
    for (const [k, s] of [['L', 1], ['R', -1]]) {
      const h = 'h' + k;
      const up = smooth((p[h + 'y'] - 1.05) / 0.4);
      q[h + 'x'] = p[h + 'x'] * lerp(1, f.wide, up);
      q[h + 'y'] = Y(p[h + 'y']);
      q['a' + k + 'o'] += f.arm;
      q['f' + k + 'x'] = p['f' + k + 'x'] + s * (f.foot ? f.foot - 0.165 : G.hipX - B.hipX);
      q['f' + k + 'y'] = f.lift ? 0.1 + (p['f' + k + 'y'] - 0.1) * f.lift : Y(p['f' + k + 'y']);
      q['f' + k + 'z'] = p['f' + k + 'z'] * f.stride;
    }
    if (f.out) {
      for (const h of ['hL', 'hR']) {
        [q[h + 'x'], q[h + 'z']] = f.out(q[h + 'x'], q[h + 'y'], q[h + 'z']);
      }
    }
    return q;
  }

  function ik(S, H, l1, l2, pole, max = 1) {
    let d = V.sub(H, S), L = V.len(d);
    const full = l1 + l2;
    if (L > full * 0.999) {
      const k = Math.min(max, (L / full) * 1.001);
      l1 *= k;
      l2 *= k;
    }
    const mx = (l1 + l2) * 0.999;
    if (L > mx) {
      d = V.mul(d, mx / L);
      L = mx;
      H = V.add(S, d);
    }
    if (L < 0.02) L = 0.02;
    const n = V.norm(d);
    const a = clamp((l1 * l1 - l2 * l2 + L * L) / (2 * L), -l1, l1);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    let p = V.sub(pole, V.mul(n, V.dot(pole, n)));
    if (V.len(p) < 1e-3) p = [0, 0, 1];
    return [V.add(V.add(S, V.mul(n, a)), V.mul(V.norm(p), h)), H];
  }

  const lin = (m) => {
    const o = m.slice();
    o[12] = o[13] = o[14] = 0;
    return o;
  };

  function swingRot(a, b) {
    const c = clamp(V.dot(a, b), -1, 1);
    if (c < -0.9999) return M.RX(PI);
    const v = V.cross(a, b);
    const k = 1 / (1 + c);
    const [x, y, z] = v;
    return [
      c + k * x * x, k * x * y + z, k * x * z - y, 0,
      k * x * y - z, c + k * y * y, k * y * z + x, 0,
      k * x * z + y, k * y * z - x, c + k * z * z, 0,
      0, 0, 0, 1,
    ];
  }

  function along(d, s) {
    const k = s - 1, [x, y, z] = d;
    return [
      1 + k * x * x, k * x * y, k * x * z, 0,
      k * x * y, 1 + k * y * y, k * y * z, 0,
      k * x * z, k * y * z, 1 + k * z * z, 0,
      0, 0, 0, 1,
    ];
  }

  function limbBone(a0, b0, a1, b1, R) {
    const d = V.sub(b0, a0);
    const r = M.dir(R, d[0], d[1], d[2]);
    const l0 = V.len(r) || 1e-6;
    const e = V.sub(b1, a1);
    const l1 = V.len(e) || 1e-6;
    const dir = V.mul(e, 1 / l1);
    const Q = M.mul(swingRot(V.mul(r, 1 / l0), dir), R);
    const mat = M.chain(M.T(a1[0], a1[1], a1[2]), along(dir, l1 / l0), Q, M.T(-a0[0], -a0[1], -a0[2]));
    return [mat, Q];
  }

  function solveJoints(p, G) {
    const J = {};
    const sq = Math.max(0.5, p.sq || 1);
    const root = (J.root = M.chain(
      M.T(p.rx, p.ry + p.rpv, p.rz),
      M.RY(p.ryaw * D),
      M.RX(p.rpitch * D),
      M.RZ(p.rroll * D),
      M.T(0, -p.rpv, 0),
      M.S(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq))
    ));
    const hips = (J.hips = M.chain(root, M.T(0, G.hip + p.hy, p.hz), M.RY(p.hyaw * D), M.RX(p.hp * D), M.RZ(p.hr * D)));
    const chest = (J.chest = M.chain(hips, M.T(0, G.waist - G.hip, 0), M.RY(p.cyaw * D), M.RX(p.cp * D), M.RZ(p.cr * D)));
    J.head = M.chain(chest, M.T(0, G.neck - G.waist, 0), M.RY(p.nyaw * D), M.RX(p.np * D), M.RZ(p.nr * D));

    const [A1, A2] = G.arm;
    const [L1, L2] = G.leg;
    for (const [k, s] of [['L', 1], ['R', -1]]) {
      const sh = M.pt(chest, s * G.shoulder[0], G.shoulder[1], 0);
      const ad = (a, o) => M.dir(chest, s * Math.sin(o * D), -Math.cos(o * D) * Math.cos(a * D), Math.cos(o * D) * Math.sin(a * D));
      const e0 = V.add(sh, V.mul(ad(p['a' + k + 's'], p['a' + k + 'o']), A1));
      const h0 = V.add(e0, V.mul(ad(p['a' + k + 's'] + p['a' + k + 'e'], p['a' + k + 'o'] * 0.88), A2));
      const w = clamp(p['h' + k + 'w'] || 0, 0, 1);
      let e = e0, hnd = h0;
      if (w > 0.001) {
        const tgt = M.pt(root, p['h' + k + 'x'], p['h' + k + 'y'], p['h' + k + 'z']);
        const [e1, h1] = ik(sh, tgt, A1, A2, M.dir(chest, p['e' + k + 'x'], p['e' + k + 'y'], p['e' + k + 'z']), 2.4);
        e = V.mix(e0, e1, w);
        hnd = V.mix(h0, h1, w);
      }
      J['sh' + k] = sh;
      J['el' + k] = e;
      J['ha' + k] = hnd;

      const hp = M.pt(hips, s * G.hipX, -0.02, 0);
      const ft = M.pt(root, p['f' + k + 'x'], p['f' + k + 'y'], p['f' + k + 'z']);
      const [kn, an] = ik(hp, ft, L1, L2, M.dir(hips, s * 0.15, 0, 1), 1.35);
      J['hp' + k] = hp;
      J['kn' + k] = kn;
      J['an' + k] = an;
      J['ft' + k] = M.chain(M.T(an[0], an[1], an[2]), lin(root), M.RY(s * 6 * D), M.RX(p['f' + k + 'p'] * D));
    }
    return J;
  }

  function createBoneComputer(meshDef) {
    const A = meshDef.joints;
    const dims = buildDims(meshDef);
    const hip = dims.hip;
    const waist = dims.waist;
    const sh = A.shoulder;
    const arm = dims.arm;
    const rise = A.ankle[1] - 0.1;
    const SW = (meshDef.swings || []).slice(0, MAX_BONES - FIXED);
    const out = new Float32Array(MAX_BONES * 16);
    const flip = (pt, s) => [pt[0] * s, pt[1], pt[2]];
    const zero = M.S(0, 0, 0);

    function compute(poseIn, yawRad) {
      let psi = ((yawRad || 0) + (poseIn.ryaw || 0) * D) % (2 * PI);
      if (psi > PI) psi -= 2 * PI;
      if (psi < -PI) psi += 2 * PI;
      const p = fitPose(poseIn, dims);
      const look = clamp(-psi * 0.40, -0.34, 0.34) * (1 - smooth((Math.abs(psi) - 1.75) / 0.9));
      p.nyaw = (p.nyaw || 0) + look / D;

      const J = solveJoints(p, dims);
      const put = (k, q) => out.set(q, k * 16);
      for (let i = 0; i < MAX_BONES; i++) put(i, J.root);
      put(SEG.hips, M.mul(J.hips, M.T(0, -hip, 0)));
      put(SEG.chest, M.mul(J.chest, M.T(0, -waist, 0)));
      put(SEG.head, M.mul(J.head, M.T(0, -A.neck[1], 0)));

      for (const [k, s] of [['L', 1], ['R', -1]]) {
        const C = lin(J.chest);
        const S0 = flip(sh, s), E0 = flip(A.elbow, s), W0 = flip(A.wrist, s);
        const off = M.dir(C, 0, 0, sh[2]);
        const S1 = V.add(J['sh' + k], off);
        const E1 = V.add(J['el' + k], off);
        const H1 = V.add(J['ha' + k], V.mul(off, 1 - clamp(p['h' + k + 'w'] || 0, 0, 1)));
        const fore = V.sub(H1, E1);
        const W1 = V.add(E1, V.mul(fore, 1 - A.palm / arm[1]));
        const [u, Q] = limbBone(S0, E0, S1, E1, C);
        const [f1, Q1] = limbBone(E0, W0, E1, W1, Q);
        put(SEG['up' + k], u);
        put(SEG['fo' + k], f1);
        put(SEG['ha' + k], M.chain(M.T(W1[0], W1[1], W1[2]), Q1, M.T(-W0[0], -W0[1], -W0[2])));

        const R = lin(J.hips);
        const up = M.dir(lin(J.root), 0, rise, 0);
        const P0 = flip(A.hip, s), K0 = flip(A.knee, s), A0 = flip(A.ankle, s);
        const z = M.dir(R, 0, 0, A.hip[2]);
        const P1 = V.add(J['hp' + k], z);
        const K1 = V.add(V.add(J['kn' + k], V.mul(up, dims.leg[0] / (dims.leg[0] + dims.leg[1]))), z);
        const A1 = V.add(V.add(J['an' + k], up), M.dir(lin(J.root), 0, 0, A.ankle[2]));
        const [t, Q2] = limbBone(P0, K0, P1, K1, R);
        const [c] = limbBone(K0, A0, K1, A1, Q2);
        put(SEG['th' + k], t);
        put(SEG['sh' + k], c);
        put(SEG['ft' + k], M.chain(M.T(A1[0], A1[1], A1[2]), lin(J['ft' + k]), M.RY(-s * 6 * D), M.T(-A0[0], -A0[1], -A0[2])));
      }
      put(SEG.wand, zero);
      put(SEG.book, zero);
      put(SEG.leaf, zero);

      SW.forEach((w, i) => {
        const P = Array.from(out.subarray(w.on * 16, w.on * 16 + 16));
        const a = [0, 0, 0];
        if (w.by) {
          for (const k in w.by) {
            const v = w.by[k], val = p[k] || 0;
            a[0] += (v[0] || 0) * val;
            a[1] += (v[1] || 0) * val;
            a[2] += (v[2] || 0) * val;
          }
        }
        if (w.g) {
          const g = M.idir(P, 0, -1, 0);
          a[0] += clamp(Math.atan2(-g[2], Math.max(0.05, -g[1])) / D, -60, 100) * w.g[0];
          a[2] += clamp(Math.atan2(g[0], Math.max(0.2, -g[1])) / D, -60, 60) * w.g[1];
        }
        if (w.lim) {
          w.lim.forEach(([lo, hi], d) => { a[d] = clamp(a[d], lo, hi); });
        }
        const z = w.size ? Math.max(0, p[w.size] || 0) : 1;
        const m = M.chain(
          P,
          M.T(w.at[0], w.at[1], w.at[2]),
          M.RY(a[1] * D),
          M.RZ(a[2] * D),
          M.RX(a[0] * D),
          M.S(z, z, z),
          M.T(-w.at[0], -w.at[1], -w.at[2])
        );
        put(FIXED + i, m);
      });

      return { bones: out, J, dims };
    }

    return { compute, dims };
  }

  function mixPose(a, b, t) {
    const o = {};
    for (const k in REST) {
      const va = Number.isFinite(a[k]) ? a[k] : REST[k];
      const vb = Number.isFinite(b[k]) ? b[k] : REST[k];
      o[k] = va + (vb - va) * t;
    }
    return o;
  }

  global.DianaMath = { M, V, clamp, lerp, smooth, REST, mixPose, createBoneComputer, PI, D };
})(window);
