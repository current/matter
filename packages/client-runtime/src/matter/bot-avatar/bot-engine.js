/* oxlint-disable -- Vendored compiled JavaScript. The typed adapter and declaration file are linted separately. */
// Vendored from current/bot-engine src/bot-engine.js. Expose the DOM-free state player for native clients.
var EP = (e) => ({ x: e, v: 0, t: e }),
  DP = (e, t, n, r) => {
    ((e.v += (-2 * n * t * e.v - t * t * (e.x - e.t)) * r),
      (e.x += e.v * r),
      (Number.isFinite(e.x) && Number.isFinite(e.v)) || ((e.x = e.t), (e.v = 0)));
  },
  OP = 1 / 120,
  kP = (e) => Math.max(1, Math.ceil(e / OP)),
  G = (e, t, n) => Math.min(n, Math.max(t, e)),
  AP = (e) => (e < 0.5 ? 4 * e * e * e : 1 - (-2 * e + 2) ** 3 / 2),
  jP = (e) => 1 - (1 - e) ** 3,
  MP = (e) => 1 + 2.70158 * (e - 1) ** 3 + 1.70158 * (e - 1) ** 2,
  NP = (e) => e * e * (3 - 2 * e),
  PP = [0.42, 0, 0.58, 1],
  FP = [0.4, 0.06, 0.18, 1],
  IP = 0.28,
  LP = 0.35,
  RP = 0.26,
  zP = 4.25 / 60,
  BP = 2 / 60,
  VP = 1.06;
function HP(e, t, n) {
  let r = 1 - e;
  return 3 * r * r * e * t + 3 * r * e * e * n + e * e * e;
}
function UP(e, t, n) {
  let r = 1 - e;
  return 3 * r * r * t + 6 * r * e * (n - t) + 3 * e * e * (1 - n);
}
function WP(e, t) {
  let [n, r, i, a] = t,
    o = e;
  for (let t = 0; t < 8; t++) {
    let t = HP(o, n, i) - e,
      r = UP(o, n, i);
    if (Math.abs(t) < 1e-6 || Math.abs(r) < 1e-6) break;
    o = Math.min(1, Math.max(0, o - t / r));
  }
  return HP(o, r, a);
}
function GP(e) {
  let t = Math.min(1, Math.max(0, e));
  return t * t * (3 - 2 * t);
}
function KP(e, t) {
  let n = Math.min(0.28, (e ? BP : zP) / Math.max(t, 0.05)),
    r = (1 - n) * 0.42;
  return { u1: r, u2: r + n };
}
function qP(e) {
  let t = Math.min(1, Math.max(0, e));
  if (t < 0.7) {
    let e = t / 0.7;
    return (1 - (1 - e) * (1 - e)) * VP;
  }
  return VP + -0.06000000000000005 * GP((t - 0.7) / 0.3);
}
function JP(e, { u1: t, u2: n }) {
  return e < t ? GP(e / t) : e <= n ? 1 : 1 - GP((e - n) / Math.max(1e-6, 1 - n));
}
var YP = Math.PI / 180;
function XP(e, t, n) {
  let r = Math.min(1, Math.max(0, (n - e) / (t - e)));
  return r * r * (3 - 2 * r);
}
function ZP(e, t) {
  return [
    e[0] * t[0] - e[1] * t[1] - e[2] * t[2] - e[3] * t[3],
    e[0] * t[1] + e[1] * t[0] + e[2] * t[3] - e[3] * t[2],
    e[0] * t[2] - e[1] * t[3] + e[2] * t[0] + e[3] * t[1],
    e[0] * t[3] + e[1] * t[2] - e[2] * t[1] + e[3] * t[0],
  ];
}
function QP(e, t) {
  let n = Math.sin(t / 2);
  return [Math.cos(t / 2), e[0] * n, e[1] * n, e[2] * n];
}
function $P(e) {
  let t = Math.hypot(e[0], e[1], e[2], e[3]) || 1;
  return [e[0] / t, e[1] / t, e[2] / t, e[3] / t];
}
function eF(e, t) {
  return $P([
    1 + (e[0] * t[0] + e[1] * t[1] + e[2] * t[2]),
    e[1] * t[2] - e[2] * t[1],
    e[2] * t[0] - e[0] * t[2],
    e[0] * t[1] - e[1] * t[0],
  ]);
}
function tF(e) {
  let [t, n, r, i] = e;
  return [
    1 - 2 * (r * r + i * i),
    2 * (n * r - t * i),
    2 * (n * i + t * r),
    2 * (n * r + t * i),
    1 - 2 * (n * n + i * i),
    2 * (r * i - t * n),
    2 * (n * i - t * r),
    2 * (r * i + t * n),
    1 - 2 * (n * n + r * r),
  ];
}
function nF(e, t, n) {
  return ZP(QP([0, 0, 1], n), ZP(QP([0, 1, 0], t), QP([1, 0, 0], e)));
}
function rF(e) {
  let t = e[0],
    n = e[3],
    r = e[5],
    i = e[4],
    a = e[6],
    o = e[7],
    s = e[8],
    c = Math.max(-1, Math.min(1, -a)),
    l = Math.asin(c);
  return Math.abs(c) > 0.999999
    ? [Math.atan2(-r, i), l, 0]
    : [Math.atan2(o, s), l, Math.atan2(n, t)];
}
function iF(e) {
  return rF(tF(e));
}
function aF(e, t) {
  return [
    e[0] * t[0] + e[1] * t[1] + e[2] * t[2],
    e[3] * t[0] + e[4] * t[1] + e[5] * t[2],
    e[6] * t[0] + e[7] * t[1] + e[8] * t[2],
  ];
}
var oF = 0.1305,
  sF = [
    {
      A: [0.01722, 0.45638, 0.88962],
      B: [0.186, 0.20949, 0.95996],
      N: [0.82924, 0.4906, -0.26773],
    },
    {
      A: [0.48863, 0.67924, 0.54762],
      B: [0.65674, 0.43195, 0.61815],
      N: [0.60389, 0.18972, -0.77416],
    },
  ];
function cF(e) {
  let t = Math.hypot(e[0], e[1], e[2]) || 1;
  return [e[0] / t, e[1] / t, e[2] / t];
}
var lF = (() => {
    let e = [0, 0, 0];
    for (let { A: t, B: n } of sF) {
      let r = cF([t[0] + n[0], t[1] + n[1], t[2] + n[2]]);
      e = [e[0] + r[0], e[1] + r[1], e[2] + r[2]];
    }
    return cF(e);
  })(),
  uF = (() => {
    let e = eF(lF, [0, 0, 1]),
      t = tF(e),
      n = 0,
      r = 0;
    for (let { A: e, B: i } of sF) {
      let a = aF(t, [i[0] - e[0], i[1] - e[1], i[2] - e[2]]);
      ((n += a[0]), (r += a[1]));
    }
    return ZP(
      QP(
        [0, 0, 1],
        ((((Math.PI / 2 - Math.atan2(r, n) + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) -
          Math.PI / 2,
      ),
      e,
    );
  })(),
  dF = (() => {
    let e = tF(uF);
    return sF.map(({ A: t, B: n, N: r }) => ({ A: aF(e, t), B: aF(e, n), N: aF(e, r) }));
  })(),
  fF = [uF[0], -uF[1], -uF[2], -uF[3]],
  pF = (() => {
    let e = ({ A: e, B: t }) => {
        let n = cF([e[0] + t[0], e[1] + t[1], e[2] + t[2]]),
          r = t[0] * n[0] + t[1] * n[1] + t[2] * n[2],
          i = cF([t[0] - r * n[0], t[1] - r * n[1], t[2] - r * n[2]]);
        i[1] < 0 && (i = [-i[0], -i[1], -i[2]]);
        let a = [n[1] * i[2] - n[2] * i[1], n[2] * i[0] - n[0] * i[2], n[0] * i[1] - n[1] * i[0]];
        return (a[0] * n[0] < 0 && (a = [-a[0], -a[1], -a[2]]), { M: n, T: i, C: a });
      },
      [t, n] = dF;
    if (t == null || n == null) throw Error(`Engine defines exactly two eye capsules`);
    return [e(t), e(n)];
  })(),
  mF =
    `sphere.cloud.square.sparkle.clover.heartChubby.starFlower.teardrop.tablet.wedge.house.star6.pebble.bean.egg.squircle.capsule.cylinder.hex.gem.crystal.shield.dome.arch.leaf.pumpkin.turkey.snowflake`.split(
      `.`,
    ),
  hF = new Set([`pumpkin`, `snowflake`]),
  gF = { snowflake: `#8FA8C8` },
  _F = [
    `neutral`,
    `happy`,
    `surprised`,
    `sad`,
    `sleepy`,
    `squinted`,
    `calm`,
    `inspecting`,
    `confused`,
  ],
  vF = 0.26,
  yF = 18,
  bF = new Map([
    [`thinking`, `sad`],
    [`strange`, `inspecting`],
    [`angry`, `neutral`],
    [`inspect`, `inspecting`],
    [`squint`, `squinted`],
    [`idle`, `neutral`],
    [`smile`, `happy`],
    [`sleep`, `sleepy`],
  ]),
  xF = new Set([`sad`, `happy`, `confused`, `squinted`, `sleepy`]);
function SF(e, t) {
  return [e[t * 6], e[t * 6 + 1]];
}
function CF(e, t, n) {
  let r = n ? 4 : 2;
  return [e[t * 6] + e[t * 6 + r], e[t * 6 + 1] + e[t * 6 + r + 1]];
}
function wF(e) {
  let t = [],
    n = (e, n, r, i, a) => {
      for (let o = a; o < 11; o++) {
        let a = o / 10,
          s = 1 - a,
          c = s * s * s,
          l = 3 * s * s * a,
          u = 3 * s * a * a,
          d = a * a * a;
        t.push([
          c * e[0] + l * n[0] + u * r[0] + d * i[0],
          c * e[1] + l * n[1] + u * r[1] + d * i[1],
        ]);
      }
    };
  return (
    n(SF(e, 0), CF(e, 0, !0), CF(e, 1, !1), SF(e, 1), 0),
    n(SF(e, 1), CF(e, 1, !0), CF(e, 2, !1), SF(e, 2), 1),
    t
  );
}
function TF({ p0: e, p1: t, p2: n, isArc: r }) {
  let [i, a] = e,
    [o, s] = t,
    [c, l] = n,
    u = Array(yF).fill(0),
    d = (e, t) => {
      ((u[e * 6] = t[0]), (u[e * 6 + 1] = t[1]));
    },
    f = (e, t) => {
      ((u[e * 6 + 2] = t[0] - u[e * 6]), (u[e * 6 + 3] = t[1] - u[e * 6 + 1]));
    },
    p = (e, t) => {
      ((u[e * 6 + 4] = t[0] - u[e * 6]), (u[e * 6 + 5] = t[1] - u[e * 6 + 1]));
    };
  if (r) {
    let e = 2 * (i * (s - l) + o * (l - a) + c * (a - s));
    if (Math.abs(e) > 1e-9) {
      let t = i * i + a * a,
        n = o * o + s * s,
        r = c * c + l * l,
        m = (t * (s - l) + n * (l - a) + r * (a - s)) / e,
        h = (t * (c - o) + n * (i - c) + r * (o - i)) / e,
        g = Math.hypot(i - m, a - h),
        _ = Math.atan2(a - h, i - m),
        v = Math.atan2(l - h, c - m),
        y = Math.atan2(s - h, o - m),
        b = Math.PI * 2,
        x = (v - _ + b) % b,
        S = (y - _ + b) % b <= x ? x : x - b,
        C = (e) => [m + g * Math.cos(e), h + g * Math.sin(e)],
        w = (e) => [-Math.sin(e), Math.cos(e)],
        T = S / 2,
        E = (4 / 3) * Math.tan(T / 4) * g,
        D = [_, _ + T, _ + S];
      for (let e = 0; e < 3; e++) {
        let t = C(D[e]),
          n = w(D[e]);
        (d(e, t),
          e > 0 && f(e, [t[0] - E * n[0], t[1] - E * n[1]]),
          e < 2 && p(e, [t[0] + E * n[0], t[1] + E * n[1]]));
      }
      return u;
    }
    let t = [(i + c) / 2, (a + l) / 2];
    return (
      d(0, [i, a]),
      d(1, t),
      d(2, [c, l]),
      p(0, [i + (t[0] - i) / 3, a + (t[1] - a) / 3]),
      f(1, [t[0] - (t[0] - i) / 3, t[1] - (t[1] - a) / 3]),
      p(1, [t[0] + (c - t[0]) / 3, t[1] + (l - t[1]) / 3]),
      f(2, [c - (c - t[0]) / 3, l - (l - t[1]) / 3]),
      u
    );
  }
  let m = [(i + o) / 2, (a + s) / 2],
    h = [(o + c) / 2, (s + l) / 2],
    g = [(m[0] + h[0]) / 2, (m[1] + h[1]) / 2];
  return (
    d(0, [i, a]),
    d(1, g),
    d(2, [c, l]),
    p(0, [i + (2 / 3) * (m[0] - i), a + (2 / 3) * (m[1] - a)]),
    f(1, [g[0] + (2 / 3) * (m[0] - g[0]), g[1] + (2 / 3) * (m[1] - g[1])]),
    p(1, [g[0] + (2 / 3) * (h[0] - g[0]), g[1] + (2 / 3) * (h[1] - g[1])]),
    f(2, [c + (2 / 3) * (h[0] - c), l + (2 / 3) * (h[1] - l)]),
    u
  );
}
function EF(e, t, n, r, i) {
  let a = TF(r);
  return {
    off: e,
    tilt: t,
    wid: n,
    lidY: 1,
    oval: i,
    ovalMix: 0,
    pts: wF(a),
    path: a,
    fillRing: null,
  };
}
function DF(e, t, n, r, i) {
  let a = Math.max(0, (t - e) / 2),
    o = (n * Math.PI) / 180,
    s = Math.sin(o) * a,
    c = Math.cos(o) * a;
  return EF(r, i, e / 2, { p0: [-s, -c], p1: [0, 0], p2: [s, c], isArc: !1 }, [0, 0]);
}
function OF(e, t, n, r) {
  return DF(e, t, n, [r, 0], 0);
}
function kF(e, t, n) {
  let r = { p0: [-e, 0], p1: [0, 0], p2: [e, 0], isArc: !1 };
  return EF([n, 0], 0, t, r, [e, t]);
}
function AF(e) {
  return [e, e];
}
var jF = {
  neutral: AF(OF(vF, 0.57, 0, 0)),
  happy: AF(
    EF(
      [0.03, 0.03],
      0,
      oF,
      { p0: [0.16, -0.04], p1: [0, 0.12], p2: [-0.16, -0.04], isArc: !0 },
      [0, 0],
    ),
  ),
  surprised: AF(OF(0.42, 0.86, 0, 0.03)),
  inspecting: [OF(0.54, 0.54, 0, 0.04), OF(0.36, 0.36, 0, 0.04)],
  sad: AF(OF(vF, 0.5, -28, -0.05)),
  sleepy: AF(
    EF(
      [0.01, 0],
      0,
      vF / 2,
      { p0: [-0.11, 0.025], p1: [0, -0.05], p2: [0.11, 0.025], isArc: !1 },
      [0, 0],
    ),
  ),
  squinted: AF(OF(vF, 0.5, 90, 0.01)),
  calm: AF(kF(0.296, 0.247, 0.05)),
  confused: AF(
    EF(
      [-0.1, 0],
      0,
      oF,
      { p0: [0.01, 0.16], p1: [-0.17, 0], p2: [0.01, -0.16], isArc: !1 },
      [0, 0],
    ),
  ),
};
function MF(e) {
  return _F.some((t) => t === e);
}
function NF(e) {
  let t = e.trim().toLowerCase(),
    n = bF.get(t) ?? t;
  return MF(n) ? n : `neutral`;
}
function PF(e) {
  return xF.has(e);
}
function FF(e) {
  return !PF(e) && !jF[e].some(RF);
}
function IF(e, t) {
  return [t(e[0], 0), t(e[1], 1)];
}
function LF(e) {
  return { ...e, ovalMix: 0 };
}
function RF(e) {
  return e.oval[0] > 1e-4 && e.oval[1] > 1e-4;
}
function zF(e) {
  if (RF(e) || e.pts.length < 3) return !1;
  let t = e.pts[0],
    n = e.pts[e.pts.length - 1],
    r = n[0] - t[0],
    i = n[1] - t[1],
    a = r * r + i * i;
  if (a < 1e-8) return !1;
  let o = 0;
  for (let n of e.pts) {
    let e = ((n[0] - t[0]) * r + (n[1] - t[1]) * i) / a,
      s = t[0] + e * r,
      c = t[1] + e * i,
      l = Math.hypot(n[0] - s, n[1] - c);
    l > o && (o = l);
  }
  return o > Math.max(0.012, e.wid * 0.2);
}
var BF = 0.03,
  VF = 0.42,
  HF = 20;
function UF(e, t, n) {
  return e + (t - e) * n;
}
function WF(e, t, n) {
  return [UF(e[0], t[0], n), UF(e[1], t[1], n)];
}
function GF(e, t, n) {
  if (e.length === 0) return [0, 0];
  if (e.length === 1 || n <= 1) return e[0];
  let r = (t / (n - 1)) * (e.length - 1),
    i = Math.min(Math.floor(r), e.length - 2);
  return WF(e[i], e[i + 1], r - i);
}
function KF(e, t, n) {
  let r = {
    off: WF(e.off, t.off, n),
    tilt: UF(e.tilt, t.tilt, n),
    wid: UF(e.wid, t.wid, n),
    lidY: UF(e.lidY, t.lidY, n),
    oval: WF(e.oval, t.oval, n),
    ovalMix: 0,
    fillRing: null,
  };
  if (e.path && t.path && e.path.length === t.path.length) {
    let i = t.path,
      a = e.path.map((e, t) => UF(e, i[t], n));
    return { ...r, path: a, pts: wF(a) };
  }
  let i = Math.max(e.pts.length, t.pts.length, 2),
    a = [];
  for (let r = 0; r < i; r++) a.push(WF(GF(e.pts, r, i), GF(t.pts, r, i), n));
  return { ...r, path: null, pts: a };
}
function qF(e) {
  if (RF(e)) {
    let [t, n] = e.oval;
    return {
      cx: e.off[0],
      cy: e.off[1],
      ang: t >= n ? Math.PI / 2 : 0,
      halfLen: Math.max(t, n),
      halfW: Math.min(t, n),
    };
  }
  let t = e.wid;
  if (e.pts.length < 2) return { cx: e.off[0], cy: e.off[1], ang: e.tilt, halfLen: t, halfW: t };
  let n = e.pts[0],
    r = e.pts[e.pts.length - 1];
  return {
    cx: e.off[0] + (n[0] + r[0]) / 2,
    cy: e.off[1] + (n[1] + r[1]) / 2,
    ang: Math.atan2(r[0] - n[0], r[1] - n[1]) + e.tilt,
    halfLen: Math.hypot(r[0] - n[0], r[1] - n[1]) / 2 + t,
    halfW: t,
  };
}
function JF(e, t) {
  let n = t.ang - e.ang;
  for (; n > Math.PI / 2;) n -= Math.PI;
  for (; n < -Math.PI / 2;) n += Math.PI;
  return n;
}
function YF(e, t, n) {
  let r = Math.max(0, e - t),
    i = Math.max(0, Math.min(1, n)),
    a = [];
  for (let n = 0; n < 48; n++) {
    let o = (n / 48) * Math.PI * 2,
      s = Math.cos(o),
      c = Math.sin(o),
      l = t * s,
      u = e * c,
      d = t / Math.max(Math.abs(s), 1e-6),
      f;
    if (d * Math.abs(c) <= r + 1e-6 && Number.isFinite(d)) f = d;
    else {
      let e = (c >= 0 ? 1 : -1) * r * c,
        n = Math.max(0, e * e - r * r + t * t);
      f = e + Math.sqrt(n);
    }
    let p = f * s,
      m = f * c;
    a.push([p + (l - p) * i, m + (u - m) * i]);
  }
  return a;
}
function XF(e, t, n, r) {
  return DF(Math.max(e, 1e-4), Math.max(t, e), 0, r, n);
}
function ZF(e, t, n) {
  if (n <= 1e-4) return LF(e);
  if (n >= 0.995) return LF(t);
  let r = qF(e),
    i = qF(t),
    a = JF(r, i),
    o = RF(t),
    s = o ? 1 - (1 - n) ** 3 : n * n * n,
    c = r.ang + a * n,
    l = Math.max(r.halfLen + (i.halfLen - r.halfLen) * n, 1e-4),
    u = Math.max(r.halfW + (i.halfW - r.halfW) * n, 1e-4),
    d = +!!RF(e),
    f = d + (+!!o - d) * s,
    p = XF(2 * u, 2 * l, c, [r.cx + (i.cx - r.cx) * n, r.cy + (i.cy - r.cy) * n]),
    m = f > 1e-4;
  return { ...p, oval: m ? [u, l] : p.oval, ovalMix: m ? f : 0, fillRing: YF(l, u, f) };
}
function QF(e, t, n) {
  if (n >= 0.9999) return LF(t);
  let r = qF(e),
    i = qF(t),
    a = r.ang + JF(r, i) * n,
    o = Math.max(1e-4, r.halfW + (i.halfW - r.halfW) * n),
    s = Math.max(0, r.halfLen - r.halfW) * (1 - n) + Math.max(0, i.halfLen - i.halfW) * n,
    c = [r.cx + (i.cx - r.cx) * n, r.cy + (i.cy - r.cy) * n];
  return DF(2 * o, 2 * (s + o), (a * 180) / Math.PI, c, 0);
}
function $F(e) {
  let t = RF(e);
  if (!(e.wid > 0) && !t) return null;
  let n = e.lidY,
    r = e.tilt * (180 / Math.PI);
  if (t)
    return { width: 2 * e.oval[0], height: 2 * e.oval[1] * n, tilt: r, cx: e.off[0], cy: e.off[1] };
  if (e.pts.length < 2) return null;
  let i = e.pts[0],
    a = e.pts[e.pts.length - 1],
    o = a[0] - i[0],
    s = a[1] - i[1],
    c = Math.hypot(o, s),
    l = 2 * e.wid;
  return {
    width: l,
    height: (c + l) * n,
    tilt: (180 / Math.PI) * Math.atan2(o, s) + r,
    cx: e.off[0] + (i[0] + a[0]) / 2,
    cy: e.off[1] + ((i[1] + a[1]) / 2) * n,
  };
}
function eI(e) {
  let t = $F(e);
  if (t == null) return { w: vF, h: 0.57, cx: e.off[0], cy: e.off[1] };
  let n = (t.tilt * Math.PI) / 180,
    r = Math.abs(Math.cos(n)),
    i = Math.abs(Math.sin(n));
  return { w: t.width * r + t.height * i, h: t.width * i + t.height * r, cx: t.cx, cy: t.cy };
}
function tI(e, t, n, r) {
  return t >= e ? XF(e, t, 0, [n, r]) : XF(t, e, Math.PI / 2, [n, r]);
}
function nI(e, t) {
  if (t <= 0) return e;
  let n = Math.min(1, t),
    r = eI(e),
    i = Math.max(r.w, 1e-4),
    a = Math.max(r.h, i);
  return tI(i, a + (i * VF - a) * n, r.cx, r.cy);
}
function rI(e) {
  return { ...e, wid: 0, oval: [0, 0] };
}
function iI(e) {
  let t, n;
  if (RF(e)) ((t = -e.oval[1]), (n = e.oval[1]));
  else {
    let r = 1e9,
      i = -1e9;
    for (let t of e.pts) (t[1] < r && (r = t[1]), t[1] > i && (i = t[1]));
    ((t = r - e.wid), (n = i + e.wid));
  }
  return t + 0.4 * (n - t);
}
function aI(e) {
  if (e.pts.length < 2) return e;
  let t = e.pts[0],
    n = e.pts[e.pts.length - 1],
    r = n[0] - t[0],
    i = n[1] - t[1];
  if (Math.abs(i) < Math.abs(r)) return e;
  let a = Math.atan2(r, i);
  if (Math.abs(a) < 1e-5) return e;
  let o = Math.cos(a),
    s = Math.sin(a);
  return {
    ...e,
    tilt: e.tilt + a,
    pts: e.pts.map((e) => [e[0] * o - e[1] * s, e[0] * s + e[1] * o]),
  };
}
function oI(e, t) {
  if (t === 0) return e;
  let n = aI(e),
    r = Math.max(BF, 1 - t),
    i = iI(n) * (1 - r),
    a = Math.cos(-n.tilt),
    o = Math.sin(-n.tilt);
  return { ...n, off: [n.off[0] - o * i, n.off[1] + a * i], lidY: n.lidY * r };
}
function sI(e, t, n, r) {
  if (t < 0.001) return e;
  let i = n.isFollowingTurn ? Math.min(1, Math.max(-1, r / HF)) : n.bias,
    [a, o] = jF.inspecting,
    s = Math.max(1e-4, a.wid),
    c = Math.max(1e-4, o.wid),
    l = (1 + i) / 2,
    u = (e, n) => {
      let r = 1 + (n - 1) * t;
      return { ...LF(e), wid: e.wid * r, pts: e.pts.map((e) => [e[0] * r, e[1] * r]) };
    };
  return [u(e[0], (c / s) ** +l), u(e[1], (s / c) ** +l)];
}
function cI(e) {
  return +(e === `inspecting`);
}
function lI(e, t, n) {
  return !(e.some(zF) || t.some(zF)) && (e.some(RF) || t.some(RF))
    ? `oval`
    : n
      ? `spine`
      : `stadium`;
}
function uI(e) {
  return WP(Math.min(Math.max(e.t / e.dur, 0), 1), FP);
}
function dI() {
  let e = `neutral`,
    t = IF(jF.neutral, LF),
    n = 0,
    r = null,
    i = () => {
      if (r == null) return t;
      if (r.kind === `blink`) return r.from;
      if (r.kind === `morph`) {
        let e = Math.max(0, Math.min(1, uI(r))),
          { from: t, to: n, path: i } = r;
        return i === `oval`
          ? IF(t, (t, r) => ZF(t, n[r], e))
          : i === `spine`
            ? IF(t, (t, r) => KF(t, n[r], e))
            : IF(t, (t, r) => QF(t, n[r], e));
      }
      let e = Math.min(r.t / r.dur, 1),
        { u1: n, u2: i } = KP(!1, r.dur);
      if (e < n) return IF(r.from, (t) => oI(t, GP(e / n)));
      if (e <= i) return IF(r.to, rI);
      let a = qP((e - i) / Math.max(1e-6, 1 - i));
      return IF(r.to, (e) => oI(e, 1 - a));
    },
    a = () => {
      if (r == null) return n;
      if (r.kind === `blink`) return r.fromInspect;
      let e = r.fromInspect,
        t = cI(r.toName);
      if (r.kind === `morph`) return e + (t - e) * uI(r);
      let i = Math.min(r.t / r.dur, 1),
        { u1: a, u2: o } = KP(!1, r.dur);
      return i <= a ? e : i < o ? 0 : t;
    },
    o = (t) => {
      let n = IF(i(), LF),
        o = jF[t];
      ((r = {
        kind: `morph`,
        path: lI(n, o, n.some(zF) || o.some(zF) || e === `sleepy` || t === `sleepy`),
        fromInspect: a(),
        toName: t,
        from: n,
        to: o,
        t: 0,
        dur: IP,
        isHeld: !1,
      }),
        (e = t));
    },
    s = (t) => {
      ((r = {
        kind: `lidMorph`,
        fromInspect: a(),
        toName: t,
        from: IF(i(), LF),
        to: jF[t],
        t: 0,
        dur: LP,
        isHeld: !1,
      }),
        (e = t));
    },
    c = () => {
      (r == null || r.isHeld) &&
        (r = {
          kind: `blink`,
          fromInspect: n,
          toName: e,
          from: IF(t, LF),
          to: jF[e],
          t: 0,
          dur: RP,
          isHeld: !1,
        });
    },
    l = (t) => {
      (t.name !== e || (r != null && r.toName !== t.name)) &&
        (t.isThroughBlink && !PF(t.name) && !PF(e) ? s(t.name) : o(t.name));
    },
    u = (e, i) => {
      i >= e.dur
        ? ((t = IF(e.to, LF)), (n = cI(e.toName)), (r = null))
        : (r = i < 0 ? null : { ...e, t: i });
    },
    d = (e) => {
      r != null && (r = { ...r, isHeld: e });
    };
  return {
    get name() {
      return e;
    },
    get isMorphing() {
      return r != null && r.kind !== `blink` && !r.isHeld;
    },
    get remainingSeconds() {
      return r == null || r.isHeld ? 0 : Math.max(0, r.dur - r.t);
    },
    eyes: i,
    inspectWeight: a,
    blinkAmount() {
      if (r?.kind !== `blink` || r.isHeld) return null;
      let e = Math.min(r.t / r.dur, 1);
      return Math.min(1, Math.max(0, JP(e, KP(!0, r.dur))));
    },
    morph: o,
    lidMorph: s,
    blink: c,
    play: l,
    step(e) {
      r != null && !r.isHeld && u(r, r.t + e);
    },
    release() {
      d(!1);
    },
    seek(i, a) {
      ((e = `neutral`), (t = IF(jF.neutral, LF)), (n = 0), (r = null));
      let o = 0,
        s = (e) => {
          r != null && u(r, e - o);
        };
      for (let e of i) {
        if (e.t > a + 1e-9) break;
        (s(e.t), l(e), (o = e.t));
      }
      (s(a), d(!0));
    },
  };
}
var pI = 0.9,
  mI = 0.4,
  hI = 0.62,
  gI = 0.3,
  _I = 0.5,
  vI = 16;
function yI({ poke: e, turns: t }) {
  switch (e) {
    case `spin`:
      return pI + mI * (t - 1);
    case `bounce`:
      return hI;
    case `nod`:
      return _I;
    default:
      throw Error(`Unhandled case: ${String(e)}`);
  }
}
function bI(e) {
  let t = 0,
    n = 0,
    r = 0,
    i = 1,
    a = 1;
  for (let o of e) {
    let e = Math.min(1, o.t / yI(o));
    switch (o.poke) {
      case `spin`:
        n += 180 * o.turns * (1 - Math.cos(Math.PI * e));
        break;
      case `nod`:
        t += vI * xI(e, 0, 1);
        break;
      case `bounce`: {
        let t = xI(e, 0, 0.18) + xI(e, 0.82, 1),
          n = xI(e, 0.18, 0.82);
        ((r += gI * Math.sin(Math.PI * G((e - 0.14) / 0.72, 0, 1))),
          (i *= 1 + 0.08 * t - 0.04 * n),
          (a *= 1 - 0.1 * t + 0.06 * n));
        break;
      }
    }
  }
  return { pitch: t, yaw: n, lift: r, squash: [i, a] };
}
function xI(e, t, n) {
  return e <= t || e >= n ? 0 : Math.sin((Math.PI * (e - t)) / (n - t)) ** 2;
}
var SI = 1 / 60,
  CI = 0.55,
  wI = { heartChubby: 0.6, wedge: 0.55 },
  TI = 2;
function EI(e) {
  return 1 - 0.86 ** (e / SI);
}
function DI(e, t, n) {
  let r = e !== `sphere`,
    i = wI[e] ?? 1;
  return {
    rx: -(r ? 19 : 14) * i * n,
    ry: (r ? 26 : 18) * i * t,
    px: (r ? 0.07 : 0.03) * t,
    py: (r ? 0.055 : 0.024) * n,
  };
}
function OI(e, t, n = TI) {
  let r = Math.max(e.width, 1) * n,
    i = (e) => Math.max(-1, Math.min(1, e));
  return [i((t.x - (e.left + e.width / 2)) / r), i(-(t.y - (e.top + e.height / 2)) / r)];
}
var kI = {
    thinking: `dots`,
    orbit: `orbit`,
    radar: `radar`,
    progress: `progress`,
    spawning: `gather`,
    dictating: `wave`,
    sending: `send`,
    receiving: `receive`,
    uploading: `dock`,
    bouncing: `ball`,
    writing: `pencil`,
    alerting: `bang`,
    "powering-down": `standby`,
  },
  AI = Math.PI,
  jI = 0.1,
  MI = 2654435769,
  NI = new Set([`progress`, `spawning`]),
  PI = { progress: 2.5, spawning: 2 },
  FI = 1.5;
function II(e) {
  let t = e | 0;
  return () => {
    t = (t + 1831565813) | 0;
    let e = Math.imul(t ^ (t >>> 15), t | 1);
    return ((e ^= e + Math.imul(e ^ (e >>> 7), e | 61)), ((e ^ (e >>> 14)) >>> 0) / 4294967296);
  };
}
function LI(e) {
  return PI[e] ?? 2.5;
}
function RI(e = {}) {
  let t = e.isReducedMotion ?? !1,
    n = II(e.seed ?? MI),
    r = EP(0),
    i = EP(1),
    a = EP(0),
    o = null,
    s = null,
    c = null,
    l = null,
    u = !1,
    d = 0,
    f = 0,
    p = 1,
    m = !1,
    h = 0,
    g = 0,
    _ = 0,
    v = 0,
    y = 0,
    b = () => {
      let e = o == null ? null : kI[o],
        b = _;
      o !== s && ((s = o), o != null && ((_ = h), (u = !1)));
      let x = e != null;
      (o != null &&
        NI.has(o) &&
        (!u && h - _ > LI(o) ? ((u = !0), (d = h)) : u && h - d > FI && ((u = !1), (_ = h)),
        (x = !u)),
        (r.t = +!!x),
        e != null &&
          e !== c &&
          (c != null && r.x > 0.02
            ? ((l = c), (v = g), (y = b), (i.x = +!!t))
            : ((l = null), (i.x = 1)),
          (i.v = 0),
          (i.t = 1),
          (c = e),
          (g = h)),
        e == null && r.x < 0.004 && ((c = null), (l = null)),
        i.x > 0.996 && (l = null),
        x !== m && (x && !t && (p = n() < 0.5 ? 1 : -1), t || ((f += AI * p), (a.t = f)), (m = x)));
    };
  return {
    get target() {
      return o;
    },
    get steadySeconds() {
      return o !== s ||
        l != null ||
        (o == null && c != null) ||
        !(
          Math.abs(r.x - r.t) < 1e-5 &&
          Math.abs(r.v) < 1e-4 &&
          Math.abs(a.t - a.x) < 1e-4 &&
          Math.abs(a.v) < 0.001 &&
          i.x > 0.9999 &&
          Math.abs(i.v) < 1e-4
        )
        ? 0
        : o == null || !NI.has(o)
          ? 1 / 0
          : u
            ? Math.max(0, FI - (h - d))
            : Math.max(0, LI(o) - (h - _));
    },
    set(e) {
      o = e;
    },
    advance(e) {
      let n = e > 0 ? Math.min(e, jI) : 0;
      ((h += n), b());
      let o = kP(n),
        s = n / o;
      for (let e = 0; e < o; e++) (DP(r, 14, 1, s), DP(i, 11, 1, s), DP(a, 14, 1, s));
      t && ((i.x = 1), (a.x = a.t), (r.x = r.t));
    },
    skipTime(e) {
      e <= 0 ||
        ((h += e),
        e >= 0.5 && ((r.x = r.t), (r.v = 0), (a.x = a.t), (a.v = 0), (i.x = 1), (i.v = 0)));
    },
    settle() {
      b();
      for (let e of [r, i, a]) ((e.x = e.t), (e.v = 0));
      b();
    },
    snapshot() {
      return {
        amount: G(r.x, 0, 1),
        spin: a.x,
        kind: c,
        outgoing: l,
        swap: G(i.x, 0, 1),
        clock: { stateTime: h - g, shotTime: h - _ },
        outgoingClock: { stateTime: h - v, shotTime: h - y },
        isReducedMotion: t,
        isSettled: Math.abs(r.x - r.t) < 0.001 && Math.abs(a.t - a.x) < 0.01 && i.x > 0.996,
      };
    },
  };
}
var zI = new Map([
    [`position`, `position`],
    [`rotation`, `rotation`],
    [`squash`, `squash`],
    [`scale`, `zoom`],
    [`lids`, `lids`],
    [`expression`, `expression`],
    [`pos`, `position`],
    [`rot`, `rotation`],
    [`scl`, `squash`],
    [`zoom`, `zoom`],
    [`expr`, `expression`],
  ]),
  BI = new Map([
    [`blob`, `sphere`],
    [`sphereWide`, `sphere`],
    [`arch`, `horseshoe`],
    [`spark`, `sparkle`],
    [`star`, `star6`],
    [`heart`, `heartChubby`],
    [`hexagon`, `hex`],
  ]),
  VI = [0.4, 0, 0.2, 1],
  HI = 0.6,
  UI = (() => {
    let [e, t, n] = iF(fF);
    return [e / YP, t / YP, n / YP];
  })(),
  WI = {
    duration: 10,
    body: null,
    squashAnchor: 0,
    restTime: 0,
    inspect: {},
    position: [],
    rotation: [],
    squash: [],
    zoom: [],
    lids: [],
    expression: [],
  },
  GI = { ...WI, rotation: [{ t: 0, v: UI, ease: PP }] };
function KI(e) {
  return mF.some((t) => t === e);
}
function qI(e) {
  let t = BI.get(e) ?? e;
  return KI(t) ? t : `sphere`;
}
function JI(e) {
  return e != null && e.length === 4;
}
function YI({ t: e, v: t, ease: n }) {
  return { t: e, v: typeof t == `string` ? [] : t, ease: JI(n) ? n : PP };
}
function XI(e) {
  return [
    { t: e, v: [0], ease: PP },
    { t: e + RP * 0.45, v: [1], ease: PP },
    { t: e + RP, v: [0], ease: PP },
  ];
}
function ZI({ inspect: e }) {
  let t = e?.bias;
  return {
    bias: t !== void 0 && Number.isFinite(t) ? Math.min(1, Math.max(-1, t)) : void 0,
    isFollowingTurn: e?.follow,
  };
}
function QI(e) {
  let t = new Map();
  for (let [n, r] of Object.entries(e.tracks)) {
    let e = zI.get(n);
    e !== void 0 && t.set(e, r);
  }
  let n = (e) => (t.get(e) ?? []).map(YI),
    r = n(`lids`),
    i = [],
    a = !1;
  for (let e of t.get(`expression`) ?? [])
    e.v === `blink`
      ? ((a = !0), r.push(...XI(e.t)))
      : i.push({
          t: e.t,
          name: typeof e.v == `string` ? NF(e.v) : `neutral`,
          isThroughBlink: e.cut === !1,
        });
  return (
    a && r.sort((e, t) => e.t - t.t),
    {
      duration: e.duration,
      body: qI(e.body ?? `sphere`),
      squashAnchor: e.squashAnchor ?? 0,
      restTime: e.workArea ? e.workArea.start : 0,
      inspect: ZI(e),
      position: n(`position`),
      rotation: n(`rotation`),
      squash: n(`squash`),
      zoom: n(`zoom`),
      lids: r,
      expression: i,
    }
  );
}
function $I(e, t) {
  if (e.length === 0) return null;
  if (t <= e[0].t) return e[0].v;
  let n = e[e.length - 1];
  if (t >= n.t) return n.v;
  let r = 0;
  for (; r < e.length - 2 && e[r + 1].t <= t;) r++;
  let i = e[r],
    a = e[r + 1],
    o = WP((t - i.t) / Math.max(a.t - i.t, 1e-9), i.ease);
  return i.v.map((e, t) => e + (a.v[t] - e) * o);
}
function eL(e) {
  let t = e.restTime,
    n = $I(e.rotation, t),
    r = $I(e.position, t),
    i = $I(e.squash, t),
    a = $I(e.zoom, t),
    o = $I(e.lids, t),
    s = `neutral`,
    c = !1;
  for (let n of e.expression) ((c ||= ((s = n.name), !0)), n.t <= t + 1e-9 && (s = n.name));
  return {
    rot: n ? [n[0], n[1], n[2]] : [0, 0, 0],
    pos: r ? [r[0], r[1]] : [0, 0],
    scl: i ? [i[0], i[1]] : [1, 1],
    zoom: a ? a[0] : HI,
    lids: o ? Math.min(1, Math.max(0, o[0])) : 0,
    expr: s,
    squashAnchor: e.squashAnchor,
  };
}
function tL(e, t) {
  return e + 360 * Math.round((t - e) / 360);
}
function nL(e, t) {
  return Math.abs(((((e - t) % 360) + 540) % 360) - 180);
}
function rL(e, t) {
  return (
    nL(e.rot[0], t.rot[0]) < 4 &&
    nL(e.rot[1], t.rot[1]) < 4 &&
    nL(e.rot[2], t.rot[2]) < 4 &&
    Math.abs(e.pos[0] - t.pos[0]) < 0.015 &&
    Math.abs(e.pos[1] - t.pos[1]) < 0.015 &&
    Math.abs(e.scl[0] - t.scl[0]) < 0.02 &&
    Math.abs(e.scl[1] - t.scl[1]) < 0.02 &&
    Math.abs(e.zoom - t.zoom) < 0.02 &&
    Math.abs(e.lids - t.lids) < 0.05
  );
}
function iL(e, t) {
  let n = (e, t) => [
      { t: 0, v: e, ease: VI },
      { t: LP, v: t, ease: PP },
    ],
    r = [tL(t.rot[0], e.rot[0]), tL(t.rot[1], e.rot[1]), tL(t.rot[2], e.rot[2])];
  return {
    ...WI,
    duration: LP,
    squashAnchor: e.squashAnchor,
    position: n(e.pos, t.pos),
    rotation: n(e.rot, r),
    squash: n(e.scl, t.scl),
    zoom: n([e.zoom], [t.zoom]),
    lids: e.lids === 0 && t.lids === 0 ? [] : n([e.lids], [t.lids]),
  };
}
var aL = {
    left: { rot: [0, -20, 0], pos: [-0.1, 0] },
    right: { rot: [0, 20, 0], pos: [0.1, 0] },
    up: { rot: [-20, 0, 0], pos: [0, 0.1] },
    down: { rot: [20, 0, 0], pos: [0, -0.1] },
    center: { rot: [0, 0, 0], pos: [0, 0] },
  },
  oL = [0.42, 0, 0.58, 1],
  sL = 0.5,
  cL = 0.1,
  lL = 10,
  uL = 1e-4,
  dL = 0.5,
  fL = 0.001,
  pL = 15,
  mL = 0.62,
  hL = 0.01,
  gL = -0.12,
  _L = 1.15,
  vL = `rest`;
function yL(e) {
  return 360 * Math.round(e / 360);
}
function bL(e, t) {
  let n = `neutral`;
  for (let r of e) {
    if (r.t > t + 1e-9) break;
    n = r.name;
  }
  return n;
}
function xL(e = {}) {
  let t = Math.min(3, Math.max(0.2, e.zoomMul || 1)),
    n = dI(),
    r = e.body ?? `sphere`,
    i = e.body !== void 0,
    a = [],
    o = EP(1),
    s = RI(),
    c = null,
    l = UI,
    u = [0, 0],
    d = [1, 1],
    f = 0,
    p = HI * t,
    m = { bias: -1, isFollowingTurn: !0 },
    h = null,
    g = e.gazeStyle ?? `smooth`,
    _ = EP(0),
    v = EP(0),
    y = EP(0),
    b = { isHeld: !1, isAlways: e.isGazeAlways ?? !1, x: 0, y: 0, cx: 0, cy: 0, hold: 0 },
    x = GI,
    S = 0,
    C = !1,
    w = !0,
    T = !1,
    E = null,
    D = null,
    O = null,
    k = 0,
    A = 0,
    j = null,
    M = null,
    ee = !1,
    N = [],
    P = () => {
      let e = $I(x.position, S);
      u = e ? [e[0], e[1]] : [0, 0];
      let n = $I(x.rotation, S);
      l = n ? [n[0], n[1], n[2]] : [0, 0, 0];
      let r = $I(x.squash, S);
      d = r ? [r[0], r[1]] : [1, 1];
      let i = $I(x.zoom, S);
      i && (p = Math.min(2.5, Math.max(0.25, i[0])) * t);
    },
    F = (e) => {
      (n.blinkAmount() ?? re()) > 0 ? (M = e) : (e(), L());
    },
    I = (e, t) => {
      if (j == null) for (let r of x.expression) r.t <= e || r.t > t || F(() => n.play(r));
    },
    te = (e) => {
      ((S = e),
        (h = null),
        (M = null),
        P(),
        n.seek(x.expression, e),
        j != null && n.seek([{ t: 0, name: j, isThroughBlink: !1 }], 0));
    },
    ne = () => {
      let e = $I(x.lids, S);
      return e ? Math.min(1, Math.max(0, e[0])) : 0;
    },
    re = () => (ee ? 0 : ne()),
    L = () => {
      !FF(n.name) || n.isMorphing ? (ee = !0) : ee && ne() === 0 && (ee = !1);
    },
    ie = () => ({ rot: l, pos: u, scl: d, zoom: p / t, lids: re(), expr: n.name, squashAnchor: f }),
    ae = (e) => {
      ((C = !1),
        (x = e),
        (S = 0),
        (f = e.squashAnchor),
        e.body != null && !i && (r = e.body),
        (m = {
          bias: e.inspect.bias ?? m.bias,
          isFollowingTurn: e.inspect.isFollowingTurn ?? m.isFollowingTurn,
        }));
    },
    oe = (e) => {
      ((D = null),
        ae(e.clip),
        (E = { clip: e.clip, name: e.name }),
        (w = !0),
        e.isPlaying
          ? ((C = !0),
            e.phase > 0 && te(e.phase * e.clip.duration),
            n.release(),
            e.phase <= 0 && I(-1e-9, 0))
          : (te(0), e.isRest && (b = { ...b, hold: 0 })));
    },
    se = (e) => {
      let t = ie(),
        r = eL(e.clip);
      ((D = e),
        ae(iL(t, r)),
        (w = !1),
        (C = !0),
        j == null && t.expr !== r.expr && F(() => n.morph(r.expr)));
    },
    ce = () =>
      D != null || E == null || rL(ie(), eL(E.clip))
        ? !1
        : (se({ ...E, isPlaying: !0, phase: 0, isRest: !1 }), !0),
    le = (e) => {
      let t = S,
        n = t + e;
      if (n >= x.duration) {
        if ((I(t, x.duration), w)) {
          if (((A += 1), ce())) return;
          ((n -= x.duration), n >= x.duration && (n = 0), I(-1e-9, n), (S = n));
        } else ((S = x.duration), (C = !1), D != null && oe(D));
      } else (I(t, n), (S = n));
      ((h = null), P());
    },
    ue = (e, t, n) => {
      let r = e + (t - e) * n;
      return Math.abs(t - r) < fL ? t : r;
    },
    de = (e, t, n) => {
      e.t = t;
      let r = kP(n),
        i = n / r;
      for (let t = 0; t < r; t++) DP(e, pL, mL, i);
      return (Math.abs(e.x - t) < fL && Math.abs(e.v) < hL && ((e.x = t), (e.v = 0)), e.x);
    },
    fe = (e) => {
      let t = g === `spring` && (y.v !== 0 || _.v !== 0 || v.v !== 0);
      if (T || (!b.isHeld && b.hold === 0 && !t)) return;
      if (g === `spring`) {
        let t = G(de(y, +!!b.isHeld, e), gL, _L);
        b = { ...b, cx: de(_, b.x, e), cy: de(v, b.y, e), hold: t };
      } else {
        let t = EI(e);
        b = { ...b, cx: ue(b.cx, b.x, t), cy: ue(b.cy, b.y, t), hold: ue(b.hold, +!!b.isHeld, t) };
      }
      if (C) return;
      P();
      let n = DI(r, b.cx, b.cy),
        { hold: i } = b;
      ((l = [l[0] + (n.rx - l[0]) * i, l[1] + (n.ry - l[1]) * i, l[2] * (1 - i)]),
        (u = [u[0] + (n.px - u[0]) * i, u[1] + (n.py - u[1]) * i]));
    },
    pe = (e) => {
      if (h == null) return;
      let t = h.t + e,
        n = Math.min(t / sL, 1),
        r = WP(n, oL),
        { fromRot: i, toRot: a, fromPos: o, toPos: s } = h;
      ((l = [i[0] + (a[0] - i[0]) * r, i[1] + (a[1] - i[1]) * r, i[2] + (a[2] - i[2]) * r]),
        (u = [o[0] + (s[0] - o[0]) * r, o[1] + (s[1] - o[1]) * r]),
        n >= 1 ? ((l = a), (u = s), (h = null)) : (h = { ...h, t }));
    },
    me = () => {
      if (a.length === 0) return [{ body: r, weight: 1 }];
      let e = AP(G(o.x, 0, 1)),
        t = new Map();
      for (let n of a) t.set(n.body, (t.get(n.body) ?? 0) + n.weight * (1 - e));
      t.set(r, (t.get(r) ?? 0) + e);
      let n = [...t].filter(([, e]) => e > uL),
        i = n.reduce((e, [, t]) => e + t, 0);
      return n.map(([e, t]) => ({ body: e, weight: t / i }));
    },
    he = (e) => {
      e !== r && ((a = me()), (r = e), (o.x = 0), (o.v = 0), (o.t = 1));
    },
    ge = (e) => {
      if (a.length === 0) return;
      let t = kP(e);
      for (let n = 0; n < t; n++) DP(o, lL, 1, e / t);
      Math.abs(o.x - 1) < 0.001 && Math.abs(o.v) < 0.01 && ((o.x = 1), (o.v = 0), (a = []));
    },
    _e = () => n.blinkAmount() ?? re(),
    ve = (e, t) => {
      let r = sI(n.eyes(), t, m, e),
        i = _e();
      return i <= 1e-4 ? r : [nI(r[0], i), nI(r[1], i)];
    };
  return {
    get isPlaying() {
      return C;
    },
    get time() {
      return S;
    },
    get duration() {
      return x.duration;
    },
    get loopCount() {
      return A;
    },
    get face() {
      return n.name;
    },
    get isSettled() {
      let e = g !== `spring` || (y.v === 0 && (!b.isHeld || (_.v === 0 && v.v === 0))),
        t = T || (e && b.hold === +!!b.isHeld && (!b.isHeld || (b.cx === b.x && b.cy === b.y)));
      return (
        !C &&
        N.length === 0 &&
        a.length === 0 &&
        h == null &&
        M == null &&
        !n.isMorphing &&
        n.blinkAmount() == null &&
        s.snapshot().isSettled &&
        t
      );
    },
    load(e, { isPlaying: t = !0, transition: n = `bridge`, phase: r = 0 } = {}) {
      let i = e.name || E?.name || `recipe`,
        a = { clip: QI(e), name: i, isPlaying: t, phase: G(r, 0, 1) % 1, isRest: !1 };
      n === `bridge` && E != null && (D != null || E.name !== i) ? se(a) : oe(a);
    },
    play() {
      ((T = !1), (C = !0));
    },
    pause() {
      ((T = !0), (C = !1));
    },
    stop() {
      ((C = !1), te(0));
    },
    rest() {
      T = !1;
      let e = { clip: GI, name: vL, isPlaying: !1, phase: 0, isRest: !0 };
      D == null && (E == null || E.name === vL) ? (E ?? oe(e)) : se(e);
    },
    seek: te,
    setBody(e, { isInstant: t = !1 } = {}) {
      ((i = !0),
        !t && !hF.has(e) && !hF.has(r) ? he(e) : ((r = e), (a = []), (o.x = 1), (o.v = 0)));
    },
    setMorph(e, { isInstant: t = !1 } = {}) {
      (s.set(e), t && s.settle());
    },
    setExpression(e, { isThroughBlink: t = !1 } = {}) {
      F(() => {
        e ??= j ?? (D == null ? bL(x.expression, S) : bL(D.clip.expression, 0));
        t && !PF(e) && !PF(n.name) ? n.lidMorph(e) : n.morph(e);
      });
    },
    holdFace(e) {
      e !== j &&
        ((j = e),
        F(() => {
          let e = j ?? (D == null ? bL(x.expression, S) : bL(D.clip.expression, 0));
          e !== n.name && n.morph(e);
        }));
    },
    poke(e, { turns: t = 1 } = {}) {
      N = [...N, { poke: e, t: 0, turns: Math.max(1, Math.round(t)) }];
    },
    blink() {
      n.blink();
    },
    setInspect({ bias: e, isFollowingTurn: t }) {
      m = {
        bias: e === void 0 ? m.bias : Math.min(1, Math.max(-1, e)),
        isFollowingTurn: t ?? m.isFollowingTurn,
      };
    },
    setGaze(e) {
      if (e == null) {
        b = { ...b, isHeld: !1 };
        return;
      }
      let t = G(e[0] || 0, -1, 1),
        n = G(e[1] || 0, -1, 1);
      (b.hold === 0 && ((_.x = t), (_.v = 0), (_.t = t), (v.x = n), (v.v = 0), (v.t = n)),
        (b =
          b.hold === 0
            ? { ...b, isHeld: !0, x: t, y: n, cx: t, cy: n }
            : { ...b, isHeld: !0, x: t, y: n }));
    },
    setGazeAlways(e) {
      b = { ...b, isAlways: e };
    },
    look(e) {
      let t = aL[e];
      h = { t: 0, fromRot: l, toRot: t.rot, fromPos: u, toPos: t.pos };
    },
    setGlow(e) {
      O = e;
    },
    advance(e) {
      let t = Math.min(e, cL);
      fe(t);
      let r = 1 - s.snapshot().amount;
      if ((C && le(t * r), pe(t), n.step(t), M != null && (n.blinkAmount() ?? re()) === 0)) {
        let e = M;
        ((M = null), e());
      }
      (L(),
        ge(t),
        N.length > 0 && (N = N.map((e) => ({ ...e, t: e.t + t })).filter((e) => e.t < yI(e))),
        s.advance(t));
      let i = s.snapshot();
      (i.amount > 0 || !i.isSettled ? (c ??= [yL(l[0]), yL(l[1]), yL(l[2])]) : (c = null),
        (k += e));
    },
    get isSteadyClipPlayback() {
      let e =
        !T && (b.isHeld || b.hold > 0 || (g === `spring` && (y.v !== 0 || _.v !== 0 || v.v !== 0)));
      return !C ||
        !w ||
        D != null ||
        e ||
        a.length > 0 ||
        h != null ||
        N.length > 0 ||
        M != null ||
        n.blinkAmount() != null
        ? !1
        : s.steadySeconds === 1 / 0 && s.snapshot().amount <= 1e-5;
    },
    skipHiddenClipTime(e, t) {
      (t > 0 && (A += t), e > 0 && (n.step(e), s.skipTime(e), (k += e)));
    },
    skipToClip(e, t, r) {
      (r > 0 && (A += r), t > 0 && (s.skipTime(t), (k += t)));
      let i = QI(e),
        a = { clip: i, name: e.name || E?.name || `recipe`, isPlaying: !0, phase: 0, isRest: !1 },
        o = j ?? eL(i).expr;
      (n.seek([{ t: 0, name: o, isThroughBlink: !1 }], 1), (M = null), oe(a), P(), L());
    },
    skipToBridge(e, t, r, i) {
      if ((i > 0 && (A += i), r > 0 && (s.skipTime(r), (k += r)), e != null)) {
        let t = QI(e);
        (ae(t), (E = { clip: t, name: e.name || E?.name || `recipe` }));
      }
      (te(x.duration),
        j != null && n.seek([{ t: 0, name: j, isThroughBlink: !1 }], 1),
        n.release(),
        L());
      let a = QI(t);
      se({ clip: a, name: t.name || E?.name || `recipe`, isPlaying: !0, phase: 0, isRest: !1 });
    },
    skipSteady(e, t, { isSingleClipLoop: r = !1 } = {}) {
      if (
        e <= 0 ||
        t <= 0 ||
        (!T &&
          (b.isHeld || b.hold > 0 || (g === `spring` && (y.v !== 0 || _.v !== 0 || v.v !== 0)))) ||
        a.length > 0 ||
        h != null ||
        N.length > 0 ||
        M != null ||
        n.blinkAmount() != null
      )
        return 0;
      let i = s.steadySeconds;
      if (i < t && i < e) return 0;
      let o = 1 - s.snapshot().amount,
        c = Math.min(e, i),
        l = i < e;
      if (!C || o <= 1e-5) {
        let e = l ? Math.floor((c - 1e-9) / t) * t : c;
        return e <= 0 ? 0 : (n.step(e), L(), s.skipTime(e), (k += e), e);
      }
      if (o < 0.99999) return 0;
      if (r && w && D == null && x.duration > 0 && x.expression.length === 0 && c >= x.duration) {
        let e = $I(x.rotation, x.duration),
          r = $I(x.position, x.duration),
          i = $I(x.squash, x.duration),
          a = $I(x.zoom, x.duration),
          o = $I(x.lids, x.duration);
        if (
          rL(
            {
              rot: e ? [e[0], e[1], e[2]] : [0, 0, 0],
              pos: r ? [r[0], r[1]] : [0, 0],
              scl: i ? [i[0], i[1]] : [1, 1],
              zoom: a ? Math.min(2.5, Math.max(0.25, a[0])) : HI,
              lids: ee || o == null ? 0 : Math.min(1, Math.max(0, o[0])),
              expr: n.name,
              squashAnchor: f,
            },
            eL(x),
          )
        ) {
          let e = l ? Math.max(0, c - t) : c,
            r = Math.floor(e / x.duration);
          if (r > 0) {
            let e = r * x.duration;
            return ((A += r), n.step(e), L(), s.skipTime(e), (k += e), e);
          }
        }
      }
      let u = Math.max(0, x.duration - S);
      if (ee && x.lids.length > 0 && FF(n.name)) {
        if (n.isMorphing) u = Math.min(u, n.remainingSeconds);
        else if (ne() === 0) ee = !1;
        else
          for (let e of x.lids)
            if (e.t > S && (e.v[0] ?? 0) <= 0) {
              u = Math.min(u, e.t - S);
              break;
            }
      }
      if (j == null) for (let e of x.expression) e.t > S && e.t - S < u && (u = e.t - S);
      let d = u <= c + 1e-9 || l,
        p = Math.min(c, u),
        m = 0,
        E = S;
      if (d) {
        let e = Math.floor(p / t),
          n = Math.max(0, Math.min(e + 2, 1e3)),
          r = S + p;
        for (; m < n && E + t < r;) ((E += t), (m += 1));
      }
      let O = d ? m * t : c;
      if (O <= 0) return 0;
      if (d) S = E;
      else {
        let e = Math.floor(O / t),
          n = Math.min(e, 1e3);
        for (let e = 0; e < n; e++) E += t;
        ((E += O - n * t), (S = E));
      }
      return ((h = null), P(), n.step(O), L(), s.skipTime(O), (k += O), O);
    },
    frame() {
      let e = b.isAlways && C && !T ? DI(r, b.cx, b.cy) : null,
        t = CI * b.hold,
        i = bI(N),
        a = [l[0] + (e ? e.rx * t : 0) + i.pitch, l[1] + (e ? e.ry * t : 0) + i.yaw, l[2]],
        o = [u[0] + (e ? e.px * t : 0), u[1] + (e ? e.py * t : 0) + i.lift],
        m = [d[0] * i.squash[0], d[1] * i.squash[1]],
        h = n.inspectWeight(),
        g = s.snapshot(),
        _ = 1 - g.amount,
        v = (g.spin % (2 * Math.PI)) / YP,
        y = c ?? [0, 0, 0],
        x = (e) => y[e] + (a[e] - y[e]) * _,
        S = x(1);
      return {
        body: r,
        quat: nF(x(0) * YP, (S + v) * YP, x(2) * YP),
        zoom: p,
        offset: _ === 1 ? o : [o[0] * _, o[1] * _],
        squash: _ === 1 ? m : [1 + (m[0] - 1) * _, 1 + (m[1] - 1) * _],
        squashAnchor: f,
        eyes: g.amount >= dL ? null : ve(S, h),
        glow: O && { ...O, midT: 0.5 + 0.5 * Math.sin((k * 1e3) / 860) },
        inspectWeight: h,
        bodies: me(),
        morph: g.kind === null && g.isSettled ? null : g,
      };
    },
  };
}
var SL = 0.26,
  CL = 0.57,
  wL = 0.64,
  TL = 0.04,
  EL = 0.12,
  DL = 11,
  OL = 18,
  kL = 48,
  AL = 10,
  jL = 64,
  ML = { on: !1, oval: !1, width: 0, height: 0, tilt: 0, cx: 0, cy: 0 },
  NL = new Float64Array(jL),
  PL = new Float64Array(jL);
for (let e = 0; e < jL; e++) {
  let t = (2 * Math.PI * e) / jL;
  ((NL[e] = Math.cos(t)), (PL[e] = Math.sin(t)));
}
var FL = new Float64Array(kL),
  IL = new Float64Array(kL);
for (let e = 0; e < kL; e++) {
  let t = (2 * Math.PI * e) / kL;
  ((FL[e] = Math.cos(t)), (IL[e] = Math.sin(t)));
}
var LL = 21,
  RL = new Float64Array(LL),
  zL = new Float64Array(LL),
  BL = new Float64Array(LL),
  VL = new Float64Array(LL),
  HL = new Float64Array(LL),
  UL = new Float64Array(LL),
  WL = {
    cloud: {
      width: 0.21294,
      height: 0.4668299999999999,
      gap: 0.47001600000000004,
      shiftY: 0.06999999999999999,
    },
    square: { width: 0.2553258426966292, height: 0.559752808988764, gap: 0.529408, shiftY: 0.12 },
    sparkle: {
      width: 0.18381999999999998,
      height: 0.40298999999999996,
      gap: 0.41215999999999997,
      shiftY: 0,
    },
    clover: { width: 0.23296, height: 0.51072, gap: 0.559104, shiftY: -0.020000000000000018 },
    heartChubby: {
      width: 0.18657600000000002,
      height: 0.409032,
      gap: 0.44620799999999994,
      shiftY: 0.051999999999999935,
    },
    starFlower: { width: 0.19292, height: 0.42294, gap: 0.38297600000000004, shiftY: 0.12 },
    teardrop: {
      width: 0.20779200000000003,
      height: 0.455544,
      gap: 0.45260800000000007,
      shiftY: 0.18,
    },
    tablet: {
      width: 0.2132,
      height: 0.4673999999999999,
      gap: 0.587776,
      shiftY: 0.01999999999999999,
    },
    wedge: { width: 0.2132, height: 0.4673999999999999, gap: 0.46771199999999996, shiftY: 0.18 },
    house: {
      width: 0.2295124,
      height: 0.5031617999999999,
      gap: 0.5125120000000001,
      shiftY: 0.18499534000463813,
    },
    star6: { width: 0.184782, height: 0.44965988999999995, gap: 0.41913343999999997, shiftY: 0.12 },
    pebble: { width: 0.23920000000000002, height: 0.5244, gap: 0.546304, shiftY: 0.12 },
    bean: { width: 0.2028, height: 0.4446, gap: 0.4608, shiftY: 0.12 },
    egg: { width: 0.23920000000000002, height: 0.5244, gap: 0.433664, shiftY: 0.11299906800092761 },
    squircle: { width: 0.23920000000000002, height: 0.5244, gap: 0.5632, shiftY: 0.12 },
    capsule: { width: 0.2106, height: 0.4617, gap: 0.36044800000000005, shiftY: 0.12 },
    cylinder: {
      width: 0.23920000000000002,
      height: 0.5244,
      gap: 0.47872000000000003,
      shiftY: 0.12,
    },
    hex: { width: 0.26, height: 0.57, gap: 0.64, shiftY: 0.12 },
    gem: { width: 0.23920000000000002, height: 0.5244, gap: 0.501248, shiftY: 0.12 },
    crystal: { width: 0.1612, height: 0.3534, gap: 0.3712, shiftY: 0.12 },
    shield: {
      width: 0.26790400000000003,
      height: 0.5873280000000001,
      gap: 0.44492800000000005,
      shiftY: 0.12,
    },
    dome: {
      width: 0.2132,
      height: 0.4673999999999999,
      gap: 0.47872000000000003,
      shiftY: 0.10599813600185524,
    },
    arch: {
      width: 0.19240000000000002,
      height: 0.42179999999999995,
      gap: 0.44799999999999995,
      shiftY: 0.16,
    },
    leaf: {
      width: 0.1872,
      height: 0.41039999999999993,
      gap: 0.44799999999999995,
      shiftY: 0.039999999999999994,
    },
  },
  GL = { width: 0.2392, height: 0.5244, gap: 0.52, shiftY: 0.12 };
function KL(e, t) {
  return JL(WL[e], t);
}
function qL(e) {
  return JL(GL, e);
}
function JL(e, t) {
  let n = e.width / SL,
    r = e.height / CL,
    i = e.gap / wL;
  return t.every((e) => aR(e) && !(e.fillRing != null && e.fillRing.length > 0))
    ? XL(QL(t[0]), QL(t[1]), e, n, r, i)
    : { loops: $L(t, n, i, r, 0, e.shiftY), shiftY: 0 };
}
function YL(e) {
  return $L(e, 1, 1, 1, TL, EL);
}
function XL(e, t, n, r, i, a) {
  let o = oR(e.width * r),
    s = oR(e.height * r),
    c = oR(t.width * r),
    l = oR(t.height * r),
    u = Math.max(0, oR(Math.min(o, s))),
    d = Math.max(0, oR(Math.max(o, s))),
    f = Math.max(0, oR(Math.min(c, l))),
    p = Math.max(0, oR(Math.max(c, l))),
    m = Math.max(0, oR((wL + (e.on ? oR(e.cx) : 0) + (t.on ? oR(t.cx) : 0)) * a, wL * a)),
    h = Math.max(0.05, Math.min(1.8, m));
  return {
    loops: [
      ZL(-1, u, d, -oR(oR(e.tilt) + (o >= s ? 0 : 90)), h),
      ZL(1, f, p, oR(oR(t.tilt) + (c >= l ? 0 : 90)), h),
    ],
    shiftY: oR(n.shiftY + ((oR(e.cy) + oR(t.cy)) / 2) * i, n.shiftY),
  };
}
function ZL(e, t, n, r, i) {
  let a = Math.max(0.01, Math.min(1, t)) / 2,
    o = Math.max(0.02, Math.min(1.8, Math.max(n, t))) / 2,
    s = (-r * Math.PI) / 180,
    c = Math.cos(s),
    l = Math.sin(s),
    u = (e * i) / 2,
    d = e * o,
    f = Array(jL);
  for (let e = 0; e < jL; e++) {
    let t = d * NL[e],
      n = a * PL[e];
    f[e] = { x: t * c - n * l + u, y: t * l + n * c };
  }
  return f;
}
function QL(e) {
  let t = aR(e);
  if (!(e.wid > 0) && !t) return ML;
  let n = e.lidY || 1,
    r = (e.tilt || 0) * (180 / Math.PI);
  if (t)
    return {
      on: !0,
      oval: !0,
      width: 2 * e.oval[0],
      height: 2 * e.oval[1] * n,
      tilt: r,
      cx: e.off[0],
      cy: e.off[1],
    };
  let i = e.pts;
  if (i.length < 2) return { ...ML, cx: e.off[0], cy: e.off[1] };
  let a = i[0],
    o = i[i.length - 1],
    s = o[0] - a[0],
    c = o[1] - a[1],
    l = Math.hypot(s, c),
    u = 2 * e.wid;
  return {
    on: !0,
    oval: !1,
    width: u,
    height: (l + u) * n,
    tilt: (180 / Math.PI) * Math.atan2(s, c) + r,
    cx: e.off[0] + (a[0] + o[0]) / 2,
    cy: e.off[1] + ((a[1] + o[1]) / 2) * n,
  };
}
function $L(e, t, n, r, i, a) {
  let o = [],
    s = Math.sin(i),
    c = -Math.sin(a);
  for (let i = 0; i < 2; i++) {
    let a = e[i],
      l = aR(a);
    if ((!(a.wid > 0) && !l) || (!l && a.pts.length < 2)) continue;
    let u = i === 0 ? -1 : 1,
      d = a.lidY || 1,
      f = Math.cos(a.tilt || 0),
      p = Math.sin(a.tilt || 0),
      m = u * ((wL / 2 + oR(a.off[0])) * n) + s,
      h = c + oR(a.off[1]) * r,
      g = u * t,
      _ = t * d;
    if (a.fillRing != null && a.fillRing.length >= 3) {
      let e = oR(a.off[0]),
        t = oR(a.off[1]),
        n = a.fillRing,
        r = Array(n.length);
      for (let i = 0; i < n.length; i++) {
        let a = n[i][0] - e,
          o = (n[i][1] - t) * d;
        r[i] = { x: m + (a * f - o * p) * g, y: h + (a * p + o * f) * _ };
      }
      o.push(r);
      continue;
    }
    if (l) {
      let e = a.oval[0],
        t = a.oval[1] * d,
        n = Array(kL);
      for (let r = 0; r < kL; r++) {
        let i = e * FL[r],
          a = t * IL[r];
        n[r] = { x: m + (i * f - a * p) * g, y: h + (i * p + a * f) * _ };
      }
      o.push(n);
      continue;
    }
    let v = a.wid * t,
      y =
        a.path != null && a.path.length === OL
          ? tR(a.path, m, h, f, p, g, _, v)
          : eR(a.pts, m, h, f, p, g, _, v);
    y.length > 0 && o.push(y);
  }
  return o;
}
function eR(e, t, n, r, i, a, o, s) {
  if (s <= 0) return [];
  let c = new Float64Array(e.length),
    l = new Float64Array(e.length),
    u = 0;
  for (let s = 0; s < e.length; s++) {
    let d = e[s][0],
      f = e[s][1],
      p = t + (d * r - f * i) * a,
      m = n + (d * i + f * r) * o;
    (u === 0 || Math.hypot(p - c[u - 1], m - l[u - 1]) > 1e-6) && ((c[u] = p), (l[u] = m), u++);
  }
  if (u === 0) return [];
  let d = iR(c, l, u, s);
  if (d != null) return d;
  if (u < 2) return [];
  let f = new Float64Array(u),
    p = new Float64Array(u);
  for (let e = 0; e < u; e++) {
    let t = e > 0 ? e - 1 : 0,
      n = e + 1 < u ? e + 1 : u - 1,
      r = c[n] - c[t],
      i = l[n] - l[t],
      a = Math.hypot(r, i) || 1,
      o = -i / a,
      s = r / a;
    (e > 0 && o * f[e - 1] + s * p[e - 1] < 0 && ((o = -o), (s = -s)), (f[e] = o), (p[e] = s));
  }
  let m = c[1] - c[0],
    h = l[1] - l[0],
    g = Math.hypot(m, h) || 1,
    _ = c[u - 1] - c[u - 2],
    v = l[u - 1] - l[u - 2],
    y = Math.hypot(_, v) || 1;
  return nR(c, l, f, p, u, s, m / g, h / g, _ / y, v / y);
}
function tR(e, t, n, r, i, a, o, s) {
  if (s <= 0) return [];
  let c = 0;
  for (let s = 0; s < 2; s++) {
    let l = s * 6,
      u = (s + 1) * 6,
      d = e[l],
      f = e[l + 1],
      p = d + e[l + 4],
      m = f + e[l + 5],
      h = e[u],
      g = e[u + 1],
      _ = h + e[u + 2],
      v = g + e[u + 3];
    for (let e = s === 0 ? 0 : 1; e < DL; e++) {
      let s = e / 10,
        l = 1 - s,
        u = l * l * l * d + 3 * l * l * s * p + 3 * l * s * s * _ + s * s * s * h,
        y = l * l * l * f + 3 * l * l * s * m + 3 * l * s * s * v + s * s * s * g,
        b = 3 * l * l * (p - d) + 6 * l * s * (_ - p) + 3 * s * s * (h - _),
        x = 3 * l * l * (m - f) + 6 * l * s * (v - m) + 3 * s * s * (g - v),
        S = t + (u * r - y * i) * a,
        C = n + (u * i + y * r) * o,
        w = u + b,
        T = y + x,
        E = t + (w * r - T * i) * a,
        D = n + (w * i + T * r) * o;
      ((RL[c] = S), (zL[c] = C), (BL[c] = E - S), (VL[c] = D - C), c++);
    }
  }
  let l = iR(RL, zL, c, s);
  if (l != null) return l;
  for (let e = 0; e < c; e++) {
    let t = BL[e],
      n = VL[e],
      r = Math.hypot(t, n) || 1,
      i = -n / r,
      a = t / r;
    (e > 0 && i * HL[e - 1] + a * UL[e - 1] < 0 && ((i = -i), (a = -a)), (HL[e] = i), (UL[e] = a));
  }
  let u = Math.hypot(BL[0], VL[0]) || 1,
    d = Math.hypot(BL[c - 1], VL[c - 1]) || 1;
  return nR(RL, zL, HL, UL, c, s, BL[0] / u, VL[0] / u, BL[c - 1] / d, VL[c - 1] / d);
}
function nR(e, t, n, r, i, a, o, s, c, l) {
  let u = Array(i * 2 + 18),
    d = 0;
  for (let o = 0; o < i; o++) u[d++] = { x: e[o] + n[o] * a, y: t[o] + r[o] * a };
  let f = i - 1;
  d = rR(u, d, e[f], t[f], e[f] + n[f] * a, t[f] + r[f] * a, e[f] + c * a, t[f] + l * a, a);
  for (let i = f; i >= 0; i--) u[d++] = { x: e[i] - n[i] * a, y: t[i] - r[i] * a };
  return (rR(u, d, e[0], t[0], e[0] - n[0] * a, t[0] - r[0] * a, e[0] - o * a, t[0] - s * a, a), u);
}
function rR(e, t, n, r, i, a, o, s, c) {
  let l = Math.atan2(a - r, i - n),
    u = Math.atan2(s - r, o - n) - l;
  for (; u > Math.PI;) u -= 2 * Math.PI;
  for (; u < -Math.PI;) u += 2 * Math.PI;
  let d = u >= 0 ? 1 : -1,
    f = t;
  for (let t = 1; t < AL; t++) {
    let i = l + (t / AL) * d * Math.PI;
    e[f++] = { x: n + c * Math.cos(i), y: r + c * Math.sin(i) };
  }
  return f;
}
function iR(e, t, n, r) {
  let i = 0,
    a = 0;
  for (let r = 0; r < n; r++) ((i += e[r]), (a += t[r]));
  ((i /= n), (a /= n));
  let o = 0;
  for (let r = 0; r < n; r++) {
    let n = Math.hypot(e[r] - i, t[r] - a);
    n > o && (o = n);
  }
  if (r <= o * 1.05) return null;
  let s = Array(kL);
  for (let i = 0; i < kL; i++) {
    let a = FL[i],
      o = IL[i],
      c = -1 / 0,
      l = 0,
      u = 0;
    for (let r = 0; r < n; r++) {
      let n = e[r] * a + t[r] * o;
      n > c && ((c = n), (l = e[r]), (u = t[r]));
    }
    s[i] = { x: l + a * r, y: u + o * r };
  }
  return s;
}
function aR(e) {
  return e.oval[0] > 1e-4 && e.oval[1] > 1e-4;
}
function oR(e, t = 0) {
  return Number.isFinite(e) ? e : t;
}
var K = 114.2705,
  sR = (e, t, n) => e.map(([e, r], i) => [e + (t[i][0] - e) * n, r + (t[i][1] - r) * n]),
  q = K,
  cR = Math.PI * 2,
  J = (e) => Math.round(e * 100) / 100 || 0,
  lR = (e, t, n) => (e < t ? t : e > n ? n : e),
  uR = class {
    cmds = [];
    nums = [];
    move(e, t) {
      return (this.cmds.push(0), this.nums.push(J(e), J(t)), this);
    }
    line(e, t) {
      return (this.cmds.push(1), this.nums.push(J(e), J(t)), this);
    }
    curve(e, t, n, r, i, a) {
      return (this.cmds.push(3), this.nums.push(J(e), J(t), J(n), J(r), J(i), J(a)), this);
    }
    corner(e, t, n, r) {
      let i = e[0] - t[0],
        a = e[1] - t[1],
        o = Math.hypot(i, a) || 1,
        s = n[0] - t[0],
        c = n[1] - t[1],
        l = Math.hypot(s, c) || 1,
        u = t[0] + (i / o) * r,
        d = t[1] + (a / o) * r,
        f = t[0] + (s / l) * r,
        p = t[1] + (c / l) * r;
      return (
        this.cmds.length > 0 ? this.line(u, d) : this.move(u, d),
        this.cmds.push(2),
        this.nums.push(J(t[0]), J(t[1]), J(f), J(p)),
        this
      );
    }
    arc(e, t, n, r, i, a) {
      let o = Math.max(1, Math.ceil(Math.abs(a - i) / (Math.PI / 2))),
        s = (a - i) / o,
        c = (4 / 3) * Math.tan(s / 4),
        l = i;
      for (let i = 0; i < o; i++) {
        let i = l + s,
          a = Math.cos(l),
          o = Math.sin(l),
          u = Math.cos(i),
          d = Math.sin(i),
          f = e + n * a,
          p = t + r * o,
          m = e + n * u,
          h = t + r * d;
        (this.curve(f - c * n * o, p + c * r * a, m + c * n * d, h - c * r * u, m, h), (l = i));
      }
      return this;
    }
    close() {
      return (
        this.cmds.push(4), { cmds: Uint8Array.from(this.cmds), nums: Float64Array.from(this.nums) }
      );
    }
  },
  dR = (e, t) => {
    let n = e.length,
      r = new Uint8Array(n + 2),
      i = new Float64Array(2 + n * 6);
    ((r[0] = 0), (i[0] = J(e[0])), (i[1] = J(t[0])));
    let a = 2;
    for (let o = 0; o < n; o++) {
      let s = (o - 1 + n) % n,
        c = (o + 1) % n,
        l = (o + 2) % n,
        u = e[s],
        d = t[s],
        f = e[o],
        p = t[o],
        m = e[c],
        h = t[c],
        g = e[l],
        _ = t[l];
      ((r[o + 1] = 3),
        (i[a++] = J(f + (m - u) / 6)),
        (i[a++] = J(p + (h - d) / 6)),
        (i[a++] = J(m - (g - f) / 6)),
        (i[a++] = J(h - (_ - p) / 6)),
        (i[a++] = J(m)),
        (i[a++] = J(h)));
    }
    return ((r[n + 1] = 4), { cmds: r, nums: i });
  },
  fR = (e) => {
    let t = [],
      n = [],
      r = e.length,
      i = 0,
      a = ``,
      o = () => {
        for (; i < r;) {
          let t = e.charCodeAt(i);
          if (
            (t >= 48 && t <= 57) ||
            t === 45 ||
            t === 46 ||
            (t >= 65 && t <= 90) ||
            (t >= 97 && t <= 122)
          )
            break;
          i++;
        }
      },
      s = () => {
        o();
        let t = i;
        for (i < r && e.charCodeAt(i) === 45 && i++; i < r;) {
          let t = e.charCodeAt(i);
          if (t >= 48 && t <= 57) i++;
          else break;
        }
        if (i < r && e.charCodeAt(i) === 46)
          for (i++; i < r;) {
            let t = e.charCodeAt(i);
            if (t >= 48 && t <= 57) i++;
            else break;
          }
        if (i < r && (e.charCodeAt(i) === 101 || e.charCodeAt(i) === 69)) {
          let t = i + 1;
          t < r && (e.charCodeAt(t) === 43 || e.charCodeAt(t) === 45) && t++;
          let n = t;
          for (; t < r;) {
            let n = e.charCodeAt(t);
            if (n >= 48 && n <= 57) t++;
            else break;
          }
          t > n && (i = t);
        }
        return i === t ? NaN : parseFloat(e.slice(t, i));
      };
    for (; o(), !(i >= r);) {
      let c = e.charCodeAt(i);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        let e = c >= 97 ? c - 32 : c;
        if ((i++, e === 77 || e === 76 || e === 67 || e === 81 || e === 90))
          a = String.fromCharCode(e);
        else continue;
      }
      if (a === `Z`) (t.push(4), (a = ``));
      else {
        if ((o(), i >= r)) break;
        a === `M`
          ? (t.push(0), n.push(s(), s()), (a = `L`))
          : a === `L`
            ? (t.push(1), n.push(s(), s()))
            : a === `Q`
              ? (t.push(2), n.push(s(), s(), s(), s()))
              : a === `C`
                ? (t.push(3), n.push(s(), s(), s(), s(), s(), s()))
                : i++;
      }
    }
    return { cmds: Uint8Array.from(t), nums: Float64Array.from(n) };
  },
  pR = (e, t) => {
    if (t == null) return e;
    let { k: n, dx: r, dy: i } = t,
      a = e.nums,
      o = a.length,
      s = new Float64Array(o);
    for (let e = 0; e < o; e += 2)
      ((s[e] = J(q + (a[e] + r - q) * n)), (s[e + 1] = J(q + (a[e + 1] + i - q) * n)));
    return { cmds: e.cmds, nums: s };
  },
  mR = (e) => {
    let { cmds: t, nums: n } = e,
      r = Array(t.length),
      i = 0;
    for (let e = 0; e < t.length; e++) {
      let a = t[e];
      a === 0
        ? ((r[e] = `M${n[i]} ${n[i + 1]}`), (i += 2))
        : a === 1
          ? ((r[e] = `L${n[i]} ${n[i + 1]}`), (i += 2))
          : a === 2
            ? ((r[e] = `Q${n[i]} ${n[i + 1]} ${n[i + 2]} ${n[i + 3]}`), (i += 4))
            : a === 3
              ? ((r[e] = `C${n[i]} ${n[i + 1]} ${n[i + 2]} ${n[i + 3]} ${n[i + 4]} ${n[i + 5]}`),
                (i += 6))
              : (r[e] = `Z`);
    }
    return r.join(``);
  },
  hR = (e, t = 4) => {
    let { cmds: n, nums: r } = e,
      i = 512,
      a = new Float64Array(i),
      o = 0,
      s = (e, t) => {
        if (o + 2 > i) {
          i <<= 1;
          let e = new Float64Array(i);
          (e.set(a), (a = e));
        }
        ((a[o++] = e), (a[o++] = t));
      },
      c = 0,
      l = 0,
      u = 0,
      d = 0,
      f = 0;
    for (let e = 0; e < n.length; e++) {
      let i = n[e];
      if (i === 0) ((c = r[f++]), (l = r[f++]), (u = c), (d = l), s(c, l));
      else if (i === 1) {
        let e = r[f++],
          n = r[f++],
          i = e - c,
          a = n - l,
          o = Math.max(2, Math.ceil(Math.hypot(i, a) / t));
        for (let e = 1; e <= o; e++) {
          let t = e / o;
          s(c + i * t, l + a * t);
        }
        ((c = e), (l = n));
      } else if (i === 2) {
        let e = r[f++],
          n = r[f++],
          i = r[f++],
          a = r[f++],
          o = c,
          u = l,
          d = Math.hypot(e - c, n - l) + Math.hypot(i - e, a - n),
          p = Math.max(2, Math.ceil(d / t));
        for (let t = 1; t <= p; t++) {
          let r = t / p,
            c = 1 - r;
          s(c * c * o + 2 * c * r * e + r * r * i, c * c * u + 2 * c * r * n + r * r * a);
        }
        ((c = i), (l = a));
      } else if (i === 3) {
        let e = r[f++],
          n = r[f++],
          i = r[f++],
          a = r[f++],
          o = r[f++],
          u = r[f++],
          d = c,
          p = l,
          m = Math.hypot(e - c, n - l) + Math.hypot(i - e, a - n) + Math.hypot(o - i, u - a),
          h = Math.max(2, Math.ceil(m / t));
        for (let t = 1; t <= h; t++) {
          let r = t / h,
            c = 1 - r;
          s(
            c * c * c * d + 3 * c * c * r * e + 3 * c * r * r * i + r * r * r * o,
            c * c * c * p + 3 * c * c * r * n + 3 * c * r * r * a + r * r * r * u,
          );
        }
        ((c = o), (l = u));
      } else {
        let e = Math.hypot(u - c, d - l);
        if (e > 0.01) {
          let n = Math.max(2, Math.ceil(e / t)),
            r = u - c,
            i = d - l;
          for (let e = 1; e <= n; e++) {
            let t = e / n;
            s(c + r * t, l + i * t);
          }
        }
        ((c = u), (l = d));
      }
    }
    return a.subarray(0, o);
  },
  gR = (e, t = 4) => {
    let { cmds: n, nums: r } = e,
      i = 1 / 0,
      a = -1 / 0,
      o = 1 / 0,
      s = -1 / 0,
      c = 0,
      l = 0,
      u = 0,
      d = 0,
      f = 0;
    for (let e = 0; e < n.length; e++) {
      let p = n[e];
      if (p === 0)
        ((c = r[f++]),
          (l = r[f++]),
          (u = c),
          (d = l),
          c < i && (i = c),
          c > a && (a = c),
          l < o && (o = l),
          l > s && (s = l));
      else if (p === 1) {
        let e = r[f++],
          n = r[f++],
          u = e - c,
          d = n - l,
          p = Math.max(2, Math.ceil(Math.hypot(u, d) / t));
        for (let e = 1; e <= p; e++) {
          let t = e / p,
            n = c + u * t,
            r = l + d * t;
          (n < i && (i = n), n > a && (a = n), r < o && (o = r), r > s && (s = r));
        }
        ((c = e), (l = n));
      } else if (p === 2) {
        let e = r[f++],
          n = r[f++],
          u = r[f++],
          d = r[f++],
          p = c,
          m = l,
          h = Math.hypot(e - c, n - l) + Math.hypot(u - e, d - n),
          g = Math.max(2, Math.ceil(h / t));
        for (let t = 1; t <= g; t++) {
          let r = t / g,
            c = 1 - r,
            l = c * c * p + 2 * c * r * e + r * r * u,
            f = c * c * m + 2 * c * r * n + r * r * d;
          (l < i && (i = l), l > a && (a = l), f < o && (o = f), f > s && (s = f));
        }
        ((c = u), (l = d));
      } else if (p === 3) {
        let e = r[f++],
          n = r[f++],
          u = r[f++],
          d = r[f++],
          p = r[f++],
          m = r[f++],
          h = c,
          g = l,
          _ = Math.hypot(e - c, n - l) + Math.hypot(u - e, d - n) + Math.hypot(p - u, m - d),
          v = Math.max(2, Math.ceil(_ / t));
        for (let t = 1; t <= v; t++) {
          let r = t / v,
            c = 1 - r,
            l = c * c * c * h + 3 * c * c * r * e + 3 * c * r * r * u + r * r * r * p,
            f = c * c * c * g + 3 * c * c * r * n + 3 * c * r * r * d + r * r * r * m;
          (l < i && (i = l), l > a && (a = l), f < o && (o = f), f > s && (s = f));
        }
        ((c = p), (l = m));
      } else {
        let e = Math.hypot(u - c, d - l);
        if (e > 0.01) {
          let n = Math.max(2, Math.ceil(e / t)),
            r = u - c,
            f = d - l;
          for (let e = 1; e <= n; e++) {
            let t = e / n,
              u = c + r * t,
              d = l + f * t;
            (u < i && (i = u), u > a && (a = u), d < o && (o = d), d > s && (s = d));
          }
        }
        ((c = u), (l = d));
      }
    }
    let p = q - (i + a) / 2,
      m = q - (o + s) / 2,
      h = lR(TR / Math.max(a - i, s - o), 0.9, 1.35);
    return Math.abs(h - 1) < 0.005 && Math.abs(p) < 0.5 && Math.abs(m) < 0.5
      ? null
      : { k: h, dx: p, dy: m };
  },
  _R = (e, t) => [
    [q - e, q - e, t],
    [q + e, q - e, t],
    [q + e, q + e, t],
    [q - e, q + e, t],
  ],
  vR = `M58.9438 9.25323C63.2492 -3.08441 80.6974 -3.08441 85.0027 9.25322L91.7612 28.6207C94.0136 35.0751 100.652 38.9078 107.368 37.6311L127.52 33.8004C140.357 31.3602 149.081 46.4708 140.549 56.3681L127.156 71.9049C122.692 77.0827 122.692 84.748 127.156 89.9258L140.549 105.463C149.081 115.36 140.357 130.471 127.52 128.03L107.368 124.2C100.652 122.923 94.0136 126.756 91.7612 133.21L85.0027 152.577C80.6974 164.915 63.2492 164.915 58.9438 152.577L52.1853 133.21C49.933 126.756 43.2946 122.923 36.5788 124.2L16.4268 128.03C3.58942 130.471 -5.1347 115.36 3.39733 105.463L16.7908 89.9258C21.2543 84.748 21.2543 77.0827 16.7908 71.9049L3.39734 56.3681C-5.13469 46.4708 3.58941 31.3602 16.4268 33.8004L36.5787 37.6311C43.2946 38.9078 49.933 35.0751 52.1853 28.6207L58.9438 9.25323Z`,
  yR = `M93.9365 0.100586C98.4439 -0.387322 102.691 0.897134 106.341 4.03418C111.502 8.47087 114.842 16.0545 116.636 25.2725C118.36 34.1341 118.716 44.8177 117.701 56.4346L117.707 56.4375L117.706 56.4443C122.25 58.5638 126.519 60.8171 130.449 63.168C130.485 63.1891 130.52 63.2103 130.556 63.2314C131.25 63.6478 131.934 64.067 132.607 64.4893C132.68 64.5349 132.753 64.5813 132.825 64.627C133.074 64.7838 133.322 64.941 133.567 65.0986C133.692 65.1787 133.816 65.2596 133.94 65.3398C134.138 65.4676 134.335 65.5954 134.53 65.7236C134.653 65.8039 134.775 65.8844 134.896 65.9648C135.112 66.1073 135.325 66.2506 135.538 66.3936C135.625 66.4522 135.713 66.5106 135.8 66.5693C138.866 68.645 141.667 70.7792 144.163 72.9502C149.754 77.8126 153.981 83.0002 156.136 88.2578C156.159 88.3133 156.181 88.3693 156.203 88.4248C156.268 88.5868 156.332 88.749 156.393 88.9111C156.435 89.0226 156.475 89.1346 156.516 89.2461C156.541 89.3175 156.566 89.3895 156.591 89.4609C157.443 91.8917 157.839 94.3199 157.696 96.7109C157.522 99.7997 156.469 102.655 154.613 105.192C154.236 105.709 153.826 106.208 153.388 106.692C153.365 106.717 153.343 106.742 153.32 106.767C153.171 106.93 153.019 107.091 152.863 107.25C152.844 107.27 152.824 107.29 152.804 107.311C152.3 107.822 151.762 108.316 151.191 108.79C151.168 108.81 151.144 108.83 151.12 108.85C150.952 108.988 150.781 109.125 150.607 109.261C150.558 109.299 150.509 109.337 150.46 109.375C150.282 109.512 150.101 109.648 149.917 109.781C149.903 109.792 149.888 109.801 149.874 109.812C149.255 110.26 148.605 110.689 147.926 111.1C147.795 111.179 147.662 111.256 147.528 111.334C147.41 111.403 147.292 111.473 147.173 111.541C146.915 111.687 146.653 111.832 146.388 111.974C146.316 112.012 146.243 112.047 146.171 112.085C145.978 112.186 145.783 112.287 145.586 112.386C145.459 112.449 145.331 112.511 145.203 112.573C145.048 112.649 144.891 112.723 144.733 112.797C144.614 112.853 144.494 112.909 144.373 112.964C144.198 113.044 144.021 113.122 143.843 113.2C143.722 113.253 143.6 113.306 143.478 113.358C143.288 113.439 143.096 113.519 142.903 113.598C142.836 113.625 142.769 113.655 142.701 113.683C142.662 113.698 142.622 113.712 142.583 113.728C142.371 113.812 142.156 113.895 141.94 113.978C141.847 114.013 141.753 114.051 141.658 114.086C140.71 114.441 139.731 114.771 138.725 115.078C138.613 115.112 138.502 115.145 138.39 115.179C138.257 115.218 138.123 115.26 137.989 115.299C137.911 115.322 137.831 115.343 137.752 115.365C137.61 115.406 137.467 115.446 137.324 115.485C137.095 115.549 136.863 115.611 136.63 115.672C136.52 115.701 136.41 115.73 136.3 115.759C136.064 115.819 135.827 115.879 135.588 115.938C135.451 115.971 135.314 116.004 135.177 116.037C134.975 116.085 134.772 116.131 134.568 116.178C134.312 116.236 134.054 116.294 133.795 116.35C133.535 116.406 133.274 116.461 133.011 116.515C132.85 116.547 132.688 116.578 132.525 116.61C132.333 116.648 132.14 116.686 131.946 116.723C131.689 116.771 131.43 116.818 131.17 116.864C131.075 116.881 130.979 116.898 130.884 116.914C130.595 116.964 130.304 117.012 130.012 117.06C129.932 117.073 129.851 117.085 129.771 117.098C129.484 117.143 129.196 117.188 128.906 117.23C128.818 117.243 128.729 117.256 128.641 117.269C127.33 117.457 125.983 117.62 124.601 117.755C124.468 117.768 124.336 117.782 124.203 117.794C123.92 117.82 123.636 117.845 123.351 117.869C123.24 117.878 123.13 117.888 123.02 117.897C122.701 117.923 122.381 117.948 122.059 117.971C121.967 117.977 121.874 117.984 121.782 117.99C121.463 118.012 121.143 118.033 120.82 118.053C120.73 118.058 120.639 118.063 120.549 118.068C119.546 118.126 118.527 118.171 117.492 118.202C117.322 118.207 117.151 118.213 116.979 118.218C116.785 118.223 116.59 118.225 116.395 118.229C116.147 118.235 115.899 118.24 115.65 118.244C115.415 118.248 115.178 118.25 114.94 118.252C114.688 118.254 114.435 118.256 114.181 118.257C114.008 118.257 113.835 118.257 113.662 118.257C113.32 118.256 112.976 118.255 112.631 118.252C112.503 118.251 112.375 118.25 112.247 118.248C111.858 118.243 111.466 118.237 111.073 118.229C110.984 118.227 110.894 118.226 110.804 118.224C107.734 118.154 104.558 117.977 101.289 117.69C96.3593 128.261 90.7082 137.338 84.7832 144.151C78.6204 151.238 71.9357 156.137 65.2471 157.399C60.5179 158.292 56.1975 157.281 52.5381 154.604C48.9431 151.975 46.1246 147.845 44.0479 142.691C40.0321 132.725 38.5457 118.333 40.043 101.281C40.0382 101.279 40.0331 101.277 40.0283 101.274C39.6986 101.121 39.3711 100.965 39.0449 100.811C38.8351 100.711 38.6254 100.612 38.417 100.512C38.0794 100.35 37.7438 100.186 37.4102 100.023C37.2392 99.9399 37.0684 99.8563 36.8984 99.7725C36.5886 99.6196 36.2801 99.4663 35.9736 99.3125C35.7564 99.2034 35.5398 99.0939 35.3242 98.9844C34.9817 98.8104 34.6409 98.636 34.3027 98.4609C34.2424 98.4297 34.1823 98.3975 34.1221 98.3662C19.2858 90.6566 8.70839 81.8767 3.56055 73.3232C3.50461 73.2303 3.44926 73.137 3.39453 73.0439C3.37308 73.0075 3.35134 72.971 3.33008 72.9346C3.19352 72.7003 3.06142 72.4652 2.93262 72.2305C2.19429 70.8865 1.58552 69.5375 1.11816 68.1895C1.10444 68.1499 1.09161 68.1099 1.07813 68.0703C1.04009 67.9586 1.00191 67.847 0.96582 67.7354C0.954674 67.7009 0.943578 67.6663 0.932617 67.6318C0.823298 67.2877 0.723275 66.9435 0.632813 66.5996C-0.103732 63.8123 -0.218301 61.0433 0.402344 58.3643C1.34437 54.2986 3.89972 50.7745 7.875 47.9023C7.90661 47.8794 7.93796 47.8559 7.96973 47.833C8.12646 47.7208 8.2852 47.6092 8.44629 47.499C8.57825 47.4084 8.71216 47.3194 8.84668 47.2305C8.87052 47.2148 8.89404 47.1983 8.91797 47.1826C10.608 46.0723 12.497 45.0908 14.5547 44.2324C14.6355 44.1986 14.7165 44.1643 14.7979 44.1309C14.8508 44.1092 14.9038 44.087 14.957 44.0654L15.25 43.9482C15.3501 43.9084 15.4509 43.8694 15.5518 43.8301C15.6093 43.8078 15.6668 43.7848 15.7246 43.7627C23.7646 40.6682 34.1765 39.3165 45.6846 39.4756C45.8574 39.4779 46.0307 39.4814 46.2041 39.4844C46.4305 39.4884 46.6576 39.4909 46.8848 39.4961C47.3568 39.5065 47.8313 39.5207 48.3076 39.5361C48.4142 39.5397 48.5212 39.5441 48.6279 39.5479C51.1795 39.6366 53.791 39.7967 56.4512 40.0293C63.6811 24.5137 72.1655 12.7934 80.627 6.1709C85.0025 2.74635 89.5085 0.57999 93.9365 0.100586Z`,
  bR = (e, t = 160) => {
    let n = e.length,
      r = 1 / 0,
      i = -1 / 0;
    for (let t = 0; t < n; t++) {
      let n = e[t][1];
      (n < r && (r = n), n > i && (i = n));
    }
    let a = i - r,
      o = new Float64Array(t),
      s = new Float64Array(t),
      c = new Float64Array(t),
      l = new Float64Array(t);
    if ((o.fill(-1 / 0), s.fill(1 / 0), c.fill(1 / 0), l.fill(-1 / 0), a > 0 && n > 0)) {
      let i = t / a;
      for (let u = 0; u < n; u++) {
        let d = e[u],
          f = e[u + 1 < n ? u + 1 : 0],
          p = d[1],
          m = f[1];
        if (p === m) continue;
        let h = p < m ? p : m,
          g = p < m ? m : p,
          _ = Math.floor((h - r) * i - 0.5) - 1,
          v = Math.ceil((g - r) * i - 0.5) + 1;
        (_ < 0 && (_ = 0), v >= t && (v = t - 1));
        let y = d[0],
          b = f[0] - y,
          x = m - p;
        for (let e = _; e <= v; e++) {
          let n = r + (a * (e + 0.5)) / t;
          if (p <= n == m <= n) continue;
          let i = y + (b * (n - p)) / x;
          (i <= q ? i > o[e] && (o[e] = i) : i < s[e] && (s[e] = i),
            i < c[e] && (c[e] = i),
            i > l[e] && (l[e] = i));
        }
      }
    }
    for (let e = 0; e < t; e++)
      (Number.isFinite(o[e]) || (o[e] = q),
        Number.isFinite(s[e]) || (s[e] = q),
        Number.isFinite(c[e]) || (c[e] = q),
        Number.isFinite(l[e]) || (l[e] = q));
    let u = (e, n) => (i) => {
      let o = lR(((i - r) / a) * t - 0.5, 0, t - 1),
        s = Math.floor(o),
        c = o - s,
        l = Math.min(s + 1, t - 1);
      return [e[s] + (e[l] - e[s]) * c, n[s] + (n[l] - n[s]) * c];
    };
    return { top: r, bottom: i, spanAt: u(o, s), outerAt: u(c, l) };
  },
  xR = Float64Array.from({ length: 96 }, (e, t) => Math.cos((t / 96) * cR)),
  SR = Float64Array.from({ length: 96 }, (e, t) => Math.sin((t / 96) * cR)),
  CR = (e) => {
    let t = new Float64Array(96),
      n = e.length,
      r = 96 / cR;
    for (let i = 0; i < n; i++) {
      let a = e[i],
        o = e[i + 1 < n ? i + 1 : 0],
        s = a[0] - q,
        c = a[1] - q,
        l = o[0] - q,
        u = o[1] - q,
        d = l - s,
        f = u - c,
        p = s * u - c * l,
        m = d * d + f * f;
      if (p * p <= 1e-12 * m || (s === 0 && c === 0) || (l === 0 && u === 0)) {
        for (let e = 0; e < 96; e++) {
          let n = xR[e],
            r = SR[e],
            i = d * r - f * n;
          if (Math.abs(i) < 1e-9) continue;
          let a = (s * r - c * n) / -i;
          if (a < 0 || a > 1) continue;
          let o = (s + d * a) * n + (c + f * a) * r;
          o > t[e] && (t[e] = o);
        }
        continue;
      }
      let h = Math.atan2(c, s);
      h < 0 && (h += cR);
      let g = Math.atan2(u, l);
      g < 0 && (g += cR);
      let _ = g - h;
      _ > Math.PI ? (_ -= cR) : _ < -Math.PI && (_ += cR);
      let v = _ < 0 ? h + _ : h,
        y = _ < 0 ? h : h + _,
        b = Math.floor(v * r) - 1,
        x = Math.ceil(y * r) + 1;
      for (let e = b; e <= x; e++) {
        let n = ((e % 96) + 96) % 96,
          r = xR[n],
          i = SR[n],
          a = d * i - f * r;
        if (Math.abs(a) < 1e-9) continue;
        let o = (s * i - c * r) / -a;
        if (o < 0 || o > 1) continue;
        let l = (s + d * o) * r + (c + f * o) * i;
        l > t[n] && (t[n] = l);
      }
    }
    let i = Array(96);
    for (let e = 0; e < 96; e++) i[e] = [q + xR[e] * t[e], q + SR[e] * t[e]];
    return i;
  },
  wR = (e, t, n, r) => {
    let i = 0;
    return e.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (e) => {
      i ^= 1;
      let a = parseFloat(e) + (i ? n : r);
      return String(J(q + (a - q) * t));
    });
  },
  TR = 228.44,
  ER = (e, t) => (t ? wR(e, t.k, t.dx, t.dy) : e),
  DR = 1e-10,
  OR = 2 ** 26;
function kR(e) {
  let t = AR(e);
  if (t == null) return [];
  let n = FR(t.map((t) => e[t])),
    [r, i, a, o] = t,
    s = [
      [r, i, a],
      [r, i, o],
      [r, a, o],
      [i, a, o],
    ].map(([t, r, i]) => {
      let a = jR(e, [t, r, i]);
      return MR(a, n) > 0 ? jR(e, [t, i, r]) : a;
    });
  return (
    e.forEach((n, r) => {
      if (t.includes(r)) return;
      let i = s.map((e) => MR(e, n) > DR);
      if (!i.includes(!0)) return;
      let a = new Set();
      s.forEach((e, t) => {
        if (!i[t]) for (let t = 0; t < 3; t++) a.add(NR(e.corners[t], e.corners[(t + 1) % 3]));
      });
      let o = [];
      (s.forEach((t, n) => {
        if (!i[n]) o.push(t);
        else
          for (let n = 0; n < 3; n++) {
            let i = t.corners[n],
              s = t.corners[(n + 1) % 3];
            a.has(NR(s, i)) && o.push(jR(e, [i, s, r]));
          }
      }),
        (s = o));
    }),
    s.map((e) => e.corners)
  );
}
function AR(e) {
  if (e.length < 4) return null;
  let t = 0;
  e.forEach((n, r) => {
    n[0] < e[t][0] && (t = r);
  });
  let n = PR(e, (n) => zR(IR(n, e[t]))),
    r = PR(e, (r) => zR(LR(IR(e[n], e[t]), IR(r, e[t])))),
    i = LR(IR(e[n], e[t]), IR(e[r], e[t])),
    a = PR(e, (n) => Math.abs(RR(i, IR(n, e[t]))));
  return Math.abs(RR(i, IR(e[a], e[t]))) < DR ? null : [t, n, r, a];
}
function jR(e, t) {
  let n = e[t[0]],
    r = LR(IR(e[t[1]], n), IR(e[t[2]], n)),
    i = zR(r) || 1,
    a = [r[0] / i, r[1] / i, r[2] / i];
  return { corners: t, normal: a, offset: RR(a, n) };
}
function MR(e, t) {
  return RR(e.normal, t) - e.offset;
}
function NR(e, t) {
  return e * OR + t;
}
function PR(e, t) {
  let n = 0,
    r = -1 / 0;
  return (
    e.forEach((e, i) => {
      let a = t(e);
      a > r && ((r = a), (n = i));
    }),
    n
  );
}
function FR(e) {
  let t = e.length;
  return [
    e.reduce((e, t) => e + t[0], 0) / t,
    e.reduce((e, t) => e + t[1], 0) / t,
    e.reduce((e, t) => e + t[2], 0) / t,
  ];
}
function IR(e, t) {
  return [e[0] - t[0], e[1] - t[1], e[2] - t[2]];
}
function LR(e, t) {
  return [e[1] * t[2] - e[2] * t[1], e[2] * t[0] - e[0] * t[2], e[0] * t[1] - e[1] * t[0]];
}
function RR(e, t) {
  return e[0] * t[0] + e[1] * t[1] + e[2] * t[2];
}
function zR(e) {
  return Math.hypot(e[0], e[1], e[2]);
}
var BR = [
    { x: 0.934475052698969, y: 0.004363180216799212 },
    { x: 0.948891570423846, y: 0.039714756021395174 },
    { x: 0.9608728659762679, y: 0.07607039935952659 },
    { x: 0.9703302557200477, y: 0.11326502451357987 },
    { x: 0.977189539605176, y: 0.15112675873557632 },
    { x: 0.9813908922405818, y: 0.18947802927479046 },
    { x: 0.9828887074578869, y: 0.2281365499571005 },
    { x: 0.9816519990958227, y: 0.2669163757988432 },
    { x: 0.9776625497902636, y: 0.30562830330137525 },
    { x: 0.9709166586711733, y: 0.3440810419322467 },
    { x: 0.9614266573440594, y: 0.3820827122339433 },
    { x: 0.949221424670692, y: 0.41944230284893746 },
    { x: 0.9343467338379507, y: 0.45597122804302315 },
    { x: 0.9168643128164508, y: 0.49148439126889626 },
    { x: 0.8968538338085426, y: 0.5258027955519334 },
    { x: 0.8744135590875667, y: 0.5587560766363049 },
    { x: 0.8496605481016927, y: 0.5901852347689388 },
    { x: 0.8227287687893752, y: 0.6199442885313702 },
    { x: 0.7937617531488526, y: 0.6478973166280976 },
    { x: 0.762905919754175, y: 0.6739136951531549 },
    { x: 0.7303134746505421, y: 0.6978700569784003 },
    { x: 0.6961411032024281, y: 0.7196491755310737 },
    { x: 0.6605596057818293, y: 0.7391502303914683 },
    { x: 0.6237513457393834, y: 0.7562897143525837 },
    { x: 0.5859073404691287, y: 0.7710015652906158 },
    { x: 0.5472248974285161, y: 0.7832374824769789 },
    { x: 0.507904865265839, y: 0.7929662862613107 },
    { x: 0.4681494646643414, y: 0.8001734773422571 },
    { x: 0.4281602030115182, y: 0.8048604074486263 },
    { x: 0.38813613170852307, y: 0.8070434681543606 },
    { x: 0.34827256966973696, y: 0.8067537475134688 },
    { x: 0.3087597745583025, y: 0.8040363403785654 },
    { x: 0.26978201344672026, y: 0.7989504065912386 },
    { x: 0.23151662960878241, y: 0.7915694823366872 },
    { x: 0.19413194481287305, y: 0.7819778247879767 },
    { x: 0.1577852845947917, y: 0.7702630818507747 },
    { x: 0.12262733079593371, y: 0.7565354795442158 },
    { x: 0.08880015313138229, y: 0.7409422361214794 },
    { x: 0.05642586889159421, y: 0.7236017950683938 },
    { x: 0.02561647598492663, y: 0.704659966051552 },
    { x: -0.0036037810305528913, y: 0.6895105233164277 },
    { x: -0.03317542334906984, y: 0.7095400285365243 },
    { x: -0.06438496917371282, y: 0.7280864309789705 },
    { x: -0.0971349646590295, y: 0.7450166000084965 },
    { x: -0.13130575647382275, y: 0.7601465770772312 },
    { x: -0.16677330012669841, y: 0.7733777436363767 },
    { x: -0.20339569964825052, y: 0.7845796245158417 },
    { x: -0.24101725346433553, y: 0.7936313321637897 },
    { x: -0.27947704857143557, y: 0.8004456020397803 },
    { x: -0.3186049196302664, y: 0.8049436403918587 },
    { x: -0.35822225014656567, y: 0.8070572252942809 },
    { x: -0.398143514039767, y: 0.8067313311007664 },
    { x: -0.438177182680152, y: 0.8039242993502419 },
    { x: -0.478126841210925, y: 0.7986084072202804 },
    { x: -0.5177925726656645, y: 0.7907706714017452 },
    { x: -0.5569723963185897, y: 0.7804134068929688 },
    { x: -0.5954640748960385, y: 0.7675550146764192 },
    { x: -0.6330671972405764, y: 0.7522306880298593 },
    { x: -0.6695855487964426, y: 0.734492987733704 },
    { x: -0.7048299443180804, y: 0.714412410733904 },
    { x: -0.7386209319309059, y: 0.6920772477931056 },
    { x: -0.7707921245520308, y: 0.6675935661866239 },
    { x: -0.8011924150225685, y: 0.641083697347949 },
    { x: -0.8296683466506882, y: 0.612669941116809 },
    { x: -0.8560711521836232, y: 0.5824818706921402 },
    { x: -0.8802586099360401, y: 0.550657644865542 },
    { x: -0.9021016261853626, y: 0.5173474030319016 },
    { x: -0.921488351217944, y: 0.48271361643050537 },
    { x: -0.9383250626073236, y: 0.44692900756649523 },
    { x: -0.9525363976829352, y: 0.4101742582574272 },
    { x: -0.9640652637601566, y: 0.37263580242597466 },
    { x: -0.9728702117174652, y: 0.3345029815392968 },
    { x: -0.9789264673905609, y: 0.2959671170672982 },
    { x: -0.9822255348467005, y: 0.25722000690078245 },
    { x: -0.982774894246464, y: 0.21845258628445002 },
    { x: -0.9805967489497907, y: 0.17985349925722946 },
    { x: -0.9757258679433654, y: 0.1416078138454962 },
    { x: -0.9682107746348935, y: 0.1038965717106635 },
    { x: -0.9581143826889033, y: 0.06689596974801386 },
    { x: -0.9455146116784895, y: 0.03077634172969411 },
    { x: -0.9305051553319804, y: -0.004299067407576291 },
    { x: -0.9131952327192244, y: -0.038175545674491246 },
    { x: -0.8937019647378253, y: -0.07070785611844921 },
    { x: -0.8721591451869681, y: -0.10176130887451734 },
    { x: -0.8487362913086253, y: -0.1312168064224554 },
    { x: -0.8236207468105732, y: -0.15897343836917888 },
    { x: -0.7970979502287641, y: -0.18497038865757742 },
    { x: -0.7710541733734617, y: -0.2096139557882936 },
    { x: -0.7461193861529073, y: -0.23320814197562353 },
    { x: -0.7221519248227056, y: -0.2558870618710858 },
    { x: -0.6990265515010246, y: -0.27776911859221876 },
    { x: -0.6766318459161248, y: -0.29895980890191903 },
    { x: -0.6548676461286994, y: -0.31955389248594185 },
    { x: -0.6336431338424889, y: -0.3396372581810514 },
    { x: -0.6128753135059731, y: -0.359288557412959 },
    { x: -0.5924873537443393, y: -0.3785803988633805 },
    { x: -0.5724075923763201, y: -0.3975806113171165 },
    { x: -0.5525683653066091, y: -0.4163531831687479 },
    { x: -0.5329051623123328, y: -0.43495923867716463 },
    { x: -0.5133556323648999, y: -0.45345775659418885 },
    { x: -0.49385881021048816, y: -0.47190633957419137 },
    { x: -0.4743544952965227, y: -0.4903620705111528 },
    { x: -0.4547822689301765, y: -0.5088820023697915 },
    { x: -0.43508096787875605, y: -0.5275240823754965 },
    { x: -0.41518776564532156, y: -0.5463477370262614 },
    { x: -0.39503744073179237, y: -0.565414738403984 },
    { x: -0.37456138068841166, y: -0.584789881188713 },
    { x: -0.3536868090571391, y: -0.6045421927475639 },
    { x: -0.33233545822868515, y: -0.6247456276706727 },
    { x: -0.31042247776931897, y: -0.6454805113116225 },
    { x: -0.28785488995869934, y: -0.6668347728530055 },
    { x: -0.26452992996104363, y: -0.6889057008744045 },
    { x: -0.24032737271767535, y: -0.7117848186103969 },
    { x: -0.21465925160321186, y: -0.7340046463187382 },
    { x: -0.18703495679704094, y: -0.7534714425430167 },
    { x: -0.15772553428835867, y: -0.7700652053068575 },
    { x: -0.1270070450444056, y: -0.7836711911119708 },
    { x: -0.0951684130469074, y: -0.7942311382405959 },
    { x: -0.062495032850901626, y: -0.8016579582061256 },
    { x: -0.02928242470209217, y: -0.8059763869703366 },
    { x: 0.00418250025635626, y: -0.8071603933705995 },
    { x: 0.03761179305139532, y: -0.8051997052887491 },
    { x: 0.07071763099568142, y: -0.8001090083866196 },
    { x: 0.10320959245128111, y: -0.7918885098432591 },
    { x: 0.134798677354145, y: -0.7805799374564395 },
    { x: 0.16519657722647352, y: -0.7662371932046725 },
    { x: 0.1941137081486192, y: -0.748919054724023 },
    { x: 0.22126182274327255, y: -0.7287044591356419 },
    { x: 0.24646172395988103, y: -0.705992917688509 },
    { x: 0.27042811605651085, y: -0.6833113574191189 },
    { x: 0.2935522498121435, y: -0.6614269249128338 },
    { x: 0.31594558408750634, y: -0.6402340573221494 },
    { x: 0.33770831010282365, y: -0.6196380408622824 },
    { x: 0.3589311734375708, y: -0.5995528607013482 },
    { x: 0.3796973337781967, y: -0.579900027393222 },
    { x: 0.40008347985475634, y: -0.5606067493570983 },
    { x: 0.4201613352275292, y: -0.5416052696177914 },
    { x: 0.4399985323371352, y: -0.5228315569692281 },
    { x: 0.4596595725296922, y: -0.504224454308306 },
    { x: 0.47920690986264164, y: -0.4857251046289992 },
    { x: 0.4987013585100146, y: -0.46727574968264535 },
    { x: 0.5182031792984406, y: -0.44881937116377135 },
    { x: 0.5377727619439542, y: -0.4302988919363394 },
    { x: 0.5574712942997964, y: -0.41165639717445024 },
    { x: 0.5773615598171413, y: -0.39283243400856016 },
    { x: 0.5975088031531646, y: -0.3737652763272414 },
    { x: 0.6179815681468954, y: -0.3543900575947271 },
    { x: 0.6388526754619042, y: -0.3346378544777047 },
    { x: 0.6602003073706015, y: -0.3144346462096216 },
    { x: 0.6821093031111911, y: -0.2937001458611249 },
    { x: 0.7046726622334125, y: -0.2723464324690267 },
    { x: 0.7279930725720649, y: -0.25027624068777876 },
    { x: 0.752199978996238, y: -0.22738555814564856 },
    { x: 0.7774207173704459, y: -0.20355017023582161 },
    { x: 0.8037647094696927, y: -0.17862206250636986 },
    { x: 0.8300422031017065, y: -0.15219910918500412 },
    { x: 0.8547554784773178, y: -0.1240094996536292 },
    { x: 0.8777124848745345, y: -0.09414272665900433 },
    { x: 0.8987592287763329, y: -0.06270816362882596 },
    { x: 0.9177264967761565, y: -0.029827205842901418 },
  ],
  VR = 108,
  HR = 100,
  UR = 0.2,
  WR = `M79.4511 11.5693C94.8767 -3.85636 119.887 -3.85622 135.312 11.5693C150.738 26.995 150.738 52.0049 135.312 67.4306L129.302 73.4404L129.303 73.4414L83.7724 118.972C81.8111 120.933 79.4309 122.22 76.9199 122.833C76.463 122.944 76.0018 123.034 75.538 123.101C74.1477 123.301 72.734 123.301 71.3437 123.101C70.8802 123.034 70.4194 122.944 69.9628 122.833C69.8486 122.805 69.7347 122.776 69.621 122.745C69.3938 122.684 69.1679 122.616 68.9433 122.544C67.4837 122.073 66.0831 121.367 64.8017 120.426C64.6047 120.281 64.4108 120.13 64.2197 119.975C63.837 119.662 63.466 119.328 63.1093 118.972L11.5693 67.4306C-3.85643 52.0049 -3.85642 26.995 11.5693 11.5693C26.995 -3.85643 52.0049 -3.85643 67.4306 11.5693L73.4404 17.579L79.4511 11.5693Z`,
  GR = Float64Array.from({ length: 128 }, (e, t) => Math.cos((t / 128) * cR)),
  KR = Float64Array.from({ length: 128 }, (e, t) => Math.sin((t / 128) * cR)),
  qR = Float64Array.from({ length: 160 }, (e, t) => Math.cos((t / 160) * cR)),
  JR = Float64Array.from({ length: 160 }, (e, t) => Math.sin((t / 160) * cR));
function YR(e, t) {
  let n = gR(e),
    r = pR(e, n),
    i = hR(r),
    a = 1 / 0,
    o = -1 / 0;
  for (let e = 1; e < i.length; e += 2) {
    let t = i[e];
    (t < a && (a = t), t > o && (o = t));
  }
  let s = null,
    c = null,
    l = null,
    u = null,
    d = null,
    f = () => {
      if (c == null) {
        let e = i.length >> 1,
          t = Array(e);
        for (let n = 0; n < e; n++) t[n] = [i[n * 2], i[n * 2 + 1]];
        c = t;
      }
      return c;
    },
    p = () => ((u ??= bR(f())), u);
  return {
    spec: {
      get path() {
        return ((s ??= t == null ? mR(r) : ER(t, n)), s);
      },
      get outline() {
        return f();
      },
      outlineFlat: i,
      get ring() {
        return ((l ??= CR(f())), l);
      },
      top: J(a),
      bottom: J(o),
      get spanAt() {
        return p().spanAt;
      },
      get beltRadius() {
        if (d == null) {
          let e = p(),
            t = 0;
          for (let n = e.top; n <= e.bottom; n += 2) {
            let [r, i] = e.outerAt(n);
            t = Math.max(t, (i - r) / 2);
          }
          d = J(t);
        }
        return d;
      },
    },
    fittedPath: r,
  };
}
function XR(e, t) {
  let n = new uR(),
    r = e.length;
  for (let i = 0; i < r; i++) {
    let a = typeof t == `number` ? t : t[i % t.length];
    n.corner(e[(i - 1 + r) % r], e[i], e[(i + 1) % r], a);
  }
  return n.close();
}
function ZR(e, t, n, r = 0) {
  let i = Array(t);
  for (let n = 0; n < t; n++) {
    let a = r + (n / t) * cR;
    i[n] = [K + Math.cos(a) * e, K + Math.sin(a) * e];
  }
  return XR(i, n);
}
function QR(e) {
  let t = e.length,
    n = new Float64Array(t),
    r = new Float64Array(t),
    i = new Float64Array(t);
  for (let a = 0; a < t; a++) {
    let t = e[a][0] - K,
      o = e[a][1] - K,
      s = e[a][2];
    ((n[a] = t), (r[a] = o), (i[a] = s * s - (t * t + o * o)));
  }
  let a = new Float64Array(160),
    o = new Float64Array(160);
  for (let e = 0; e < 160; e++) {
    let s = qR[e],
      c = JR[e],
      l = 0;
    for (let e = 0; e < t; e++) {
      let t = s * n[e] + c * r[e],
        a = t * t + i[e];
      if (a <= 0) continue;
      if (l > t) {
        let e = l - t;
        if (a <= e * e) continue;
      }
      let o = t + Math.sqrt(a);
      o > l && (l = o);
    }
    ((a[e] = K + s * l), (o[e] = K + c * l));
  }
  return dR(a, o);
}
function $R(e, t, n) {
  let r = new Float64Array(128),
    i = new Float64Array(128);
  for (let a = 0; a < 128; a++) {
    let o = (a / 128) * cR,
      s = e * (1 + t * (Math.sin(o * 2 + n) * 0.6 + Math.sin(o * 3 - n) * 0.4));
    ((r[a] = K + GR[a] * s), (i[a] = K + KR[a] * s * 0.98));
  }
  return dR(r, i);
}
function ez(e, t, n, r) {
  let i = new Float64Array(128),
    a = new Float64Array(128),
    o = -1 / 0.4232,
    s = r + Math.PI;
  for (let c = 0; c < 128; c++) {
    let l = (c / 128) * cR,
      u = Math.abs(((((l - r + Math.PI) % cR) + cR) % cR) - Math.PI),
      d = Math.abs(((((l - s + Math.PI) % cR) + cR) % cR) - Math.PI),
      f = 1 - n * Math.exp(u * u * o) + n * 0.34 * Math.exp(d * d * o);
    ((i[c] = K + GR[c] * e * f), (a[c] = K + KR[c] * t * f));
  }
  return dR(i, a);
}
function tz(e, t, n) {
  let r = new Float64Array(128),
    i = new Float64Array(128);
  for (let a = 0; a < 128; a++) {
    let o = GR[a],
      s = KR[a],
      c = (1 - s) / 2;
    ((r[a] = K + o * e * (1 - n * c * c)), (i[a] = K + s * t));
  }
  return dR(r, i);
}
function nz(e, t, n) {
  let r = new Float64Array(128),
    i = new Float64Array(128),
    a = 2 / n;
  for (let n = 0; n < 128; n++) {
    let o = GR[n],
      s = KR[n];
    ((r[n] = K + Math.sign(o) * Math.abs(o) ** +a * e),
      (i[n] = K + Math.sign(s) * Math.abs(s) ** +a * t));
  }
  return dR(r, i);
}
function rz(e, t, n) {
  let r = new Float64Array(128),
    i = new Float64Array(128),
    a = n / 2 - 0.5;
  for (let n = 0; n < 128; n++) {
    let o = GR[n],
      s = KR[n];
    ((r[n] = K + o * e * Math.max(1 - s * s, 0) ** +a * 1), (i[n] = K + s * t));
  }
  return dR(r, i);
}
function iz(e, t) {
  return new uR()
    .move(K - e + t, K - t)
    .line(K + e - t, K - t)
    .arc(K + e - t, K, t, t, -Math.PI / 2, Math.PI / 2)
    .line(K - e + t, K + t)
    .arc(K - e + t, K, t, t, Math.PI / 2, (Math.PI * 3) / 2)
    .close();
}
function az(e, t) {
  return new uR()
    .move(K - e, K + t - e)
    .line(K - e, K - t + e)
    .arc(K, K - t + e, e, e, Math.PI, cR)
    .line(K + e, K + t - e)
    .arc(K, K + t - e, e, e, 0, Math.PI)
    .close();
}
function oz(e, t, n) {
  return new uR()
    .move(K - e, K - t + n)
    .arc(K, K - t + n, e, n, Math.PI, cR)
    .line(K + e, K + t - n)
    .arc(K, K + t - n, e, n, 0, Math.PI)
    .close();
}
function sz(e, t, n) {
  let r = K + t;
  return new uR()
    .move(K - e, r - n)
    .arc(K, r - n, e, 2 * t - n, Math.PI, cR)
    .line(K + e, r - n)
    .curve(K + e, r, K + e, r, K + e - n, r)
    .line(K - e + n, r)
    .curve(K - e, r, K - e, r, K - e, r - n)
    .close();
}
function cz(e, t, n) {
  let r = K + t,
    i = K - t + e;
  return new uR()
    .move(K - e, i)
    .arc(K, i, e, e, Math.PI, cR)
    .line(K + e, r - n)
    .curve(K + e, r, K + e, r, K + e - n, r)
    .line(K - e + n, r)
    .curve(K - e, r, K - e, r, K - e, r - n)
    .close();
}
function lz(e, t, n) {
  let r = K - t,
    i = K + t;
  return new uR()
    .move(K - e, r + n)
    .curve(K - e, r - 2, K - e * 0.5, r - 10, K, r - 10)
    .curve(K + e * 0.5, r - 10, K + e, r - 2, K + e, r + n)
    .curve(K + e, K + t * 0.42, K + e * 0.62, i, K, i)
    .curve(K - e * 0.62, i, K - e, K + t * 0.42, K - e, r + n)
    .close();
}
function uz(e, t, n, r) {
  let i = lR(e / (n - t), -1, 1),
    a = Math.sqrt(1 - i * i),
    o = [K + e * a, n - e * i],
    s = [K - e * a, n - e * i],
    c = Math.atan2(o[1] - n, o[0] - K);
  return new uR()
    .corner(o, [K, t], s, r)
    .line(s[0], s[1])
    .arc(K, n, e, e, Math.PI - c, c)
    .close();
}
var dz = {
    pebble: () => YR($R(108, 0.075, 1.1)),
    bean: () => YR(ez(94, 112, 0.34, Math.PI)),
    egg: () => YR(tz(98, 113, 0.22)),
    gumdrop: () => YR(tz(VR, HR, UR)),
    squircle: () => YR(nz(107, 107, 3.2)),
    square: () =>
      YR(
        XR(
          [
            [K - 107, K - 107],
            [K + 107, K - 107],
            [K + 107, K + 107],
            [K - 107, K + 107],
          ],
          28,
        ),
      ),
    tablet: () => YR(iz(114, 74)),
    capsule: () => YR(az(72, 113)),
    cylinder: () => YR(oz(94, 110, 48)),
    hex: () => YR(ZR(114, 6, 20, Math.PI / 6)),
    gem: () => YR(nz(112, 113, 1.5)),
    shield: () => YR(lz(98, 108, 30)),
    dome: () => YR(sz(114, 82, 26)),
    arch: () => YR(cz(76, 113, 42)),
    cloud: () =>
      YR(
        QR([
          [K - 62, K + 26, 56],
          [K + 62, K + 26, 54],
          [K, K + 34, 62],
          [K - 24, K - 30, 62],
          [K + 38, K - 26, 54],
        ]),
      ),
    leaf: () => YR(rz(88, 113, 1.5)),
    clover: () => YR(QR(_R(38, 58))),
    house: () =>
      YR(
        XR(
          [
            [K - 100, K + 110],
            [K + 100, K + 110],
            [K + 100, K - 110 + 78],
            [K, K - 110],
            [K - 100, K - 110 + 78],
          ],
          29,
        ),
      ),
    heart: () => YR(fR(WR), WR),
    sparkle: () => YR(fR(yR), yR),
    star6: () => YR(fR(vR), vR),
  },
  fz = new Map();
function pz(e) {
  let t = fz.get(e);
  if (t != null) return t;
  let n = dz[e]();
  return (fz.set(e, n), n);
}
function mz(e) {
  return pz(e).spec;
}
var hz = (e, t = 4) => {
    let n = pz(e);
    return t === 4 ? n.spec.outlineFlat : hR(n.fittedPath, t);
  },
  gz = (e, t) => YR(uz(e, K - 114, K + 26, t)).spec,
  _z = (e, t) => YR(ZR(130, 3, [t, e, e], -Math.PI / 2)).spec,
  vz = Math.PI * 2,
  yz = 0.36,
  bz = 0.22,
  xz = 4,
  Sz = 1e-12,
  Cz = 96,
  wz = Float64Array.from({ length: Cz }, (e, t) => (1 - Math.cos((t / 95) * Math.PI)) / 2),
  Tz = Float64Array.from({ length: 64 }, (e, t) => Math.sin((t / 64) * vz)),
  Ez = Float64Array.from({ length: 64 }, (e, t) => Math.cos((t / 64) * vz)),
  Dz = new Float64Array(),
  Oz = 33,
  kz = 40,
  Az = 0.72,
  jz = 16,
  Mz = 160,
  Nz = 180,
  Pz = Float64Array.from({ length: Nz }, (e, t) => Math.cos(((t + 0.5) / Nz) * vz)),
  Fz = Float64Array.from({ length: Nz }, (e, t) => Math.sin(((t + 0.5) / Nz) * vz)),
  Iz = 64,
  Lz = 1e-5,
  Rz = {
    pebble: () => Jz(1.2167999999999999, `pebble`),
    bean: () => {
      let e = hB(`bean`);
      return {
        size: 1.17,
        silhouette: { kind: `solid`, samples: Dz, balls: e, isLoop: !1, yawPeriod: null },
        seat: tB(`bean`, e),
      };
    },
    egg: () => Jz(1.17, `egg`),
    squircle: () => ({
      size: 1.17,
      silhouette: Kz(oB(`squircle`, 0.28, 0.11)),
      seat: { kind: `front`, faceZ: 0.28 },
    }),
    tablet: () => {
      let { x0: e, x1: t, y0: n, y1: r } = aB(`tablet`),
        i = (t - e) / 2 / K,
        a = (r - n) / 2 / K,
        o = Math.max(0, i - a);
      return {
        size: 1.3922999999999999,
        silhouette: {
          kind: `solid`,
          samples: Dz,
          balls: pB(`tablet`, `x`),
          isLoop: !1,
          yawPeriod: null,
        },
        seat: {
          kind: `wrapX`,
          wrapR: a,
          wrapX0: -i + 0.02,
          wrapX1: i - 0.02,
          radiusAtX: (e) => {
            let t = Math.abs(e) - o;
            return t <= 0 ? a : Math.sqrt(Math.max(0, a * a - t * t));
          },
        },
      };
    },
    capsule: () => {
      let e = pB(`capsule`, `y`),
        { y0: t, y1: n } = aB(`capsule`),
        r = -(n - K) / K,
        i = -(t - K) / K,
        { hx: a, hz: o } = mB(e);
      return {
        size: 1.17,
        silhouette: { kind: `solid`, samples: Dz, balls: e, isLoop: !1, yawPeriod: null },
        seat: {
          kind: `wrap`,
          wrapR: Math.max(0.35, (a + o) * 0.5),
          wrapY0: r,
          wrapY1: i,
          eyeY: (r + i) * 0.5,
        },
      };
    },
    cylinder: () => Yz(`cylinder`, (e, t) => (t + e) * 0.5),
    hex: () => Xz(1.2519, rB(hz(`hex`))),
    gem: () => Jz(1.17, `gem`),
    crystal: () => ({
      size: 1.3805999999999998,
      silhouette: Kz(sB()),
      seat: { kind: `front`, faceZ: (Math.sqrt(3) / 2) * 0.64 },
    }),
    wedge: () => {
      let e = _z(60, 80),
        t = e.outlineFlat,
        n = uB(t),
        [r, i] = e.spanAt(e.top + (e.bottom - e.top) * 0.5),
        a = -(e.top - K) / K,
        o = -(e.bottom - K) / K;
      return {
        size: 1.3590719999999998,
        silhouette: qz(dB(t, n)),
        seat: {
          kind: `wrap`,
          wrapR: Math.max(0.2, (i - r) / 2 / K),
          wrapY0: o,
          wrapY1: a,
          eyeY: a + (o - a) * 0.5,
          radiusAt: fB(t, n),
        },
      };
    },
    shield: () => Jz(1.17, `shield`),
    dome: () => Jz(1.17, `dome`),
    arch: () => Yz(`arch`, (e, t) => e + (t - e) * 0.42),
    cloud: () => eB(1.3455, hz(`cloud`, 1), 0.72),
    teardrop: () => {
      let e = gz(88, 48),
        t = e.outlineFlat,
        n = uB(t),
        [r, i] = e.spanAt(e.top + (e.bottom - e.top) * 0.62),
        a = -(e.bottom - K) / K,
        o = -(e.top - K) / K;
      return {
        size: 1.318122,
        silhouette: qz(dB(t, n)),
        seat: {
          kind: `wrap`,
          wrapR: Math.max(0.2, (i - r) / 2 / K),
          wrapY0: a,
          wrapY1: o,
          eyeY: (a + o) * 0.5,
          radiusAt: fB(t, n),
        },
      };
    },
    leaf: () => Jz(1.17, `leaf`),
    square: () => Xz(1.0413, rB(hz(`square`))),
    starFlower: () => Xz(1.3922999999999999, bB()),
    sparkle: () => Xz(1.521, rB(hz(`sparkle`))),
    clover: () => Xz(1.0881, rB(hz(`clover`))),
    heartChubby: () => $z(1.3571999999999997, BR, 0.62),
    house: () => Xz(1.17, rB(hz(`house`))),
    star6: () => Zz(1.4976, rB(hz(`star6`)), 0.3, 0.18),
  },
  zz = 1.17,
  Bz = new Map(),
  Vz = null,
  Hz = null;
function Uz(e) {
  let t = Bz.get(e);
  if (t != null) return t;
  let n = Rz[e]();
  return (Bz.set(e, n), n);
}
function Wz() {
  return ((Hz ??= Jz(zz, `gumdrop`)), Hz);
}
function Gz() {
  return (
    (Vz ??= {
      size: 1.17,
      silhouette: {
        kind: `solid`,
        samples: iB(hz(`bean`)),
        balls: [],
        isLoop: !0,
        yawPeriod: null,
      },
      seat: null,
    }),
    Vz
  );
}
function Kz(e) {
  return { kind: `solid`, samples: e, balls: [], isLoop: !1, yawPeriod: null };
}
function qz({ ys: e, radii: t }) {
  return { kind: `revolved`, ys: e, radii: t, yawPeriod: 360 / 64 };
}
function Jz(e, t) {
  let n = hz(t),
    r = uB(n);
  return { size: e, silhouette: qz(dB(n, r)), seat: tB(t, [], n, r) };
}
function Yz(e, t) {
  let n = mz(e),
    r = n.outlineFlat,
    i = uB(r),
    a = -(n.top - K) / K,
    o = -(n.bottom - K) / K;
  return {
    size: 1.17,
    silhouette: qz(dB(r, i)),
    seat: {
      kind: `wrap`,
      wrapR: n.beltRadius / K,
      wrapY0: o,
      wrapY1: a,
      eyeY: t(a, o),
      radiusAt: fB(r, i),
    },
  };
}
function Xz(e, t) {
  return Zz(e, t, yz, bz);
}
function Zz(e, { xs: t, ys: n }, r, i) {
  let { cx: a, cy: o, scales: s, zs: c } = yB(t, n, r, i);
  return {
    size: e,
    silhouette: {
      kind: `bevel`,
      baseX: t,
      baseY: n,
      cx: a,
      cy: o,
      scales: s,
      zs: c,
      isConvex: Qz(t, n),
    },
    seat: { kind: `front`, faceZ: r },
  };
}
function Qz(e, t) {
  let n = e.length,
    r = 0;
  for (let i = 0; i < n; i++) {
    let a = i + 1 < n ? i + 1 : 0,
      o = a + 1 < n ? a + 1 : 0,
      s = e[i],
      c = t[i],
      l = e[a],
      u = t[a],
      d = e[o],
      f = t[o],
      p = (l - s) * (f - u) - (u - c) * (d - l);
    if (p < Sz && p > -1e-12) continue;
    let m = p > 0 ? 1 : -1;
    if (r === 0) r = m;
    else if (m !== r) return !1;
  }
  return !0;
}
function $z(e, t, n) {
  let r = CB(t, n);
  return {
    size: e,
    silhouette: {
      kind: `loft`,
      baseX: r.baseX,
      baseY: r.baseY,
      cx: r.cx,
      cy: r.cy,
      scales: r.scales,
      zs: r.zs,
    },
    seat: { kind: `loft`, surfaceZ: TB(r) },
  };
}
function eB(e, t, n) {
  let r = t.length >> 1,
    i = r / Mz,
    a = i > 1 ? Mz : r,
    o = new Float64Array(a),
    s = new Float64Array(a);
  for (let e = 0; e < a; e++) {
    let n = i > 1 ? Math.floor(e * i) : e;
    ((o[e] = (t[n * 2] - K) / K), (s[e] = -(t[n * 2 + 1] - K) / K));
  }
  let c = wB(o, s, n);
  return {
    size: e,
    silhouette: {
      kind: `loft`,
      baseX: c.baseX,
      baseY: c.baseY,
      cx: c.cx,
      cy: c.cy,
      scales: c.scales,
      zs: c.zs,
    },
    seat: { kind: `loft`, surfaceZ: TB(c) },
  };
}
function tB(e, t, n, r) {
  let i = mz(e),
    a = -(i.bottom - K) / K,
    o = -(i.top - K) / K,
    s = n != null && r != null ? fB(n, r) : fB(i.outlineFlat),
    c = Math.min(o - 0.02, Math.max(a + 0.02, 0));
  return {
    kind: `wrap`,
    wrapR: s(c),
    wrapY0: a,
    wrapY1: o,
    eyeY: c,
    radiusAt: s,
    puffAt: t.length > 0 ? (e, n) => nB(t, e, n) : void 0,
  };
}
function nB(e, t, n) {
  let r = e[0],
    i = -1 / 0,
    a = 1 / 0,
    o = !1;
  for (let s of e) {
    let e = Math.hypot(t - s[0], n - s[1]);
    if (e < s[3]) {
      let t = s[2] + Math.sqrt(s[3] * s[3] - e * e);
      (!o || t > i) && ((o = !0), (i = t), (r = s));
    } else !o && e - s[3] < a && ((a = e - s[3]), (r = s));
  }
  return { x: r[0], y: r[1], z: r[2], r: r[3] };
}
function rB(e) {
  let t = e.length >> 1,
    n = new Float64Array(t),
    r = new Float64Array(t);
  for (let i = 0; i < t; i++) ((n[i] = (e[i * 2] - K) / K), (r[i] = -(e[i * 2 + 1] - K) / K));
  return { xs: n, ys: r };
}
function iB(e) {
  let t = e.length >> 1,
    n = new Float64Array(t * 3);
  for (let r = 0; r < t; r++)
    ((n[r * 3] = (e[r * 2] - K) / K), (n[r * 3 + 1] = -(e[r * 2 + 1] - K) / K), (n[r * 3 + 2] = 0));
  return n;
}
function aB(e) {
  let t = 1 / 0,
    n = -1 / 0,
    r = 1 / 0,
    i = -1 / 0;
  for (let [a, o] of mz(e).ring)
    (a < t && (t = a), a > n && (n = a), o < r && (r = o), o > i && (i = o));
  return { x0: t, x1: n, y0: r, y1: i };
}
function oB(e, t, n) {
  let r = mz(e).ring,
    i = r.length,
    a = new Float64Array(i),
    o = new Float64Array(i);
  for (let e = 0; e < i; e++) ((a[e] = (r[e][0] - K) / K), (o[e] = -(r[e][1] - K) / K));
  let s = new Float64Array(5),
    c = new Float64Array(5);
  for (let e = 0; e <= xz; e++) {
    let r = (e / xz) * (Math.PI / 2);
    ((s[e] = n * (1 - Math.cos(r))), (c[e] = t - n + n * Math.sin(r)));
  }
  let l = new Float64Array(i * 5 * 6),
    u = 0;
  for (let e = 0; e < i; e++) {
    let t = a[e],
      n = o[e],
      r = e === 0 ? i - 1 : e - 1,
      d = e + 1 < i ? e + 1 : 0,
      f = o[d] - o[r],
      p = -(a[d] - a[r]),
      m = Math.hypot(f, p) || 1;
    ((f /= m), (p /= m), f * t + p * n < 0 && ((f = -f), (p = -p)));
    for (let e = 0; e <= xz; e++) {
      let r = s[e],
        i = c[e],
        a = t - f * r,
        o = n - p * r;
      ((l[u++] = a), (l[u++] = o), (l[u++] = i), (l[u++] = a), (l[u++] = o), (l[u++] = -i));
    }
  }
  return l;
}
function sB() {
  let e = 0.12,
    t = new Float64Array(14),
    n = new Float64Array(14),
    r = new Float64Array(14);
  ((n[0] = 1.04), (n[1] = -1.04));
  let i = 0.52,
    a = 2;
  for (let e = 0; e < 2; e++) {
    let o = e === 0 ? -1 : 1;
    for (let e = 0; e < 6; e++) {
      let s = (e / 6) * vz;
      ((t[a] = i * Math.cos(s)), (n[a] = o * 0.51), (r[a] = i * Math.sin(s)), a++);
    }
  }
  let o = new Float64Array(9),
    s = new Float64Array(9);
  for (let e = 0; e <= 8; e++) {
    let t = (e / 8) * Math.PI;
    ((o[e] = Math.sin(t)), (s[e] = Math.cos(t)));
  }
  let c = new Float64Array(14),
    l = new Float64Array(14);
  for (let e = 0; e < 14; e++) {
    let t = (e / 14) * vz;
    ((c[e] = Math.sin(t)), (l[e] = Math.cos(t)));
  }
  let u = new Float64Array(4200),
    d = 0;
  for (let i = 0; i < 14; i++) {
    let a = t[i],
      f = n[i],
      p = r[i];
    for (let t = 0; t <= 8; t++) {
      let n = o[t],
        r = e * s[t];
      if (t === 0 || t === 8) ((u[d++] = a), (u[d++] = f + r), (u[d++] = p + e * n));
      else {
        let t = e * n;
        for (let e = 0; e < 14; e++)
          ((u[d++] = a + t * c[e]), (u[d++] = f + r), (u[d++] = p + t * l[e]));
      }
    }
  }
  return u;
}
var cB = new Int32Array(Iz),
  lB = new Int32Array(Iz);
function uB(e) {
  let t = e.length >> 1,
    n = 1 / 0,
    r = -1 / 0;
  for (let t = 1; t < e.length; t += 2) {
    let i = e[t];
    (i < n && (n = i), i > r && (r = i));
  }
  ((n -= Lz), (r += Lz));
  let i = Iz / (r - n);
  cB.fill(0);
  let a = 0;
  for (let r = 0; r < t; r++) {
    let o = e[r * 2 + 1],
      s = e[(r + 1 < t ? r + 1 : 0) * 2 + 1],
      c = (o < s ? o : s) - Lz,
      l = (o < s ? s : o) + Lz,
      u = Math.floor((c - n) * i);
    u < 0 ? (u = 0) : u > 63 && (u = 63);
    let d = Math.floor((l - n) * i);
    d < 0 ? (d = 0) : d > 63 && (d = 63);
    for (let e = u; e <= d; e++) (cB[e]++, a++);
  }
  let o = new Int32Array(65);
  for (let e = 0; e < Iz; e++) {
    let t = o[e];
    ((lB[e] = t), (o[e + 1] = t + cB[e]));
  }
  let s = new Int32Array(a);
  for (let r = 0; r < t; r++) {
    let a = e[r * 2 + 1],
      o = e[(r + 1 < t ? r + 1 : 0) * 2 + 1],
      c = (a < o ? a : o) - Lz,
      l = (a < o ? o : a) + Lz,
      u = Math.floor((c - n) * i);
    u < 0 ? (u = 0) : u > 63 && (u = 63);
    let d = Math.floor((l - n) * i);
    d < 0 ? (d = 0) : d > 63 && (d = 63);
    for (let e = u; e <= d; e++) s[lB[e]++] = r;
  }
  return (a) => {
    let c = 1 / 0,
      l = -1 / 0;
    if (!(a >= n && a <= r)) return l - c;
    let u = Math.floor((a - n) * i);
    u < 0 ? (u = 0) : u > 63 && (u = 63);
    let d = o[u],
      f = o[u + 1];
    for (let n = d; n < f; n++) {
      let r = s[n],
        i = r + 1 < t ? r + 1 : 0,
        o = e[r * 2],
        u = e[r * 2 + 1],
        d = e[i * 2],
        f = e[i * 2 + 1],
        p = f - u;
      if (p < 1e-9 && p > -1e-9) {
        let e = u - a;
        e < 1e-6 &&
          e > -1e-6 &&
          (o < c && (c = o), d < c && (c = d), o > l && (l = o), d > l && (l = d));
      } else if ((u <= a && f >= a) || (f <= a && u >= a)) {
        let e = o + ((d - o) * (a - u)) / p;
        (e < c && (c = e), e > l && (l = e));
      }
    }
    return l - c;
  };
}
function dB(e, t = uB(e)) {
  let n = 1 / 0,
    r = -1 / 0;
  for (let t = 1; t < e.length; t += 2) {
    let i = e[t];
    (i < n && (n = i), i > r && (r = i));
  }
  let i = new Float64Array(Cz),
    a = new Float64Array(Cz),
    o = -(n - K) / K,
    s = -(r - K) / K,
    c = (e) => {
      let n = t(e);
      return n < 0 ? 0 : n / 2 / K;
    },
    l = r - n,
    u = (e, t) => {
      if (c(e) >= 0.06) return null;
      let n = c(e),
        r = l * 0.02;
      for (let i = l / 512; i <= l * 0.05; i += l / 512)
        if (Math.abs(c(e + t * i) - n) > 1e-4) {
          r = i;
          break;
        }
      return { yEdge: e, sign: t, dJoin: r, rJoin: c(e + t * r) };
    },
    d = [u(n, 1), u(r, -1)].filter((e) => e !== null),
    f = (e) => {
      let t = c(e);
      for (let n = 0; n < d.length; n++) {
        let r = d[n],
          i = (e - r.yEdge) * r.sign;
        i >= 0 && i < r.dJoin && (t = Math.min(t, r.rJoin * Math.sqrt(i / r.dJoin)));
      }
      return t;
    },
    p = f(n);
  ((i[0] = o), (a[0] = p < 0.06 ? 0 : p));
  for (let e = 1; e < 95; e++) {
    let t = n + (r - n) * wz[e],
      o = f(t);
    ((i[e] = -(t - K) / K), (a[e] = o < 1e-4 ? 0 : o));
  }
  let m = f(r);
  return ((i[95] = s), (a[95] = m < 0.06 ? 0 : m), { ys: i, radii: a });
}
function fB(e, t = uB(e)) {
  let n = 1 / 0,
    r = -1 / 0;
  for (let t = 1; t < e.length; t += 2) {
    let i = e[t];
    (i < n && (n = i), i > r && (r = i));
  }
  return (e) => {
    let i = Math.max(n, Math.min(r, K - e * K));
    return Math.max(0.02, t(i) / 2 / K);
  };
}
function pB(e, t) {
  let { x0: n, x1: r, y0: i, y1: a } = aB(e),
    o = (r - n) / 2 / K,
    s = (a - i) / 2 / K,
    c = t === `x` ? s : o,
    l = Math.max(0, (t === `x` ? o : s) - c),
    u = -l,
    d = [];
  for (let e = 0; e < Oz; e++) {
    let n = u + (l - u) * (e / 32);
    d.push(t === `x` ? [n, 0, 0, c] : [0, n, 0, c]);
  }
  return d;
}
function mB(e) {
  let t = 0.55,
    n = 0.35;
  for (let [r, , i, a] of e)
    ((t = Math.max(t, Math.abs(r) + a)), (n = Math.max(n, Math.abs(i) + a)));
  return { hx: t, hz: n };
}
function hB(e) {
  let t = hz(e),
    n = t.length >> 1,
    r = new Float64Array(n),
    i = new Float64Array(n);
  for (let e = 0; e < n; e++) ((r[e] = t[e * 2]), (i[e] = t[e * 2 + 1]));
  return vB(r, i, n).map((e) => [(e.x - K) / K, -(e.y - K) / K, 0, e.r / K]);
}
var gB = new Float64Array(42);
function _B(e) {
  let t = e.length;
  if (t === 0) return [];
  let n = new Float64Array(t),
    r = new Float64Array(t);
  for (let i = 0; i < t; i++) ((n[i] = e[i][0]), (r[i] = e[i][1]));
  return vB(n, r, t);
}
function vB(e, t, n) {
  if (n === 0) return [];
  let r = 1 / 0,
    i = -1 / 0,
    a = 1 / 0,
    o = -1 / 0;
  for (let s = 0; s < n; s++) {
    let n = e[s],
      c = t[s];
    (n < r && (r = n), n > i && (i = n), c < a && (a = c), c > o && (o = c));
  }
  let s = Math.max(i - r, o - a) / kz;
  if (!(s > 0)) return [];
  let c = s * s,
    l = new Int32Array(n),
    u = new Int32Array(33),
    d = new Int32Array(n),
    f = new Int32Array(32),
    p = i > r ? 32 / (i - r) : 0;
  for (let t = 0; t < n; t++) {
    let n = Math.floor((e[t] - r) * p);
    (n >= 32 ? (n = 31) : n < 0 && (n = 0), (d[t] = n), u[n + 1]++);
  }
  for (let e = 0; e < 32; e++) ((f[e] = u[e]), (u[e + 1] += u[e]));
  for (let e = 0; e < n; e++) l[f[d[e]]++] = e;
  for (let t = 0; t < 32; t++) {
    let n = u[t],
      r = u[t + 1];
    for (let t = n + 1; t < r; t++) {
      let r = l[t],
        i = e[r],
        a = t - 1;
      for (; a >= n && e[l[a]] > i;) ((l[a + 1] = l[a]), a--);
      l[a + 1] = r;
    }
  }
  let m = new Float64Array(n),
    h = new Float64Array(n),
    g = new Float64Array(n);
  for (let r = 0; r < n; r++) {
    let n = l[r],
      i = e[n];
    ((m[r] = i), (h[r] = t[n]), (g[r] = i * i));
  }
  let _ = 0;
  for (let e = a + s / 2; e < o; e += s) gB[_++] = e;
  if (_ === 0) return [];
  let v = 1 / s,
    y = gB[0],
    b = [];
  for (let e = 0; e < _; e++) b.push([]);
  for (let r = 0, i = n - 1; r < n; i = r++) {
    let n = t[r],
      a = t[i];
    if (n === a) continue;
    let o = n < a ? n : a,
      s = n < a ? a : n,
      c = Math.floor((o - y) * v);
    c < 0 && (c = 0);
    let l = Math.ceil((s - y) * v);
    l >= _ && (l = _ - 1);
    let u = e[r],
      d = e[i] - u,
      f = a - n;
    for (let e = c; e <= l; e++) {
      let t = gB[e];
      n > t != a > t && b[e].push(u + (d * (t - n)) / f);
    }
  }
  let x = new Int32Array(n),
    S = new Float64Array(n),
    C = new Float64Array(n),
    w = new Float64Array(n + 1),
    T = [];
  for (let e = 0; e < _; e++) {
    let t = b[e],
      a = t.length;
    if (a === 0) continue;
    for (let e = 1; e < a; e++) {
      let n = t[e],
        r = e - 1;
      for (; r >= 0 && t[r] > n;) ((t[r + 1] = t[r]), r--);
      t[r + 1] = n;
    }
    let o = gB[e],
      l = -1;
    for (let e = 0; e < n; e++) {
      let t = h[e] - o,
        n = t * t,
        r = m[e],
        i = g[e] + n,
        a = !1;
      for (; l >= 0;) {
        let e = m[x[l]];
        if (e === r) {
          if (n >= S[l]) {
            a = !0;
            break;
          }
          l--;
          continue;
        }
        let t = (i - C[l]) / (2 * (r - e));
        if (t <= w[l]) l--;
        else {
          w[l + 1] = t;
          break;
        }
      }
      a || (l < 0 && (w[0] = -1 / 0), l++, (x[l] = e), (S[l] = n), (C[l] = i));
    }
    w[l + 1] = 1 / 0;
    let u = 0,
      d = 0;
    for (let e = r + s / 2; e < i; e += s) {
      for (; u < a && t[u] <= e;) u++;
      if (!((a - u) & 1)) continue;
      for (; w[d + 1] < e;) d++;
      let n = m[x[d]] - e,
        r = n * n + S[d];
      if (d > 0 && e - w[d] < 1e-7) {
        let t = (m[x[d - 1]] - e) ** 2 + S[d - 1];
        t < r && (r = t);
      }
      if (d < l && w[d + 1] - e < 1e-7) {
        let t = (m[x[d + 1]] - e) ** 2 + S[d + 1];
        t < r && (r = t);
      }
      if (r > c) {
        let t = Math.sqrt(r);
        t > s && T.push({ x: e, y: o, r: t });
      }
    }
  }
  T.sort((e, t) => t.r - e.r);
  let E = [],
    D = s * 0.25;
  for (let e = 0; e < T.length; e++) {
    let t = T[e],
      n = t.x,
      r = t.y,
      i = t.r,
      a = !1;
    for (let e = 0; e < E.length; e++) {
      let t = E[e],
        o = t.r + D - i;
      if (o < 0) continue;
      let s = n - t.x;
      if (s > o || s < -o) continue;
      let c = r - t.y;
      if (
        !(c > o || c < -o) &&
        !(s * s + c * c > o * o * 1.000000001) &&
        Math.hypot(s, c) + i <= t.r + D
      ) {
        a = !0;
        break;
      }
    }
    a || E.push(t);
  }
  return E;
}
function yB(e, t, n, r) {
  let i = e.length,
    a = 1 / 0,
    o = -1 / 0,
    s = 1 / 0,
    c = -1 / 0;
  for (let n = 0; n < i; n++) {
    let r = e[n],
      i = t[n];
    (r < a && (a = r), r > o && (o = r), i < s && (s = i), i > c && (c = i));
  }
  let l = (a + o) / 2,
    u = (s + c) / 2,
    d = Math.max(1e-4, Math.min((o - a) / 2, (c - s) / 2)),
    f = new Float64Array(10),
    p = new Float64Array(10),
    m = 0;
  for (let e = xz; e >= 0; e--) {
    let t = (e / xz) * (Math.PI / 2);
    ((f[m] = -(n - r + r * Math.sin(t))), (p[m] = 1 - (r / d) * (1 - Math.cos(t))), m++);
  }
  for (let e = 0; e <= xz; e++) {
    let t = (e / xz) * (Math.PI / 2);
    ((f[m] = n - r + r * Math.sin(t)), (p[m] = 1 - (r / d) * (1 - Math.cos(t))), m++);
  }
  return { cx: l, cy: u, scales: p, zs: f };
}
function bB() {
  let e = 0.58,
    t = 0.33,
    n = 0.9099999999999999,
    r = n / 4194304,
    i = new Float64Array(7),
    a = new Float64Array(7),
    o = new Float64Array(7),
    s = new Float64Array(7);
  ((o[0] = 0.1296), (s[0] = o[0]));
  for (let n = 0; n < 6; n++) {
    let r = -Math.PI / 2 + (n * vz) / 6,
      c = e * Math.cos(r),
      l = e * Math.sin(r);
    ((i[n + 1] = c), (a[n + 1] = l), (o[n + 1] = t * t), (s[n + 1] = t * t - (c * c + l * l)));
  }
  let c = (e, t, n) => {
      let r = e * t,
        s = e * n;
      for (let e = 0; e < 7; e++) {
        let t = r - i[e],
          n = s - a[e];
        if (t * t + n * n <= o[e]) return !0;
      }
      return !1;
    },
    l = new Float64Array(240),
    u = new Float64Array(240);
  for (let e = 0; e < 240; e++) {
    let t = (e / 240) * vz,
      o = Math.cos(t),
      d = Math.sin(t),
      f = 0.36;
    for (let e = 1; e < 7; e++) {
      let t = o * i[e] + d * a[e],
        n = t * t + s[e];
      if (n > 0) {
        let e = t + Math.sqrt(n);
        e > f && (f = e);
      }
    }
    let p = Math.min(Math.floor(f / r) * r, 0.9099997830390929);
    (p + r < n && c(p + r, o, d) ? (p += r) : c(p, o, d) || (p -= r),
      (l[e] = p * o),
      (u[e] = p * d));
  }
  return { xs: l, ys: u };
}
var xB = Float64Array.from(
    { length: 17 },
    (e, t) => Math.max(0, Math.cos(-Math.PI / 2 + (Math.PI * t) / jz)) ** +Az,
  ),
  SB = Float64Array.from({ length: 17 }, (e, t) => Math.sin(-Math.PI / 2 + (Math.PI * t) / jz));
function CB(e, t) {
  let n = e.length / Mz,
    r = n > 1 ? Mz : e.length,
    i = new Float64Array(r),
    a = new Float64Array(r);
  for (let t = 0; t < r; t++) {
    let r = n > 1 ? e[Math.floor(t * n)] : e[t];
    ((i[t] = r.x), (a[t] = r.y));
  }
  return wB(i, a, t);
}
function wB(e, t, n) {
  let r = e.length,
    i = 1 / 0,
    a = -1 / 0,
    o = 1 / 0,
    s = -1 / 0;
  for (let n = 0; n < r; n++) {
    let r = e[n],
      c = t[n];
    (r < i && (i = r), r > a && (a = r), c < o && (o = c), c > s && (s = c));
  }
  let c = (i + a) / 2,
    l = (o + s) / 2,
    u = new Float64Array(17);
  for (let e = 0; e <= jz; e++) u[e] = n * SB[e];
  return { baseX: e, baseY: t, cx: c, cy: l, scales: xB, zs: u, depth: n };
}
function TB({ baseX: e, baseY: t, cx: n, cy: r, depth: i }) {
  let a = e.length,
    o = new Float64Array(Nz),
    s = Nz / vz;
  for (let i = 0; i < a; i++) {
    let c = i + 1 < a ? i + 1 : 0,
      l = e[i] - n,
      u = t[i] - r,
      d = e[c] - n,
      f = t[c] - r,
      p = d - l,
      m = f - u,
      h = l * f - u * d,
      g = p * p + m * m;
    if (h * h <= 1e-12 * g || (l === 0 && u === 0) || (d === 0 && f === 0)) {
      for (let e = 0; e < Nz; e++) {
        let t = Pz[e],
          n = Fz[e],
          r = t * m - n * p;
        if (Math.abs(r) < 1e-9) continue;
        let i = (l * m - u * p) / r,
          a = (l * n - u * t) / r;
        i > o[e] && a >= 0 && a <= 1 && (o[e] = i);
      }
      continue;
    }
    let _ = Math.atan2(u, l);
    _ < 0 && (_ += vz);
    let v = Math.atan2(f, d);
    v < 0 && (v += vz);
    let y = v - _;
    y > Math.PI ? (y -= vz) : y < -Math.PI && (y += vz);
    let b = y < 0 ? _ + y : _,
      x = y < 0 ? _ : _ + y,
      S = Math.floor(b * s) - 1,
      C = Math.ceil(x * s) + 1;
    for (let e = S; e <= C; e++) {
      let t = ((e % Nz) + Nz) % Nz,
        n = Pz[t],
        r = Fz[t],
        i = n * m - r * p;
      if (Math.abs(i) < 1e-9) continue;
      let a = (l * m - u * p) / i,
        s = (l * r - u * n) / i;
      a > o[t] && s >= 0 && s <= 1 && (o[t] = a);
    }
  }
  let c = (e, t) => {
    let i = e - n,
      a = t - r,
      s = Math.hypot(i, a);
    if (s < 1e-8) return 0;
    let c = (((Math.atan2(a, i) + vz) % vz) / vz) * Nz,
      l = Math.floor(c) % Nz,
      u = c - Math.floor(c),
      d = o[l],
      f = o[(l + 1) % Nz];
    return Math.min(1, s / Math.max(1e-8, d * (1 - u) + f * u));
  };
  return (e, t) => i * Math.sqrt(Math.max(0, 1 - c(e, t) ** (2 / Az)));
}
var EB = Math.PI * 2,
  DB = 0.2,
  OB = 0.36,
  kB = 1.18,
  AB = 160,
  jB = 480,
  MB = 16,
  NB = jB / MB,
  PB = Math.tan(Math.PI / 8),
  FB = Float64Array.from({ length: AB }, (e, t) => Math.cos((t / AB) * EB)),
  IB = Float64Array.from({ length: AB }, (e, t) => Math.sin((t / AB) * EB)),
  LB = Float64Array.from({ length: jB }, (e, t) => Math.cos((t / jB) * EB)),
  RB = Float64Array.from({ length: jB }, (e, t) => Math.sin((t / jB) * EB)),
  zB = 63,
  BB = 64 / EB,
  VB = 0.006,
  HB = 1024,
  UB = 1.0001,
  WB = 1e-6,
  GB = 1e-4,
  KB = 8,
  qB = 24,
  JB = 32,
  YB = 0.001,
  XB = 0,
  ZB = new Float64Array(),
  QB = new Float64Array(),
  $B = new Int32Array(),
  eV = new Int32Array(),
  tV = new Int32Array(),
  nV = new Int32Array(),
  rV = new Int32Array(),
  iV = new Int32Array(),
  aV = new Int32Array();
function oV(e) {
  if (e <= XB) return;
  let t = XB > 0 ? XB : 1024;
  for (; t < e;) t <<= 1;
  ((XB = t),
    (ZB = new Float64Array(t)),
    (QB = new Float64Array(t)),
    ($B = new Int32Array(t)),
    (eV = new Int32Array(t)),
    (tV = new Int32Array(t)),
    (nV = new Int32Array(t)),
    (rV = new Int32Array(t)));
}
function sV(e) {
  if (e + 1 <= iV.length) return;
  let t = iV.length > 0 ? iV.length : 256;
  for (; t < e + 1;) t <<= 1;
  ((iV = new Int32Array(t)), (aV = new Int32Array(t)));
}
var cV = 0,
  lV = new Float64Array(),
  uV = new Float64Array(),
  dV = new Float64Array(),
  fV = new Int32Array(),
  pV = new Int8Array(),
  mV = 0,
  hV = new Float64Array(),
  gV = 0,
  _V = new Float64Array(jB),
  vV = new Float64Array(MB),
  yV = new Float64Array(),
  bV = new Float64Array();
function xV(e, t, n) {
  if (e > cV) {
    let t = cV > 0 ? cV : 4096;
    for (; t < e;) t <<= 1;
    ((cV = t),
      (lV = new Float64Array(t)),
      (uV = new Float64Array(t)),
      (dV = new Float64Array(t)),
      (fV = new Int32Array(t)),
      (pV = new Int8Array(t)));
  }
  (t > mV && ((mV = t), (hV = new Float64Array(t))),
    n > gV && ((gV = n), (yV = new Float64Array(n)), (bV = new Float64Array(n))));
}
var SV = 0,
  CV = new Float64Array(),
  wV = new Float64Array(),
  TV = new Float64Array(),
  EV = new Float64Array(),
  DV = new Float64Array(),
  OV = new Float64Array();
function kV(e) {
  if (e <= SV) return;
  let t = SV > 0 ? SV : 64;
  for (; t < e;) t <<= 1;
  ((SV = t),
    (CV = new Float64Array(t)),
    (wV = new Float64Array(t)),
    (TV = new Float64Array(t)),
    (EV = new Float64Array(t)),
    (DV = new Float64Array(t)),
    (OV = new Float64Array(t)));
}
var AV = new Int32Array(12);
function jV(e, t) {
  return Math.max(DB, e.size) * ((OB * t) / kB);
}
function MV(e, t, n) {
  return JV(e.silhouette, UV(e, t, n));
}
var NV = 0,
  PV = new Float64Array(),
  FV = new Float64Array();
function IV(e) {
  if (e <= NV) return;
  let t = NV > 0 ? NV : 512;
  for (; t < e;) t <<= 1;
  ((NV = t), (PV = new Float64Array(t)), (FV = new Float64Array(t)));
}
function LV(e, t) {
  let { baseX: n, baseY: r, cx: i, cy: a } = e,
    o = n.length,
    { turns: s, center: c, radius: l } = t,
    [u, d, f, p, m, h, g, _] = s,
    v = i * u,
    y = a * u + a * f,
    b = -i * d,
    x = v * p + v * h,
    S = y * p - b * m,
    C = c + l * (x * g - S * _),
    w = c - l * (S * g + x * _),
    T = d * p + d * h,
    E = -u * m,
    D = l * (T * g - E * _),
    O = -l * (E * g + T * _);
  IV(o);
  let k = PV,
    A = FV;
  for (let e = 0; e < o; e++) {
    let t = n[e] - i,
      o = r[e] - a,
      s = t * u,
      c = o * u + o * f,
      v = -t * d,
      y = s * p + s * h,
      b = c * p - v * m;
    ((k[e] = l * (y * g - b * _)), (A[e] = -l * (b * g + y * _)));
  }
  return { pcx: C, pcy: w, dzx: D, dzy: O, bx: k, by: A, n: o };
}
function RV(e, t) {
  let { pcx: n, pcy: r, dzx: i, dzy: a, bx: o, by: s, n: c } = LV(e, t),
    { scales: l, zs: u } = e,
    d = l.length,
    f = Array(d);
  for (let e = 0; e < d; e++) {
    let t = l[e],
      d = u[e],
      p = n + i * d,
      m = r + a * d,
      h = new Float64Array(c * 2);
    for (let e = 0; e < c; e++) ((h[2 * e] = p + o[e] * t), (h[2 * e + 1] = m + s[e] * t));
    f[e] = h;
  }
  return f;
}
function zV(e, t, n) {
  let r = e.silhouette;
  if (r.kind === `bevel`) {
    if (!r.isConvex) return MV(e, t, n);
    let { turns: i, center: a, radius: o } = UV(e, t, n),
      [s, c, l, u, d, f, p, m] = i,
      { baseX: h, baseY: g, cx: _, cy: v, scales: y, zs: b } = r,
      x = h.length,
      S = y.length;
    oV(S * x);
    let C = 0;
    for (let e = 0; e < S; e++) {
      let t = y[e],
        n = b[e],
        r = n * c,
        i = n * s;
      for (let e = 0; e < x; e++) {
        let n = _ + (h[e] - _) * t,
          y = v + (g[e] - v) * t,
          b = n * s + r,
          x = y * s + y * l,
          S = i - n * c,
          w = b * u + b * f,
          T = x * u - S * d,
          E = a + o * (w * p - T * m),
          D = a - o * (T * p + w * m);
        Number.isFinite(E) && Number.isFinite(D) && ((ZB[C] = E), (QB[C] = D), C++);
      }
    }
    let w = [];
    return (qV(w, QV(ZB, QB, C)), w);
  }
  if (r.kind !== `extrusion` || !r.isConvex) return MV(e, t, n);
  let { projectFinite: i } = UV(e, t, n),
    a = 0;
  for (let e = 0; e < r.rings.length; e++) a += r.rings[e].length;
  oV(a);
  let o = 0;
  for (let e = 0; e < r.rings.length; e++) o = i(r.rings[e], ZB, QB, o);
  let s = [];
  return (qV(s, QV(ZB, QB, o)), s);
}
function BV(e, t, n) {
  let r = e.silhouette;
  if (r.kind === `bevel`) return r.isConvex ? null : RV(r, UV(e, t, n));
  if (r.kind !== `extrusion` || r.isConvex) return null;
  let { projectAll: i } = UV(e, t, n);
  return r.rings.map(i);
}
function VV(e, t, n) {
  let { rotate: r, project: i } = UV(e, t, n);
  return { rotate: r, project: i };
}
function HV(e, t, n, r) {
  return e.seat == null ? [] : hH(e.seat, r, UV(e, t, n));
}
function UV(e, t, n) {
  let r = n / 2,
    i = jV(e, n),
    a = (t.yaw * Math.PI) / 180,
    o = WV(a, (t.pitch * Math.PI) / 180, (t.roll * Math.PI) / 180),
    s = GV(o),
    [c, l, u, d, f, p, m, h] = o;
  return {
    turns: o,
    yawRad: a,
    center: r,
    rotate: s,
    project: (e) => {
      let t = s(e);
      return { x: r + i * t.x, y: r - i * t.y };
    },
    projectAll: (e) => {
      let t = new Float64Array(2 * e.length);
      for (let n = 0; n < e.length; n++) {
        let { x: a, y: o, z: s } = e[n],
          g = a * c + s * l,
          _ = o * c + o * u,
          v = s * c - a * l,
          y = g * d + g * p,
          b = _ * d - v * f;
        ((t[2 * n] = r + i * (y * m - b * h)), (t[2 * n + 1] = r - i * (b * m + y * h)));
      }
      return t;
    },
    projectFlatAll: (e) => {
      let t = e.length / 3,
        n = new Float64Array(2 * t);
      for (let a = 0, o = 0; a < t; a++, o += 3) {
        let t = e[o],
          s = e[o + 1],
          g = e[o + 2],
          _ = t * c + g * l,
          v = s * c + s * u,
          y = g * c - t * l,
          b = _ * d + _ * p,
          x = v * d - y * f;
        ((n[2 * a] = r + i * (b * m - x * h)), (n[2 * a + 1] = r - i * (x * m + b * h)));
      }
      return n;
    },
    projectFinite: (e, t, n, a) => {
      let o = a;
      for (let a = 0; a < e.length; a++) {
        let { x: s, y: g, z: _ } = e[a],
          v = s * c + _ * l,
          y = g * c + g * u,
          b = _ * c - s * l,
          x = v * d + v * p,
          S = y * d - b * f,
          C = r + i * (x * m - S * h),
          w = r - i * (S * m + x * h);
        Number.isFinite(C) && Number.isFinite(w) && ((t[o] = C), (n[o] = w), o++);
      }
      return o;
    },
    projectFlatFinite: (e, t, n, a) => {
      let o = a;
      for (let a = 0; a < e.length; a += 3) {
        let s = e[a],
          g = e[a + 1],
          _ = e[a + 2],
          v = s * c + _ * l,
          y = g * c + g * u,
          b = _ * c - s * l,
          x = v * d + v * p,
          S = y * d - b * f,
          C = r + i * (x * m - S * h),
          w = r - i * (S * m + x * h);
        Number.isFinite(C) && Number.isFinite(w) && ((t[o] = C), (n[o] = w), o++);
      }
      return o;
    },
    origin: { x: r, y: r },
    radius: i,
  };
}
function WV(e, t, n) {
  let [r, i, a] = KV(e),
    [o, s, c] = KV(t),
    [l, u, d] = KV(n);
  return [r, i, a, o, s, c, l, u, d];
}
function GV(e) {
  let [t, n, r, i, a, o, s, c, l] = e;
  return ({ x: e, y: u, z: d }) => {
    let f = e * t + d * n,
      p = u * t + u * r,
      m = d * t - e * n,
      h = f * i + f * o,
      g = p * i - m * a,
      _ = m * i + p * a;
    return { x: h * s - g * c, y: g * s + h * c, z: _ * s + _ * l };
  };
}
function KV(e) {
  let t = Math.cos(e);
  return [t, Math.sin(e), 1 - t];
}
function qV(e, t) {
  if (t.length < 4 || !Number.isFinite(t[0]) || !Number.isFinite(t[1])) return;
  let n = t;
  for (let e = 0; e < t.length; e += 2)
    if (!(Number.isFinite(t[e]) && Number.isFinite(t[e + 1]))) {
      n = [];
      for (let e = 0; e < t.length; e += 2)
        Number.isFinite(t[e]) && Number.isFinite(t[e + 1]) && n.push(t[e], t[e + 1]);
      break;
    }
  n.length >= 6 && e.push(n);
}
function JV(e, t) {
  if (e.kind === `loft`) {
    let n = [];
    return (qV(n, fH(e, t)), n);
  }
  if (e.kind === `revolved`) return XV(e, t);
  if (e.kind === `solid`) return ZV(e, t);
  let n = e.kind === `bevel` ? RV(e, t) : e.rings.map(t.projectAll),
    r = n[0],
    i = n[n.length - 1],
    a = [];
  (qV(a, Array.from(i)), qV(a, Array.from(r)));
  let o = i.length / 2;
  for (let e = 1; e < n.length; e++) {
    let t = n[e - 1],
      r = n[e];
    for (let e = 0; e < r.length / 2; e++) {
      let n = (e + 1) % o;
      qV(a, [
        t[2 * e],
        t[2 * e + 1],
        t[2 * n],
        t[2 * n + 1],
        r[2 * n],
        r[2 * n + 1],
        r[2 * e],
        r[2 * e + 1],
      ]);
    }
  }
  return a;
}
function YV(e, t, n, r, i, a, o, s, c, l) {
  let [u, d, , f, p, m, h, g] = i,
    _ = l;
  for (let i = n; i <= r; i++) {
    let n = i & zB,
      r = e * Tz[n],
      l = e * Ez[n],
      v = r * u + l * d,
      y = l * u - r * d,
      b = v * f + v * m,
      x = t * f - y * p,
      S = a + o * (b * h - x * g),
      C = a - o * (x * h + b * g);
    Number.isFinite(S) && Number.isFinite(C) && ((s[_] = S), (c[_] = C), _++);
  }
  return _;
}
function XV(e, t) {
  let { ys: n, radii: r } = e,
    i = n.length,
    { turns: a, yawRad: o, center: s, radius: c } = t,
    [l, , u, d, f, , p, m] = a,
    h = !(Math.abs(d) >= 0.05) || !Number.isFinite(o),
    g = h ? 0 : f / d;
  oV(i * 64);
  let _ = ZB,
    v = QB,
    y = 0;
  for (let e = 0; e < i; e++) {
    let t = r[e],
      f = n[e],
      b = f * l + f * u;
    if (t === 0) {
      let e = b * d,
        t = s + c * (-e * m),
        n = s - e * p * c;
      Number.isFinite(t) && Number.isFinite(n) && ((_[y] = t), (v[y] = n), y++);
      continue;
    }
    if (h || e === 0 || e === i - 1) {
      y = YV(t, b, 0, zB, a, s, c, _, v, y);
      continue;
    }
    let x = n[e - 1] - f,
      S = f - n[e + 1];
    if (!(x > 0) || !(S > 0)) {
      y = YV(t, b, 0, zB, a, s, c, _, v, y);
      continue;
    }
    let C = (r[e - 1] - t) / x,
      w = (t - r[e + 1]) / S;
    if (C > w + 1e-4) continue;
    let T = C * g,
      E = w * g,
      D = (T < E ? T : E) - VB,
      O = (T < E ? E : T) + VB;
    if (D > 1 || O < -1) continue;
    let k = Math.acos(O >= 1 ? 1 : O <= -1 ? -1 : O),
      A = Math.acos(D >= 1 ? 1 : D <= -1 ? -1 : D),
      j = Math.floor((k - o) * BB),
      M = Math.ceil((A - o) * BB);
    M - j >= zB
      ? (y = YV(t, b, 0, zB, a, s, c, _, v, y))
      : ((y = YV(t, b, j, M, a, s, c, _, v, y)),
        (y = YV(t, b, Math.floor((-A - o) * BB), Math.ceil((-k - o) * BB), a, s, c, _, v, y)));
  }
  for (let e = 0; e < y; e++) $B[e] = e;
  let b = sH(_, v, $B, y, tV),
    x = [];
  return (qV(x, $V(_, v, tV, b)), x);
}
function ZV(e, t) {
  let { turns: n, center: r, projectFlatAll: i, projectFlatFinite: a, origin: o, radius: s } = t,
    c = [],
    l = e.samples.length / 3;
  if (!e.isLoop && e.balls.length === 0) {
    oV(l);
    let t = a(e.samples, ZB, QB, 0);
    return (qV(c, QV(ZB, QB, t)), c);
  }
  if (e.isLoop) {
    let t = i(e.samples),
      n = [];
    for (let e = 0; e < t.length; e += 2) {
      let r = t[e],
        i = t[e + 1];
      Number.isFinite(r) && Number.isFinite(i) && n.push(r, i);
    }
    return (qV(c, n), c);
  }
  let [u, d, f, p, m, h, g, _] = n,
    v = e.balls.length;
  kV(v);
  let y = 0,
    b = 0,
    x = 0;
  for (let t = 0; t < v; t++) {
    let n = e.balls[t],
      i = n[3] * s;
    if (!(i > 1e-6)) continue;
    let a = n[0],
      o = n[1],
      c = n[2],
      l = a * u + c * d,
      v = o * u + o * f,
      S = c * u - a * d,
      C = l * p + l * h,
      w = v * p - S * m,
      T = r + s * (C * g - w * _),
      E = r - s * (w * g + C * _);
    Number.isFinite(T) &&
      Number.isFinite(E) &&
      ((CV[y] = T), (wV[y] = E), (TV[y] = i), (b += T), (x += E), y++);
  }
  y > 0 ? ((b /= y), (x /= y)) : ((b = o.x), (x = o.y));
  for (let e = 0; e < y; e++) {
    let t = CV[e] - b,
      n = wV[e] - x,
      r = TV[e];
    ((EV[e] = t), (DV[e] = n), (OV[e] = r * r - (t * t + n * n)));
  }
  if (l === 0) {
    let e = [],
      t = 0;
    for (let n = 0; n < AB; n++) {
      let r = FB[n],
        i = IB[n],
        a = 0;
      if (y > 0) {
        let e = r * EV[t] + i * DV[t],
          n = e * e + OV[t];
        if (n > 0) {
          let t = e + Math.sqrt(n);
          t > 0 && (a = t);
        }
        for (let e = 0; e < y; e++) {
          if (e === t) continue;
          let n = r * EV[e] + i * DV[e],
            o = n * n + OV[e];
          if (o <= 0) continue;
          if (a > n) {
            let e = a - n;
            if (o <= e * e) continue;
          }
          let s = n + Math.sqrt(o);
          s > a && ((a = s), (t = e));
        }
      }
      a > 0 && e.push(b + r * a, x + i * a);
    }
    if (e.length < 6) {
      let t = [],
        n = [];
      for (let r = 0; r < e.length; r += 2) (t.push(e[r]), n.push(e[r + 1]));
      for (let e = 0; e < y; e++) {
        let r = CV[e],
          i = wV[e],
          a = TV[e];
        for (let e = 0; e < 48; e++) {
          let o = (e / 48) * EB;
          (t.push(r + a * Math.cos(o)), n.push(i + a * Math.sin(o)));
        }
      }
      if (t.length >= 3) return (qV(c, QV(t, n)), c);
    }
    return (qV(c, e), c);
  }
  oV(l + AB);
  let S = a(e.samples, ZB, QB, 0),
    C = 0;
  for (let e = 0; e < AB; e++) {
    let t = FB[e],
      n = IB[e],
      r = 0;
    if (y > 0) {
      let e = t * EV[C] + n * DV[C],
        i = e * e + OV[C];
      if (i > 0) {
        let t = e + Math.sqrt(i);
        t > 0 && (r = t);
      }
      for (let e = 0; e < y; e++) {
        if (e === C) continue;
        let i = t * EV[e] + n * DV[e],
          a = i * i + OV[e];
        if (a <= 0) continue;
        if (r > i) {
          let e = r - i;
          if (a <= e * e) continue;
        }
        let o = i + Math.sqrt(a);
        o > r && ((r = o), (C = e));
      }
    }
    r > 0 && ((ZB[S] = b + t * r), (QB[S] = x + n * r), S++);
  }
  return (qV(c, QV(ZB, QB, S)), c);
}
function QV(e, t, n = e.length) {
  oV(n);
  let r = oH(e, t, n, $B),
    i = sH(e, t, $B, r, tV);
  return $V(e, t, tV, i);
}
function $V(e, t, n, r) {
  if (r < 3) {
    let i = [];
    for (let a = 0; a < r; a++) {
      let r = n[a];
      i.push(e[r], t[r]);
    }
    return i;
  }
  let i = nV,
    a = 0;
  for (let o = 0; o < r; o++) {
    let r = n[o],
      s = e[r],
      c = t[r];
    for (; a >= 2;) {
      let n = i[a - 2],
        r = i[a - 1];
      if ((e[r] - e[n]) * (c - t[n]) - (t[r] - t[n]) * (s - e[n]) > 0) break;
      a--;
    }
    i[a++] = r;
  }
  let o = rV,
    s = 0;
  for (let i = r - 1; i >= 0; i--) {
    let r = n[i],
      a = e[r],
      c = t[r];
    for (; s >= 2;) {
      let n = o[s - 2],
        r = o[s - 1];
      if ((e[r] - e[n]) * (c - t[n]) - (t[r] - t[n]) * (a - e[n]) > 0) break;
      s--;
    }
    o[s++] = r;
  }
  let c = [];
  for (let n = 0; n < a - 1; n++) {
    let r = i[n];
    c.push(e[r], t[r]);
  }
  for (let n = 0; n < s - 1; n++) {
    let r = o[n];
    c.push(e[r], t[r]);
  }
  return c;
}
var eH = new Int32Array(8),
  tH = new Float64Array(8),
  nH = new Float64Array(8),
  rH = new Float64Array(8),
  iH = new Float64Array(8),
  aH = new Float64Array(8);
function oH(e, t, n, r) {
  if (n < JB) {
    for (let e = 0; e < n; e++) r[e] = e;
    return n;
  }
  let i = e[0],
    a = t[0],
    o = 0,
    s = 0,
    c = 0,
    l = 0,
    u = 0,
    d = 0,
    f = 0,
    p = 0,
    m = i,
    h = i + a,
    g = a,
    _ = i - a,
    v = i,
    y = i + a,
    b = a,
    x = i - a;
  for (let r = 1; r < n; r++) {
    let n = e[r],
      i = t[r],
      a = n + i,
      S = n - i;
    (n < m && ((m = n), (o = r)),
      a < h && ((h = a), (s = r)),
      i < g && ((g = i), (c = r)),
      S > _ && ((_ = S), (l = r)),
      n > v && ((v = n), (u = r)),
      a > y && ((y = a), (d = r)),
      i > b && ((b = i), (f = r)),
      S < x && ((x = S), (p = r)));
  }
  ((eH[0] = o),
    (eH[1] = s),
    (eH[2] = c),
    (eH[3] = l),
    (eH[4] = u),
    (eH[5] = d),
    (eH[6] = f),
    (eH[7] = p));
  let S = 0;
  for (let n = 0; n < 8; n++) {
    let r = eH[n],
      i = eH[(n + 1) & 7],
      a = e[i] - e[r],
      o = t[i] - t[r];
    (a !== 0 || o !== 0) &&
      ((tH[S] = e[r]),
      (nH[S] = t[r]),
      (rH[S] = a),
      (iH[S] = o),
      (aH[S] = YB * Math.hypot(a, o)),
      S++);
  }
  if (S < 3) {
    for (let e = 0; e < n; e++) r[e] = e;
    return n;
  }
  let C = 0;
  for (let i = 0; i < n; i++) {
    let n = e[i],
      a = t[i],
      o = !0;
    for (let e = 0; e < S; e++)
      if (rH[e] * (a - nH[e]) - iH[e] * (n - tH[e]) <= aH[e]) {
        o = !1;
        break;
      }
    o || (r[C++] = i);
  }
  return C;
}
function sH(e, t, n, r, i) {
  if (r <= 1) return (r === 1 && (i[0] = n[0]), r);
  if (r <= qB) {
    for (let e = 0; e < r; e++) i[e] = n[e];
    for (let n = 1; n < r; n++) {
      let r = i[n],
        a = e[r],
        o = t[r],
        s = n - 1;
      for (; s >= 0 && (e[i[s]] > a || (e[i[s]] === a && t[i[s]] > o)); s--) i[s + 1] = i[s];
      i[s + 1] = r;
    }
    return r;
  }
  let a = 1 / 0,
    o = -1 / 0;
  for (let t = 0; t < r; t++) {
    let r = e[n[t]];
    (r < a && (a = r), r > o && (o = r));
  }
  let s = Math.ceil(r / KB),
    c = o > a ? s / (o - a) : 0;
  sV(s);
  let l = eV,
    u = iV,
    d = aV;
  for (let e = 0; e <= s; e++) u[e] = 0;
  for (let t = 0; t < r; t++) {
    let r = Math.floor((e[n[t]] - a) * c),
      i = r >= s ? s - 1 : r;
    ((l[t] = i), u[i + 1]++);
  }
  for (let e = 0; e < s; e++) ((d[e] = u[e]), (u[e + 1] += u[e]));
  for (let e = 0; e < r; e++) i[d[l[e]]++] = n[e];
  for (let n = 0; n < s; n++) {
    let r = u[n],
      a = u[n + 1];
    for (let n = r + 1; n < a; n++) {
      let a = i[n],
        o = e[a],
        s = t[a],
        c = n - 1;
      for (; c >= r && (e[i[c]] > o || (e[i[c]] === o && t[i[c]] > s)); c--) i[c + 1] = i[c];
      i[c + 1] = a;
    }
  }
  return r;
}
function cH(e, t) {
  let n = e < 0 ? -e : e,
    r = t < 0 ? -t : t;
  return e >= 0
    ? t >= 0
      ? n >= r
        ? r < n * PB
          ? 0
          : 1
        : n < r * PB
          ? 3
          : 2
      : n >= r
        ? r < n * PB
          ? 15
          : 14
        : n < r * PB
          ? 12
          : 13
    : t >= 0
      ? n >= r
        ? r < n * PB
          ? 7
          : 6
        : n < r * PB
          ? 4
          : 5
      : n >= r
        ? r < n * PB
          ? 8
          : 9
        : n < r * PB
          ? 11
          : 10;
}
function lH(e, t, n, r, i, a) {
  let o = r[e];
  if (o < 0) {
    let s = Math.atan2(n[e] - a, t[e] - i);
    (s < 0 && (s += EB), (o = Math.floor((s / EB) * jB)), o >= jB && (o = 0), (r[e] = o));
  }
  return o;
}
function uH(e, t, n, r, i, a, o, s, c, l) {
  let u = lH(e, n, r, i, c, l),
    d = lH(t, n, r, i, c, l) - u;
  d > jB / 2 ? (d -= jB) : d < -240 && (d += jB);
  let f = d < 0 ? -1 : 1,
    p = (d < 0 ? -d : d) + 3,
    m = u - f;
  m < 0 ? (m += jB) : m >= jB && (m -= jB);
  let h = 1 / 0,
    g = m;
  for (let e = 0; e < p; e++)
    (a[g] < h && (h = a[g]), (g += f), g < 0 ? (g += jB) : g >= jB && (g -= jB));
  let _ = (h - s) / UB;
  if (_ > 0 && o < _ * _) return;
  let v = n[e],
    y = r[e],
    b = n[t] - v,
    x = r[t] - y,
    S = v - c,
    C = y - l;
  g = m;
  for (let e = 0; e < p; e++) {
    let e = LB[g],
      t = RB[g],
      n = e * x - t * b;
    if (n >= 1e-9 || n <= -1e-9) {
      let r = (S * x - C * b) / n;
      if (r > a[g]) {
        let i = (S * t - C * e) / n;
        i >= 0 && i <= 1 && (a[g] = r);
      }
    }
    ((g += f), g < 0 ? (g += jB) : g >= jB && (g -= jB));
  }
}
function dH(e, t) {
  let n = 1 / 0;
  for (let r = 0; r < MB; r++) {
    let i = 1 / 0,
      a = r * NB,
      o = a === 0 ? 479 : a - 1;
    e[o] < i && (i = e[o]);
    for (let t = 0; t < NB; t++) {
      let n = e[a + t];
      n < i && (i = n);
    }
    let s = a + NB === jB ? 0 : a + NB;
    (e[s] < i && (i = e[s]), i < n && (n = i));
    let c = (i - t) / UB;
    vV[r] = c > 0 ? c * c : 0;
  }
  let r = (n - t) / UB;
  return r > 0 ? r * r : 0;
}
function fH(e, t) {
  let { baseX: n, baseY: r, cx: i, cy: a, scales: o, zs: s } = e,
    c = o.length,
    l = n.length,
    { turns: u, center: d, radius: f, origin: p } = t,
    [m, h, g, _, v, y, b, x] = u;
  xV(c * l, c, l);
  let S = i * m,
    C = a * m + a * g,
    w = -i * h,
    T = S * _ + S * y,
    E = C * _ - w * v,
    D = d + f * (T * b - E * x),
    O = d - f * (E * b + T * x),
    k = h * _ + h * y,
    A = -m * v,
    j = f * (k * b - A * x),
    M = -f * (A * b + k * x),
    ee = yV,
    N = bV;
  for (let e = 0; e < l; e++) {
    let t = n[e] - i,
      o = r[e] - a,
      s = t * m,
      c = o * m + o * g,
      l = -t * h,
      u = s * _ + s * y,
      d = c * _ - l * v;
    ((ee[e] = f * (u * b - d * x)), (N[e] = -f * (d * b + u * x)));
  }
  let P = (s[c - 1] - s[0]) * j,
    F = (s[c - 1] - s[0]) * M;
  if (Math.hypot(P, F) < 1e-4) {
    let e = 0,
      t = -1;
    for (let n = 0; n < c; n++) o[n] > t && ((t = o[n]), (e = n));
    let n = o[e],
      r = s[e],
      i = D + j * r,
      a = O + M * r,
      u = [];
    for (let e = 0; e < l; e++) u.push(i + ee[e] * n, a + N[e] * n);
    return u;
  }
  let I = p.x,
    te = p.y,
    ne = lV,
    re = uV,
    L = dV,
    ie = hV,
    ae = fV,
    oe = pV,
    se = 0;
  for (let e = 0; e < l; e++) {
    let t = ee[e] * ee[e] + N[e] * N[e];
    t > se && (se = t);
  }
  let ce = Math.sqrt(se),
    le = Math.hypot(j, M),
    ue = Math.hypot(D - I, O - te),
    de = 0;
  for (let e = 0; e < c; e++) {
    let t = o[e] * ce + Math.abs(s[e]) * le + ue;
    t > de && (de = t);
  }
  let fe = de * de * WB + GB,
    pe = _V;
  pe.fill(0);
  let me = c >> 1,
    he = (e) => {
      let t = o[e],
        n = s[e],
        r = D + j * n,
        i = O + M * n,
        a = e * l,
        c = 0;
      for (let e = 0; e < l; e++) {
        let n = a + e,
          o = r + ee[e] * t,
          s = i + N[e] * t;
        ((ne[n] = o), (re[n] = s));
        let l = o - I,
          u = s - te,
          d = l * l + u * u;
        ((L[n] = d), (ae[n] = -1), (oe[n] = -1), d > c && (c = d));
      }
      return ((ie[e] = c), c);
    };
  he(me);
  let ge = me * l;
  for (let e = 0; e < l; e++) {
    let t = e + 1 < l ? e + 1 : 0,
      n = ge + e,
      r = ge + t;
    uH(n, r, ne, re, ae, pe, L[n] > L[r] ? L[n] : L[r], fe, I, te);
  }
  let _e = dH(pe, fe),
    ve = Math.sqrt(_e),
    ye = new Uint8Array(c);
  ye[me] = 1;
  for (let e = 0; e < c; e++) {
    if (e === me) continue;
    let t = o[e] * ce + Math.abs(s[e]) * le + ue;
    ve === 0 || t >= ve ? ((ye[e] = 1), he(e)) : (ie[e] = t * t);
  }
  for (let e = 1; e < c; e++)
    for (let t = -1; t <= 1; t += 2) {
      let n = me + t * e;
      if (n < 0 || n >= c || ye[n] === 0 || (_e > 0 && ie[n] < _e)) continue;
      let r = n * l,
        i = !1;
      for (let e = 0; e < l; e++) {
        let t = e + 1 < l ? e + 1 : 0,
          n = r + e,
          a = r + t,
          o = L[n] > L[a] ? L[n] : L[a];
        if (_e > 0 && o < _e) continue;
        let s = oe[n];
        s < 0 && ((s = cH(ne[n] - I, re[n] - te)), (oe[n] = s));
        let c = oe[a];
        if ((c < 0 && ((c = cH(ne[a] - I, re[a] - te)), (oe[a] = c)), s === c)) {
          if (vV[s] > 0 && o < vV[s]) continue;
        } else {
          let e = (c - s + MB) & 15;
          if (e === 1 || e === 15) {
            let e = vV[s] < vV[c] ? vV[s] : vV[c];
            if (e > 0 && o < e) continue;
          }
        }
        (uH(n, a, ne, re, ae, pe, o, fe, I, te), (i = !0));
      }
      i && (_e = dH(pe, fe));
    }
  for (let e = 0; e < c - 1; e++) {
    let t = ie[e] > ie[e + 1] ? ie[e] : ie[e + 1];
    if (_e > 0 && t < _e) continue;
    (ye[e] === 0 && ((ye[e] = 1), he(e)), ye[e + 1] === 0 && ((ye[e + 1] = 1), he(e + 1)));
    let n = e * l,
      r = n + l;
    for (let e = 0; e < l; e++) {
      let t = n + e,
        i = r + e,
        a = L[t] > L[i] ? L[t] : L[i];
      if (_e > 0 && a < _e) continue;
      let o = oe[t];
      o < 0 && ((o = cH(ne[t] - I, re[t] - te)), (oe[t] = o));
      let s = oe[i];
      if ((s < 0 && ((s = cH(ne[i] - I, re[i] - te)), (oe[i] = s)), o === s)) {
        if (vV[o] > 0 && a < vV[o]) continue;
      } else {
        let e = (s - o + MB) & 15;
        if (e === 1 || e === 15) {
          let e = vV[o] < vV[s] ? vV[o] : vV[s];
          if (e > 0 && a < e) continue;
        }
      }
      uH(t, i, ne, re, ae, pe, a, fe, I, te);
    }
  }
  let R = [];
  for (let e = 0; e < jB; e++) {
    let t = pe[e];
    t > 0 && R.push(I + LB[e] * t, te + RB[e] * t);
  }
  return R;
}
function pH({ spec: e, view: t, sprite: n, a: r, d: i, e: a, f: o, centre: s }) {
  let c = e.silhouette,
    l = UV(e, t, n),
    { turns: u, center: d, radius: f, origin: p } = l,
    [m, h, g, _, v, y, b, x] = u;
  if (!Number.isFinite(d) || !Number.isFinite(f)) return null;
  let S = (e, t, n, c) => {
    if (!Number.isFinite(e) || !Number.isFinite(t)) return 0;
    let l = Math.abs(r * (Math.round(e * 100) / 100) + a - s),
      u = Math.abs(r * (Math.round(t * 100) / 100) + a - s),
      d = Math.abs(i * (Math.round(n * 100) / 100) + o - s),
      f = Math.abs(i * (Math.round(c * 100) / 100) + o - s);
    return Math.max(l, u, d, f);
  };
  if (c.kind === `revolved`) {
    let { ys: e, radii: t } = c,
      n = e.length;
    if (n === 0) return 0;
    let r = f * (m * b - h * v * x),
      i = f * (h * b + m * v * x),
      a = -f * (h * v * b + m * x),
      o = f * (m * v * b - h * x);
    if (!Number.isFinite(r) || !Number.isFinite(i) || !Number.isFinite(a) || !Number.isFinite(o))
      return null;
    let s = 64 / EB,
      l = (e, t, n, r) => {
        let i = n & 63,
          a = e * Tz[i] + t * Ez[i],
          o = (n - 1) & 63,
          s = e * Tz[o] + t * Ez[o];
        (r ? s > a : s < a) && ((a = s), (i = o));
        let c = (n + 1) & 63,
          l = e * Tz[c] + t * Ez[c];
        return ((r ? l > a : l < a) && (i = c), i);
      },
      u = Math.round(Math.atan2(r, i) * s),
      p = Math.round(Math.atan2(a, o) * s);
    ((AV[0] = l(r, i, u + 32, !1)),
      (AV[1] = l(r, i, u, !0)),
      (AV[2] = l(a, o, p + 32, !1)),
      (AV[3] = l(a, o, p, !0)));
    let C = 1 / 0,
      w = -1 / 0,
      T = 1 / 0,
      E = -1 / 0,
      D = 0;
    for (let r = 0; r < n; r++) {
      let n = e[r],
        i = t[r],
        a = n * m + n * g;
      if (i === 0) {
        let e = a * _,
          t = d + f * (-e * x),
          n = d - e * b * f;
        Number.isFinite(t) &&
          Number.isFinite(n) &&
          (t < C && (C = t), t > w && (w = t), n < T && (T = n), n > E && (E = n), D++);
      } else
        for (let e = 0; e < 4; e++) {
          let t = AV[e],
            n = i * Tz[t],
            r = i * Ez[t],
            o = n * m + r * h,
            s = r * m - n * h,
            c = o * _ + o * y,
            l = a * _ - s * v,
            u = d + f * (c * b - l * x),
            p = d - f * (l * b + c * x);
          Number.isFinite(u) &&
            Number.isFinite(p) &&
            (u < C && (C = u), u > w && (w = u), p < T && (T = p), p > E && (E = p), D++);
        }
    }
    return D >= 3 ? S(C, w, T, E) : null;
  }
  if (c.kind === `solid`) {
    let e = c.samples.length / 3;
    if (c.balls.length === 0) {
      let e = 1 / 0,
        t = -1 / 0,
        n = 1 / 0,
        r = -1 / 0,
        i = 0,
        a = c.samples;
      for (let o = 0; o < a.length; o += 3) {
        let s = a[o],
          c = a[o + 1],
          l = a[o + 2],
          u = s * m + l * h,
          p = c * m + c * g,
          S = l * m - s * h,
          C = u * _ + u * y,
          w = p * _ - S * v,
          T = d + f * (C * b - w * x),
          E = d - f * (w * b + C * x);
        Number.isFinite(T) &&
          Number.isFinite(E) &&
          (T < e && (e = T), T > t && (t = T), E < n && (n = E), E > r && (r = E), i++);
      }
      return i >= 3 ? S(e, t, n, r) : null;
    }
    if (e > 0 || c.isLoop) return null;
    let t = c.balls.length;
    kV(t);
    let n = 0,
      r = 0,
      i = 0;
    for (let e = 0; e < t; e++) {
      let t = c.balls[e],
        a = t[3] * f;
      if (!(a > 1e-6)) continue;
      let o = t[0],
        s = t[1],
        l = t[2],
        u = o * m + l * h,
        p = s * m + s * g,
        S = l * m - o * h,
        C = u * _ + u * y,
        w = p * _ - S * v,
        T = d + f * (C * b - w * x),
        E = d - f * (w * b + C * x);
      Number.isFinite(T) &&
        Number.isFinite(E) &&
        ((CV[n] = T), (wV[n] = E), (TV[n] = a), (r += T), (i += E), n++);
    }
    n > 0 ? ((r /= n), (i /= n)) : ((r = p.x), (i = p.y));
    for (let e = 0; e < n; e++) {
      let t = CV[e] - r,
        n = wV[e] - i,
        a = TV[e];
      ((EV[e] = t), (DV[e] = n), (OV[e] = a * a - (t * t + n * n)));
    }
    let a = 1 / 0,
      o = -1 / 0,
      s = 1 / 0,
      l = -1 / 0,
      u = 0,
      C = 0;
    for (let e = 0; e < AB; e++) {
      let t = FB[e],
        c = IB[e],
        d = 0;
      if (n > 0) {
        let e = t * EV[C] + c * DV[C],
          r = e * e + OV[C];
        if (r > 0) {
          let t = e + Math.sqrt(r);
          t > 0 && (d = t);
        }
        for (let e = 0; e < n; e++) {
          if (e === C) continue;
          let n = t * EV[e] + c * DV[e],
            r = n * n + OV[e];
          if (r <= 0) continue;
          if (d > n) {
            let e = d - n;
            if (r <= e * e) continue;
          }
          let i = n + Math.sqrt(r);
          i > d && ((d = i), (C = e));
        }
      }
      if (d > 0) {
        let e = r + t * d,
          n = i + c * d;
        (e < a && (a = e), e > o && (o = e), n < s && (s = n), n > l && (l = n), u++);
      }
    }
    return u >= 3 ? S(a, o, s, l) : null;
  }
  if (c.kind === `bevel`) {
    let { scales: e, zs: t } = c,
      n = e.length;
    if (n === 0) return 0;
    let { pcx: r, pcy: i, dzx: a, dzy: o, bx: s, by: u, n: d } = LV(c, l);
    if (
      (!c.isConvex && d < 5) ||
      !Number.isFinite(r) ||
      !Number.isFinite(i) ||
      !Number.isFinite(a) ||
      !Number.isFinite(o)
    )
      return null;
    let f = 1 / 0,
      p = -1 / 0,
      m = 1 / 0,
      h = -1 / 0,
      g = 0;
    for (let e = 0; e < d; e++) {
      let t = s[e],
        n = u[e];
      if (Number.isFinite(t) && Number.isFinite(n))
        (t < f && (f = t), t > p && (p = t), n < m && (m = n), n > h && (h = n), g++);
      else if (!c.isConvex) return null;
    }
    if (c.isConvex) {
      if (g * n < 3) return null;
      let s = 1 / 0,
        c = -1 / 0,
        l = 1 / 0,
        u = -1 / 0;
      for (let d = 0; d < n; d++) {
        let n = e[d],
          g = t[d],
          _ = r + a * g,
          v = i + o * g,
          y = _ + f * n,
          b = _ + p * n,
          x = v + m * n,
          S = v + h * n;
        (y < s && (s = y), b > c && (c = b), x < l && (l = x), S > u && (u = S));
      }
      return S(s, c, l, u);
    }
    let _ = 1 / 0,
      v = -1 / 0,
      y = 1 / 0,
      b = -1 / 0;
    for (let s = 0; s < n; s++) {
      let n = e[s],
        c = t[s],
        l = r + a * c,
        u = i + o * c,
        d = Math.round((l + f * n) * HB),
        g = Math.round((l + p * n) * HB),
        x = Math.round((u + m * n) * HB),
        S = Math.round((u + h * n) * HB);
      (d < _ && (_ = d), g > v && (v = g), x < y && (y = x), S > b && (b = S));
    }
    return S(_ / HB, v / HB, y / HB, b / HB);
  }
  if (c.kind === `extrusion`) {
    let e = c.rings;
    if (e.length === 0) return 0;
    if (c.isConvex) {
      let t = 1 / 0,
        n = -1 / 0,
        r = 1 / 0,
        i = -1 / 0,
        a = 0;
      for (let o = 0; o < e.length; o++) {
        let s = e[o];
        for (let e = 0; e < s.length; e++) {
          let { x: o, y: c, z: l } = s[e],
            u = o * m + l * h,
            p = c * m + c * g,
            S = l * m - o * h,
            C = u * _ + u * y,
            w = p * _ - S * v,
            T = d + f * (C * b - w * x),
            E = d - f * (w * b + C * x);
          Number.isFinite(T) &&
            Number.isFinite(E) &&
            (T < t && (t = T), T > n && (n = T), E < r && (r = E), E > i && (i = E), a++);
        }
      }
      return a >= 3 ? S(t, n, r, i) : null;
    }
    if (e[0].length < 5) return null;
    let t = 1 / 0,
      n = -1 / 0,
      r = 1 / 0,
      i = -1 / 0;
    for (let a = 0; a < e.length; a++) {
      let o = e[a];
      for (let e = 0; e < o.length; e++) {
        let { x: a, y: s, z: c } = o[e],
          l = a * m + c * h,
          u = s * m + s * g,
          p = c * m - a * h,
          S = l * _ + l * y,
          C = u * _ - p * v,
          w = Math.round((d + f * (S * b - C * x)) * HB),
          T = Math.round((d - f * (C * b + S * x)) * HB);
        if (!Number.isFinite(w) || !Number.isFinite(T)) return null;
        (w < t && (t = w), w > n && (n = w), T < r && (r = T), T > i && (i = T));
      }
    }
    return S(t / HB, n / HB, r / HB, i / HB);
  }
  let C = fH(c, l);
  if (C.length < 6) return null;
  let w = 1 / 0,
    T = -1 / 0,
    E = 1 / 0,
    D = -1 / 0;
  for (let e = 0; e < C.length; e += 2) {
    let t = C[e],
      n = C[e + 1];
    Number.isFinite(t) &&
      Number.isFinite(n) &&
      (t < w && (w = t), t > T && (T = t), n < E && (E = n), n > D && (D = n));
  }
  return S(w, T, E, D);
}
function mH(e, t, n, r) {
  let [i, a, o, s, c, , l, , u] = e,
    d = n * i + n * o,
    f = (r * i - t * a) * s + d * c;
  return f * l + f * u;
}
function hH(e, t, n) {
  switch (e.kind) {
    case `front`:
      return gH(e.faceZ, t, n);
    case `loft`:
      return _H(e.surfaceZ, t, n);
    case `wrap`:
      return vH(e, t, n);
    case `wrapX`:
      return yH(e, t, n);
    default:
      throw Error(`Unhandled case`);
  }
}
function gH(e, { loops: t, shiftY: n }, r) {
  let { turns: i, center: a, radius: o } = r;
  if (!(mH(i, 0, 0, 1) > 0.03)) return [];
  let [s, c, l, u, d, f, p, m] = i,
    h = Math.sin(n),
    g = [];
  for (let n = 0; n < t.length; n++) {
    let r = t[n];
    if (r.length < 3) continue;
    let i = [];
    for (let t = 0; t < r.length; t++) {
      let n = r[t],
        g = n.x,
        _ = n.y - h,
        v = g * s + e * c,
        y = _ * s + _ * l,
        b = e * s - g * c,
        x = v * u + v * f,
        S = y * u - b * d;
      i.push(a + o * (x * p - S * m), a - o * (S * p + x * m));
    }
    qV(g, i);
  }
  return g;
}
function _H(e, { loops: t, shiftY: n }, r) {
  let { turns: i, center: a, radius: o } = r;
  if (!(mH(i, 0, 0, 1) >= 0.05)) return [];
  let [s, c, l, u, d, f, p, m] = i,
    h = Math.sin(n),
    g = [];
  for (let n = 0; n < t.length; n++) {
    let r = t[n],
      _ = r.length;
    if (_ < 3) continue;
    let v = 0,
      y = 0;
    for (let e = 0; e < _; e++) ((v += r[e].x), (y += r[e].y - h));
    ((v /= _), (y /= _));
    let b = 0.004,
      x = (e(v + b, y) - e(v - b, y)) / (2 * b),
      S = (e(v, y + b) - e(v, y - b)) / (2 * b),
      C = Math.hypot(x, S, 1);
    if (mH(i, -x / C, -S / C, 1 / C) < 0.12) continue;
    let w = e(v, y),
      T = [];
    for (let e = 0; e < _; e++) {
      let t = r[e].x,
        n = r[e].y - h,
        i = w + (t - v) * x + (n - y) * S,
        g = t * s + i * c,
        _ = n * s + n * l,
        b = i * s - t * c,
        C = g * u + g * f,
        E = _ * u - b * d;
      T.push(a + o * (C * p - E * m), a - o * (E * p + C * m));
    }
    qV(g, T);
  }
  return g;
}
function vH(e, { loops: t, shiftY: n }, r) {
  let { turns: i, center: a, radius: o } = r,
    [s, c, l, u, d, f, p, m, h] = i,
    { wrapR: g, wrapY0: _, wrapY1: v, radiusAt: y, puffAt: b } = e,
    x = y ? 0.02 : 0.06,
    S = Math.min(v - x, Math.max(_ + x, e.eyeY - n)),
    C = 1 / 0,
    w = -1 / 0;
  for (let e = 0; e < t.length; e++) {
    let n = t[e];
    for (let e = 0; e < n.length; e++) {
      let t = n[e].y;
      (t < C && (C = t), t > w && (w = t));
    }
  }
  let T = 0;
  w - C <= v - _ && (S + C < _ ? (T = _ - (S + C)) : S + w > v && (T = v - (S + w)));
  let E = S + T,
    D = [];
  if (b) {
    let e = mH(i, 0, 0, 1);
    for (let n = 0; n < t.length; n++) {
      let r = t[n],
        g = r.length;
      if (g === 0) continue;
      let y = 0,
        x = 0;
      for (let e = 0; e < g; e++) ((y += r[e].x), (x += r[e].y + T));
      let C = S + x / g;
      C < _ ? (C = _) : C > v && (C = v);
      let w = b(y / g, C),
        E = [];
      for (let t = 0; t < g; t++) {
        let n = r[t],
          g = S + (n.y + T);
        g < _ ? (g = _) : g > v && (g = v);
        let y = n.x - w.x,
          b = g - w.y,
          x = Math.hypot(y, b),
          C = Math.min(x / w.r, Math.PI - 0.02),
          D = x > 1e-9 ? y / x : 1,
          O = x > 1e-9 ? b / x : 0,
          k = mH(i, D, O, 0);
        if (k * Math.sin(C) + e * Math.cos(C) < 0.06 && e > 0.06) {
          let t = 0,
            n = C;
          for (let r = 0; r < 20; r++) {
            let r = (t + n) / 2;
            k * Math.sin(r) + e * Math.cos(r) >= 0.06 ? (t = r) : (n = r);
          }
          C = t;
        }
        let A = Math.sin(C),
          j = Math.cos(C),
          M = D * A,
          ee = O * A,
          N = ee * s + ee * l,
          P = (j * s - M * c) * u + N * d;
        if (P * p + P * h >= 0.05) {
          let e = w.r * A,
            t = w.x + D * e,
            n = w.y + O * e,
            r = w.z + w.r * j,
            i = t * s + r * c,
            h = n * s + n * l,
            g = r * s - t * c,
            _ = i * u + i * f,
            v = h * u - g * d;
          E.push(a + o * (_ * p - v * m), a - o * (v * p + _ * m));
        }
      }
      E.length > 4 && qV(D, E);
    }
    return D;
  }
  for (let e = 0; e < t.length; e++) {
    let n = t[e],
      r = n.length,
      i = [];
    for (let e = 0; e < r; e++) {
      let t = n[e],
        r = E + t.y;
      r < _ ? (r = _) : r > v && (r = v);
      let b = y ? y(r) : g,
        x = b > 0.12 ? b : 0.12,
        S = t.x / x;
      S < -2.6 ? (S = -2.6) : S > 2.6 && (S = 2.6);
      let C = 0;
      if (y) {
        let e = 0.012,
          t = r + e < v ? r + e : v,
          n = r - e > _ ? r - e : _;
        C = -(y(t) - y(n)) / (2 * e);
      }
      let w = Math.sin(S),
        T = Math.cos(S),
        D = C * s + C * l,
        O = (T * s - w * c) * u + D * d;
      if (O * p + O * h >= 0.05) {
        let e = b * w,
          t = b * T,
          n = e * s + t * c,
          h = r * s + r * l,
          g = t * s - e * c,
          _ = n * u + n * f,
          v = h * u - g * d;
        i.push(a + o * (_ * p - v * m), a - o * (v * p + _ * m));
      }
    }
    i.length > 4 && qV(D, i);
  }
  return D;
}
function yH(e, { loops: t, shiftY: n }, r) {
  let { turns: i, center: a, radius: o } = r,
    [s, c, l, u, d, f, p, m, h] = i,
    { wrapR: g, wrapX0: _, wrapX1: v, radiusAtX: y } = e,
    b = Math.max(-2.4, Math.min(2.4, -n / g)),
    x = 1 / 0,
    S = -1 / 0;
  for (let e = 0; e < t.length; e++) {
    let n = t[e];
    for (let e = 0; e < n.length; e++) {
      let t = n[e].x;
      (t < x && (x = t), t > S && (S = t));
    }
  }
  let C = 0;
  S - x <= v - _ && (x < _ ? (C = _ - x) : S > v && (C = v - S));
  let w = g > 0.12 ? g : 0.12,
    T = [];
  for (let e = 0; e < t.length; e++) {
    let n = t[e],
      r = [];
    for (let e = 0; e < n.length; e++) {
      let t = n[e],
        i = t.x + C;
      i < _ ? (i = _) : i > v && (i = v);
      let g = y(i),
        x = t.y / w;
      x < -2.6 ? (x = -2.6) : x > 2.6 && (x = 2.6);
      let S = b + x,
        T = 0.012,
        E = i + T < v ? i + T : v,
        D = i - T > _ ? i - T : _,
        O = -(y(E) - y(D)) / (2 * T),
        k = Math.sin(S),
        A = Math.cos(S),
        j = k * s + k * l,
        M = (A * s - O * c) * u + j * d;
      if (M * p + M * h >= 0.05) {
        let e = g * k,
          t = g * A,
          n = i * s + t * c,
          h = e * s + e * l,
          _ = t * s - i * c,
          v = n * u + n * f,
          y = h * u - _ * d;
        r.push(a + o * (v * p - y * m), a - o * (y * p + v * m));
      }
    }
    r.length > 4 && qV(T, r);
  }
  return T;
}
var bH = { kind: `extrusion`, halfDepth: 0.36, bevel: 0.22 },
  xH = {
    cloud: { kind: `loft`, depth: 0.72 },
    square: bH,
    sparkle: bH,
    clover: bH,
    heartChubby: { kind: `loft`, depth: 0.62 },
    starFlower: bH,
    teardrop: { kind: `revolve` },
    tablet: { kind: `pill`, axis: 0 },
    wedge: { kind: `revolve` },
    house: bH,
    star6: { kind: `extrusion`, halfDepth: 0.3, bevel: 0.18 },
    pebble: { kind: `revolve` },
    bean: { kind: `inscribedBalls` },
    egg: { kind: `revolve` },
    squircle: { kind: `roundedSlab`, halfDepth: 0.28, edge: 0.11 },
    capsule: { kind: `pill`, axis: 1 },
    cylinder: { kind: `revolve` },
    hex: bH,
    gem: { kind: `revolve` },
    crystal: { kind: `crystal` },
    shield: { kind: `revolve` },
    dome: { kind: `revolve` },
    arch: { kind: `revolve` },
    leaf: { kind: `revolve` },
  },
  SH = Math.PI * 2,
  CH = 1024,
  wH = { yaw: 0, pitch: 0, roll: 0 },
  TH = 4,
  EH = 64,
  DH = 96,
  OH = 4,
  kH = 0.72,
  AH = 16,
  jH = 33,
  MH = 1e-9,
  NH = 1e-15,
  PH = new Map();
function FH(e) {
  let t = PH.get(e);
  if (t != null) return t;
  let n = IH(e, xH[e]);
  return (PH.set(e, n), n);
}
function IH(e, t) {
  if (t.kind === `inscribedBalls`) return { kind: `balls`, balls: WH(LH(Gz())[0]) };
  let n = LH(Uz(e));
  switch (t.kind) {
    case `extrusion`:
      return RH(n, t.halfDepth, t.bevel);
    case `revolve`:
      return zH($H(n[0]));
    case `roundedSlab`:
      return BH(GH($H(n[0])), t.halfDepth, t.edge);
    case `pill`:
      return { kind: `balls`, balls: VH($H(n[0]), t.axis) };
    case `crystal`:
      return HH();
    case `loft`:
      return UH($H(n[0]), t.depth);
    default:
      throw Error(`Unhandled case`);
  }
}
function LH(e) {
  let t = jV(e, CH),
    n = CH / 2;
  return MV(e, wH, CH).map((e) => e.map((e, r) => (r % 2 == 0 ? (e - n) / t : (n - e) / t)));
}
function RH(e, t, n) {
  let r = e[0].length / 2,
    i = ZH(
      Array.from({ length: r }, (t, n) => {
        let i = e[2 + TH * r + n];
        return [i[0], i[1]];
      }),
    ),
    { x0: a, x1: o, y0: s, y1: c } = QH(i),
    l = (a + o) / 2,
    u = (s + c) / 2,
    d = Math.max(1e-4, Math.min((o - a) / 2, (c - s) / 2)),
    f = Math.min(t * 0.8, n),
    p = (e) => {
      let n = (e / TH) * (Math.PI / 2);
      return { z: t - f + f * Math.sin(n), scale: 1 - (f / d) * (1 - Math.cos(n)) };
    },
    m = Array.from({ length: 5 }, (e, t) => p(t)),
    { vertices: h, faces: g } = KH(
      [...m.map(({ z: e, scale: t }) => ({ z: -e, scale: t })).reverse(), ...m].map(
        ({ z: e, scale: t }) => i.map(([n, r]) => [l + (n - l) * t, u + (r - u) * t, e]),
      ),
      !0,
    ),
    _ = g.length - 1;
  return {
    kind: `mesh`,
    vertices: h,
    faces: g.map((e, t) => ({ corners: e, isBounding: t === 0 || t === _ })),
  };
}
function zH(e) {
  let t = new Map();
  for (let [n, r] of e) n > -1e-9 && t.set(r, Math.max(t.get(r) ?? 0, n));
  let n = [],
    r = (e) => n.push(e) - 1,
    i = [...t]
      .sort((e, t) => t[0] - e[0])
      .map(([e, t]) =>
        t <= MH
          ? [r([0, e, 0])]
          : Array.from({ length: EH }, (n, i) => {
              let a = (i / EH) * SH;
              return r([t * Math.sin(a), e, t * Math.cos(a)]);
            }),
      ),
    a = [i[0], i[i.length - 1]].filter((e) => e.length > 1),
    o = i.slice(1).flatMap((e, t) => JH(i[t], e));
  return YH(n, [...a, ...o]);
}
function BH(e, t, n) {
  let r = e.length,
    i = e.map((t, n) => {
      let i = e[(n - 1 + r) % r],
        a = e[(n + 1) % r],
        o = a[1] - i[1],
        s = -(a[0] - i[0]),
        c = Math.hypot(o, s) || 1;
      return ((o /= c), (s /= c), o * t[0] + s * t[1] < 0 ? [-o, -s] : [o, s]);
    }),
    a = [];
  return (
    e.forEach(([e, r], o) => {
      for (let s = 0; s <= OH; s++) {
        let c = (s / OH) * (Math.PI / 2),
          l = n * (1 - Math.cos(c)),
          u = t - n + n * Math.sin(c),
          d = e - i[o][0] * l,
          f = r - i[o][1] * l;
        a.push([d, f, u], [d, f, -u]);
      }
    }),
    qH(a)
  );
}
function VH(e, t) {
  let n = Math.max(...e.map((e) => Math.abs(e[1 - t]))),
    r = Math.max(...e.map((e) => Math.abs(e[t]))) - n;
  return Array.from({ length: jH }, (e, i) => {
    let a = -r + 2 * r * (i / 32);
    return { center: t === 0 ? [a, 0, 0] : [0, a, 0], radius: n };
  });
}
function HH() {
  let e = 0.12,
    t = [
      [0, 1.04, 0],
      [0, -1.04, 0],
    ],
    n = 0.52;
  for (let e of [-1, 1])
    for (let r = 0; r < 6; r++) {
      let i = (r / 6) * SH;
      t.push([n * Math.cos(i), e * 0.51, n * Math.sin(i)]);
    }
  let r = [];
  for (let [n, i, a] of t)
    for (let t = 0; t <= 8; t++) {
      let o = (t / 8) * Math.PI,
        s = Math.sin(o),
        c = t === 0 || t === 8 ? 1 : 14;
      for (let t = 0; t < c; t++) {
        let l = (t / c) * SH;
        r.push([n + e * s * Math.sin(l), i + e * Math.cos(o), a + e * s * Math.cos(l)]);
      }
    }
  return qH(r);
}
function UH(e, t) {
  let n = ZH(e),
    { x0: r, x1: i, y0: a, y1: o } = QH(n),
    s = (r + i) / 2,
    c = (a + o) / 2,
    { vertices: l, faces: u } = KH(
      Array.from({ length: 17 }, (e, r) => {
        let i = -Math.PI / 2 + (Math.PI * r) / AH,
          a = Math.max(0, Math.cos(i)) ** +kH,
          o = t * Math.sin(i);
        return n.map(([e, t]) => [s + (e - s) * a, c + (t - c) * a, o]);
      }),
      !1,
    );
  return { kind: `mesh`, vertices: l, faces: u.map((e) => ({ corners: e, isBounding: !1 })) };
}
function WH(e) {
  return _B($H(e).map(([e, t]) => [K + K * e, K - K * t])).map((e) => ({
    center: [(e.x - K) / K, -(e.y - K) / K, 0],
    radius: e.r / K,
  }));
}
function GH(e) {
  return Array.from({ length: DH }, (t, n) => {
    let r = (n / DH) * SH,
      i = Math.cos(r),
      a = -Math.sin(r),
      o = 0;
    return (
      e.forEach((t, n) => {
        let r = e[(n + 1) % e.length],
          s = r[0] - t[0],
          c = r[1] - t[1],
          l = i * c - a * s;
        if (Math.abs(l) < NH) return;
        let u = (t[0] * c - t[1] * s) / l,
          d = (t[0] * a - t[1] * i) / l;
        u > o && d >= -1e-9 && d <= 1.000000001 && (o = u);
      }),
      [i * o, a * o]
    );
  });
}
function KH(e, t) {
  let n = e[0].length,
    r = e.flat(),
    i = [],
    a = (e, t) => e * n + (t % n);
  t && i.push(Array.from({ length: n }, (e, t) => a(0, n - 1 - t)));
  for (let t = 1; t < e.length; t++)
    for (let e = 0; e < n; e++) i.push([a(t - 1, e), a(t - 1, e + 1), a(t, e + 1), a(t, e)]);
  return (
    t && i.push(Array.from({ length: n }, (t, n) => a(e.length - 1, n))), { vertices: r, faces: i }
  );
}
function qH(e) {
  return { kind: `mesh`, vertices: e, faces: kR(e).map((e) => ({ corners: e, isBounding: !0 })) };
}
function JH(e, t) {
  return e.length === 1 && t.length === 1
    ? []
    : e.length === 1
      ? t.map((n, r) => [e[0], n, t[(r + 1) % t.length]])
      : t.length === 1
        ? e.map((n, r) => [n, t[0], e[(r + 1) % e.length]])
        : e.map((n, r) => [n, t[r], t[(r + 1) % t.length], e[(r + 1) % e.length]]);
}
function YH(e, t) {
  let n = e.length,
    r = [
      e.reduce((e, t) => e + t[0], 0) / n,
      e.reduce((e, t) => e + t[1], 0) / n,
      e.reduce((e, t) => e + t[2], 0) / n,
    ];
  return {
    kind: `mesh`,
    vertices: e,
    faces: t.map((t) => {
      let [n, i, a] = XH(e, t),
        o = t.reduce((t, n) => [t[0] + e[n][0], t[1] + e[n][1], t[2] + e[n][2]], [0, 0, 0]),
        s = t.length;
      return {
        corners:
          n * (o[0] / s - r[0]) + i * (o[1] / s - r[1]) + a * (o[2] / s - r[2]) < 0
            ? [...t].reverse()
            : t,
        isBounding: !0,
      };
    }),
  };
}
function XH(e, t) {
  let n = 0,
    r = 0,
    i = 0;
  for (let a = 0; a < t.length; a++) {
    let o = e[t[a]],
      s = e[t[(a + 1) % t.length]];
    ((n += (o[1] - s[1]) * (o[2] + s[2])),
      (r += (o[2] - s[2]) * (o[0] + s[0])),
      (i += (o[0] - s[0]) * (o[1] + s[1])));
  }
  return [n, r, i];
}
function ZH(e) {
  let t = 0;
  return (
    e.forEach((n, r) => {
      let i = e[(r + 1) % e.length];
      t += n[0] * i[1] - i[0] * n[1];
    }),
    t < 0 ? [...e].reverse() : e
  );
}
function QH(e) {
  let t = 1 / 0,
    n = -1 / 0,
    r = 1 / 0,
    i = -1 / 0;
  for (let [a, o] of e)
    ((t = Math.min(t, a)), (n = Math.max(n, a)), (r = Math.min(r, o)), (i = Math.max(i, o)));
  return { x0: t, x1: n, y0: r, y1: i };
}
function $H(e) {
  return Array.from({ length: e.length / 2 }, (t, n) => [e[2 * n], e[2 * n + 1]]);
}
var eU = 1024,
  tU = 256,
  nU = 2,
  rU = -1,
  iU = -2,
  aU = 668265261,
  oU = 374761393;
function sU(e) {
  let t = e > 16 ? e : 16;
  return {
    ax: new Int32Array(t),
    ay: new Int32Array(t),
    bx: new Int32Array(t),
    by: new Int32Array(t),
    count: new Int32Array(t),
    length: 0,
  };
}
function cU(e) {
  let t = e.ax.length << 1,
    n = new Int32Array(t),
    r = new Int32Array(t),
    i = new Int32Array(t),
    a = new Int32Array(t),
    o = new Int32Array(t);
  return (
    n.set(e.ax),
    r.set(e.ay),
    i.set(e.bx),
    a.set(e.by),
    o.set(e.count),
    { ax: n, ay: r, bx: i, by: a, count: o, length: e.length }
  );
}
var lU = class {
    xs;
    ys;
    length = 0;
    table;
    mask;
    constructor(e = 256) {
      let t = 64;
      for (; t < e;) t <<= 1;
      ((this.xs = new Int32Array(t)),
        (this.ys = new Int32Array(t)),
        (this.table = new Int32Array(t << 1).fill(rU)),
        (this.mask = (t << 1) - 1));
    }
    growTable() {
      let e = (this.mask + 1) << 1,
        t = e - 1,
        n = new Int32Array(e).fill(rU),
        { xs: r, ys: i, length: a } = this;
      for (let e = 0; e < a; e++) {
        let a = Math.imul(r[e], aU) ^ Math.imul(i[e], oU);
        a ^= a >>> 16;
        let o = a & t;
        for (; n[o] !== rU;) o = (o + 1) & t;
        n[o] = e;
      }
      ((this.table = n), (this.mask = t));
    }
    id(e, t) {
      let n = e | 0,
        r = t | 0,
        { table: i, mask: a, xs: o, ys: s } = this,
        c = Math.imul(n, aU) ^ Math.imul(r, oU);
      c ^= c >>> 16;
      let l = c & a;
      for (;;) {
        let e = i[l];
        if (e === rU) break;
        if (o[e] === n && s[e] === r) return e;
        l = (l + 1) & a;
      }
      let u = this.length;
      if (u === o.length) {
        let e = new Int32Array(o.length << 1);
        (e.set(o), (this.xs = e));
        let t = new Int32Array(s.length << 1);
        (t.set(s), (this.ys = t));
      }
      return (
        (this.xs[u] = n),
        (this.ys[u] = r),
        (this.length = u + 1),
        (i[l] = u),
        this.length << 1 >= a + 1 && this.growTable(),
        u
      );
    }
  },
  uU = class {
    froms;
    tos;
    counts;
    entryLen = 0;
    live = 0;
    usedSlots = 0;
    table;
    mask;
    constructor(e = 256) {
      let t = 64;
      for (; t < e;) t <<= 1;
      ((this.froms = new Int32Array(t)),
        (this.tos = new Int32Array(t)),
        (this.counts = new Int32Array(t)),
        (this.table = new Int32Array(t << 1).fill(rU)),
        (this.mask = (t << 1) - 1));
    }
    rehash(e) {
      let t = e - 1,
        n = new Int32Array(e).fill(rU),
        { froms: r, tos: i, entryLen: a } = this;
      for (let e = 0; e < a; e++) {
        if (r[e] === iU) continue;
        let a = Math.imul(r[e], aU) ^ Math.imul(i[e], oU);
        a ^= a >>> 16;
        let o = a & t;
        for (; n[o] !== rU;) o = (o + 1) & t;
        n[o] = e;
      }
      ((this.table = n), (this.mask = t), (this.usedSlots = this.live));
    }
    appendEntry(e, t, n, r, i) {
      let a = this.entryLen;
      if (a === this.froms.length) {
        let e = a << 1,
          t = new Int32Array(e);
        (t.set(this.froms), (this.froms = t));
        let n = new Int32Array(e);
        (n.set(this.tos), (this.tos = n));
        let r = new Int32Array(e);
        (r.set(this.counts), (this.counts = r));
      }
      ((this.froms[a] = e),
        (this.tos[a] = t),
        (this.counts[a] = n),
        (this.entryLen = a + 1),
        this.live++,
        (this.table[r] = a),
        i && this.usedSlots++);
      let o = this.mask + 1;
      this.usedSlots << 1 >= o && this.rehash(this.live << 2 >= o ? o << 1 : o);
    }
    addCancelled(e, t) {
      if (e === t) return;
      let { table: n, mask: r, froms: i, tos: a, counts: o } = this,
        s = Math.imul(t, aU) ^ Math.imul(e, oU);
      s ^= s >>> 16;
      let c = s & r;
      for (;;) {
        let s = n[c];
        if (s === rU) break;
        if (s !== iU && i[s] === t && a[s] === e) {
          let e = o[s] - 1;
          ((o[s] = e), e === 0 && ((i[s] = iU), (n[c] = iU), this.live--));
          return;
        }
        c = (c + 1) & r;
      }
      ((s = Math.imul(e, aU) ^ Math.imul(t, oU)), (s ^= s >>> 16), (c = s & r));
      let l = -1;
      for (;;) {
        let s = n[c];
        if (s === rU) {
          l === -1 ? this.appendEntry(e, t, 1, c, !0) : this.appendEntry(e, t, 1, l, !1);
          return;
        }
        if (s === iU) l === -1 && (l = c);
        else if (i[s] === e && a[s] === t) {
          o[s]++;
          return;
        }
        c = (c + 1) & r;
      }
    }
    addSigned(e, t, n) {
      let { table: r, mask: i, froms: a, tos: o, counts: s } = this,
        c = Math.imul(e, aU) ^ Math.imul(t, oU);
      c ^= c >>> 16;
      let l = c & i;
      for (;;) {
        let c = r[l];
        if (c === rU) {
          this.appendEntry(e, t, n, l, !0);
          return;
        }
        if (c !== iU && a[c] === e && o[c] === t) {
          s[c] += n;
          return;
        }
        l = (l + 1) & i;
      }
    }
  };
function dU(e) {
  let t = [];
  for (let n = 0; n < e.length; n++) {
    let r = e[n];
    t.push(`M${IU(r[0])} ${IU(r[1])}`);
    for (let e = 2; e < r.length; e += 2) t.push(` ${IU(r[e])} ${IU(r[e + 1])}`);
    t.push(`Z`);
  }
  return t.join(``);
}
function fU(e) {
  return mU(_U(e));
}
function pU(e) {
  let t = vU(e);
  return t == null ? null : mU(t);
}
function mU(e) {
  if (e.length === 0) return ``;
  let { px: t, py: n, length: r } = yU(e);
  return jU(AU(EU(TU(e, t, n, r))));
}
function hU(e, t) {
  let n = new Int32Array(t);
  if (t <= 1) return (t === 1 && (n[0] = 0), n);
  if (t <= 24) {
    for (let e = 0; e < t; e++) n[e] = e;
    for (let r = 1; r < t; r++) {
      let t = n[r],
        i = e[t],
        a = r - 1;
      for (; a >= 0 && e[n[a]] > i;) ((n[a + 1] = n[a]), a--);
      n[a + 1] = t;
    }
    return n;
  }
  let r = e[0],
    i = r;
  for (let n = 1; n < t; n++) {
    let t = e[n];
    (t < r && (r = t), t > i && (i = t));
  }
  if (r === i) {
    for (let e = 0; e < t; e++) n[e] = e;
    return n;
  }
  let a = (t + 7) >> 3,
    o = a / (i - r + 1),
    s = new Int32Array(t),
    c = new Int32Array(a + 1);
  for (let n = 0; n < t; n++) {
    let t = Math.floor((e[n] - r) * o),
      i = t >= a ? a - 1 : t;
    ((s[n] = i), c[i + 1]++);
  }
  let l = new Int32Array(a);
  for (let e = 0; e < a; e++) ((l[e] = c[e]), (c[e + 1] += c[e]));
  for (let e = 0; e < t; e++) n[l[s[e]]++] = e;
  for (let t = 0; t < a; t++) {
    let r = c[t],
      i = c[t + 1];
    for (let t = r + 1; t < i; t++) {
      let i = n[t],
        a = e[i],
        o = t - 1;
      for (; o >= r && e[n[o]] > a;) ((n[o + 1] = n[o]), o--);
      n[o + 1] = i;
    }
  }
  return n;
}
var gU = class {
  edges;
  vertices;
  constructor(e, t = 256) {
    ((this.vertices = e), (this.edges = new uU(t)));
  }
  add(e, t) {
    this.edges.addCancelled(e, t);
  }
  addPolygon(e) {
    let t = FU(e);
    if (t === 0) return;
    let n = e.length / 2,
      r = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      let a = t > 0 ? i : n - 1 - i;
      r[i] = this.vertices.id(e[2 * a], e[2 * a + 1]);
    }
    for (let e = 0; e < n; e++) this.edges.addCancelled(r[e], r[e + 1 < n ? e + 1 : 0]);
  }
  addIndexedRing(e, t, n) {
    let { xs: r, ys: i } = this.vertices,
      a = 0;
    for (let o = 0; o < n; o++) {
      let s = e[t + o],
        c = e[t + (o + 1 < n ? o + 1 : 0)];
      a += r[s] * 1 * i[c] - r[c] * 1 * i[s];
    }
    if (a !== 0) {
      if (a > 0)
        for (let r = 0; r < n; r++)
          this.edges.addCancelled(e[t + r], e[t + (r + 1 < n ? r + 1 : 0)]);
      else
        for (let r = 0; r < n; r++) {
          let i = t + n - 1 - r,
            a = t + (r + 1 < n ? n - 2 - r : n - 1);
          this.edges.addCancelled(e[i], e[a]);
        }
    }
  }
  segments() {
    let { xs: e, ys: t } = this.vertices,
      { froms: n, tos: r, counts: i, entryLen: a } = this.edges,
      o = sU(a),
      s = 0;
    for (let c = 0; c < a; c++) {
      let a = i[c];
      if (a === 0) continue;
      let l = n[c],
        u = r[c];
      ((o.ax[s] = e[l]),
        (o.ay[s] = t[l]),
        (o.bx[s] = e[u]),
        (o.by[s] = t[u]),
        (o.count[s] = a),
        s++);
    }
    return ((o.length = s), o);
  }
};
function _U(e) {
  let t = new gU(new lU()),
    n = [];
  for (let r = 0; r < e.length; r++) {
    let i = e[r];
    n.length = i.length;
    for (let e = 0; e < i.length; e++) n[e] = Math.round(i[e] * eU);
    let a = n.length === 8 ? MU(n) : null;
    if (a == null) t.addPolygon(n);
    else for (let e = 0; e < a.length; e++) t.addPolygon(a[e]);
  }
  return t.segments();
}
function vU(e) {
  let t = e[0].length / 2;
  if (t < 5) return null;
  let n = e.length,
    r = n * t,
    i = new lU(r),
    a = new Uint8Array(r + 64),
    o = new Int32Array(r),
    s = 0;
  for (let t = 0; t < n; t++) {
    let n = e[t];
    for (let e = 0; e < n.length; e += 2) {
      let t = Math.round(n[e] * eU),
        r = Math.round(n[e + 1] * eU);
      if (!Number.isFinite(t) || !Number.isFinite(r)) return null;
      let c = t | 0,
        l = r | 0,
        { table: u, mask: d, xs: f, ys: p } = i,
        m = Math.imul(c, aU) ^ Math.imul(l, oU);
      m ^= m >>> 16;
      let h = m & d,
        g = -1;
      for (;;) {
        let e = u[h];
        if (e === rU) break;
        if (f[e] === c && p[e] === l) {
          ((g = e), (a[g] = 1));
          break;
        }
        h = (h + 1) & d;
      }
      (g === -1 && ((g = i.length), (f[g] = c), (p[g] = l), (i.length = g + 1), (u[h] = g)),
        (o[s++] = g));
    }
  }
  let c = (e, t) => {
      let n = i.length,
        r = i.id(e, t);
      if (r >= a.length) {
        let e = new Uint8Array(a.length << 1);
        (e.set(a), (a = e));
      }
      r < n && (a[r] = 1);
    },
    l = new Int8Array(r + t),
    u = r - t,
    d = i.xs,
    f = i.ys;
  for (let e = t; e <= u; e += t) {
    let n = e - t;
    for (let r = 0; r < t; r++) {
      let i = r + 1 === t ? 0 : r + 1,
        a = o[n + r],
        s = o[n + i],
        u = o[e + i],
        p = o[e + r],
        m = d[a],
        h = f[a],
        g = d[s],
        _ = f[s],
        v = d[u],
        y = f[u],
        b = d[p],
        x = f[p],
        S = g - m,
        C = _ - h,
        w = S * (y - h) - C * (v - m),
        T = S * (x - h) - C * (b - m),
        E = (v - g) * (x - _) - (y - _) * (b - g),
        D = null;
      if (
        (w * T < 0 && (D = NU(m, h, g, _, v, y, b, x)),
        D == null && E * w < 0 && (D = NU(g, _, v, y, b, x, m, h)),
        D != null)
      )
        (c(D[0], D[1]), (l[e + r] = nU));
      else {
        let t = T + E;
        l[e + r] = t > 0 ? 1 : t < 0 ? -1 : 0;
      }
    }
  }
  let p = new gU(i, t * 4);
  (p.addIndexedRing(o, u, t), p.addIndexedRing(o, 0, t));
  for (let e = t; e <= u; e += t) {
    let n = e - t,
      r = e + t;
    for (let s = 0; s < t; s++) {
      let c = l[e + s];
      if (c === 0) continue;
      let u = s + 1 === t ? 0 : s + 1,
        d = s === 0 ? t - 1 : s - 1;
      if (c === nU) {
        let t = o[n + s],
          r = o[n + u],
          a = o[e + u],
          c = o[e + s],
          { xs: l, ys: d } = i,
          f = MU([l[t], d[t], l[r], d[r], l[a], d[a], l[c], d[c]]);
        if (f != null) for (let e = 0; e < f.length; e++) p.addPolygon(f[e]);
        continue;
      }
      let f = c === l[n + s],
        m = c === l[e + u],
        h = c === l[r + s],
        g = c === l[e + d],
        _ = o[n + s],
        v = o[n + u],
        y = o[e + u],
        b = o[e + s];
      (f && m && h && g && (a[_] | a[v] | a[y] | a[b]) === 0) ||
        (c > 0
          ? ((!f || a[_] || a[v]) && p.add(_, v),
            (!m || a[v] || a[y]) && p.add(v, y),
            (!h || a[y] || a[b]) && p.add(y, b),
            (!g || a[b] || a[_]) && p.add(b, _))
          : ((!h || a[b] || a[y]) && p.add(b, y),
            (!m || a[y] || a[v]) && p.add(y, v),
            (!f || a[v] || a[_]) && p.add(v, _),
            (!g || a[_] || a[b]) && p.add(_, b)));
    }
  }
  return p.segments();
}
function yU(e) {
  let t = e.length,
    { ax: n, ay: r, bx: i, by: a } = e,
    o = new lU(t * 2),
    s = new Int32Array(t);
  for (let e = 0; e < t; e++) {
    let t = n[e],
      c = r[e],
      l = i[e],
      u = a[e];
    (o.id(t, c), o.id(l, u), (s[e] = t < l ? t : l));
  }
  let c = hU(s, t);
  for (let e = 0; e < t; e++) {
    let l = c[e],
      u = n[l] * 1,
      d = r[l] * 1,
      f = i[l] * 1,
      p = a[l] * 1,
      m = u > f ? u : f,
      h = d < p ? d : p,
      g = d > p ? d : p;
    for (let l = e + 1; l < t; l++) {
      let e = c[l];
      if (s[e] > m) break;
      let t = r[e] * 1,
        _ = a[e] * 1;
      if ((t < _ ? t : _) > g || (t > _ ? t : _) < h) continue;
      let v = n[e] * 1,
        y = i[e] * 1,
        b = PU(u, d, f, p, v, t),
        x = PU(u, d, f, p, y, _);
      if (!((b > 0 && x < 0) || (b < 0 && x > 0))) continue;
      let S = PU(v, t, y, _, u, d),
        C = PU(v, t, y, _, f, p);
      if (!((S > 0 && C < 0) || (S < 0 && C > 0))) continue;
      let w = S / (S - C);
      o.id(Math.round(u + (f - u) * w), Math.round(d + (p - d) * w));
    }
  }
  let { xs: l, ys: u, length: d } = o,
    f = hU(l, d),
    p = new Int32Array(d),
    m = new Int32Array(d);
  for (let e = 0; e < d; e++) {
    let t = f[e];
    ((p[e] = l[t]), (m[e] = u[t]));
  }
  return { px: p, py: m, length: d };
}
var bU = 64,
  xU = new Float64Array(bU),
  SU = new Int32Array(bU),
  CU = new Int32Array(bU);
function wU(e) {
  if (e <= bU) return;
  for (; bU < e;) bU <<= 1;
  let t = new Float64Array(bU),
    n = new Int32Array(bU),
    r = new Int32Array(bU);
  (t.set(xU), n.set(SU), r.set(CU), (xU = t), (SU = n), (CU = r));
}
function TU(e, t, n, r) {
  let i = e.length,
    { ax: a, ay: o, bx: s, by: c, count: l } = e,
    u = sU(i + (i >> 1) + 16);
  for (let e = 0; e < i; e++) {
    let i = a[e],
      d = o[e],
      f = s[e],
      p = c[e],
      m = l[e],
      h = (f - i) * 1,
      g = (p - d) * 1,
      _ = (h < 0 ? -h : h) + (g < 0 ? -g : g),
      v = (i < f ? i : f) - 0.5,
      y = (i > f ? i : f) + 0.5,
      b = (d < p ? d : p) - 0.5,
      x = (d > p ? d : p) + 0.5,
      S = 1 / (h * h + g * g),
      C = 0,
      w = r;
    for (; C < w;) {
      let e = (C + w) >> 1;
      t[e] < v ? (C = e + 1) : (w = e);
    }
    let T = 0;
    for (let e = C; e < r && t[e] <= y; e++) {
      let r = n[e];
      if (r < b || r > x) continue;
      let a = t[e],
        o = h * (r - d) - g * (a - i);
      2 * (o < 0 ? -o : o) > _ ||
        (T === bU && wU(T + 1),
        (xU[T] = ((a - i) * h + (r - d) * g) * S),
        (SU[T] = a),
        (CU[T] = r),
        T++);
    }
    if (T === 2) {
      let e = SU[0],
        t = CU[0],
        n = SU[1],
        r = CU[1];
      if (
        (xU[0] > xU[1] && ((e = SU[1]), (t = CU[1]), (n = SU[0]), (r = CU[0])), e !== n || t !== r)
      ) {
        u.length === u.ax.length && (u = cU(u));
        let i = u.length++;
        ((u.ax[i] = e), (u.ay[i] = t), (u.bx[i] = n), (u.by[i] = r), (u.count[i] = m));
      }
    } else if (T > 2) {
      for (let e = 1; e < T; e++) {
        let t = xU[e],
          n = SU[e],
          r = CU[e],
          i = e - 1;
        for (; i >= 0 && xU[i] > t;)
          ((xU[i + 1] = xU[i]), (SU[i + 1] = SU[i]), (CU[i + 1] = CU[i]), i--);
        ((xU[i + 1] = t), (SU[i + 1] = n), (CU[i + 1] = r));
      }
      for (let e = 1; e < T; e++) {
        let t = SU[e - 1],
          n = CU[e - 1],
          r = SU[e],
          i = CU[e];
        if (t !== r || n !== i) {
          u.length === u.ax.length && (u = cU(u));
          let e = u.length++;
          ((u.ax[e] = t), (u.ay[e] = n), (u.bx[e] = r), (u.by[e] = i), (u.count[e] = m));
        }
      }
    }
  }
  return u;
}
function EU(e) {
  let t = e.length,
    { ax: n, ay: r, bx: i, by: a, count: o } = e,
    s = new lU(t),
    c = new uU(t);
  for (let e = 0; e < t; e++) {
    let t = s.id(n[e], r[e]),
      l = s.id(i[e], a[e]),
      u = o[e];
    t < l ? c.addSigned(t, l, u) : c.addSigned(l, t, -u);
  }
  let { froms: l, tos: u, counts: d, entryLen: f } = c,
    p = new Int32Array(f),
    m = new Int32Array(f),
    h = new Int32Array(f),
    g = 0;
  for (let e = 0; e < f; e++) {
    let t = d[e];
    t !== 0 && ((p[g] = l[e]), (m[g] = u[e]), (h[g] = t), g++);
  }
  return { xs: s.xs, ys: s.ys, vCount: s.length, from: p, to: m, count: h, length: g };
}
var DU = new Int32Array(tU),
  OU = new Int32Array(257),
  kU = new Int32Array(tU);
function AU(e) {
  let { xs: t, ys: n, vCount: r, from: i, to: a, count: o, length: s } = e,
    c = new Int32Array(s),
    l = new Int32Array(s),
    u = new Int32Array(s);
  if (s === 0) return { xs: t, ys: n, vCount: r, from: c, to: l, count: u, length: 0 };
  let d = new Int32Array(r),
    f = new Int32Array(r),
    p = new Int32Array(r),
    m = 1 / 0,
    h = -1 / 0;
  for (let e = 0; e < s; e++) {
    let t = i[e],
      r = a[e],
      o = d[t]++;
    o === 0 ? (f[t] = e) : o === 1 && (p[t] = e);
    let s = d[r]++;
    s === 0 ? (f[r] = e) : s === 1 && (p[r] = e);
    let c = n[t],
      l = n[r];
    (c < m && (m = c), l < m && (m = l), c > h && (h = c), l > h && (h = l));
  }
  let g = tU / (h - m + 1);
  DU.fill(0);
  let _ = 0;
  for (let e = 0; e < s; e++) {
    let t = n[i[e]],
      r = n[a[e]],
      o = t < r ? t : r,
      s = t > r ? t : r,
      c = Math.floor((o - m) * g),
      l = Math.floor((s - m) * g);
    for (let e = c; e <= l; e++) (DU[e]++, _++);
  }
  OU[0] = 0;
  for (let e = 0; e < tU; e++) {
    let t = OU[e];
    ((kU[e] = t), (OU[e + 1] = t + DU[e]));
  }
  let v = new Int32Array(_);
  for (let e = 0; e < s; e++) {
    let t = n[i[e]],
      r = n[a[e]],
      o = t < r ? t : r,
      s = t > r ? t : r,
      c = Math.floor((o - m) * g),
      l = Math.floor((s - m) * g);
    for (let t = c; t <= l; t++) v[kU[t]++] = e;
  }
  let y = (e) => {
      let r = t[a[e]] - t[i[e]],
        o = n[a[e]] - n[i[e]];
      return (r === 1 || r === -1) && (o === 1 || o === -1);
    },
    b = new Int8Array(s),
    x = (e, t, n) => {
      let r = e,
        s = t,
        c = n;
      for (; d[s] === 2;) {
        let e = f[s] === r ? p[s] : f[s];
        if (b[e] !== 0 || y(e)) break;
        let t = (i[r] === s) != (i[e] === s),
          n = o[r],
          l = o[e];
        if (t) {
          if (n !== l) break;
        } else {
          if (n !== -l) break;
          c === 1 ? (c = 2) : c === 2 && (c = 1);
        }
        ((b[e] = c), (s = i[e] === s ? a[e] : i[e]), (r = e));
      }
    },
    S = 0;
  for (let e = 0; e < s; e++) {
    let r = b[e],
      s = i[e],
      d = a[e];
    if (r === 0) {
      let c = t[s],
        l = n[s],
        u = t[d],
        f = n[d],
        p = o[e],
        h = (c + u) * 1,
        _ = (l + f) * 1,
        y = Math.floor((_ * 0.5 - m) * g),
        S = OU[y],
        C = OU[y + 1],
        w = 0;
      for (let r = S; r < C; r++) {
        let s = v[r];
        if (s === e) continue;
        let c = i[s],
          l = a[s],
          u = 2 * n[c],
          d = 2 * n[l];
        u <= _
          ? d > _ && PU(2 * t[c], u, 2 * t[l], d, h, _) > 0 && (w += o[s])
          : d <= _ && PU(2 * t[c], u, 2 * t[l], d, h, _) < 0 && (w -= o[s]);
      }
      let T = l < f || (l === f && c > u) ? w + p : w,
        E = T - p;
      ((r = (T !== 0) == (E !== 0) ? -1 : T === 0 ? 2 : 1), (b[e] = r));
      let D = u - c,
        O = f - l;
      ((D !== 1 && D !== -1) || (O !== 1 && O !== -1)) && (x(e, s, r), x(e, d, r));
    }
    r !== -1 && (r === 1 ? ((c[S] = s), (l[S] = d)) : ((c[S] = d), (l[S] = s)), (u[S] = 1), S++);
  }
  return { xs: t, ys: n, vCount: r, from: c, to: l, count: u, length: S };
}
function jU(e) {
  let { xs: t, ys: n, vCount: r, from: i, to: a, count: o, length: s } = e;
  if (s === 0) return ``;
  let c = 0;
  for (let e = 0; e < s; e++) {
    let t = o[e];
    c += t < 0 ? -t : t;
  }
  let l = new Uint8Array(r),
    u = new Int32Array(r),
    d = 0,
    f = new Int32Array(r).fill(-1),
    p = new Int32Array(c),
    m = new Int32Array(c),
    h = 0;
  for (let e = 0; e < s; e++) {
    let t = o[e],
      n = i[e],
      r = a[e];
    if ((l[n] === 0 && ((l[n] = 1), (u[d++] = n)), l[r] === 0 && ((l[r] = 1), (u[d++] = r)), t > 0))
      for (let e = 0; e < t; e++) ((p[h] = r), (m[h] = f[n]), (f[n] = h++));
    else {
      let e = -t;
      for (let t = 0; t < e; t++) ((p[h] = n), (m[h] = f[r]), (f[r] = h++));
    }
  }
  let g = [];
  for (let e = 0; e < d; e++) {
    let r = u[e];
    for (; f[r] !== -1;) {
      g.push(`M${IU(t[r] / eU)} ${IU(n[r] / eU)}`);
      let e = f[r];
      f[r] = m[e];
      let i = p[e];
      for (; i !== r;) {
        g.push(` ${IU(t[i] / eU)} ${IU(n[i] / eU)}`);
        let e = f[i];
        if (e === -1) break;
        ((f[i] = m[e]), (i = p[e]));
      }
      g.push(`Z`);
    }
  }
  return g.join(``);
}
function MU(e) {
  let [t, n, r, i, a, o, s, c] = e,
    l = NU(t, n, r, i, a, o, s, c);
  if (l != null)
    return [
      [t, n, l[0], l[1], s, c],
      [l[0], l[1], r, i, a, o],
    ];
  let u = NU(r, i, a, o, s, c, t, n);
  return u == null
    ? null
    : [
        [r, i, u[0], u[1], t, n],
        [u[0], u[1], a, o, s, c],
      ];
}
function NU(e, t, n, r, i, a, o, s) {
  let c = PU(e, t, n, r, i, a),
    l = PU(e, t, n, r, o, s);
  if (!((c > 0 && l < 0) || (c < 0 && l > 0))) return null;
  let u = PU(i, a, o, s, e, t),
    d = PU(i, a, o, s, n, r);
  if (!((u > 0 && d < 0) || (u < 0 && d > 0))) return null;
  let f = u / (u - d);
  return [Math.round(e + (n - e) * f), Math.round(t + (r - t) * f)];
}
function PU(e, t, n, r, i, a) {
  return (n - e) * (a - t) - (r - t) * (i - e);
}
function FU(e) {
  let t = 0;
  for (let n = 0; n < e.length; n += 2) {
    let r = (n + 2) % e.length;
    t += e[n] * e[r + 1] - e[r] * e[n + 1];
  }
  return t;
}
function IU(e) {
  return String(Math.round(e * 100) / 100);
}
var LU = Math.PI / 6,
  RU = -1.24,
  zU = 0.79,
  BU = 3.24,
  VU = 48,
  HU = 160,
  UU = 0.001,
  WU = 0.18,
  GU = eW([-0.5, 0.6, 0.62]),
  KU = [
    ...[0, 1, 2, 3, 4, 5].map((e) => {
      let t = e * LU;
      return { center: [0, 0, 0], a: [Math.sin(t), 0, Math.cos(t)], b: [0, 1, 0], isEquator: !1 };
    }),
    ...[-2, -1, 0, 1, 2].map((e) => {
      let t = e * LU,
        n = Math.cos(t);
      return { center: [0, Math.sin(t), 0], a: [0, 0, n], b: [n, 0, 0], isEquator: e === 0 };
    }),
  ],
  qU = null;
function JU(e, t) {
  let n = aF(t, e.center),
    r = aF(t, e.a),
    i = aF(t, e.b),
    a = Math.hypot(r[2], i[2]),
    o = 0,
    s = 2 * Math.PI;
  if (a > Math.abs(n[2])) {
    let e = Math.atan2(i[2], r[2]),
      t = Math.acos(-n[2] / a);
    ((o = e - t), (s = e + t));
  } else if (n[2] <= 0) return null;
  return { center: [n[0], n[1]], a: [r[0], r[1]], b: [i[0], i[1]], from: o, to: s };
}
function YU(e, t) {
  let n = Math.sqrt(Math.max(0, 1 - e * e - t * t)),
    r = GU[0] * e + GU[1] * t + GU[2] * n;
  return WU + 0.8200000000000001 * Math.max(0, r);
}
function XU() {
  if (qU !== null) return qU;
  let e = Math.hypot(GU[0], GU[1]),
    t = [GU[0] / e, GU[1] / e],
    n = {
      origin: [RU * GU[0], RU * GU[1]],
      axisX: [zU * BU * t[0], zU * BU * t[1]],
      axisY: [-3.24 * t[1], BU * t[0]],
      focus: (2.41 * e) / (zU * BU),
    };
  return ((qU = { ...n, stops: QU(n) }), qU);
}
function ZU(e, t, n) {
  let r = t - e.origin[0],
    i = n - e.origin[1],
    a = (r * e.axisX[0] + i * e.axisX[1]) / (e.axisX[0] ** 2 + e.axisX[1] ** 2),
    o = (r * e.axisY[0] + i * e.axisY[1]) / (e.axisY[0] ** 2 + e.axisY[1] ** 2),
    s = e.focus,
    c = s * s - 1,
    l = 2 * s * (a - s),
    u = (a - s) ** 2 + o * o;
  return (-l - Math.sqrt(l * l - 4 * c * u)) / (2 * c);
}
function QU(e) {
  let t = new Float64Array(49),
    n = new Float64Array(49),
    r = new Float64Array(49),
    i = 0;
  for (let a = 0; a < HU; a++)
    for (let o = 0; o < HU; o++) {
      let s = ((a + 0.5) / HU) * 2 - 1,
        c = ((o + 0.5) / HU) * 2 - 1;
      if (s * s + c * c >= 1) continue;
      let l = Math.min(1, ZU(e, s, c)) * VU,
        u = Math.min(47, Math.floor(l)),
        d = l - u,
        f = YU(s, c);
      ((t[u] += (1 - d) ** 2),
        (t[u + 1] += d * d),
        (n[u] += (1 - d) * d),
        (r[u] += (1 - d) * f),
        (r[u + 1] += d * f),
        i++);
    }
  let a = (UU * i) / 49;
  for (let e = 0; e < VU; e++) ((t[e] += a), (t[e + 1] += a), (n[e] -= a));
  let o = $U(t, n, r);
  return Array.from(o, (e, t) => ({ offset: t / VU, shade: e }));
}
function $U(e, t, n) {
  let r = e.length,
    i = new Float64Array(r),
    a = new Float64Array(r);
  ((i[0] = t[0] / e[0]), (a[0] = n[0] / e[0]));
  for (let o = 1; o < r; o++) {
    let r = e[o] - t[o - 1] * i[o - 1];
    ((i[o] = t[o] / r), (a[o] = (n[o] - t[o - 1] * a[o - 1]) / r));
  }
  let o = new Float64Array(r);
  o[r - 1] = a[r - 1];
  for (let e = r - 2; e >= 0; e--) o[e] = a[e] - i[e] * o[e + 1];
  return o;
}
function eW(e) {
  let t = Math.hypot(e[0], e[1], e[2]);
  return [e[0] / t, e[1] / t, e[2] / t];
}
var tW = 0.4,
  nW = 1e-9,
  rW = 6,
  iW = 24,
  aW = 0.004,
  oW = Math.PI / 180;
function sW(e, t, n, r) {
  let i = FH(e),
    a = cW(t),
    o = jV(Uz(e), n),
    s = n / 2,
    c = r.map((e) => e + (1 - e) * tW),
    l = (e) => {
      let t = e[0] * GU[0] + e[1] * GU[1] + e[2] * GU[2],
        n = WU + (1 - WU) * Math.max(0, t);
      return gW(c.map((e) => e * n));
    },
    u = (e) => [s + o * e[0], s - o * e[1]],
    d = i.kind === `mesh` ? lW(i, a, u, l) : uW(i.balls, a, u, o, l);
  return { baseFill: l([0, 0, 1]), faces: d };
}
function cW(e) {
  let [t, n] = [Math.cos(e.yaw * oW), Math.sin(e.yaw * oW)],
    [r, i] = [Math.cos(e.pitch * oW), Math.sin(e.pitch * oW)],
    [a, o] = [Math.cos(e.roll * oW), Math.sin(e.roll * oW)];
  return ([e, s, c]) => {
    let l = e * t + c * n,
      u = c * t - e * n,
      d = s * r - u * i,
      f = s * i + u * r;
    return [l * a - d * o, l * o + d * a, f];
  };
}
function lW(e, t, n, r) {
  let i = e.vertices.map(t),
    a = [],
    o = new Map();
  for (let t of e.faces) {
    let [e, s, c] = XH(i, t.corners),
      l = Math.hypot(e, s, c);
    if (l === 0 || c <= nW * l) continue;
    let u = r([e / l, s / l, c / l]),
      d = t.corners.flatMap((e) => n(i[e]));
    if (t.isBounding) {
      fW(o, u, d);
      continue;
    }
    let f = t.corners.reduce((e, t) => e + i[t][2], 0) / t.corners.length;
    a.push({ polygon: d, fill: u, depth: f });
  }
  return (a.sort((e, t) => e.depth - t.depth), [...dW(a), ...[...o].map(([e, t]) => pW(t, e))]);
}
function uW(e, t, n, r, i) {
  let a = e.map((e) => ({ center: t(e.center), radius: e.radius })),
    o = a
      .map((e, t) => t)
      .sort((e, t) => a[e].center[2] + a[e].radius - (a[t].center[2] + a[t].radius)),
    s = aW / r;
  return o.flatMap((e) => {
    let { center: t, radius: o } = a[e],
      c = a.filter((t, n) => n !== e && a[n].radius > s),
      l = (e) => c.some((t) => e.every((e) => hW(e, t.center) < (t.radius - s) ** 2)),
      u = (e, n) => [
        t[0] + o * Math.sin(e) * Math.cos(n),
        t[1] + o * Math.sin(e) * Math.sin(n),
        t[2] + o * Math.cos(e),
      ],
      d = mW(o * r),
      f = new Map();
    for (let e = 0; e < rW; e++) {
      let t = (e / rW) * (Math.PI / 2),
        r = ((e + 1) / rW) * (Math.PI / 2),
        a = e === 5 ? d : 1;
      for (let o = 0; o < iW; o++) {
        let s = (o / iW) * 2 * Math.PI,
          c = ((o + 1) / iW) * 2 * Math.PI,
          d = [
            ...(e === 0 ? [u(0, 0)] : [u(t, s)]),
            ...Array.from({ length: a + 1 }, (e, t) => u(r, s + ((c - s) * t) / a)),
            ...(e === 0 ? [] : [u(t, c)]),
          ];
        if (l(d)) continue;
        let p = (t + r) / 2,
          m = (s + c) / 2;
        fW(f, i([Math.sin(p) * Math.cos(m), Math.sin(p) * Math.sin(m), Math.cos(p)]), d.flatMap(n));
      }
    }
    return [...f].map(([e, t]) => pW(t, e));
  });
}
function dW(e) {
  let t = [],
    n = 0;
  for (let r = 1; r <= e.length; r++)
    (r < e.length && e[r].fill === e[n].fill) ||
      (t.push(
        pW(
          e.slice(n, r).map((e) => e.polygon),
          e[n].fill,
        ),
      ),
      (n = r));
  return t;
}
function fW(e, t, n) {
  let r = e.get(t);
  r == null ? e.set(t, [n]) : r.push(n);
}
function pW(e, t) {
  return { d: dU(e), fill: t };
}
function mW(e) {
  if (e <= aW) return 1;
  let t = 2 * Math.acos(1 - aW / e);
  return Math.max(1, Math.ceil((2 * Math.PI) / iW / t));
}
function hW(e, t) {
  return (e[0] - t[0]) ** 2 + (e[1] - t[1]) ** 2 + (e[2] - t[2]) ** 2;
}
function gW(e) {
  return `#${e
    .map((e) =>
      Math.round(Math.min(1, Math.max(0, e)) * 255)
        .toString(16)
        .padStart(2, `0`),
    )
    .join(``)}`;
}
function _W(e) {
  let t = (e) =>
    Math.round(Math.min(1, Math.max(0, e)) * 255)
      .toString(16)
      .padStart(2, `0`);
  return `#${t(e[0])}${t(e[1])}${t(e[2])}`;
}
function vW(e) {
  return e.inkPaint ?? _W(e.ink);
}
function yW(e) {
  return e.spotPaint ?? _W(e.spot);
}
var { abs: bW, floor: xW, hypot: SW, max: CW, min: wW, sqrt: TW } = Math,
  EW = 60,
  DW = 256,
  OW = 24,
  kW = 2e4,
  AW = 0.2;
function jW(e, t, n) {
  let r = { field: e, tolerance: n, root: n.deviation * 0.001, reach: t.step * SW(t.nx, t.ny) },
    i = [];
  for (let e of MW(r, t)) {
    let t = RW(PW(r, e), n);
    t.length >= 3 && i.push(t);
  }
  return i;
}
function MW(e, t) {
  let { field: n } = e,
    { x0: r, y0: i, step: a, nx: o, ny: s } = t,
    c = o + 1,
    l = new Float64Array(c * (s + 1));
  for (let e = 0; e <= s; e++) for (let t = 0; t <= o; t++) l[e * c + t] = n(r + t * a, i + e * a);
  let u = 2 * c * (s + 1),
    d = new Int32Array(u).fill(-1),
    f = new Map(),
    p = (t) => {
      let n = f.get(t);
      if (n !== void 0) return n;
      let o = t >> 1,
        s = t & 1 ? o + c : o + 1,
        u = r + (o % c) * a,
        d = i + xW(o / c) * a,
        p = r + (s % c) * a,
        m = i + xW(s / c) * a,
        h = NW(e, u, d, l[o], p, m, l[s]),
        g = [u + (p - u) * h, d + (m - d) * h];
      return (f.set(t, g), g);
    },
    m = [0, 0, 0, 0],
    h = [0, 0, 0, 0],
    g = [0, 0, 0, 0],
    _ = [!1, !1, !1, !1];
  for (let e = 0; e < s; e++)
    for (let t = 0; t < o; t++) {
      let o = e * c + t;
      if (
        l[o] < 0
          ? l[o + 1] < 0 && l[o + 1 + c] < 0 && l[o + c] < 0
          : l[o + 1] >= 0 && l[o + 1 + c] >= 0 && l[o + c] >= 0
      )
        continue;
      ((m[0] = o),
        (m[1] = o + 1),
        (m[2] = o + 1 + c),
        (m[3] = o + c),
        (h[0] = 2 * o),
        (h[1] = 2 * (o + 1) + 1),
        (h[2] = 2 * (o + c)),
        (h[3] = 2 * o + 1));
      let s = 0;
      for (let e = 0; e < 4; e++) {
        let t = l[m[e]] < 0;
        t !== l[m[(e + 1) & 3]] < 0 && ((g[s] = h[e]), (_[s] = t), s++);
      }
      if (s === 2) {
        let e = +!_[0];
        d[g[e]] = g[1 - e];
      } else if (s === 4) {
        let o = n(r + (t + 0.5) * a, i + (e + 0.5) * a) < 0;
        for (let e = 0; e < 4; e++) _[e] && (d[g[e]] = g[(e + (o ? 1 : 3)) & 3]);
      }
    }
  let v = [],
    y = new Uint8Array(u);
  for (let e = 0; e < u; e++) {
    if (d[e] < 0 || y[e]) continue;
    let t = [],
      n = e;
    for (; n >= 0 && !y[n];) ((y[n] = 1), t.push(p(n)), (n = d[n]));
    n === e && v.push(t);
  }
  return v;
}
function NW(e, t, n, r, i, a, o) {
  let s = 0,
    c = r,
    l = 1,
    u = o,
    d = 0,
    f = 0;
  for (let r = 0; r < EW; r++) {
    f = (s * u - l * c) / (u - c);
    let r = e.field(t + (i - t) * f, n + (a - n) * f);
    if (bW(r) <= e.root || l - s <= 1e-15) break;
    r < 0 == u < 0
      ? ((l = f), (u = r), d === -1 && (c /= 2), (d = -1))
      : ((s = f), (c = r), d === 1 && (u /= 2), (d = 1));
  }
  return f;
}
function PW(e, t) {
  let n = [];
  for (let r = 0; r < t.length; r++) {
    let i = t[r],
      a = t[(r + 1) % t.length];
    (i[0] !== a[0] || i[1] !== a[1]) && (n.push(i), FW(e, i, a, 0, n));
  }
  return n;
}
function FW(e, t, n, r, i) {
  let a = n[0] - t[0],
    o = n[1] - t[1],
    s = TW(a * a + o * o);
  if (s === 0 || r >= OW || i.length >= kW) return;
  let c = (t[0] + n[0]) / 2,
    l = (t[1] + n[1]) / 2,
    u = e.field(c, l);
  if (!Number.isFinite(u)) return;
  let d = u > 0 ? 1 : -1,
    f = (-o / s) * d,
    p = (a / s) * d,
    m = LW(e, c, l, u, f, p);
  if (m === null || (m <= e.tolerance.deviation / 2 && s <= e.tolerance.edge)) return;
  let h = u > 0 ? IW(e, c, l, u, f, p, m) : [c + f * m, l + p * m];
  (FW(e, t, h, r + 1, i), i.push(h), FW(e, h, n, r + 1, i));
}
function IW(e, t, n, r, i, a, o) {
  let s = [t + i * o, n + a * o],
    c = o * 0.001,
    l = e.field(t + c, n) - e.field(t - c, n),
    u = e.field(t, n + c) - e.field(t, n - c),
    d = TW(l * l + u * u);
  if (d === 0) return s;
  let f = l * a - u * i < 0 ? -1 : 1,
    p = (-u / d) * f,
    m = (l / d) * f;
  if (p * i + m * a < AW) return s;
  let h = LW(e, t, n, r, p, m);
  return h === null || h * (p * i + m * a) <= o ? s : [t + p * h, n + m * h];
}
function LW(e, t, n, r, i, a) {
  if (r === 0) return 0;
  let o = 0,
    s = r;
  for (let c = 0; c < DW; c++) {
    let c = o + CW(bW(s), e.root);
    if (c > e.reach) return null;
    let l = t + i * c,
      u = n + a * c,
      d = e.field(l, u);
    if (d < 0 != r < 0) return o + (c - o) * NW(e, t + i * o, n + a * o, s, l, u, d);
    ((o = c), (s = d));
  }
  return null;
}
function RW(e, t) {
  let n = e.length;
  if (n < 4) return e;
  let r = new Uint8Array(n),
    i = 0,
    a = -1;
  for (let t = 1; t < n; t++) {
    let n = zW(e[0], e[t]);
    n > a && ((a = n), (i = t));
  }
  ((r[0] = 1), (r[i] = 1));
  let o = (i, a) => {
    if (a - i < 2) return;
    let s = e[i],
      c = e[a % n],
      l = -1,
      u = i;
    for (let t = i + 1; t < a; t++) {
      let n = BW(e[t], s, c);
      n > l && ((l = n), (u = t));
    }
    let d = l > t.deviation / 2;
    (!d && TW(zW(s, c)) <= t.edge) || (d || (u = (i + a) >> 1), (r[u] = 1), o(i, u), o(u, a));
  };
  return (o(0, i), o(i, n), e.filter((e, t) => r[t] === 1));
}
function zW(e, t) {
  let n = t[0] - e[0],
    r = t[1] - e[1];
  return n * n + r * r;
}
function BW(e, t, n) {
  let r = n[0] - t[0],
    i = n[1] - t[1],
    a = e[0] - t[0],
    o = e[1] - t[1],
    s = r * r + i * i,
    c = s > 0 ? wW(1, CW(0, (a * r + o * i) / s)) : 0,
    l = a - r * c,
    u = o - i * c;
  return TW(l * l + u * u);
}
var {
    PI: VW,
    abs: HW,
    acos: UW,
    asin: WW,
    atan2: GW,
    ceil: KW,
    cos: qW,
    exp: JW,
    floor: YW,
    hypot: XW,
    max: Y,
    min: ZW,
    pow: QW,
    sin: $W,
    sqrt: eG,
  } = Math,
  tG = [
    { fill: `#3d3d3d`, paints: new Set([1, 2]) },
    { fill: `#525252`, paints: new Set([2]) },
  ],
  nG = { deviation: 0.5, edge: 4 },
  rG = 2,
  iG = 4,
  aG = 8,
  oG = (19 * VW) / 180,
  sG = 0.16,
  cG = 2.2,
  lG = 0.9,
  uG = 1.08,
  dG = uG * 0.84,
  fG = (-65 * VW) / 180,
  pG = 1.17,
  mG = 0.36,
  hG = 1.18,
  gG = 160,
  _G = 320,
  vG = 256,
  yG = 24,
  bG = 1.25,
  xG = 0.015,
  SG = 1.002,
  CG = -0.35,
  wG = 48,
  TG = 2.2,
  EG = 14,
  DG = 0.03,
  OG = 0.012,
  kG = 48,
  AG = 72,
  jG = 8,
  MG = 0.115,
  NG = 0.08,
  PG = 0.06,
  FG = 0.09,
  IG = 24,
  LG = 32,
  RG = 0.6,
  zG = 0.012,
  BG = 0.02,
  VG = 128,
  HG = 4096,
  UG = 0.05,
  WG = 1.01,
  GG = { x: 0, y: 0, z: 1 },
  KG = { x: 0, y: 1, z: 0 },
  qG = { x: 1, y: 0, z: 0 },
  JG = Array.from({ length: vG }, (e, t) => {
    let n = (2 * VW * t) / vG;
    return { x: qW(n), y: $W(n) };
  }),
  YG = Array.from({ length: 49 }, (e, t) => {
    let n = ((t - yG) / yG) * bG;
    return { lean: qW(n), depth: $W(n) };
  }).sort((e, t) => t.lean - e.lean),
  XG = null,
  ZG = null,
  QG = new Map(),
  $G = new Map();
function eK(e, t, n) {
  let r = 1 / QW(QW(XW(e, n) / uG, cG) + QW(HW(t) / dG, cG), 1 / cG),
    i = HW(qW((aG * (GW(n, e) - VW / 2 - oG)) / 2)),
    a = t < 0 ? QW(Y(0, 1 - t * t), 0.2) : eG(Y(0, 1 - t * t)) * (1 - 0.45 * t),
    o = 1 - sG * (1 - QW(i, 0.6)) * a,
    s = QW(HW(qW(3 * WW(Y(-1, ZW(1, t))))), 0.6),
    c = t < 0 ? 1 : Y(0, 1 - 2.2 * t),
    l = 1 - sG * 0.55 * lG * (1 - s) * c,
    u = t > 0 ? 0.11 * JW(-(1 - t) / 0.02) : 0.03 * JW(-(1 + t) / 0.03);
  return r * o * l * (1 - u);
}
function tK() {
  if (XG != null) return XG;
  let e = new Float32Array(51681),
    t = new Float64Array(161).fill(1 / 0),
    n = new Float64Array(161),
    r = 1 / 0,
    i = 0;
  for (let a = 0; a <= gG; a++) {
    let o = -VW / 2 + (a / gG) * VW,
      s = qW(o),
      c = $W(o);
    for (let o = 0; o <= _G; o++) {
      let l = -VW + (o / _G) * 2 * VW,
        u = eK(s * qW(l), c, s * $W(l)),
        d = a * 321 + o;
      ((e[d] = u),
        u < r && (r = u),
        u > i && (i = u),
        (t[a] = ZW(t[a], e[d])),
        (n[a] = Y(n[a], e[d])));
    }
  }
  let a = new Float64Array(HG),
    o = new Float64Array(HG);
  for (let e = 0; e < HG; e++) {
    let r = Y(0, nK(e) - 1),
      i = ZW(gG, nK(e + 1) + 2);
    ((a[e] = ZW(...t.subarray(r, i + 1)) * 0.999999999),
      (o[e] = Y(...n.subarray(r, i + 1)) * 1.000000001));
  }
  return (
    (XG = {
      radii: e,
      least: r,
      most: i,
      inner: ZW(...a),
      outer: Y(...o),
      innerBands: a,
      outerBands: o,
    }),
    XG
  );
}
function nK(e) {
  return YW(((WW(Y(-1, ZW(1, -1 + (2 * e) / HG))) + VW / 2) / VW) * gG);
}
function rK(e) {
  return ZW(4095, Y(0, YW((e + 1) * (HG / 2))));
}
function iK(e, t, n) {
  let { radii: r } = tK(),
    i = ((WW(Y(-1, ZW(1, t / (XW(e, t, n) || 1)))) + VW / 2) / VW) * gG,
    a = ((GW(n, e) + VW) / (2 * VW)) * _G,
    o = ZW(159, Y(0, YW(i))),
    s = ZW(319, Y(0, YW(a))),
    c = i - o,
    l = a - s,
    u = o * 321 + s,
    d = u + _G + 1;
  return (r[u] * (1 - l) + r[u + 1] * l) * (1 - c) + (r[d] * (1 - l) + r[d + 1] * l) * c;
}
function aK(e) {
  let t = qW(e);
  return { c: t, s: $W(e), k: 1 - t };
}
function oK({ yaw: e, pitch: t, roll: n }) {
  let r = (e * VW) / 180,
    i = (t * VW) / 180,
    a = (n * VW) / 180;
  return { toView: sK(aK(r), aK(i), aK(a)), toBody: cK(aK(-a), aK(-i), aK(-r)) };
}
function sK(e, t, n) {
  return (r, i, a) => {
    let o = r * e.c + a * e.s,
      s = i * e.c + i * e.k,
      c = a * e.c - r * e.s,
      l = o * t.c + o * t.k,
      u = s * t.c - c * t.s,
      d = c * t.c + s * t.s;
    return { x: l * n.c - u * n.s, y: u * n.c + l * n.s, z: d * n.c + d * n.k };
  };
}
function cK(e, t, n) {
  return (r, i, a) => {
    let o = r * e.c - i * e.s,
      s = i * e.c + r * e.s,
      c = a * e.c + a * e.k,
      l = o * t.c + o * t.k,
      u = s * t.c - c * t.s,
      d = c * t.c + s * t.s;
    return { x: l * n.c + d * n.s, y: u * n.c + u * n.k, z: d * n.c - l * n.s };
  };
}
function lK(e) {
  return pG * ((mG * e) / hG);
}
function uK(e, t) {
  let n = `${t} ${e.yaw} ${e.pitch} ${e.roll}`,
    r = QG.get(n);
  if (r != null) return (QG.delete(n), QG.set(n, r), r);
  let { toView: i, toBody: a } = oK(e),
    { outer: o, outerBands: s } = tK(),
    c = t / 2,
    l = lK(t),
    u = new Float64Array(vG),
    d = [];
  for (let e = 0; e < vG; e++) {
    let t = JG[e],
      n = 0;
    for (let { lean: e, depth: r } of YG) {
      if (e * o < n) break;
      let { x: i, y: c, z: l } = a(t.x * e, t.y * e, r);
      e * s[rK(c)] < n || (n = Y(n, iK(i, c, l) * e));
    }
    ((u[e] = n), d.push(c + l * n * t.x, c - l * n * t.y));
  }
  let f = { reaches: u, body: d, stem: RK(i, a, t, u) };
  if ((QG.set(n, f), QG.size > VG)) {
    let e = QG.keys().next().value;
    if (e !== void 0) {
      let t = QG.get(e)?.stem;
      (t != null && $G.delete(t), QG.delete(e));
    }
  }
  return f;
}
function dK(e, t, n, r) {
  let { toView: i, toBody: a } = oK(t),
    o = n / 2,
    s = lK(n),
    c = (e) => ({ x: o + s * e.x, y: o - s * e.y }),
    l = wK(i, GG),
    u = wK(i, KG),
    d = wK(i, qG),
    f = [];
  for (let t of r) {
    let n = OK(
      t.map(({ x: e, y: t }) => wK(i, CK(e, t))),
      (e) => {
        let n = TK(e, l);
        if (n <= 0.02) return !1;
        let r = UW(Y(-1, ZW(1, n))),
          i = $W(r);
        return i < 1e-8
          ? FK(t, { x: 0, y: 0 })
          : FK(t, { x: (r * TK(e, d)) / i, y: (r * TK(e, u)) / i });
      },
      e.reaches,
      a,
      o,
      s,
      c,
    );
    n != null && f.push(n);
  }
  return jK(f, e.reaches, o, s).map(IK);
}
function fK(e) {
  if (e == null) return [];
  let t = $G.get(e);
  if (t != null) return t;
  let n = vK(e),
    r = hK(e, n.nx + 1, n.ny + 1),
    i = yK(
      n,
      gK(r, (e) => e !== 0),
    ),
    a = tG.flatMap(({ fill: t, paints: a }) => {
      let o = pK(e, a) ? i : mK(n, r, a),
        s = jW(bK(n, o, i), n, nG).map((e) => e.flatMap(([e, t]) => [e, t]));
      return s.length > 0 ? [{ fill: t, polygons: s }] : [];
    });
  return ($G.set(e, a), a);
}
function pK({ paint: e }, t) {
  for (let n = 0; n < e.length; n++) if (e[n] !== 0 && !t.has(e[n])) return !1;
  return !0;
}
function mK(e, t, n) {
  let r = gK(t, (e) => n.has(e)),
    i = _K(r, e.nx + 1, e.ny + 1),
    a = r.slice();
  for (let e = 0; e < a.length; e++) t[e] === 0 && (a[e] |= i[e]);
  return yK(e, a);
}
function hK(e, t, n) {
  let r = new Uint8Array(t * n);
  for (let n = 0; n < e.height; n++)
    r.set(e.paint.subarray(n * e.width, (n + 1) * e.width), (n + iG) * t + iG);
  return r;
}
function gK(e, t) {
  let n = new Uint8Array(e.length);
  for (let r = 0; r < e.length; r++) t(e[r]) && (n[r] = 1);
  return n;
}
function _K(e, t, n) {
  let r = new Uint8Array(e.length);
  for (let i = 0; i < n; i++)
    for (let n = 0; n < t; n++)
      for (let a = -2; a <= rG; a++) {
        let o = n + a;
        if (o >= 0 && o < t && e[i * t + o] === 1) {
          r[i * t + n] = 1;
          break;
        }
      }
  let i = new Uint8Array(e.length);
  for (let e = 0; e < n; e++)
    for (let a = 0; a < t; a++)
      for (let o = -2; o <= rG; o++) {
        let s = e + o;
        if (s >= 0 && s < n && r[s * t + a] === 1) {
          i[e * t + a] = 1;
          break;
        }
      }
  return i;
}
function vK(e) {
  return {
    x0: e.left - iG + 0.5,
    y0: e.top - iG + 0.5,
    step: 1,
    nx: e.width + 8 - 1,
    ny: e.height + 8 - 1,
  };
}
function yK(e, t) {
  let n = e.nx + 1,
    r = e.ny + 1;
  return SK(SK(Float32Array.from(t), n, r, 1), n, r, n);
}
function bK(e, t, n) {
  let r = e.nx + 1;
  return (i, a) => {
    let o = ZW(e.nx, Y(0, i - e.x0)),
      s = ZW(e.ny, Y(0, a - e.y0)),
      c = ZW(e.nx - 1, YW(o)),
      l = ZW(e.ny - 1, YW(s)),
      u = o - c,
      d = s - l,
      f = l * r + c;
    return Y(xK(t, f, r, u, d), xK(n, f, r, u, d));
  };
}
function xK(e, t, n, r, i) {
  let a = e[t] * (1 - r) + e[t + 1] * r,
    o = e[t + n] * (1 - r) + e[t + n + 1] * r;
  return 0.5 - (a * (1 - i) + o * i);
}
function SK(e, t, n, r) {
  let i = new Float32Array(e.length);
  for (let a = 1; a < n - 1; a++)
    for (let n = 1; n < t - 1; n++) {
      let o = a * t + n;
      i[o] = (e[o - r] + 2 * e[o] + e[o + r]) / 4;
    }
  return i;
}
function CK(e, t) {
  let n = XW(e, t);
  if (n < 1e-8) return GG;
  let r = $W(n);
  return { x: (e / n) * r, y: (t / n) * r, z: qW(n) };
}
function wK(e, { x: t, y: n, z: r }) {
  return e(t, n, r);
}
function TK(e, t) {
  return e.x * t.x + e.y * t.y + e.z * t.z;
}
function EK(e, t) {
  let n = XW(e.x, e.y, e.z) || 1,
    r = { x: e.x / n, y: e.y / n, z: e.z / n },
    i = wK(t, r),
    a = iK(i.x, i.y, i.z) * SG;
  return { x: r.x * a, y: r.y * a, z: r.z * a };
}
function DK(e, t) {
  let n = XW(e.x, e.y, e.z) || 1;
  if (e.z / n < CG) return !1;
  let { inner: r, outer: i, innerBands: a, outerBands: o } = tK(),
    s = EK(e, t);
  for (let e = 1; e <= wG; e++) {
    let n = 0.01 + (e / wG) * TG,
      c = s.x,
      l = s.y,
      u = s.z + n,
      d = XW(c, l, u);
    if (d > TG) break;
    if (d > i) {
      if (u >= 0) break;
      continue;
    }
    if (d < r) return !1;
    let f = t(c / d, l / d, u / d),
      p = rK(f.y);
    if (!(d > o[p]) && (d < a[p] || d < iK(f.x, f.y, f.z))) return !1;
  }
  return !0;
}
function OK(e, t, n, r, i, a, o) {
  let s = e.map((e) => DK(e, r));
  if (s.every((e) => !e)) return null;
  if (s.every((e) => e)) return e.map((e) => o(EK(e, r)));
  let c = (e, t) => {
      let n = 0,
        i = 1;
      for (let a = 0; a < EG; a++) {
        let a = (n + i) / 2;
        DK(kK(e, t, a), r) ? (n = a) : (i = a);
      }
      return EK(kK(e, t, n), r);
    },
    l = (e) => {
      let t = (e / (2 * VW)) * vG;
      t = ((t % vG) + vG) % vG;
      let r = YW(t) % vG,
        o = t - YW(t),
        s = (n[r] * (1 - o) + n[(r + 1) % vG] * o) * a;
      return { x: i + s * qW(e), y: i - s * $W(e) };
    },
    u = e.length,
    d = s.findIndex((e) => !e),
    f = [],
    p = null,
    m = 0;
  for (let n = 0; n < u; n++) {
    let i = (d + n) % u,
      a = (i + 1) % u;
    if (!s[i] && s[a]) {
      let t = c(e[a], e[i]);
      ((m = GW(t.y, t.x)), (p = [o(t)]));
    }
    if ((s[i] && ((p ??= []), p.push(o(EK(e[i], r)))), s[i] && !s[a] && p != null)) {
      let n = c(e[i], e[a]);
      p.push(o(n));
      let r = GW(n.y, n.x),
        s = m - r;
      for (; s <= -VW;) s += 2 * VW;
      for (; s > VW;) s -= 2 * VW;
      let u = r + s / 2;
      if (t({ x: qW(u), y: $W(u), z: 0 })) {
        let e = Y(2, KW(HW(s) / DG));
        for (let t = 1; t < e; t++) p.push(l(r + (s * t) / e));
      }
      (p.length > 2 && f.push(p), (p = null));
    }
  }
  return f.length === 0 ? null : f.reduce((e, t) => (AK(t) > AK(e) ? t : e));
}
function kK(e, t, n) {
  return { x: e.x + (t.x - e.x) * n, y: e.y + (t.y - e.y) * n, z: e.z + (t.z - e.z) * n };
}
function AK(e) {
  return HW(
    e.reduce((t, n, r) => {
      let i = e[(r + 1) % e.length];
      return t + n.x * i.y - i.x * n.y;
    }, 0),
  );
}
function jK(e, t, n, r) {
  if (e.length === 0) return [];
  let i = [];
  for (let e = 0; e < vG; e++) {
    let a = (2 * VW * e) / vG,
      o = Y(0.05, t[e] - xG) * r;
    i.push({ x: n + o * qW(a), y: n - o * $W(a) });
  }
  let a = MK(i),
    [o, s] = a,
    c = (s.x - o.x) * (n - o.y) - (s.y - o.y) * (n - o.x) > 0 ? 1 : -1,
    l = [];
  for (let t of e) {
    if (t.every((e) => FK(a, e))) {
      l.push(t);
      continue;
    }
    let e = t;
    for (let t = 0; t < a.length && e.length > 2; t++) {
      let n = a[t],
        r = a[(t + 1) % a.length];
      e = NK(e, (e) => c * ((r.x - n.x) * (e.y - n.y) - (r.y - n.y) * (e.x - n.x)));
    }
    (e.length > 2 ? HW(PK(e)) : 0) > OG * r * r && l.push(e);
  }
  return l;
}
function MK(e) {
  let t = e.slice().sort((e, t) => e.x - t.x || e.y - t.y),
    n = (e, t, n) => (t.x - e.x) * (n.y - e.y) - (t.y - e.y) * (n.x - e.x),
    r = [];
  for (let e of t) {
    for (; r.length >= 2 && n(r[r.length - 2], r[r.length - 1], e) <= 0;) r.pop();
    r.push(e);
  }
  let i = [];
  for (let e = t.length - 1; e >= 0; e--) {
    let r = t[e];
    for (; i.length >= 2 && n(i[i.length - 2], i[i.length - 1], r) <= 0;) i.pop();
    i.push(r);
  }
  return (r.pop(), i.pop(), r.concat(i));
}
function NK(e, t) {
  let n = [];
  for (let r = 0; r < e.length; r++) {
    let i = e[r],
      a = e[(r + 1) % e.length],
      o = t(i),
      s = t(a);
    if ((o >= 0 && n.push(i), o >= 0 != s >= 0)) {
      let e = o / (o - s);
      n.push({ x: i.x + e * (a.x - i.x), y: i.y + e * (a.y - i.y) });
    }
  }
  return n;
}
function PK(e) {
  let t = 0;
  for (let n = 0, r = e.length - 1; n < e.length; r = n++)
    t += (e[r].x + e[n].x) * (e[r].y - e[n].y);
  return t / 2;
}
function FK(e, t) {
  let n = !1;
  for (let r = 0, i = e.length - 1; r < e.length; i = r++) {
    let a = e[r],
      o = e[i];
    a.y > t.y != o.y > t.y && t.x < a.x + ((t.y - a.y) * (o.x - a.x)) / (o.y - a.y) && (n = !n);
  }
  return n;
}
function IK(e) {
  return e.flatMap((e) => [e.x, e.y]);
}
function LK() {
  if (ZG != null) return ZG;
  let e = eK(0, 1, 0),
    t = 0.6799999999999999,
    n = (e) => fG * QW(e, 2.2),
    r = [],
    i = 0,
    a = e - NG;
  for (let e = 0; e <= AG; e++) {
    let o = e / AG;
    if ((r.push({ x: i, y: a, angle: n(o) }), e === AG)) break;
    for (let e = 0; e < jG; e++) {
      let r = n(o + (e + 0.5) / jG / AG);
      ((i += $W(r) * (t / AG / jG)), (a += qW(r) * (t / AG / jG)));
    }
  }
  let o = e;
  for (let e = 1; e <= IG; e++) {
    let t = (e / IG) * RG;
    for (let e = 0; e < LG; e++) {
      let n = (e * VW) / 16,
        r = eK($W(t) * qW(n), qW(t), $W(t) * $W(n)) * qW(t);
      r > o && (o = r);
    }
  }
  let s = [];
  for (let e = 0; e <= AG; e++) {
    let t = e / AG,
      { x: n, y: i, angle: a } = r[e],
      c = Y(0, ZW(1, 1 - (i - (o + 0.01)) / FG)),
      l = MG + 0.05500000000000001 * (1 - t) * (1 - t) + PG * c * c,
      u = qW(a),
      d = -$W(a);
    for (let e = 0; e < kG; e++) {
      let t = (2 * VW * e) / kG;
      s.push({ x: n + l * qW(t) * u, y: i + l * qW(t) * d, z: l * $W(t) });
    }
  }
  let c = s.length;
  s.push({ x: r[AG].x, y: r[AG].y, z: 0 });
  let l = new Int32Array(27840),
    u = 0,
    d = (e, t, n, r) => {
      (l.set([e, t, n, r], u), (u += 4));
    };
  for (let e = 0; e < AG; e++)
    for (let t = 0; t < kG; t++) {
      let n = (t + 1) % kG,
        r = e * kG,
        i = (e + 1) * kG;
      (d(r + t, r + n, i + n, 1), d(r + t, i + n, i + t, 1));
    }
  let f = 3456;
  for (let e = 0; e < kG; e++) d(c, f + e, f + ((e + 1) % kG), 2);
  return ((ZG = { vertices: s, triangles: l }), ZG);
}
function RK(e, t, n, r) {
  let { vertices: i, triangles: a } = LK(),
    o = n / 2,
    s = lK(n),
    c = i.map((t) => wK(e, t)),
    l = c.map((e) => zK(o + s * e.x, o - s * e.y)),
    u = n,
    d = n,
    f = 0,
    p = 0;
  for (let e of l)
    ((u = ZW(u, e.x - 1)), (d = ZW(d, e.y - 1)), (f = Y(f, e.x + 1)), (p = Y(p, e.y + 1)));
  ((u = Y(0, YW(u))), (d = Y(0, YW(d))), (f = ZW(n, KW(f))), (p = ZW(n, KW(p))));
  let m = Y(1, f - u),
    h = Y(1, p - d);
  if (m < 2 || h < 2) return null;
  let g = new Uint8Array(m * h),
    _ = new Float32Array(m * h).fill(-1e9),
    v = VK(t, r);
  for (let e = 0; e < a.length; e += 4) {
    let t = l[a[e]],
      n = l[a[e + 1]],
      r = l[a[e + 2]],
      i = Y(d, ZW(t.nearRow, n.nearRow, r.nearRow)),
      o = ZW(p - 1, Y(t.farRow, n.farRow, r.farRow));
    if (i > o) continue;
    let s = ZW(t.nearColumn, n.nearColumn, r.nearColumn),
      h = Y(t.farColumn, n.farColumn, r.farColumn);
    if (s > h) continue;
    let y = (n.y - r.y) * (t.x - r.x) + (r.x - n.x) * (t.y - r.y);
    if (HW(y) < 1e-8) continue;
    let b = c[a[e]],
      x = c[a[e + 1]],
      S = c[a[e + 2]],
      C = t,
      w = n,
      T = r;
    if ((C.y > w.y && ((C = n), (w = t)), w.y > T.y && ((T = w), (w = r)), C.y > w.y)) {
      let e = w;
      ((w = C), (C = e));
    }
    for (let c = i; c <= o; c++) {
      let i = c + 0.5,
        o = Y(C.y, ZW(T.y, i)),
        l = BK(C, T, o),
        p = o <= w.y ? BK(C, w, o) : BK(w, T, o),
        E = Y(u, YW(ZW(l, p)) - 1, s),
        D = ZW(f - 1, KW(Y(l, p)) + 1, h);
      for (let o = E; o <= D; o++) {
        let s = o + 0.5,
          l = ((n.y - r.y) * (s - r.x) + (r.x - n.x) * (i - r.y)) / y,
          f = ((r.y - t.y) * (s - r.x) + (t.x - r.x) * (i - r.y)) / y,
          p = 1 - l - f;
        if (l < 0 || f < 0 || p < 0) continue;
        let h = l * b.z + f * x.z + p * S.z,
          C = (c - d) * m + (o - u);
        h <= _[C] ||
          v(l * b.x + f * x.x + p * S.x, l * b.y + f * x.y + p * S.y, h) ||
          ((_[C] = h), (g[C] = a[e + 3]));
      }
    }
  }
  return { left: u, top: d, width: m, height: h, paint: g };
}
function zK(e, t) {
  return {
    x: e,
    y: t,
    nearRow: YW(t - UG - 0.5) + 1,
    farRow: KW(t + UG - 0.5) - 1,
    nearColumn: YW(e - UG - 0.5) + 1,
    farColumn: KW(e + UG - 0.5) - 1,
  };
}
function BK(e, t, n) {
  return t.y - e.y < 1e-9 ? t.x : e.x + ((t.x - e.x) * (n - e.y)) / (t.y - e.y);
}
function VK(e, t) {
  let { least: n, most: r, innerBands: i, outerBands: a } = tK(),
    o = wK(e, GG);
  return (s, c, l) => {
    let u = s * s + c * c;
    if (u >= uG * uG) return !1;
    let d = (YW((GW(c, s) / (2 * VW)) * vG) + vG) % vG,
      f = Y(t[d], t[(d + 1) % vG]) * WG;
    if (u > f * f) return !1;
    let p = e(s, c, 0);
    for (let e = l + zG; e <= uG; e += BG) {
      let t = XW(s, c, e);
      if (t < n) return !0;
      if (t > r) {
        if (e >= 0) return !1;
        continue;
      }
      let l = p.y + e * o.y,
        u = rK(l / t);
      if (!(t > a[u]) && (t <= i[u] || t <= iK(p.x + e * o.x, l, p.z + e * o.z))) return !0;
    }
    return !1;
  };
}
var HK = Math.PI * 2,
  UK = 1e-7,
  WK = 1e-7,
  GK = 720;
function KK(e) {
  return e.core ?? qK(e);
}
function qK({ body: e, painted: t }) {
  if (t == null) return e;
  let n = new Set(t.flatMap(({ loops: e }) => e));
  return e.filter((e) => !n.has(e));
}
function JK(e) {
  return Array.from({ length: e }, (t, n) => (n / e) * HK);
}
function YK(e, t) {
  let n = 0;
  for (let t = 0; t < e.length; t++) n += e[t].length;
  let r = Array(n),
    i = t[0],
    a = t[1],
    o = 0;
  for (let t = 0; t < e.length; t++) {
    let n = e[t];
    for (let e = 0; e < n.length; e++) {
      let t = n[e],
        s = Math.atan2(t[1] - a, t[0] - i);
      r[o++] = s < 0 ? s + HK : s;
    }
  }
  return r;
}
function XK(e) {
  let t = 0;
  for (let n = 0; n < e.length; n++) t += e[n].length;
  if (t === 0) return [];
  let n = new Float64Array(t),
    r = 0;
  for (let t = 0; t < e.length; t++) {
    let i = e[t];
    for (let e = 0; e < i.length; e++) n[r++] = i[e];
  }
  n.sort();
  let i = [n[0]];
  for (let e = 1; e < t; e++) {
    let t = n[e];
    t - n[e - 1] > UK && i.push(t);
  }
  return i;
}
function ZK(e, t, n) {
  let [r, i] = t,
    a = n.length,
    o = 0;
  for (let t = 0; t < e.length; t++) o += e[t].length;
  let s = new Float64Array(o),
    c = new Float64Array(o),
    l = new Float64Array(o),
    u = new Float64Array(o),
    d = new Int32Array(GK);
  d.fill(-1);
  let f = Math.max(o * 4, 16),
    p = new Int32Array(f),
    m = new Int32Array(f),
    h = 0,
    g = 0,
    _ = GK / HK;
  for (let n = 0; n < e.length; n++) {
    let r = e[n],
      i = r.length;
    if (i === 0) continue;
    let a = r[0],
      o = lq(t, a[0], a[1]),
      v = o;
    for (let e = 0; e < i; e++) {
      let n = e + 1 < i ? r[e + 1] : r[0],
        y = e + 1 < i ? lq(t, n[0], n[1]) : v;
      ((s[g] = a[0]), (c[g] = a[1]), (l[g] = n[0] - a[0]), (u[g] = n[1] - a[1]));
      let b = y - o;
      (b > Math.PI && (b -= HK), b < -Math.PI && (b += HK));
      let x = Math.floor((b < 0 ? o + b : o) * _) - 1,
        S = Math.floor((b < 0 ? o : o + b) * _) + 1,
        C = h + (S - x + 1);
      if (C > f) {
        for (; f < C;) f *= 2;
        let e = new Int32Array(f);
        (e.set(p), (p = e));
        let t = new Int32Array(f);
        (t.set(m), (m = t));
      }
      for (let e = x; e <= S; e++) {
        let t = ((e % GK) + GK) % GK;
        ((p[h] = g), (m[h] = d[t]), (d[t] = h++));
      }
      (g++, (a = n), (o = y));
    }
  }
  let v = new Float64Array(a),
    y = new Float64Array(a),
    b = new Float64Array(a),
    x = !1;
  for (let e = 0; e < a; e++) {
    let t = n[e],
      a = Math.cos(t),
      o = Math.sin(t);
    ((v[e] = a), (y[e] = o));
    let f = NaN;
    if (Number.isFinite(t)) {
      let e = d[((Math.floor(t * _) % GK) + GK) % GK];
      for (; e >= 0;) {
        let t = p[e],
          n = l[t],
          d = u[t],
          h = a * d - o * n;
        if (h >= 1e-12 || h <= -1e-12) {
          let e = s[t] - r,
            l = c[t] - i,
            u = (e * d - l * n) / h,
            p = (e * o - l * a) / h;
          u >= 0 && p >= -1e-9 && p <= 1.000000001 && !(u <= f) && (f = u);
        }
        e = m[e];
      }
    }
    ((b[e] = f), Number.isNaN(f) && (x = !0));
  }
  let S = x ? uq(Array.from(b)) : b,
    C = Array(a);
  for (let e = 0; e < a; e++) {
    let t = S[e];
    C[e] = [r + v[e] * t, i + y[e] * t];
  }
  return C;
}
function QK(e, t, n) {
  let [r, i] = t;
  return Array.from({ length: n }, (t, a) => {
    let o = (a / n) * HK,
      s = Math.cos(o),
      c = Math.sin(o),
      l = r === 0 || i === 0 ? 0 : 1 / Math.hypot(s / r, c / i);
    return [e[0] + s * l, e[1] + c * l];
  });
}
function $K(e) {
  let t = cq(e) < 0 ? [...e].reverse() : e,
    n = dq(t, oq(t)),
    r = n == null ? t : [n.point, ...t.slice(n.edge + 1), ...t.slice(0, n.edge + 1)],
    i = [0];
  for (let e = 0; e < r.length; e++) {
    let [t, n] = r[e],
      [a, o] = r[(e + 1) % r.length];
    i.push(i[e] + Math.hypot(a - t, o - n));
  }
  let a = i[r.length] ?? 0;
  return { points: r, stations: i.map((e) => (a === 0 ? 0 : e / a)) };
}
function eq({ points: e, stations: t }, n) {
  if (e.length === 0) return [];
  let r = 0;
  return n.map((n) => {
    for (; r < e.length - 1 && t[r + 1] < n;) r++;
    let [i, a] = e[r],
      [o, s] = e[(r + 1) % e.length],
      c = t[r + 1] - t[r],
      l = c === 0 ? 0 : (n - t[r]) / c;
    return [i + (o - i) * l, a + (s - a) * l];
  });
}
function tq(e) {
  return Array.from({ length: e }, (t, n) => n / e);
}
function nq(e) {
  let t = e
    .flat()
    .filter((e) => e < 1)
    .sort((e, t) => e - t);
  return t.filter((e, n) => n === 0 || e - t[n - 1] > WK);
}
function rq(e) {
  let t = 0;
  for (let n = 0; n < e.length; n++) t += e[n].weight;
  let n = e[0];
  if (n == null || t === 0) return [];
  if (e.length === 1 && n.weight === 1) return n.outline;
  let r = n.outline.length,
    i = Array(r);
  for (let n = 0; n < r; n++) {
    let r = 0,
      a = 0;
    for (let t = 0; t < e.length; t++) {
      let i = e[t],
        o = i.outline[n];
      ((r += o[0] * i.weight), (a += o[1] * i.weight));
    }
    i[n] = [r / t, a / t];
  }
  return i;
}
function iq(e, t, n) {
  let r = e.length,
    i = Array(r);
  for (let a = 0; a < r; a++) {
    let r = e[a],
      o = t[a];
    i[a] = [r[0] + (o[0] - r[0]) * n, r[1] + (o[1] - r[1]) * n];
  }
  return i;
}
function aq(e, t) {
  return Array.from({ length: t }, () => [e[0], e[1]]);
}
function oq(e) {
  if (e.length === 0) return [0, 0];
  let t = 0,
    n = 0;
  for (let [r, i] of e) ((t += r), (n += i));
  return [t / e.length, n / e.length];
}
function sq(e) {
  let t = e.length;
  if (t === 0) return ``;
  let n = e[0],
    r = `M${Math.round(n[0] * 100) / 100} ${Math.round(n[1] * 100) / 100}`;
  for (let n = 1; n < t; n++) {
    let t = e[n];
    r += `L${Math.round(t[0] * 100) / 100} ${Math.round(t[1] * 100) / 100}`;
  }
  return `${r}Z`;
}
function cq(e) {
  let t = 0;
  for (let n = 0; n < e.length; n++) {
    let [r, i] = e[n],
      [a, o] = e[(n + 1) % e.length];
    t += r * o - a * i;
  }
  return t / 2;
}
function lq(e, t, n) {
  let r = Math.atan2(n - e[1], t - e[0]);
  return r < 0 ? r + HK : r;
}
function uq(e) {
  let t = e.length,
    n = e.flatMap((e, t) => (Number.isNaN(e) ? [] : [t]));
  return n.length === 0
    ? e.map(() => 0)
    : e.map((r, i) => {
        if (!Number.isNaN(r)) return r;
        let a = n.find((e) => e > i) ?? n[0] + t,
          o = [...n].reverse().find((e) => e < i) ?? (n.at(-1) ?? 0) - t,
          s = (i - o) / (a - o);
        return e[(o + t) % t] * (1 - s) + e[a % t] * s;
      });
}
function dq(e, [t, n]) {
  let r = null;
  for (let i = 0; i < e.length; i++) {
    let [a, o] = e[i],
      [s, c] = e[(i + 1) % e.length];
    if (o === c || (o - n) * (c - n) > 0) continue;
    let l = a + ((n - o) / (c - o)) * (s - a);
    l >= t && (r == null || l > r.point[0]) && (r = { edge: i, point: [l, n] });
  }
  return r;
}
function X(e, t = 2) {
  let n = 10 ** t;
  return String(Math.round(e * n) / n);
}
var fq = [1, 1];
function pq(e, t) {
  let n = e.length,
    r = -1;
  for (let t = 0; t < n && r < 0; t++) e[t][2] <= 0 && e[(t + 1) % n][2] > 0 && (r = t);
  if (r < 0)
    return n === 0 || e[0][2] <= 0 ? null : e.map(([e, t]) => ({ kind: `line`, to: [e, t] }));
  let i = [],
    a = [1, 0],
    o = null;
  for (let s = 0; s < n; s++) {
    let c = e[(r + s) % n],
      l = e[(r + s + 1) % n],
      u = c[2] > 0,
      d = l[2] > 0;
    if (u && d) i.push({ kind: `line`, to: [l[0], l[1]] });
    else if (u) ((o = vq(c, l)), i.push({ kind: `line`, to: o }));
    else if (d) {
      let e = vq(c, l);
      (o === null ? (a = e) : i.push(yq(o, e, t)), i.push({ kind: `line`, to: [l[0], l[1]] }));
    }
  }
  return (o !== null && i.push(yq(o, a, t)), i);
}
function mq(e, t) {
  let n = bq(e, t),
    r = n.length;
  if (n.every((e) => e.isInside)) return e;
  let i = -1;
  for (let e = 0; e < r && i < 0; e++) n[e].isInside && !n[(e + r - 1) % r].isInside && (i = e);
  if (i < 0) {
    let e = n.reduce((e, t) => e + t.sweep, 0);
    return Math.abs(e) > Math.PI ? gq(t, Math.sign(e)) : null;
  }
  let a = [],
    o = null,
    s = 0;
  for (let e = 0; e < r; e++) {
    let c = n[(i + e) % r];
    c.isInside
      ? (o !== null && a.push({ kind: `arc`, to: c.from, radii: t, sweep: s }),
        (o = null),
        a.push(c.segment))
      : (o === null && ((o = c.from), (s = 0)), (s += c.sweep));
  }
  return (o !== null && a.push({ kind: `arc`, to: n[i].from, radii: t, sweep: s }), a);
}
function hq(e, t) {
  let n = (t) => t.kind === `arc` && t.radii[0] === e[0] && t.radii[1] === e[1],
    r = [],
    i = [],
    a = [],
    o = [];
  for (let e of t) {
    let t = e.findIndex(n);
    if (t < 0) {
      r.push(e);
      continue;
    }
    let s = e[t].to,
      c = [],
      l = s;
    for (let r = 1; r <= e.length; r++) {
      let u = e[(t + r) % e.length];
      (n(u)
        ? (a.push({ from: l, sweep: u.sweep }),
          o.push(l, u.to),
          c.length > 0 && i.push(Cq(s, c)),
          (c = []),
          (s = u.to))
        : c.push(u),
        (l = u.to));
    }
  }
  return a.length === 0 ? [gq(e, 1), ...r] : [...Eq([...i, ...wq(e, a, o)]), ...r];
}
function gq(e, t) {
  return [
    { kind: `arc`, to: [-e[0], 0], radii: e, sweep: t * Math.PI },
    { kind: `arc`, to: [e[0], 0], radii: e, sweep: t * Math.PI },
  ];
}
function _q(e, t) {
  let n = Math.cos(t),
    r = Math.sin(t),
    i = 1 / Math.sqrt((n * n) / (e[0] * e[0]) + (r * r) / (e[1] * e[1]));
  return [i * n, i * r];
}
function vq(e, t) {
  let n = e[2] / (e[2] - t[2]),
    r = e[0] + (t[0] - e[0]) * n,
    i = e[1] + (t[1] - e[1]) * n,
    a = Math.sqrt(r * r + i * i);
  return [r / a, i / a];
}
function yq(e, t, n) {
  return {
    kind: `arc`,
    to: t,
    radii: fq,
    sweep: Oq(Math.atan2(t[1], t[0]) - n) - Oq(Math.atan2(e[1], e[0]) - n),
  };
}
function bq(e, t) {
  let n = 1 / (t[0] * t[0]),
    r = 1 / (t[1] * t[1]),
    i = (e) => n * e[0] * e[0] + r * e[1] * e[1] - 1,
    a = [],
    o = e[e.length - 1].to;
  for (let t of e) {
    if (t.kind === `line`) {
      let e = xq(o, t.to, n, r),
        s = o;
      for (let n = 0; n <= e.length; n++) {
        let r = n === 0 ? 0 : e[n - 1],
          c = n === e.length ? 1 : e[n],
          l = n === e.length ? t.to : Dq(o, t.to, c);
        (a.push({
          from: s,
          segment: { kind: `line`, to: l },
          sweep: Math.atan2(s[0] * l[1] - s[1] * l[0], s[0] * l[0] + s[1] * l[1]),
          isInside: i(Dq(o, t.to, (r + c) / 2)) < 0,
        }),
          (s = l));
      }
    } else {
      let e = t.radii[0],
        s = Math.atan2(o[1], o[0]),
        c = Sq(e, s, t.sweep, n, r),
        l = o;
      for (let n = 0; n <= c.length; n++) {
        let r = n === 0 ? 0 : c[n - 1],
          o = n === c.length ? 1 : c[n],
          u = s + t.sweep * o,
          d = n === c.length ? t.to : [e * Math.cos(u), e * Math.sin(u)],
          f = s + (t.sweep * (r + o)) / 2,
          p = t.sweep * (o - r);
        (a.push({
          from: l,
          segment: { kind: `arc`, to: d, radii: t.radii, sweep: p },
          sweep: p,
          isInside: i([e * Math.cos(f), e * Math.sin(f)]) < 0,
        }),
          (l = d));
      }
    }
    o = t.to;
  }
  return a;
}
function xq(e, t, n, r) {
  let i = t[0] - e[0],
    a = t[1] - e[1],
    o = n * i * i + r * a * a,
    s = n * e[0] * i + r * e[1] * a,
    c = n * e[0] * e[0] + r * e[1] * e[1] - 1,
    l = s * s - o * c;
  if (o === 0 || l <= 0) return [];
  let u = Math.sqrt(l),
    d = -(s + (s < 0 ? -u : u));
  return [d / o, c / d].filter((e) => e > 0 && e < 1).sort((e, t) => e - t);
}
function Sq(e, t, n, r, i) {
  if (r === i || n === 0) return [];
  let a = (1 / (e * e) - i) / (r - i);
  if (!(a > 0 && a < 1)) return [];
  let o = Math.acos(Math.sqrt(a)),
    s = [];
  for (let e of [o, -o, Math.PI - o, Math.PI + o]) {
    let r = kq(n > 0 ? e - t : t - e) / Math.abs(n);
    r > 0 && r < 1 && s.push(r);
  }
  return s.sort((e, t) => e - t);
}
function Cq(e, t) {
  let n = [e, ...t.map((e) => e.to)],
    r = t
      .map((e, t) =>
        e.kind === `line` ? { kind: `line`, to: n[t] } : { ...e, to: n[t], sweep: -e.sweep },
      )
      .reverse();
  return { from: n[n.length - 1], to: e, segments: r };
}
function wq(e, t, n) {
  let r = n
      .map((e) => ({ point: e, angle: kq(Math.atan2(e[1], e[0])) }))
      .sort((e, t) => e.angle - t.angle),
    i = [];
  for (let n = 0; n < r.length; n++) {
    let a = r[n],
      o = r[(n + 1) % r.length],
      s = n + 1 < r.length ? o.angle - a.angle : o.angle + 2 * Math.PI - a.angle;
    if (s <= 0) continue;
    let c = a.angle + s / 2;
    t.reduce((e, t) => e + Tq(t, c), 0) === 0 &&
      i.push({
        from: a.point,
        to: o.point,
        segments: [{ kind: `arc`, to: o.point, radii: e, sweep: s }],
      });
  }
  return i;
}
function Tq(e, t) {
  let n = Math.atan2(e.from[1], e.from[0]);
  return (e.sweep > 0 ? kq(t - n) : kq(n - t)) < Math.abs(e.sweep) ? Math.sign(e.sweep) : 0;
}
function Eq(e) {
  let t = (e) => `${e[0]} ${e[1]}`,
    n = new Map();
  for (let r of e) {
    let e = n.get(t(r.from));
    e === void 0 ? n.set(t(r.from), [r]) : e.push(r);
  }
  let r = new Set(),
    i = [];
  for (let a of e) {
    let e = [],
      o = a;
    for (; o !== void 0 && !r.has(o);)
      (r.add(o), e.push(...o.segments), (o = n.get(t(o.to))?.find((e) => !r.has(e))));
    e.length > 0 && i.push(e);
  }
  return i;
}
function Dq(e, t, n) {
  return [e[0] + (t[0] - e[0]) * n, e[1] + (t[1] - e[1]) * n];
}
function Oq(e) {
  return e - 2 * Math.PI * Math.round(e / (2 * Math.PI));
}
function kq(e) {
  let t = e % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}
var Aq = 0.02,
  jq = 16,
  Mq = 0.015,
  Nq = 400,
  Pq = 512,
  Fq = 5,
  Iq = new Map();
function Lq(e, t) {
  let n = Math.min(jq, Math.max(0, Math.ceil(Math.log2(Math.max(t, 1))))),
    r = `${n}|${e.wid}|${e.oval.join()}|${e.ovalMix}|${e.pts.join()}`,
    i = Iq.get(r);
  if (i !== void 0) return (Iq.delete(r), Iq.set(r, i), i);
  let a = Vq(Rq(e), Aq / 2 ** n);
  if ((Iq.set(r, a), Iq.size > Pq)) {
    let e = Iq.keys().next();
    e.done !== !0 && Iq.delete(e.value);
  }
  return a;
}
function Rq(e) {
  let [t, n] = e.oval,
    r =
      t > 1e-5 && n > 1e-5
        ? e.ovalMix > 1e-4
          ? Math.min(1, e.ovalMix)
          : XP(0, 0.08, Math.min(t, n))
        : 0,
    i = Math.max(0, e.pts.length - 1),
    a = new Float64Array(i * Fq);
  for (let t = 0; t < i; t++) {
    let [n, r] = e.pts[t],
      i = e.pts[t + 1][0] - n,
      o = e.pts[t + 1][1] - r,
      s = i * i + o * o;
    a.set([n, r, i, o, s > 0 ? 1 / s : 0], t * Fq);
  }
  return { segments: a, halfWidth: e.wid > 0 ? e.wid : -1, rx: t, ry: n, ellipseMix: r };
}
function zq(e, t, n) {
  let r = Bq(e.segments, t, n) - e.halfWidth;
  if (e.ellipseMix === 0) return r;
  let i = t / e.rx,
    a = n / e.ry,
    o = (Math.sqrt(i * i + a * a) - 1) * Math.min(e.rx, e.ry);
  return r * (1 - e.ellipseMix) + o * e.ellipseMix;
}
function Bq(e, t, n) {
  let r = 1e6;
  for (let i = 0; i < e.length; i += Fq) {
    let a = t - e[i],
      o = n - e[i + 1],
      s = e[i + 2],
      c = e[i + 3],
      l = (a * s + o * c) * e[i + 4],
      u = l < 0 ? 0 : l > 1 ? 1 : l,
      d = a - s * u,
      f = o - c * u,
      p = d * d + f * f;
    p < r && (r = p);
  }
  return Math.sqrt(r);
}
function Vq(e, t) {
  let n = 1 / 0,
    r = 1 / 0,
    i = -1 / 0,
    a = -1 / 0,
    o = 1 / 0,
    { segments: s, halfWidth: c } = e;
  if (c > 0 && e.ellipseMix < 1 && s.length > 0) {
    for (let e = 0; e < s.length; e += Fq)
      for (let [t, o] of [
        [s[e], s[e + 1]],
        [s[e] + s[e + 2], s[e + 1] + s[e + 3]],
      ])
        ((n = Math.min(n, t - c)),
          (r = Math.min(r, o - c)),
          (i = Math.max(i, t + c)),
          (a = Math.max(a, o + c)));
    o = c;
  }
  if (
    (e.ellipseMix > 0 &&
      ((n = Math.min(n, -e.rx)),
      (r = Math.min(r, -e.ry)),
      (i = Math.max(i, e.rx)),
      (a = Math.max(a, e.ry)),
      (o = Math.min(o, e.rx, e.ry))),
    !(i > n && a > r))
  )
    return [];
  let l = Math.max(Math.min(Mq, o / 3), Math.max(i - n, a - r) / Nq);
  return jW(
    (t, n) => zq(e, t, n),
    {
      x0: n - 2 * l,
      y0: r - 2 * l,
      step: l,
      nx: Math.ceil((i - n) / l) + 4,
      ny: Math.ceil((a - r) / l) + 4,
    },
    { deviation: t, edge: Math.sqrt(4 * t) },
  );
}
var Hq = new Set([`path`, `use`, `rect`, `stop`, `circle`]),
  Uq = /[&<>"]/g,
  Wq = { "&": `&amp;`, "<": `&lt;`, ">": `&gt;`, '"': `&quot;` };
function Z(e, t, n = []) {
  return { tag: e, attrs: t, children: n };
}
function Gq(e, t, n, r) {
  return Z(
    `svg`,
    { xmlns: `http://www.w3.org/2000/svg`, id: t, width: n, height: n, viewBox: `0 0 ${e} ${e}` },
    r,
  );
}
function Kq(e) {
  let t = ``;
  for (let [n, r] of Object.entries(e.attrs)) t += ` ${n}="${String(r).replace(Uq, (e) => Wq[e])}"`;
  return Hq.has(e.tag)
    ? `<${e.tag}${t}/>`
    : `<${e.tag}${t}>${e.children.map(Kq).join(``)}</${e.tag}>`;
}
var qq = 48,
  Jq = 11,
  Yq = 0.055,
  Xq = Math.PI * 0.999,
  Zq = 0.4,
  Qq = 0.0035,
  $q = 0.75,
  eJ = 0.45,
  tJ = 1.8,
  nJ = 0.8,
  rJ = pF.map(pJ),
  iJ = 192,
  aJ = Math.PI / 48;
function oJ(e, t, n, r = {}) {
  let i = (e.zoom * n) / 2,
    [a, o] = e.squash;
  if (i === 0 || a === 0 || o === 0)
    return { size: n, body: ``, eyes: ``, glow: null, proof: null };
  let s = [Math.abs(a), Math.abs(o)],
    c = n / 2 + i * e.offset[0],
    l = n / 2 - i * (e.squashAnchor * (1 - o) + e.offset[1]),
    u = (e) => `${X(c + e[0] * i)} ${X(l - e[1] * i)}`,
    d = (e) => e.map((e) => mJ(e, u, Math.abs(i))).join(``),
    f = sJ(e, Math.abs(i));
  return {
    size: n,
    body: d(t.cutout ? hq(s, f) : [gq(s, 1)]),
    eyes: t.cutout ? `` : d(f),
    glow: e.glow === null ? null : gJ(e.glow, s, u, Math.abs(i)),
    proof: r.isProof === !0 ? _J(e, t, s, u, i, n) : null,
  };
}
function sJ(e, t) {
  if (e.eyes === null) return [];
  let n = tF(e.quat),
    r = [Math.abs(e.squash[0]), Math.abs(e.squash[1])],
    i = r[0] < 1 || r[1] < 1,
    a = [];
  return (
    e.eyes.forEach((e, o) => {
      for (let s of fJ(e, pF[o], rJ[o], n, t)) {
        let e = i ? mq(s, r) : s;
        e !== null && a.push(e);
      }
    }),
    a
  );
}
function cJ(e, t) {
  let n = (e.zoom * t) / 2,
    [, r] = e.squash;
  return {
    center: [t / 2 + n * e.offset[0], t / 2 - n * (e.squashAnchor * (1 - r) + e.offset[1])],
    radius: Math.abs(n),
  };
}
function lJ(e, t) {
  let n = (e.zoom * t) / 2,
    [r, i] = e.squash,
    a = [t / 2 + n * e.offset[0], t / 2 - n * (e.squashAnchor * (1 - i) + e.offset[1])],
    o = Math.abs(n),
    s = ([e, t]) => [a[0] + e * n, a[1] - t * n];
  return {
    center: a,
    radius: o,
    body: [QK(a, [Math.abs(r) * o, Math.abs(i) * o], iJ)],
    eyes: sJ(e, o).map((e) => uJ(e).map(s)),
  };
}
function uJ(e) {
  let t = [],
    n = e[e.length - 1]?.to ?? [0, 0];
  for (let r of e) {
    if (r.kind === `arc`) {
      let e = Math.atan2(n[1], n[0]),
        i = Math.max(1, Math.ceil(Math.abs(r.sweep) / aJ));
      for (let n = 1; n < i; n++) t.push(_q(r.radii, e + (r.sweep * n) / i));
    }
    (t.push(r.to), (n = r.to));
  }
  return t;
}
function dJ(e, t, n = `bot-sphere`, r = e.size) {
  let i = [],
    a = [],
    o = vW(t);
  if (
    (e.glow?.halo != null &&
      (i.push(wJ(`${n}-halo`, e.glow.halo.gradient)),
      a.push(Z(`path`, { d: e.glow.halo.d, fill: `url(#${n}-halo)`, "fill-rule": `evenodd` }))),
    e.proof === null
      ? e.glow !== null && ((o = `url(#${n}-body)`), i.push(wJ(`${n}-body`, e.glow.body)))
      : ((o = `url(#${n}-light)`),
        i.push(
          wJ(`${n}-light`, e.proof.light),
          Z(`clipPath`, { id: `${n}-proof` }, [Z(`path`, { d: e.body, "clip-rule": `evenodd` })]),
        )),
    a.push(Z(`path`, { d: e.body, fill: o, "fill-rule": `evenodd` })),
    e.eyes !== `` && a.push(Z(`path`, { d: e.eyes, fill: yW(t) })),
    e.proof !== null)
  ) {
    let t = e.proof.lines
      .filter((e) => e.d !== ``)
      .map((e) =>
        Z(`path`, {
          d: e.d,
          fill: `none`,
          stroke: e.color,
          "stroke-width": X(e.width),
          "stroke-opacity": e.opacity,
        }),
      );
    a.push(Z(`g`, { "clip-path": `url(#${n}-proof)` }, t));
  }
  return Gq(e.size, n, r, [...(i.length > 0 ? [Z(`defs`, {}, i)] : []), ...a]);
}
function fJ(e, t, n, r, i) {
  let a = Lq(e, i * Math.max(1, e.lidY));
  if (a.length === 0) return [];
  let o = aF(r, t.M),
    s = aF(r, t.C),
    c = aF(r, t.T),
    l = Math.atan2(o[1], o[0]),
    u = Math.cos(e.tilt),
    d = Math.sin(e.tilt),
    [f, p] = e.off,
    m = ([t, n]) => {
      let r = n * e.lidY,
        i = f + u * t + d * r,
        a = p - d * t + u * r,
        l = Math.sqrt(i * i + a * a),
        m = l > 1e-12 ? Math.sin(l) / l : 1,
        h = Math.cos(l);
      return [
        h * o[0] + m * (i * s[0] + a * c[0]),
        h * o[1] + m * (i * s[1] + a * c[1]),
        h * o[2] + m * (i * s[2] + a * c[2]),
      ];
    },
    h = [];
  for (let e of a) {
    let t = e.map(m);
    n && t.reverse();
    let r = pq(t, l);
    r !== null && h.push(r);
  }
  return h;
}
function pJ({ M: e, T: t, C: n }) {
  let r = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  return r[0] * e[0] + r[1] * e[1] + r[2] * e[2] < 0;
}
function mJ(e, t, n) {
  let r = e[e.length - 1].to,
    i = `M${t(r)}`;
  for (let a of e) ((i += a.kind === `line` ? `L${t(a.to)}` : hJ(r, a, t, n)), (r = a.to));
  return `${i}Z`;
}
function hJ(e, t, n, r) {
  if (t.sweep === 0) return ``;
  if (Math.abs(t.sweep) > Xq) {
    let i = t.sweep / 2,
      a = _q(t.radii, Math.atan2(e[1], e[0]) + i);
    return hJ(e, { ...t, to: a, sweep: i }, n, r) + hJ(a, { ...t, sweep: i }, n, r);
  }
  return `A${`${X(t.radii[0] * r)} ${X(t.radii[1] * r)}`} 0 0 ${t.sweep > 0 ? 0 : 1} ${n(t.to)}`;
}
function gJ(e, t, n, r) {
  let i = 0.42 + 0.16 * e.midT,
    a = [];
  for (let t = 0; t <= qq; t++) {
    let n = 1 - (1 - t / qq) ** 2;
    a.push({ offset: n, color: _W(SJ(e, i, n)), opacity: 1 });
  }
  let o = { transform: CJ(t, n, r), focus: 0, stops: a };
  if (!(e.halo > 0)) return { body: o, halo: null };
  let s = [];
  for (let t = 0; t <= Jq; t++) {
    let n = (Yq * t) / Jq,
      r = Math.min(1, e.halo * (1 - XP(0, Yq, n)));
    s.push({ offset: (1 + n) / 1.055, color: _W(e.rim), opacity: r });
  }
  let c = [t[0] * 1.055, t[1] * 1.055];
  return {
    body: o,
    halo: {
      d: mJ(gq(c, 1), n, r) + mJ(gq(t, 1), n, r),
      gradient: { transform: CJ(c, n, r), focus: 0, stops: s },
    },
  };
}
function _J(e, t, n, r, i, a) {
  let o = tF(e.quat),
    s = ``,
    c = ``;
  for (let e of KU) {
    let t = JU(e, o);
    t !== null && (e.isEquator ? (c += vJ(t, r, i)) : (s += vJ(t, r, i)));
  }
  let l = bJ(t.ink, [1, 1, 1], Zq),
    u = XU(),
    d = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] > 0.6 ? `#000000` : `#ffffff`,
    f = Math.max($q, a * Qq);
  return {
    light: {
      transform: yJ(u, n, r, i),
      focus: u.focus,
      stops: u.stops.map((e) => ({
        offset: e.offset,
        color: _W(bJ([0, 0, 0], l, e.shade)),
        opacity: 1,
      })),
    },
    lines: [
      { d: s, color: d, width: f, opacity: eJ },
      { d: c, color: d, width: f * tJ, opacity: nJ },
    ],
  };
}
function vJ(e, t, n) {
  let r = (t) => [
      e.center[0] + e.a[0] * Math.cos(t) + e.b[0] * Math.sin(t),
      e.center[1] + e.a[1] * Math.cos(t) + e.b[1] * Math.sin(t),
    ],
    i = 0.5 * Math.atan2(2 * xJ(e.a, e.b), xJ(e.a, e.a) - xJ(e.b, e.b)),
    [a, o] = [Math.cos(i), Math.sin(i)],
    s = [e.a[0] * a + e.b[0] * o, e.a[1] * a + e.b[1] * o],
    c = [e.b[0] * a - e.a[0] * o, e.b[1] * a - e.a[1] * o],
    l = `${X(Math.hypot(s[0], s[1]) * Math.abs(n))} ${X(Math.hypot(c[0], c[1]) * Math.abs(n))}`,
    u = Math.round(Math.atan2(-s[1] * n, s[0] * n) * (180 / Math.PI) * 1e3) / 1e3,
    d = e.a[0] * e.b[1] - e.a[1] * e.b[0] > 0 ? 0 : 1,
    f = Math.ceil((e.to - e.from) / Xq),
    p = `M${t(r(e.from))}`;
  for (let n = 1; n <= f; n++) p += `A${l} ${u} 0 ${d} ${t(r(e.from + ((e.to - e.from) * n) / f))}`;
  return p;
}
function yJ(e, t, n, r) {
  let [i, a] = e.axisX,
    [o, s] = e.axisY,
    c = [i * t[0] * r, -a * t[1] * r, o * t[0] * r, -s * t[1] * r],
    l = n([e.origin[0] * t[0], e.origin[1] * t[1]]);
  return `matrix(${c.map((e) => Math.round(e * 1e4) / 1e4).join(` `)} ${l})`;
}
function bJ(e, t, n) {
  return [e[0] + (t[0] - e[0]) * n, e[1] + (t[1] - e[1]) * n, e[2] + (t[2] - e[2]) * n];
}
function xJ(e, t) {
  return e[0] * t[0] + e[1] * t[1];
}
function SJ(e, t, n) {
  let r = XP(0.12, t, n),
    i = XP(t, 0.93, n),
    a = 0.9 + 0.1 * Math.max(0, 1 - n * n) ** 0.225,
    o = (t) => {
      let n = e.inner[t] + (e.mid[t] - e.inner[t]) * r;
      return (n + (e.rim[t] - n) * i) * a;
    };
  return [o(0), o(1), o(2)];
}
function CJ(e, t, n) {
  return `matrix(${X(e[0] * n)} 0 0 ${X(e[1] * n)} ${t([0, 0])})`;
}
function wJ(e, t) {
  return Z(
    `radialGradient`,
    {
      id: e,
      gradientUnits: `userSpaceOnUse`,
      cx: 0,
      cy: 0,
      r: 1,
      fx: t.focus,
      fy: 0,
      gradientTransform: t.transform,
    },
    t.stops.map((e) =>
      Z(`stop`, { offset: e.offset, "stop-color": e.color, "stop-opacity": e.opacity }),
    ),
  );
}
var { PI: TJ, atan2: EJ, cos: DJ, sin: OJ, sqrt: kJ } = Math,
  AJ = 2 * TJ,
  jJ = TJ / 180,
  MJ = (184 / 256) * (1.18 / 0.72),
  NJ = 6,
  PJ = 0.13,
  FJ = 0.5,
  IJ = 0.12,
  LJ = 0.67,
  RJ = 0.33,
  zJ = 57 * jJ,
  BJ = 0.105,
  VJ = 0.1,
  HJ = 0.72,
  UJ = 8,
  WJ = 12,
  GJ = 14,
  KJ = 8,
  qJ = 64,
  JJ = 256,
  YJ = [1, 0, 0, 0],
  XJ = null,
  ZJ = null;
function QJ() {
  if (XJ == null) {
    let e = iY(),
      t = (t) => e.map(([e, n]) => ({ x: e, y: n, z: t }));
    XJ = {
      size: MJ,
      silhouette: { kind: `extrusion`, rings: [t(-0.1), t(VJ)], isConvex: !1 },
      seat: { kind: `front`, faceZ: VJ },
    };
  }
  return XJ;
}
function $J(e, t, n) {
  let r = QJ(),
    i = tY(n, jV(r, t) * HJ),
    a = nY();
  return HV(r, e, t, {
    loops: i.map((e) => e.map(([e, t]) => ({ x: e * HJ, y: (t - a) * HJ }))),
    shiftY: 0,
  }).map(aY);
}
function eY() {
  return Array.from({ length: qJ }, (e, t) => {
    let n = (t / qJ) * AJ;
    return { x: FJ * DJ(n), y: FJ * OJ(n), z: 0 };
  });
}
function tY(e, t) {
  let n = Math.max(t, 1);
  return lJ(
    {
      body: `sphere`,
      quat: YJ,
      zoom: 1,
      offset: [0, 0],
      squash: [1, 1],
      squashAnchor: 0,
      eyes: e,
      glow: null,
    },
    2 * n,
  ).eyes.map((e) => e.map(([e, t]) => [(e - n) / n, (n - t) / n]));
}
function nY() {
  if (ZJ == null) {
    let e = tY(jF.neutral, JJ).flatMap((e) => e.map(([, e]) => e));
    ZJ = e.length === 0 ? 0 : (Math.min(...e) + Math.max(...e)) / 2;
  }
  return ZJ;
}
function rY(e, t, n, r, i) {
  return Array.from({ length: i + 1 }, (a, o) => {
    let s = n + ((r - n) * o) / i;
    return [e[0] + t * DJ(s), e[1] + t * OJ(s)];
  });
}
function iY() {
  let e = DJ(zJ),
    t = OJ(zJ),
    n = [kJ(0.62 ** 2 - 0.25 ** 2), 0.25],
    r = [LJ + RJ * e, RJ * t],
    i = 0.92,
    a = [
      ...rY(n, IJ, EJ(-n[1], -n[0]), -TJ / 2, UJ),
      [LJ + (PJ * e - BJ) / t, PJ],
      ...rY(r, BJ, zJ + TJ / 2, zJ - TJ / 2, WJ),
      [LJ + (BJ + PJ * e) / t, PJ],
      [i, PJ],
    ],
    o = [
      ...a.map(([e, t]) => [e, -t]),
      ...rY([i, 0], PJ, -TJ / 2, TJ / 2, GJ).slice(1, -1),
      ...[...a].reverse(),
    ],
    s = EJ(n[1], n[0]),
    c = [];
  for (let e = 0; e < NJ; e++) {
    let t = TJ / 2 + (e * AJ) / NJ,
      n = DJ(t),
      r = OJ(t);
    for (let [e, t] of o) c.push([e * n - t * r, e * r + t * n]);
    c.push(...rY([0, 0], FJ, t + s, t + AJ / NJ - s, KJ).slice(1, -1));
  }
  return c;
}
function aY(e) {
  let t = 0;
  for (let n = 0, r = e.length - 2; n < e.length; r = n, n += 2)
    t += e[r] * e[n + 1] - e[n] * e[r + 1];
  if (t <= 0) return e;
  let n = [];
  for (let t = e.length - 2; t >= 0; t -= 2) n.push(e[t], e[t + 1]);
  return n;
}
var { PI: oY, abs: sY, atan2: cY, cos: lY, hypot: uY, max: dY, min: fY, sin: pY, sqrt: mY } = Math,
  hY = 2 * oY,
  gY = oY / 180,
  _Y = 0.065,
  vY = `#C0302B`,
  yY = `#EE6F1E`,
  bY = `#F6B42C`,
  xY = `#693A1C`,
  SY = `#F4A01E`,
  CY = 0.4,
  wY = { x: 0, y: 0.1, z: -0.12 },
  TY = 25 * gY,
  EY = 31 * gY,
  DY = 1.5 * gY,
  OY = 1.42,
  kY = 0.24,
  AY = 24,
  jY = [xY, vY, yY, bY, yY, vY, xY],
  MY = [xY, vY, yY, bY],
  NY = jY.map((e, t) => {
    let n = (t - (jY.length - 1) / 2) * EY;
    return { angle: n, length: OY + -0.31999999999999984 * pY(n) ** 2, fill: e };
  }),
  PY = EY / 2 + DY,
  FY = 12,
  IY = 1.002,
  LY = 6,
  RY = 0.05,
  zY = eX([-0.12, -0.41], [0.12, -0.41], [0, -0.61], 0.05),
  BY = 128,
  VY = new Map();
function HY(e, t) {
  let n = `${t} ${e.yaw} ${e.pitch} ${e.roll}`,
    r = VY.get(n);
  if (r != null) return (VY.delete(n), VY.set(n, r), r);
  let i = WY(e, t),
    a = { body: i.outline, painted: [...KY(i), ...$Y(i)] };
  if ((VY.set(n, a), VY.size > BY)) {
    let e = VY.keys().next().value;
    e !== void 0 && VY.delete(e);
  }
  return a;
}
function UY(e, t, n) {
  let r = _Y * t;
  return HV(Wz(), e, t, qL(n)).map((e) => tX(e, r));
}
function WY(e, t) {
  let n = Wz(),
    r = _Y * t,
    [i = []] = zV(n, e, t),
    a = (1 - dY(0, lY(e.yaw * gY) * lY(e.pitch * gY))) ** 2,
    o = CY + 0.6 * a,
    s = { yaw: e.yaw * o, pitch: e.pitch * o, roll: e.roll };
  return { outline: nX(tX(i, r)), projection: VV(n, e, t), fan: VV(n, s, t), lean: 1 - a, drop: r };
}
function GY(e, t, n) {
  let { x: r, y: i } = e.project(n);
  return { x: r, y: i + t };
}
function KY(e) {
  let t = GY(e.fan, e.drop, wY),
    n = ZY(e.outline, t),
    r = new Map(MY.map((e) => [e, []]));
  for (let i of NY) r.get(i.fill)?.push(...qY(i, e, t, n));
  return MY.flatMap((e) => {
    let t = r.get(e) ?? [];
    return t.length > 0 ? [{ fill: e, polygons: t }] : [];
  });
}
function qY(e, t, n, r) {
  let i = (e) => {
      let r = TY * t.lean * pY(e) ** 2,
        i = GY(t.fan, t.drop, {
          x: wY.x + pY(e) * lY(r),
          y: wY.y + lY(e) * lY(r),
          z: wY.z - pY(r),
        });
      return { x: i.x - n.x, y: i.y - n.y };
    },
    a = (t) => JY(e, t),
    o = new Map(),
    s = (e) => {
      let t = o.get(e);
      return (t === void 0 && ((t = r(i(e))), o.set(e, t)), t);
    },
    c = (e) => a(e) - s(e),
    l = Array.from({ length: 25 }, (t, n) => e.angle - PY + (2 * PY * n) / AY),
    u = l.map((e) => c(e) > 0),
    d = [],
    f = [],
    p = () => {
      (f.length >= 2 && d.push(XY(f, n, i, a, s)), (f = []));
    };
  for (let e = 0; e < l.length; e++)
    u[e]
      ? (f.length === 0 && e > 0 && f.push(YY(l[e], l[e - 1], c)), f.push(l[e]))
      : e > 0 && u[e - 1] && (f.push(YY(l[e - 1], l[e], c)), p());
  return (p(), d.filter((e) => sY(rX(e)) > 1e-6));
}
function JY({ angle: e, length: t }, n) {
  let r = fY(1, sY(n - e) / PY);
  return t - kY * (1 - mY(1 - r * r));
}
function YY(e, t, n) {
  let r = e,
    i = t;
  for (let e = 0; e < FY; e++) {
    let e = (r + i) / 2;
    n(e) > 0 ? (r = e) : (i = e);
  }
  return r;
}
function XY(e, t, n, r, i) {
  let a = (e, r) => {
      let i = n(e);
      return [t.x + r * i.x, t.y + r * i.y];
    },
    o = e.map((e) => a(e, r(e))),
    s = e.map((e) => a(e, fY(r(e), i(e)))).reverse();
  return nX([...o, ...s].flat());
}
function ZY(e, t) {
  let n = e.length / 2,
    r = (r) => {
      let i = 0;
      for (let a = 0; a < n; a++) i = dY(i, QY(e, a, t, r));
      return i;
    };
  if (n < 3) return r;
  let i = new Float64Array(n + 1),
    a = cY(e[1] - t.y, e[0] - t.x),
    o = a;
  i[0] = a;
  for (let a = 1; a <= n; a++) {
    let s = (a % n) * 2,
      c = cY(e[s + 1] - t.y, e[s] - t.x),
      l = c - o;
    if ((l > oY ? (l -= hY) : l <= -oY && (l += hY), l <= 0)) return r;
    ((i[a] = i[a - 1] + l), (o = c));
  }
  return sY(i[n] - a - hY) > 1e-9
    ? r
    : (r) => {
        let o = cY(r.y, r.x);
        o -= hY * Math.floor((o - a) / hY);
        let s = 0,
          c = n;
        for (; c - s > 1;) {
          let e = (s + c) >> 1;
          i[e] <= o ? (s = e) : (c = e);
        }
        return dY(QY(e, (s + n - 1) % n, t, r), QY(e, s, t, r), QY(e, (s + 1) % n, t, r));
      };
}
function QY(e, t, n, r) {
  let i = ((t + 1) % (e.length / 2)) * 2,
    a = e[2 * t],
    o = e[2 * t + 1],
    s = e[i] - a,
    c = e[i + 1] - o,
    l = r.x * c - r.y * s;
  if (sY(l) < 1e-12) return 0;
  let u = a - n.x,
    d = o - n.y,
    f = (u * c - d * s) / l,
    p = (u * r.y - d * r.x) / l;
  return p >= 0 && p <= 1 && f > 0 ? f : 0;
}
function $Y(e) {
  let t = Wz().seat;
  if (t?.kind !== `wrap` || t.radiusAt == null) return [];
  let n = t.radiusAt,
    r = [];
  for (let [t, i] of zY) {
    let a = n(i),
      o = mY(dY(0, a * a - t * t));
    if (e.projection.rotate({ x: t / a, y: 0, z: o / a }).z < RY) return [];
    let { x: s, y: c } = GY(e.projection, e.drop, { x: t, y: i, z: IY * o });
    r.push(s, c);
  }
  return [{ fill: SY, polygons: [nX(r)] }];
}
function eX(e, t, n, r) {
  let i = [e, t, n],
    a = [];
  return (
    i.forEach((e, t) => {
      let n = i[(t + 2) % 3],
        o = i[(t + 1) % 3],
        s = (t) => {
          let n = uY(t[0] - e[0], t[1] - e[1]);
          return [e[0] + ((t[0] - e[0]) * r) / n, e[1] + ((t[1] - e[1]) * r) / n];
        },
        c = s(n),
        l = s(o);
      for (let t = 0; t <= LY; t++) {
        let n = t / LY,
          r = 1 - n;
        a.push([
          r * r * c[0] + 2 * r * n * e[0] + n * n * l[0],
          r * r * c[1] + 2 * r * n * e[1] + n * n * l[1],
        ]);
      }
    }),
    a
  );
}
function tX(e, t) {
  return e.map((e, n) => (n % 2 == 1 ? e + t : e));
}
function nX(e) {
  if (rX(e) >= 0) return e;
  let t = [];
  for (let n = e.length - 2; n >= 0; n -= 2) t.push(e[n], e[n + 1]);
  return t;
}
function rX(e) {
  let t = 0;
  for (let n = 0, r = e.length - 2; n < e.length; r = n, n += 2)
    t += e[r] * e[n + 1] - e[n] * e[r + 1];
  return t;
}
var iX = 144,
  aX = 184 / 256,
  oX = 180 / Math.PI,
  sX = 16e6,
  cX = 0.6,
  lX = 256,
  uX = new Set([`pumpkin`, `snowflake`]),
  dX = new Map(),
  fX = 0,
  pX = new Map(),
  mX = 128,
  hX = new Map(),
  gX = new Map();
function _X(e, t, n, r = {}) {
  let i = Math.max(8, Math.round((n * e.zoom) / aX)),
    a = Math.max(i, iX),
    o = CX(e, n),
    { body: s, eyes: c, stem: l } = OX(e.body, o, a, e.eyes),
    [u, d, f, p] = zX(e, n, i, a),
    m = `matrix(${WX(u)} 0 0 ${WX(d)} ${WX(f)} ${WX(p)})`,
    h = r.isProof === !0 && AX(e.body) ? sW(e.body, o, a, t.ink) : null;
  if (e.glow != null) {
    let t = HX(e.glow, a);
    return {
      size: n,
      sprite: a,
      transform: m,
      body: [...s, ...l.map((e) => e.d)],
      bodyFill: t,
      eyes: [],
      eyeFill: null,
      proof: h,
      stem: [],
    };
  }
  let g = t.cutout ? null : yW(t),
    _ = e.eyes == null ? [] : c;
  return {
    size: n,
    sprite: a,
    transform: m,
    body: s,
    bodyFill: gF[e.body] == null ? vW(t) : `none`,
    eyes: _,
    eyeFill: g,
    proof: h,
    stem: l,
  };
}
function vX(e, t) {
  let n = Math.max(8, Math.round((t * e.zoom) / aX)),
    r = Math.max(n, iX),
    i = CX(e, t),
    [a, o, s, c] = zX(e, t, n, r),
    l = t / 2,
    u = (e) => {
      let t = 0;
      for (let n = 0; n < e.length; n += 2) {
        let r = Math.round(e[n] * 100) / 100,
          i = Math.round(e[n + 1] * 100) / 100,
          u = Math.abs(a * r + s - l),
          d = Math.abs(o * i + c - l);
        (u > t && (t = u), d > t && (t = d));
      }
      return t;
    };
  if (e.body === `pumpkin`) {
    let e = uK(i, r),
      t = u(e.body);
    for (let n of fK(e.stem))
      for (let e of n.polygons) {
        let n = u(e);
        n > t && (t = n);
      }
    return t;
  }
  if (e.body === `turkey`) {
    let e = HY(i, r),
      t = u(e.body);
    for (let n of e.painted)
      for (let e of n.polygons) {
        let n = u(e);
        n > t && (t = n);
      }
    return t;
  }
  let d = e.body === `snowflake` ? QJ() : Uz(e.body),
    f =
      d.silhouette.kind === `solid` || d.silhouette.kind === `revolved`
        ? d.silhouette.yawPeriod
        : null;
  return pH({
    spec: d,
    view: {
      yaw: f == null ? i.yaw : i.yaw - f * Math.floor(i.yaw / f),
      pitch: i.pitch,
      roll: i.roll,
    },
    sprite: r,
    a,
    d: o,
    e: s,
    f: c,
    centre: l,
  });
}
function yX(e, t) {
  let n = Math.max(8, Math.round((t * e.zoom) / aX)),
    r = Math.max(n, iX),
    i = CX(e, t),
    { body: a, eyes: o, stem: s } = OX(e.body, i, r, e.eyes),
    [c, l, u, d] = zX(e, t, n, r),
    f = (e) => VX(e, c, l, u, d),
    p = s.map((e) => ({ fill: e.fill, loops: f(e.d) }));
  return {
    center: [(c * r) / 2 + u, (l * r) / 2 + d],
    radius: (e.zoom * t) / 2,
    body: [...a.flatMap(f), ...p.flatMap(({ loops: e }) => e)],
    eyes: e.eyes == null ? [] : o.flatMap(f),
    ...(p.length === 0 ? {} : { painted: p }),
    ...(e.body === `snowflake` ? { core: [kX(i, r).map(([e, t]) => [c * e + u, l * t + d])] } : {}),
  };
}
function bX(e, t, n) {
  let r = Math.max(8, Math.round((t * e.zoom) / aX)),
    i = Math.max(r, iX),
    a = CX(e, t),
    { body: o, stem: s } = OX(e.body, a, i, null),
    [c, l, u, d] = zX(e, t, r, i),
    f = ``;
  for (let e = 0; e < o.length; e++) f += BX(o[e], c, l, u, d, n);
  for (let e = 0; e < s.length; e++) f += BX(s[e].d, c, l, u, d, n);
  return f;
}
function xX(e, t, n = e.size) {
  let r = e.sprite,
    i = `${t}-body`,
    a = { maskUnits: `userSpaceOnUse`, x: 0, y: 0, width: r, height: r },
    o = (t) => e.eyes.map((e) => Z(`path`, { d: e, fill: t })),
    s = e.body.map((e) => Z(`path`, { d: e })),
    c = [Z(`g`, { id: i }, s)],
    l = {},
    u = [],
    d = e.bodyFill !== `none`;
  e.eyes.length > 0 && e.eyeFill == null && d
    ? (c.push(
        Z(`mask`, { id: `${t}-holes`, ...a }, [
          Z(`rect`, { width: r, height: r, fill: `#fff` }),
          ...o(`#000`),
        ]),
      ),
      (l = { mask: `url(#${t}-holes)` }))
    : e.eyes.length > 0 &&
      e.eyeFill != null &&
      (c.push(Z(`mask`, { id: `${t}-inside`, ...a }, [Z(`use`, { href: `#${i}`, fill: `#fff` })])),
      u.push(Z(`g`, { mask: `url(#${t}-inside)` }, o(e.eyeFill))));
  let f;
  if (e.proof != null)
    (c.push(Z(`clipPath`, { id: `${t}-solid` }, s)),
      (f = Z(`g`, { "clip-path": `url(#${t}-solid)`, ...l }, [
        Z(`use`, { href: `#${i}`, fill: e.proof.baseFill }),
        ...e.proof.faces.map((e) => Z(`path`, { d: e.d, fill: e.fill })),
      ])));
  else if (typeof e.bodyFill == `string`) f = Z(`use`, { href: `#${i}`, fill: e.bodyFill, ...l });
  else {
    let { cx: n, cy: r, r: a, stops: o } = e.bodyFill;
    (c.push(
      Z(
        `radialGradient`,
        { id: `${t}-glow`, gradientUnits: `userSpaceOnUse`, cx: n, cy: r, r: a },
        o.map((e) => Z(`stop`, { offset: e.offset, "stop-color": e.color })),
      ),
    ),
      (f = Z(`use`, { href: `#${i}`, fill: `url(#${t}-glow)`, ...l })));
  }
  let p = e.stem.map(({ d: e, fill: t }) => Z(`path`, { d: e, fill: t }));
  return Gq(e.size, t, n, [Z(`defs`, {}, c), Z(`g`, { transform: e.transform }, [f, ...u, ...p])]);
}
function SX(e, t = 0) {
  let n = tF(e);
  return TX(rF(n[8] >= 0 ? n : [-n[0], n[1], -n[2], -n[3], n[4], -n[5], -n[6], n[7], -n[8]]), t);
}
function CX(e, t) {
  let n = EX(t, e.zoom);
  return e.body === `snowflake`
    ? TX(wX(tF(e.quat)), n)
    : uX.has(e.body)
      ? TX(rF(tF(e.quat)), n)
      : SX(e.quat, n);
}
function wX(e) {
  let t = Math.max(-1, Math.min(1, e[7])),
    n = Math.asin(t);
  return Math.abs(t) > 0.999999
    ? [n, Math.atan2(Math.sign(t) * e[3], e[0]), 0]
    : [n, Math.atan2(-e[6], e[8]), Math.atan2(-e[1], e[4])];
}
function TX([e, t, n], r) {
  let i = (e) => (r > 0 ? Math.round(e / r) * r : e);
  return { yaw: DX(i(t * oX)), pitch: DX(i(e * oX)), roll: i(n * oX) };
}
function EX(e, t) {
  let n = (cX / Math.max((e * t) / 2, 1)) * oX;
  return 2 ** Math.floor(Math.log2(n));
}
function DX(e) {
  let t = ((e % 180) + 180) % 180;
  return Math.abs(t - 90) >= 0.5 ? e : e + (t <= 90 ? 89.5 - t : 90.5 - t);
}
function OX(e, t, n, r) {
  let i = r == null ? [] : PX(e, t, n, r);
  if (e === `pumpkin`) {
    let e = uK(t, n);
    return { ...MX(hX, e, () => ({ body: [dU([e.body])], stem: jX(fK(e.stem)) })), eyes: i };
  }
  if (e === `turkey`) {
    let e = HY(t, n);
    return { ...MX(gX, e, () => ({ body: [dU([e.body])], stem: jX(e.painted) })), eyes: i };
  }
  let a = FX(e, t, n);
  return e === `snowflake`
    ? { body: a, eyes: i, stem: [{ d: a.join(``) + i.join(``), fill: gF.snowflake ?? `` }] }
    : { body: a, eyes: i, stem: [] };
}
function kX(e, t) {
  let { project: n } = VV(QJ(), e, t);
  return eY().map((e) => {
    let { x: t, y: r } = n(e);
    return [t, r];
  });
}
function AX(e) {
  return e !== `pumpkin` && e !== `turkey` && e !== `snowflake`;
}
function jX(e) {
  return e.map(({ fill: e, polygons: t }) => ({ d: dU(t), fill: e }));
}
function MX(e, t, n) {
  let r = e.get(t);
  if (r != null) return r;
  let i = n();
  if ((e.set(t, i), e.size > mX)) {
    let t = e.keys().next().value;
    t !== void 0 && e.delete(t);
  }
  return i;
}
function NX(e, t) {
  let n = `${e.off[0]},${e.off[1]},${e.tilt},${e.wid},${e.lidY},${e.oval[0]},${e.oval[1]},${e.ovalMix}`;
  if (!t && e.path != null && e.path.length === 18) {
    n += e.pts.length < 2 ? `|0|p:` : `|1|p:`;
    for (let t = 0; t < 18; t++) (t > 0 && (n += `,`), (n += e.path[t]));
  } else {
    if (e.path != null) {
      n += `|p:`;
      for (let t = 0; t < e.path.length; t++) (t > 0 && (n += `,`), (n += e.path[t]));
    }
    n += `|q:`;
    for (let t = 0; t < e.pts.length; t++)
      (t > 0 && (n += `,`), (n += `${e.pts[t][0]}:${e.pts[t][1]}`));
  }
  if (e.fillRing != null) {
    n += `|f:`;
    for (let t = 0; t < e.fillRing.length; t++)
      (t > 0 && (n += `,`), (n += `${e.fillRing[t][0]}:${e.fillRing[t][1]}`));
  }
  return n;
}
function PX(e, t, n, r) {
  let i = e === `snowflake`,
    a = `${e} ${n} ${t.yaw} ${t.pitch} ${t.roll} ${NX(r[0], i)};${NX(r[1], i)}`,
    o = pX.get(a);
  if (o != null) return (pX.delete(a), pX.set(a, o), o);
  let s = (
    e === `pumpkin`
      ? dK(uK(t, n), t, n, YL(r))
      : e === `turkey`
        ? UY(t, n, r)
        : e === `snowflake`
          ? $J(t, n, r)
          : HV(Uz(e), t, n, KL(e, r))
  ).map((e) => dU([e]));
  if ((pX.set(a, s), pX.size > lX))
    for (let e of pX.keys()) {
      pX.delete(e);
      break;
    }
  return s;
}
function FX(e, t, n) {
  let r = e === `snowflake` ? QJ() : Uz(e),
    i =
      r.silhouette.kind === `solid` || r.silhouette.kind === `revolved`
        ? r.silhouette.yawPeriod
        : null,
    { pitch: a, roll: o } = t,
    s = i == null ? t.yaw : t.yaw - i * Math.floor(t.yaw / i),
    c = `${e} ${n} ${s} ${a} ${o}`,
    l = dX.get(c);
  if (l != null) return (dX.delete(c), dX.set(c, l), l);
  let u = LX(r, { yaw: s, pitch: a, roll: o }, n);
  (dX.set(c, u), (fX += IX(u)));
  for (let [e, t] of dX) {
    if (fX <= sX) break;
    (dX.delete(e), (fX -= IX(t)));
  }
  return u;
}
function IX(e) {
  return e.reduce((e, t) => e + t.length, 0);
}
function LX(e, t, n) {
  let r = BV(e, t, n),
    i = r == null ? null : pU(r);
  return i == null ? RX(zV(e, t, n)) : i === `` ? [] : [i];
}
function RX(e) {
  if (e.length === 1) return [dU(e)];
  let t = fU(e);
  return t === `` ? [] : [t];
}
function zX(e, t, n, r) {
  let i = t / 2,
    a = i + e.offset[0] * e.zoom * i,
    o = i - e.offset[1] * e.zoom * i,
    s = o - e.squashAnchor * e.zoom * i,
    [c, l] = e.squash,
    u = n / r;
  return [c * u, l * u, a - (c * n) / 2, s + l * (o - n / 2 - s)];
}
function BX(e, t, n, r, i, a) {
  let o = ``,
    s = e.length,
    c = 0;
  for (; c < s;) {
    let l = ``,
      u = 0,
      d = !1,
      f = 0;
    for (; c < s;) {
      let o = e.charCodeAt(c);
      if (o === 90) {
        c++;
        break;
      }
      if (o <= 32 || o === 77) {
        c++;
        continue;
      }
      let p = c;
      for (; c < s;) {
        let t = e.charCodeAt(c);
        if (t <= 32 || t === 90 || t === 77) break;
        c++;
      }
      let m = Number(e.slice(p, c));
      if (!d) ((f = m), (d = !0));
      else {
        let e = Math.round((t * f + r - a) * 100) / 100,
          o = Math.round((n * m + i - a) * 100) / 100;
        ((l += u === 0 ? `M${e} ${o}` : `L${e} ${o}`), u++, (d = !1));
      }
    }
    u >= 3 && (o += `${l}Z`);
  }
  return o;
}
function VX(e, t, n, r, i) {
  let a = [],
    o = e.length,
    s = 0;
  for (; s < o;) {
    let c = [],
      l = !1,
      u = 0;
    for (; s < o;) {
      let a = e.charCodeAt(s);
      if (a === 90) {
        s++;
        break;
      }
      if (a <= 32 || a === 77) {
        s++;
        continue;
      }
      let d = s;
      for (; s < o;) {
        let t = e.charCodeAt(s);
        if (t <= 32 || t === 90 || t === 77) break;
        s++;
      }
      let f = Number(e.slice(d, s));
      l ? (c.push([t * u + r, n * f + i]), (l = !1)) : ((u = f), (l = !0));
    }
    c.length >= 3 && a.push(c);
  }
  return a;
}
function HX(e, t) {
  let n = t / 2;
  return {
    cx: n,
    cy: n,
    r: n,
    stops: [
      { offset: 0, color: UX(e.inner) },
      { offset: 0.42 + e.midT * 0.16, color: UX(e.mid) },
      { offset: 0.93, color: UX(e.rim) },
      { offset: 1, color: UX(e.rim) },
    ],
  };
}
function UX(e) {
  return `rgb(${Math.round(e[0] * 255)}, ${Math.round(e[1] * 255)}, ${Math.round(e[2] * 255)})`;
}
function WX(e) {
  return Math.round(e * 1e6) / 1e6;
}
var GX = 0.92;
function KX(e) {
  return e / HI;
}
// The longest display frame the clock learns the pace of and sleeps between: a 60 Hz one, with room.
var qX = 18,
  JX = 3,
  YX = 3,
  XX = 0.25,
  ZX = 1.35,
  QX = 0.65,
  $X = 3,
  eZ = 60;
function tZ() {
  return typeof document < `u` && document.hidden;
}
function nZ() {
  let e = new Map(),
    t = 0,
    n = null,
    r = null,
    i = !1,
    a = null,
    o = 0,
    s = 0,
    c = null,
    l = !1,
    u = !1,
    d = () => {
      (t !== 0 && (cancelAnimationFrame(t), (t = 0)),
        n !== null && (clearTimeout(n), (n = null)),
        (c = null));
    },
    f = () => {
      ((r = null), (i = !1), (a = null), (o = 0), (s = 0), (c = null));
    },
    p = (r) => {
      e.size !== 0 &&
        (l
          ? (u = !0)
          : t === 0 &&
            (n !== null && (clearTimeout(n), (n = null), (c = null)),
            (i = r),
            (t = requestAnimationFrame(h))));
    },
    m = (t) => {
      let r = u;
      if (((u = !1), e.size === 0)) {
        (d(), f());
        return;
      }
      if (r || tZ() || a === null || o < YX) {
        ((c = null), p(!0));
        return;
      }
      if (s >= eZ) {
        ((s = 0), (c = null), p(!0));
        return;
      }
      let l = 1 / 0;
      for (let n of e.values()) {
        let e = n.dueAt - 1 - t;
        e < l && (l = e);
      }
      if (l <= a * ZX) {
        ((c = null), p(!0));
        return;
      }
      let m = Math.floor((l - 1) / a);
      if (m < 1) {
        ((c = null), p(!0));
        return;
      }
      let h = Math.max(0, performance.now() - t),
        g = (m + 1) * a,
        _ = Math.max($X, a * QX),
        v = g - h,
        y = m * a - h,
        b = Math.round(v - _);
      y <= 0 || b < Math.ceil(y)
        ? ((c = null), p(!0))
        : (d(),
          (s += 1),
          (c = t + g),
          (i = !1),
          (n = setTimeout(() => {
            ((n = null), p(!1));
          }, b)));
    },
    h = (n) => {
      if (((t = 0), e.size === 0)) {
        (d(), f());
        return;
      }
      if (i && r !== null) {
        let e = n - r;
        e >= JX && e <= qX
          ? ((a = a === null ? e : a + (e - a) * XX), (o += 1))
          : e > qX && ((o = 0), (a = null), (s = 0));
      } else !i && c !== null && a !== null && n - c > a * 0.5 && ((o = 0), (a = null), (s = 0));
      ((r = n), (c = null), (l = !0));
      let u,
        p = !1;
      try {
        let t = [...e.values()];
        for (let r of t) {
          if (e.get(r.client) !== r || n < r.dueAt - 1) continue;
          let t = (n - r.last) / 1e3;
          r.last = n;
          let i = n + r.client.frameMs;
          // Marks with one frame rate keep one beat: started apart, two of them would wake every
          // display frame between them.
          for (let t of e.values())
            t === r ||
              t.realignAfterTick ||
              (!r.realignAfterTick && t.client.frameMs !== r.client.frameMs) ||
              (t.dueAt > n + 1 && t.dueAt < i && (i = t.dueAt));
          r.realignAfterTick = !1;
          r.dueAt = i;
          try {
            r.client.tick(t) || (e.get(r.client) === r && e.delete(r.client));
          } catch (t) {
            (e.get(r.client) === r && e.delete(r.client), (p ||= ((u = t), !0)));
          }
        }
      } finally {
        ((l = !1), m(n));
      }
      if (p) throw u;
    };
  return {
    register(t, i) {
      let a = e.get(t);
      if (a === void 0) {
        let n = performance.now(),
          o = i?.isImmediate === !0,
          s = !o && e.size > 0 && r !== null && n >= r && n - r < t.frameMs ? r : n;
        ((a = {
          client: t,
          last: o ? n - t.frameMs : s,
          dueAt: o ? -1 / 0 : s + t.frameMs,
          realignAfterTick: o && e.size > 0,
        }),
          e.set(t, a));
      } else
        i?.isImmediate &&
          ((a.last = performance.now() - t.frameMs),
          (a.dueAt = -1 / 0),
          (a.realignAfterTick = e.size > 1));
      p(n === null);
      let o = a;
      return () => {
        e.get(t) === o && (e.delete(t), e.size === 0 && (d(), f()));
      };
    },
    wake() {
      if (e.size === 0) return;
      let t = n !== null;
      (t && n !== null && (clearTimeout(n), (n = null), (c = null)), p(!t));
    },
  };
}
var rZ = nZ(),
  iZ = [
    {
      name: `Blocked_A`,
      duration: 2.12,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 2.1 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0,
            v: [0, 0],
            ease: [
              0.7968976121829217, 0.023358873568246466, 0.25805236576790014, 0.9399472349279558,
            ],
          },
          {
            t: 0.38639855209383034,
            v: [0.020362603567309623, 0.0321716960933944],
            ease: [
              0.7968976121829217, 0.023358873568246466, 0.25805236576790014, 0.9399472349279558,
            ],
          },
          {
            t: 0.7460619029579755,
            v: [-0.13200621755876568, 0.04928491306786316],
            ease: [0.16206624605678288, 0.6573718201333453, 0.4776581771164943, 0.9890940068909632],
          },
          {
            t: 0.8660990266653926,
            v: [-0.0027221809712659807, 0.05083886406795958],
            ease: [
              0.34720720728860055, -0.008777460320222181, 0.2695010548130348, 1.02521711915982,
            ],
          },
          {
            t: 1.0493565888199954,
            v: [-0.12038936798795193, 0.04235181137057312],
            ease: [
              0.2773807176656155, 0.29281356631792965, 0.35341088328075676, 1.0737667821535892,
            ],
          },
          {
            t: 1.2986659810851888,
            v: [-0.0027221809712659807, 0.05083886406795958],
            ease: [
              0.34720720728860055, -0.008777460320222181, 0.2695010548130348, 1.02521711915982,
            ],
          },
          { t: 1.7569209127327317, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0,
            v: [0, 0, 0],
            ease: [0.8199958981940145, -0.1753438779653778, 0.35490544014951186, 0.958837837092147],
          },
          {
            t: 0.38639855209383034,
            v: [6.596421550520286, 26.266588805679774, 6.122577979110701],
            ease: [0.8199958981940145, -0.1753438779653778, 0.35490544014951186, 0.958837837092147],
          },
          {
            t: 0.7460619029579755,
            v: [4.03072349953808, -14.070821783965659, -8.088521350792867],
            ease: [0.16206624605678288, 0.6573718201333453, 0.4776581771164943, 0.9890940068909632],
          },
          {
            t: 0.8660990266653926,
            v: [10.306252195330941, 13.969026095064219, 7.524804229298955],
            ease: [
              0.34720720728860055, -0.008777460320222181, 0.2695010548130348, 1.02521711915982,
            ],
          },
          {
            t: 1.0493565888199954,
            v: [8.006914468651756, -9.270764174998455, -8.505309845875193],
            ease: [
              0.2773807176656155, 0.29281356631792965, 0.35341088328075676, 1.0737667821535892,
            ],
          },
          {
            t: 1.2986659810851888,
            v: [10.306252195330941, 13.969026095064219, 7.524804229298955],
            ease: [
              0.34720720728860055, -0.008777460320222181, 0.2695010548130348, 1.02521711915982,
            ],
          },
          { t: 1.7569209127327317, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        scale: [
          { t: 0, v: [0.6], ease: [0.42, 0, 0.06944264684998447, 0.9679740678629829] },
          {
            t: 0.38639855209383034,
            v: [0.6],
            ease: [0.42, 0, 0.06944264684998447, 0.9679740678629829],
          },
          {
            t: 1.1494959879909783,
            v: [0.5],
            ease: [0.7910272291113791, -0.026550296201944556, 0.19732842008291107, 1],
          },
          {
            t: 1.900275655021834,
            v: [0.6],
            ease: [0.42, 0, 0.06944264684998447, 0.9679740678629829],
          },
        ],
        expression: [
          { t: 0.46926065284592233, v: `confused`, ease: [0.42, 0, 0.58, 1] },
          { t: 1.606008694397346, v: `neutral`, ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Blocked_B`,
      duration: 3,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 3 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 1.2593574149757256,
            v: [0.004259404064870088, -0.22320548763819217],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        rotation: [
          {
            t: 1.2593574149757256,
            v: [22.38040777312499, -0.11374925549943268, -1.3254543924838493],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0,
            v: `sad`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
          },
        ],
      },
    },
    {
      name: `Blocked_C`,
      duration: 1.4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 1.3929879324776784 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          { t: 0, v: [-0.10159994888361161, 0.0005766171900318479], ease: [0.42, 0, 0.58, 1] },
          {
            t: 0.6816231863839288,
            v: [0.06829453998737205, 0.0005766171900318479],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 1.3929879324776784,
            v: [-0.10159994888361161, 0.0005766171900318479],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        rotation: [
          {
            t: 0,
            v: [22.100629997955743, -15.657630964434397, -4.681428255949899],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.6816231863839288,
            v: [21.919069173693785, 11.388653232575262, 0.7382242020910257],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 1.3929879324776784,
            v: [22.100629997955743, -15.657630964434397, -4.681428255949899],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0,
            v: `sleepy`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
          },
        ],
      },
    },
    {
      name: `Bodymoves_A`,
      duration: 5,
      body: `clover`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          { t: 0, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.3316869300911854, v: [-0.1, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.6673157294832825, v: [-0.1, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1, v: [0.1, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1.3356762917933132, v: [0.1, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1.654302811550152, v: [0, 0.1], ease: [0.42, 0, 0.58, 1] },
          { t: 2, v: [0, 0.1], ease: [0.42, 0, 0.58, 1] },
          { t: 2.329549772036474, v: [0, -0.1], ease: [0.42, 0, 0.58, 1] },
          { t: 2.667601683029453, v: [0, -0.1], ease: [0.42, 0, 0.58, 1] },
          { t: 2.9985974754558207, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          { t: 0, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.3316869300911854, v: [0, -20, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.6673157294832825, v: [0, -20, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1, v: [0, 20, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1.3356762917933132, v: [0, 20, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 1.654302811550152, v: [-20, 0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 2, v: [-20, 0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 2.329549772036474, v: [20, 0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 2.667601683029453, v: [20, 0, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 2.9985974754558207,
            v: [0, 0, 0],
            ease: [0.7340521114106021, 0, 0.024581648697214575, 1],
          },
          { t: 4.546161721267454, v: [0, 360, 0], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Done_A`,
      duration: 3.7,
      body: `sphere`,
      squashAnchor: -1,
      workArea: { start: 0.07228455190755256, end: 2.4415076840284984 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        expression: [
          {
            t: 0.5404427256792492,
            v: `happy`,
            ease: [
              0.9601942054655871, -0.052470439189189255, 0.20804339574898786, 0.9135346283783784,
            ],
          },
          {
            t: 1.1009640885188103,
            v: `neutral`,
            ease: [
              0.9601942054655871, -0.052470439189189255, 0.20804339574898786, 0.9135346283783784,
            ],
          },
        ],
        squash: [
          { t: 0.026170163234005256, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.1712334301051709, v: [1.095, 0.95], ease: [0.42, 0, 0.58, 1] },
          { t: 0.2519479897020158, v: [1, 1.1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.5890803023663453, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.7128174264881666, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.7669564766634516, v: [1.095, 0.95], ease: [0.42, 0, 0.58, 1] },
          {
            t: 0.9897759640666083,
            v: [1, 1.05],
            ease: [0.42, 0, 0.8951431517668547, 0.3407570422535186],
          },
          {
            t: 1.2017846598233752,
            v: [1, 1],
            ease: [0.31159929257512675, 0.38869681601739836, 0.58, 1],
          },
          { t: 1.2442602578454727, v: [1.02, 0.95], ease: [0.42, 0, 0, 0.9636255030181098] },
          { t: 1.3707862721816209, v: [1, 1.05], ease: [0.42, -0.06206202263065829, 0.58, 1] },
          { t: 1.5659785175305556, v: [1, 1.05], ease: [0.42, -0.06206202263065829, 0.58, 1] },
          { t: 1.7225242861726335, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          { t: 0.07894117002629274, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 0.5890803023663453,
            v: [-30.114678799869385, -0.3481515921755908, 14.22102163595976],
            ease: [
              0.7300325174456456, -0.12405425024558042, 0.3365835061031919, 0.8017889379937657,
            ],
          },
          {
            t: 1.1421861305872043,
            v: [-22.577941336944804, 6.412920843838687, -21.655639323327193],
            ease: [
              0.583298559499341, -0.33760664743211344, 0.32045494511798944, 1.0963542960860653,
            ],
          },
          {
            t: 1.9672542725679227,
            v: [-2.0781042925060573, 2.7701174100260233, -1.1097245079483975],
            ease: [0.42, 0, 0.58, 1],
          },
          { t: 2.265132022348826, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        position: [
          {
            t: 0.21523060911481157,
            v: [0, 0],
            ease: [
              0.26223486988161915, 0.6947245975855132, 0.19480556164846297, 0.9038661358145291,
            ],
          },
          {
            t: 0.4114390589896057,
            v: [4251034064187152e-20, 0.2658889947011273],
            ease: [0.6174717437059508, -0.1285535110701914, 0.9558063166458642, 1.4558335539794296],
          },
          {
            t: 0.7733546480351897,
            v: [0, 0.0027633019963448496],
            ease: [
              0.09538195235865887, 0.5878716966122386, 0.07993556895591414, 0.9424688534678969,
            ],
          },
          {
            t: 0.9897759640666083,
            v: [4251034064187152e-20, 0.2724621969461928],
            ease: [0.8363729761758775, -0.06230462217533443, 0.9982539187302559, 1.5],
          },
          {
            t: 1.2463303718735304,
            v: [0, 0.004098894994698572],
            ease: [0.0027852407545025976, 0.747585125427439, 0.2902850468489716, 1.075893533235889],
          },
          {
            t: 1.4277545322137832,
            v: [4251034064187152e-20, 0.20927514060819213],
            ease: [0.6418193857854623, 0.06919682671194852, 0.999114846102708, 1.0051682084254565],
          },
          {
            t: 1.6154571730378309,
            v: [0, -0.0012722231452485869],
            ease: [0.1439324608778934, 0.5569463954729904, 0.40675790714828725, 0.8986649812795062],
          },
          {
            t: 1.6919913573024103,
            v: [4251034064187152e-20, 0.12826705419287673],
            ease: [0.7357127354801332, -0.23608339420075217, 0.998983119560359, 1.0241908800770656],
          },
          {
            t: 1.838861098534871,
            v: [0, -0.00406003797139351],
            ease: [0.16778668894268609, 0.5982980173372091, 0.2604597520439014, 0.8844972998628613],
          },
          {
            t: 1.8667112801287638,
            v: [4251034064187152e-20, 0.07903432452816228],
            ease: [
              0.4685028760838894, -0.42953625372100485, 0.9202731953835559, 0.8525061773543536,
            ],
          },
          {
            t: 1.9472873681398353,
            v: [0, -0.006228275916527491],
            ease: [0.0027852407545025976, 1.5, 0.48865476645304945, 0.9551260679225434],
          },
        ],
      },
    },
    {
      name: `Done_B`,
      duration: 1.8,
      body: `sphere`,
      squashAnchor: -1,
      workArea: null,
      inspect: { bias: -1, follow: !1 },
      tracks: {
        expression: [{ t: 0.1, v: `happy`, ease: [0.4, 0.22, 0.28, 1.34] }],
        squash: [
          { t: 0, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.24, v: [1.12, 0.88], ease: [0.42, 0, 0.58, 1] },
          { t: 0.46, v: [0.93, 1.09], ease: [0.42, 0, 0.58, 1] },
          { t: 0.68, v: [1.04, 0.97], ease: [0.42, 0, 0.58, 1] },
          { t: 0.92, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Done_C`,
      duration: 2,
      body: `sphere`,
      squashAnchor: -1,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        expression: [
          {
            t: 0,
            v: `happy`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 1.1902334624750293,
            v: `neutral`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
          },
        ],
        position: [
          { t: 0, v: [0, 0], ease: [0.42, 0, 0.4073342890672376, 1.018190339792799] },
          {
            t: 0.3798103165938864,
            v: [-0.1054748164006256, 0.1247799599228919],
            ease: [
              0.6446428602987402, 0.013555142906648983, 0.26273657853993304, 1.0464437149441994,
            ],
          },
          {
            t: 0.9426716022659842,
            v: [0.10617803719053583, 0.1550632852223643],
            ease: [0.8992655949641883, 0.06226468791954258, 0.6897429932929974, 1.0606800225733635],
          },
          {
            t: 1.3822867688368345,
            v: [0.011140244111415301, -0.17250079856992764],
            ease: [0.5369766709678977, 0.09639530999237222, 0.4242841447981972, 0.8655803895199093],
          },
          {
            t: 1.5768176200981194,
            v: [0.009657934584899294, 0.02418870866616249],
            ease: [0.10285717371228631, 0.44298137016142797, 0.58, 1],
          },
          {
            t: 1.7545755610844578,
            v: [0.005569779366063913, -0.08650009457623184],
            ease: [0.11393164333435832, 0.20842906107559217, 0.58, 1],
          },
          { t: 1.9557554786340765, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0,
            v: [0, 0, 0],
            ease: [0.7521899922111783, 0, 0.29680419697434735, 1.2284132127170915],
          },
          {
            t: 0.3798103165938864,
            v: [-31.25365067481446, -5.533499139447874, 13.746823539571478],
            ease: [
              0.6650959278914218, 0.08187947429053509, 0.027403916739799694, 1.175374728587553,
            ],
          },
          {
            t: 0.9426716022659842,
            v: [-30.6162399609899, 14.144576441037861, -12.73974221895198],
            ease: [0.8992655949641883, 0.06226468791954258, 0.6897429932929974, 1.0606800225733635],
          },
          {
            t: 1.3972576410224693,
            v: [19.356472882732792, 0.12303000388944017, -1.6697872707546177],
            ease: [0.5369766709678977, 0.09639530999237222, 0.4242841447981972, 0.8655803895199093],
          },
          {
            t: 1.5873362914457065,
            v: [-4.965245810760847, -1.410803032494741, -0.08557034006007683],
            ease: [0.10285717371228631, 0.44298137016142797, 0.58, 1],
          },
          {
            t: 1.7574889536920633,
            v: [12.945220298267941, -0.9549298574076148, -1.3541756721371099],
            ease: [0.11393164333435832, 0.20842906107559217, 0.58, 1],
          },
          {
            t: 1.9557554786340765,
            v: [0, 0, 0],
            ease: [0.7521899922111783, 0, 0.29680419697434735, 1.2284132127170915],
          },
        ],
      },
    },
    {
      name: `Idle_A`,
      duration: 6,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.4874467656537753,
            v: [0, 0],
            ease: [0.39919726822734797, -0.1380913825536936, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.75,
            v: [-0.0745899946905787, -0.16596550351011732],
            ease: [
              0.7924378812353865, 0.08203268815009183, 0.20257664629337524, 0.5708768022766131,
            ],
          },
          {
            t: 2.9261481353591154,
            v: [-0.0745899946905787, -0.16596550351011732],
            ease: [
              0.9024115240536277, 0.09528443113772456, 0.31187154968454267, 0.9286115269461079,
            ],
          },
          {
            t: 4.0795674814720835,
            v: [0, 0],
            ease: [0.8772841365461845, 0.09396460316883949, 0, 0.9378491736838274],
          },
          { t: 5.754212106241882, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0.4874467656537753,
            v: [0, 0, 0],
            ease: [0.39919726822734797, -0.1380913825536936, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-16.083597442672094, -32.69316873461356, -11.038560548848148],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-13.471262391203387, -31.664036845872012, -11.622988481798327],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.75,
            v: [10.37381753258554, 13.583422586232203, 10.666197221172675],
            ease: [
              0.7924378812353865, 0.08203268815009183, 0.20257664629337524, 0.5708768022766131,
            ],
          },
          {
            t: 2.9261481353591154,
            v: [22.819835891847944, 5.292311893891789, 5.163005094237094],
            ease: [1, -0.5, 0.4051656151419559, 0.8872272583365959],
          },
          {
            t: 4.0795674814720835,
            v: [-24.875244874578584, 31.812786832669843, 15.07444269105954],
            ease: [0.8772841365461845, 0.09396460316883949, 0, 0.9378491736838274],
          },
          {
            t: 5.754212106241882,
            v: [0, 360, 0],
            ease: [
              0.9122920380277829, 0.038550560528246756, 0.4251612081579069, 0.8172019143128422,
            ],
          },
        ],
        expression: [
          { t: 1.1628970994475138, v: `blink`, ease: [0.42, 0, 0.58, 1] },
          { t: 4.00439785911593, v: `blink`, ease: [0.42, 0, 0.58, 1] },
          { t: 5.643314779005485, v: `neutral`, ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Idle_B`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [{ t: 1.6054821209465213, v: [0, 0], ease: [0.42, 0, 0.58, 1] }],
        rotation: [
          {
            t: 0.9010370289220491,
            v: [0, 0, 0],
            ease: [0.42, 0, 0.28927730966925536, 0.9624241226685105],
          },
          {
            t: 1.6163686240140267,
            v: [0.12032076750937498, -8.658512604326788, -2.5426418939710658],
            ease: [
              0.8747812559101849, -0.03625853912624016, 0.25467036702156304, 0.8980229024542974,
            ],
          },
          {
            t: 2.4902049517966525,
            v: [0.9659548057072269, 5.658900089349377, 1.7129240357574211],
            ease: [
              0.6027205111294465, -0.23084976154500042, 0.2902495275740431, 0.9815467952425966,
            ],
          },
          { t: 3.45704978089402, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        scale: [
          {
            t: 0,
            v: [0.6],
            ease: [
              0.6180446538332104, 0.0012432525890504465, 0.1839130507609582, 0.9358696746423821,
            ],
          },
          {
            t: 1.6054821209465213,
            v: [0.64],
            ease: [
              0.8658706538170823, -0.07995460153625837, 0.29979142380351903, 1.0195121615474219,
            ],
          },
          {
            t: 3.841942375109553,
            v: [0.6],
            ease: [
              0.6180446538332104, 0.0012432525890504465, 0.1839130507609582, 0.9405530305724485,
            ],
          },
        ],
        expression: [
          { t: 1.4811034202342213, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
          { t: 3.45704978089402, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
        ],
      },
    },
    {
      name: `Idle_D`,
      duration: 6,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.6511065418455951, 0, 0.3268385117846959, 1],
          },
          {
            t: 0.5867355510752692,
            v: [-34.32339609164593, 16.86196736106905, 15.137354734738835],
            ease: [0.5996715199956071, 0, 0.24671113951908907, 1],
          },
          {
            t: 1.0783308131720428,
            v: [-34.32339609164593, 16.86196736106905, 15.137354734738835],
            ease: [0.5996715199956071, 0, 0.10657397408207336, 1],
          },
          {
            t: 1.962638608870968,
            v: [-6.1682538522357975, 3.098853229789992, 14.349419848128031],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 2.671748991935484,
            v: [-6.1682538522357975, 3.098853229789992, 14.349419848128031],
            ease: [0.42, 0, 0.2029056425485961, 1],
          },
          {
            t: 3.914377520161291,
            v: [7.572938650100637, 40.386943374478015, 25.47389006919084],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 4.785706485215049,
            v: [7.572938650100637, 40.386943374478015, 25.47389006919084],
            ease: [0.6315554130669547, 0, 0.21641299946004333, 1],
          },
          {
            t: 5.632732694892469,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.6511065418455951, 0, 0.3268385117846959, 1],
          },
        ],
        expression: [
          { t: 0.5929099462365591, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
          { t: 2.0691383064517033, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
          { t: 2.3722908266129035, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
          { t: 4.247479838709677, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] },
        ],
      },
    },
    {
      name: `Logo_A`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 2.0002578769692425 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.940308570092613, 0, 0.8322175812019608, 0.42841310531523513],
          },
          {
            t: 0.9325431465191484,
            v: [-15.896271043294888, 290.3612956381275, 25.38480127460161],
            ease: [0.08370250411471428, 0.7821860109261747, 0.1762354651162792, 1],
          },
          {
            t: 1.9567938859714928,
            v: [-15.896271043294888, 393.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
      },
    },
    {
      name: `Logo_B`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 3.1220695798949736 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.77323790487339, 0, 0.19818347223390587, 0.9476806070764106],
          },
          {
            t: 0.7185100111661579,
            v: [-11.287778634690255, -33.00231519019303, -21.062449423926747],
            ease: [
              0.2717748154604947, -0.2636988609351958, 0.6005198984279181, 0.023491972600300434,
            ],
          },
          {
            t: 1.141527569392348,
            v: [-11.399396607755296, -31.39663474186699, -19.937494120163255],
            ease: [
              0.9137669521901326, 0.04016940837145343, 0.8322175812019608, 0.42841310531523513,
            ],
          },
          {
            t: 2.074070715911496,
            v: [-15.896271043294888, 290.3612956381275, 25.38480127460161],
            ease: [0.08370250411471428, 0.7821860109261747, 0.1762354651162792, 1],
          },
          {
            t: 3.0983214553638407,
            v: [-15.896271043294888, 393.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
      },
    },
    {
      name: `Marketing_A`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.6167064755838638,
            v: [0, 0],
            ease: [0.5771393784786643, 0, 0.41654104823747684, 1],
          },
          { t: 1.4190773177636233, v: [-0.16387514369529332, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 2.2684226822363764,
            v: [-0.16387514369529332, 0.05904395257747427],
            ease: [0.580719503710575, 0, 0, 1],
          },
          {
            t: 3.1610281808035716,
            v: [0, 0],
            ease: [0.5771393784786643, 0, 0.41654104823747684, 1],
          },
        ],
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.6167064755838638,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.8625910776088882, -0.041613616273912, 0.25952275632662025, 1.049784301761229],
          },
          {
            t: 1.4190773177636233,
            v: [-2.97589945531819, -26.234478989223906, -3.2544499064295738],
            ease: [
              0.7818125791576046, 0.15346315752484826, 0.32687664998404986, 1.1173618829561318,
            ],
          },
          {
            t: 2.2684226822363764,
            v: [-31.58476211869586, -3.710798107118315, 24.071416454447956],
            ease: [
              0.36229770668640776, -0.17418027527991467, 0.2875659277885649, 1.2452842602722636,
            ],
          },
          {
            t: 2.7962446921443735,
            v: [-27.874087487241205, 0.739249290532289, 5.007074162025872],
            ease: [0.42, 0.044881803684311196, 0.58, 1],
          },
          {
            t: 3.2725893489030398,
            v: [-19.255583925594408, -17.414119894980235, -7.023063437300964],
            ease: [0.49415439617951884, -0.031041466813226757, 0.2907565775851124, 1],
          },
          {
            t: 3.8435756138392856,
            v: [-19.353875077555468, 20.03044512007725, 19.013275491556097],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 3.9805733816964284,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0.05960518973214285,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 2.2434315286624202,
            v: `surprised`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Marketing_B`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.6167064755838638,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.8625910776088882, -0.041613616273912, 0.25952275632662025, 1.049784301761229],
          },
          {
            t: 1.4190773177636233,
            v: [-2.97589945531819, -26.234478989223906, -3.2544499064295738],
            ease: [
              0.7818125791576046, 0.15346315752484826, 0.32687664998404986, 1.1173618829561318,
            ],
          },
          {
            t: 2.2684226822363764,
            v: [20.16565207199379, -20.644446669166673, 22.47273384376682],
            ease: [
              0.36229770668640776, -0.17418027527991467, 0.2875659277885649, 1.2452842602722636,
            ],
          },
          {
            t: 3.2725893489030398,
            v: [-20.98869306129836, -21.248460672675545, -6.20573622722674],
            ease: [0.49415439617951884, -0.031041466813226757, 0.2907565775851124, 1],
          },
          {
            t: 4,
            v: [-23.757982259034762, 24.83627384870201, 18.82083960330674],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 1.4471868365180467,
            v: `calm`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Marketing_C`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.6167064755838638,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.8625910776088882, -0.041613616273912, 0.25952275632662025, 1.049784301761229],
          },
          {
            t: 1.4190773177636233,
            v: [-2.97589945531819, -26.234478989223906, -3.2544499064295738],
            ease: [
              0.7818125791576046, 0.15346315752484826, 0.32687664998404986, 1.1173618829561318,
            ],
          },
          {
            t: 2.2684226822363764,
            v: [20.16565207199379, -20.644446669166673, 22.47273384376682],
            ease: [
              0.36229770668640776, -0.17418027527991467, 0.2875659277885649, 1.2452842602722636,
            ],
          },
          {
            t: 3.2725893489030398,
            v: [-20.98869306129836, -21.248460672675545, -6.20573622722674],
            ease: [0.49415439617951884, -0.031041466813226757, 0.2907565775851124, 1],
          },
          {
            t: 4,
            v: [-23.757982259034762, 24.83627384870201, 18.82083960330674],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 1.4471868365180467,
            v: `calm`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Marketing_D`,
      duration: 4,
      body: `sphere`,
      squashAnchor: -1,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        expression: [
          {
            t: 0.05498053786270347,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 0.7522248761500355,
            v: `happy`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 3.188380537862626,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
        squash: [
          { t: 0.6800000000000002, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
          { t: 0.9199999999999999, v: [1.12, 0.88], ease: [0.42, 0, 0.58, 1] },
          { t: 1.1400000000000001, v: [0.93, 1.09], ease: [0.42, 0, 0.58, 1] },
          { t: 1.3600000000000003, v: [1.04, 0.97], ease: [0.42, 0, 0.58, 1] },
          { t: 1.6, v: [1, 1], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0,
            v: [-6.345525006325851, 19.726304895345887, 7.225894380877916],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.68,
            v: [-6.345525006325851, 19.726304895345887, 7.225894380877916],
            ease: [0.6287715517241379, 0, 0.1652870297805643, 1],
          },
          {
            t: 1.80886178343963,
            v: [7.946317173704124, -27.372379409841862, -13.611633161590936],
            ease: [0.5888217507250163, 0, 0, 1],
          },
          { t: 3.406449044585987, v: [0, 0, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 3.887429228591649,
            v: [-6.345525006325851, 19.726304895345887, 7.225894380877916],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
      },
    },
    {
      name: `Rotation_A`,
      duration: 6,
      body: `cloud`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [2.3120950657104795, -34.698071961330996, 6.287220573778937],
            ease: [0.001, 0.001, 0.999, 0.999],
          },
          {
            t: 3.0420576880625374,
            v: [-15.896271043294888, 393.29315635042974, 25.38480127460161],
            ease: [0.001, 0.001, 0.999, 0.999],
          },
          { t: 5.685518927730484, v: [-26.2, 719.4, 25.38480127460161], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Rotation_B`,
      duration: 10,
      body: `cloud`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-5.86170199829258, -66.48579621643268, 11.013855401509232],
            ease: [0.001, 0.001, 0.999, 0.999],
          },
          {
            t: 10,
            v: [-5.86170199829258, 293.5142037835673, 11.013855401509232],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
      },
    },
    {
      name: `Rotation_C`,
      duration: 4,
      body: `cloud`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [{ t: 0, v: [0, 0], ease: [0.42, 0, 0.58, 1] }],
        rotation: [
          { t: 0, v: [-35, -28.5, 8.9], ease: [0.001, 0.001, 0.999, 0.999] },
          {
            t: 3.954889112903226,
            v: [30.3, -25.03032384031022, 25.838583124958074],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [{ t: 2.02137936827957, v: `blink`, ease: [0.4, 0.22, 0.28, 1.34] }],
      },
    },
    {
      name: `Streaming_A`,
      duration: 2.6,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 2.593141413751879 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        rotation: [
          {
            t: 0,
            v: [-17.330877831673277, 2.263279637703984, 15.443629275983977],
            ease: [
              0.7300325174456456, -0.12405425024558042, 0.40585908939755444, 1.0050376870076922,
            ],
          },
          {
            t: 0.3458182816671912,
            v: [9.638628832336948, 2.025895269795649, -1.2527648183630171],
            ease: [0.4224707625763918, 0.0022972310598335997, 0.58, 0.9927354054381194],
          },
          {
            t: 0.5813687143348092,
            v: [-15.366003917619995, -2.619836674995623, -2.16549892253304],
            ease: [0.7322498965237162, -0.011667049678267111, 0, 0.9141484219009502],
          },
          {
            t: 0.8343818658890081,
            v: [4.338039365692767, 0.49348825557993187, -3.7087410402723067],
            ease: [
              0.1580317356155577, -0.07611268668891613, 0.32045494511798944, 1.0963542960860653,
            ],
          },
          {
            t: 1.2183655201918815,
            v: [-0.2793440526930908, 0, 0],
            ease: [0.7202644919359068, 0, 0.414580660247694, 0.9498001208025284],
          },
          {
            t: 1.6185917357603328,
            v: [-5.399115822872089, 14.530502605079048, 3.1285787766973128],
            ease: [0.603730806420981, -0.0304892240026259, 0.2700959962528573, 0.9305186654092706],
          },
          {
            t: 2.0602042690217752,
            v: [-2.088336039091766, -10.814208972017363, -20.009405175503947],
            ease: [0.48373539910046165, -0.09542268080702558, 0.26548699703136136, 1],
          },
          {
            t: 2.593141413751879,
            v: [-17.330877831673277, 2.263279637703984, 15.443629275983977],
            ease: [
              0.7300325174456456, -0.12405425024558042, 0.40585908939755444, 1.0050376870076922,
            ],
          },
        ],
        position: [
          { t: 0.008051106963364502, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.34800758255567965, v: [0, -0.09893530004977505], ease: [0.42, 0, 0.58, 1] },
          { t: 0.5873549334090005, v: [0, 0.04654750224419043], ease: [0.42, 0, 0.58, 1] },
          { t: 0.8343818658890081, v: [0, 0.004683687521738383], ease: [0.42, 0, 0.58, 1] },
          {
            t: 1.2183655201918815,
            v: [0, 0],
            ease: [0.42, 0, 0.27743996350027533, 0.9367983894536062],
          },
          {
            t: 1.6185917357603328,
            v: [0.12655004394233813, 0],
            ease: [0.603730806420981, -0.0304892240026259, 0.2700959962528573, 0.9282552090918559],
          },
          {
            t: 2.0602042690217752,
            v: [-0.1362091399555723, 0],
            ease: [0.48373539910046165, -0.09542268080702558, 0.26548699703136136, 1],
          },
          { t: 2.593141413751879, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Streaming_B`,
      duration: 2.6,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 2.593141413751879 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        expression: [
          {
            t: 0.8343818658890081,
            v: `surprised`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
            cut: !0,
          },
          {
            t: 2.1679160926807017,
            v: `neutral`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
            cut: !0,
          },
        ],
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [
              0.7300325174456456, -0.12405425024558042, 0.40585908939755444, 1.0050376870076922,
            ],
          },
          {
            t: 0.3458182816671912,
            v: [9.638628832336948, 2.025895269795649, -1.2527648183630171],
            ease: [0.4224707625763918, 0.0022972310598335997, 0.58, 0.9927354054381194],
          },
          {
            t: 0.8343818658890081,
            v: [-13.158704916519811, -16.90797681471658, -2.914418472822627],
            ease: [
              0.1580317356155577, -0.07611268668891613, 0.32045494511798944, 1.0963542960860653,
            ],
          },
          {
            t: 1.2183655201918815,
            v: [3.3337098816649693, 21.543227556484112, 4.461698658684633],
            ease: [0.7202644919359068, 0, 0.414580660247694, 0.9498001208025284],
          },
          {
            t: 1.6185917357603328,
            v: [-5.399115822872089, 14.530502605079048, 3.1285787766973128],
            ease: [0.603730806420981, -0.0304892240026259, 0.2700959962528573, 0.9305186654092706],
          },
          {
            t: 2.0602042690217752,
            v: [-2.088336039091766, -10.814208972017363, -20.009405175503947],
            ease: [0.48373539910046165, -0.09542268080702558, 0.26548699703136136, 1],
          },
          {
            t: 2.593141413751879,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [
              0.7300325174456456, -0.12405425024558042, 0.40585908939755444, 1.0050376870076922,
            ],
          },
        ],
        position: [
          { t: 0.008051106963364502, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
          { t: 0.34800758255567965, v: [0, -0.09893530004977505], ease: [0.42, 0, 0.58, 1] },
          { t: 0.8343818658890081, v: [0, 0.004683687521738383], ease: [0.42, 0, 0.58, 1] },
          {
            t: 1.36568364300849,
            v: [0.12655004394233813, 0],
            ease: [0.603730806420981, -0.0304892240026259, 0.2700959962528573, 0.9282552090918559],
          },
          {
            t: 2.0602042690217752,
            v: [-0.1362091399555723, 0],
            ease: [0.48373539910046165, -0.09542268080702558, 0.26548699703136136, 1],
          },
          { t: 2.593141413751879, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    {
      name: `Streaming_C`,
      duration: 2.4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        expression: [
          {
            t: 0.0930430477108114,
            v: `squinted`,
            ease: [
              0.9601942054655871, -0.052470439189189255, 0.20804339574898786, 0.9135346283783784,
            ],
          },
        ],
        rotation: [
          {
            t: 0.007536501544973762,
            v: [-30.114678799869385, -0.3481515921755908, 10.657733527966457],
            ease: [
              0.8069695446331039, 0.06068366162676136, 0.22176992691461772, 1.0529567094556063,
            ],
          },
          {
            t: 0.6967011702649526,
            v: [-25.983934007381276, 7.767555485689494, -17.97884031792412],
            ease: [
              0.6337438554404256, 0.03915919163464518, 0.24060607252134747, 0.9552013782917067,
            ],
          },
          {
            t: 1.3,
            v: [-27.316297934452344, -1.3907007432867593, 11.301625700367927],
            ease: [
              0.8069695446331039, 0.06068366162676136, 0.05967881944444445, 0.9976179673321233,
            ],
          },
          {
            t: 2.3830582002457,
            v: [-30.114678799869385, 359.6518484078244, 10.657733527966457],
            ease: [0.545887017284529, -0.16488185903681707, 0.58, 1],
          },
        ],
        position: [
          {
            t: 0.007536501544973762,
            v: [0, 0],
            ease: [
              0.8069695446331039, 0.06068366162676136, 0.22176992691461772, 1.0529567094556063,
            ],
          },
          {
            t: 0.6967011702649526,
            v: [0.16304040871678732, 0.1060830475460072],
            ease: [
              0.6337438554404256, 0.03915919163464518, 0.24060607252134747, 0.9552013782917067,
            ],
          },
          {
            t: 1.3,
            v: [-0.16109273893088566, 0.1112767252235085],
            ease: [
              0.8069695446331039, 0.06068366162676136, 0.05967881944444445, 0.9976179673321233,
            ],
          },
          {
            t: 2.3830582002457,
            v: [0, 0],
            ease: [
              0.7622975213794354, -0.39274360300976613, 0.22176992691461772, 1.0529567094556063,
            ],
          },
        ],
      },
    },
    {
      name: `Working_A`,
      duration: 8,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.4874467656537753,
            v: [0, 0],
            ease: [0.39919726822734797, -0.1380913825536936, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.5961328343722427,
            v: [0.06209379465135341, 0.0363636826260471],
            ease: [0.6823010997778416, 0.03975119923438924, 0.58, 0.7462988396745895],
          },
          {
            t: 3.066377943544433,
            v: [-0.016487420591570615, 0.0804209848791122],
            ease: [
              0.8034080182827295, -0.08276325518488785, 0.6510110561346553, 0.8128258749805829,
            ],
          },
          {
            t: 3.426085780646072,
            v: [-0.008916270094194876, -0.2135819760518346],
            ease: [0.1744021985074266, -0.5, 0.8865519014643501, -0.2214168917492133],
          },
          {
            t: 4.00439785911593,
            v: [-0.0052248049102180776, -0.12515593913381462],
            ease: [
              0.023812816055625345, 0.31341394515796384, 0.0448947139696587, 1.0658309377957906,
            ],
          },
          { t: 5.005029942257856, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 6.298778790534628,
            v: [0.03813914798218992, -0.019258402700427682],
            ease: [
              0.576933472628317, 0.007827540903749368, 0.12610215878412523, 0.9598864308897559,
            ],
          },
          {
            t: 6.952426906222622,
            v: [-0.25, -0.004137934943726919],
            ease: [
              0.8326089284460128, -0.06392110845094923, 0.3654460022570882, 1.0352901568389925,
            ],
          },
          {
            t: 7.900964066608238,
            v: [0, 0],
            ease: [0.39919726822734797, -0.1380913825536936, 0.15951040179591214, 1],
          },
        ],
        rotation: [
          {
            t: 0.4874467656537753,
            v: [0, 0, 0],
            ease: [0.39919726822734797, -0.1380913825536936, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-11.013174031248813, -20.059833580125414, -12.896783267756348],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-17.48975478197329, -18.703976724880516, -12.678205332257816],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.5961328343722427,
            v: [-14.554913391638532, 17.164836260093473, 9.376528927180779],
            ease: [0.6823010997778416, 0.03975119923438924, 0.58, 0.9240336563778733],
          },
          {
            t: 3.1796016343940767,
            v: [-24.586251970533304, 0.14133926125606477, -0.7477216271856462],
            ease: [
              0.8034080182827295, -0.08276325518488785, 0.9143306014396848, 0.4851034680582119,
            ],
          },
          {
            t: 3.4679142027965795,
            v: [-1.0943281912285556, -1.1346215368163393, -0.7116952620126241],
            ease: [
              0.12040927423864656, -0.18872517040581954, 0.9481776569383256, -0.20917925086224787,
            ],
          },
          {
            t: 4.001861402631413,
            v: [-147.11069531984157, -0.6757806869448113, -0.4238857605398247],
            ease: [0.03131913716814155, 0.8644907690193963, 0.0448947139696587, 1.0658309377957906],
          },
          {
            t: 5.005029942257856,
            v: [-360, 0, 0],
            ease: [0.7970933306500759, -0.5, 0.24118105710043447, 0.7361553789450831],
          },
          {
            t: 6.298778790534628,
            v: [-364.89323527138873, 18.626179650675688, -0.2598233988596897],
            ease: [
              0.576933472628317, 0.007827540903749368, 0.12610215878412523, 0.9742744867440337,
            ],
          },
          {
            t: 6.952426906222622,
            v: [-366.80423922162356, -23.365336474310464, -3.339162411443921],
            ease: [
              0.8326089284460128, -0.06392110845094923, 0.3654460022570882, 1.0352901568389925,
            ],
          },
          { t: 7.900964066608238, v: [-360, 0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        expression: [
          { t: 1.1672000000000002, v: `blink`, ease: [0.42, 0, 0.58, 1] },
          {
            t: 1.77965296961326,
            v: `surprised`,
            ease: [0.7394673582995951, 0.10409628378378377, 0.6676682692307693, 1.5],
          },
          { t: 5.643314779005485, v: `neutral`, ease: [0.42, 0, 0.58, 1] },
          {
            t: 6.298778790534628,
            v: `strange`,
            ease: [
              0.9601942054655871, -0.052470439189189255, 0.20804339574898786, 0.9135346283783784,
            ],
          },
          {
            t: 7.3115338882283,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Working_B`,
      duration: 4.8,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 4.8 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.17746730083234244,
            v: [0, 0],
            ease: [
              0.807066718478605, 0.026672824415491948, 0.05397305674842967, 1.0519668384455731,
            ],
          },
          {
            t: 1.4141067024830507,
            v: [-0.1, -14911040730998862e-21],
            ease: [0.7054694160272805, 0.15290809768637542, 0, 0.9011176996605331],
          },
          {
            t: 2.75,
            v: [0.1, -0.0019533463357608513],
            ease: [0.8240202817829232, -0.24792725943516045, 0.2993925437700369, 1],
          },
          {
            t: 4.7824019024970275,
            v: [0, 0],
            ease: [0.42, 0, 0.07071724310528026, 1.3032158407916754],
          },
        ],
        rotation: [
          {
            t: 0.17746730083234244,
            v: [0, 0, 0],
            ease: [
              0.807066718478605, 0.026672824415491948, 0.05397305674842967, 1.0519668384455731,
            ],
          },
          {
            t: 1.4141067024830507,
            v: [1.431495026310406, -16.140319998213133, -36.05175434586088],
            ease: [0.7054694160272805, 0.15290809768637542, 0, 0.9507801322055007],
          },
          {
            t: 2.75,
            v: [-3.793664340840882, 16.145026960161896, 23.111555762366347],
            ease: [0.8145184258410576, 0.05868417745499387, 0.7187386211123404, 0.8220737938312388],
          },
          {
            t: 3.300369915174868,
            v: [-0.658471135071176, 32.094524718170625, 23.00284198348812],
            ease: [
              0.9529378729987852, -0.03412152368009878, 0.7143170242443122, 0.5254015949332431,
            ],
          },
          {
            t: 3.896330300821882,
            v: [-0.03018222484427137, -273.02901001946327, 5.757592653481982],
            ease: [
              0.11270319506726437, 0.6690303636987784, 0.23166630377840014, 0.9738369897382892,
            ],
          },
          { t: 4.7824019024970275, v: [-0.02727988727869867, -360, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        scale: [
          {
            t: 0.17779177760649373,
            v: [0.6],
            ease: [
              0.807066718478605, 0.026672824415491948, 0.05397305674842967, 0.9010023979880923,
            ],
          },
          {
            t: 1.4141067024830507,
            v: [0.4215844279727266],
            ease: [0.758517646256336, -0.08984960385218788, 0.3074500979615823, 0.9070651813931356],
          },
          {
            t: 2.25,
            v: [0.5281520264776418],
            ease: [1, 0.12529134929810246, 0.3851632150743237, 0.8426351606267645],
          },
          {
            t: 2.9883359098579825,
            v: [0.6153393854797824],
            ease: [0.6185932743021068, -0.26875053521000764, 0.341686978852472, 1],
          },
          {
            t: 4.608223713420763,
            v: [0.6],
            ease: [
              0.807066718478605, 0.026672824415491948, 0.05397305674842967, 1.0519668384455731,
            ],
          },
        ],
        expression: [
          {
            t: 0.7466486120839366,
            v: `inspect`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 2.556108799048751,
            v: `surprised`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 3.7592152199762188,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Working_C`,
      duration: 5,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.17491812227074233,
            v: [-0.06835221071089878, -14911040730998862e-21],
            ease: [0.48050979200063776, 0.06136202638923106, 0.999, 1.5],
          },
          {
            t: 1.5108114197876916,
            v: [0.032133292775302545, -0.0019533463357608513],
            ease: [0.001, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 1.7971520856616507,
            v: [-0.06835221071089878, -14911040730998862e-21],
            ease: [0.48050979200063776, 0.06136202638923106, 0.999, 1.5],
          },
          {
            t: 3.1330453831785996,
            v: [0.032133292775302545, -0.0019533463357608513],
            ease: [0.001, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 3.4083292556973226,
            v: [-0.06835221071089878, -14911040730998862e-21],
            ease: [0.48050979200063776, 0.06136202638923106, 0.999, 1.5],
          },
          {
            t: 4.777367618612606,
            v: [0.032133292775302545, -0.0019533463357608513],
            ease: [0.001, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 5,
            v: [-0.06835221071089878, -14911040730998862e-21],
            ease: [0.48050979200063776, 0.06136202638923106, 0.999, 1.5],
          },
        ],
        rotation: [
          {
            t: 0.17491812227074233,
            v: [22.808320996747383, -5.474402376762305, -34.85465299871112],
            ease: [0.48050979200063776, 0.06136202638923106, 0.9994333239875214, 1.5],
          },
          {
            t: 1.5108114197876916,
            v: [25.82236401380847, 8.163455755358939, 36.34926880424543],
            ease: [0, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 1.7971520856616507,
            v: [22.808320996747383, -5.474402376762305, -34.85465299871112],
            ease: [0.48050979200063776, 0.06136202638923106, 0.9994333239875214, 1.5],
          },
          {
            t: 3.1330453831785996,
            v: [25.82236401380847, 8.163455755358939, 36.34926880424543],
            ease: [0, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 3.4083292556973226,
            v: [22.808320996747383, -5.474402376762305, -34.85465299871112],
            ease: [0.48050979200063776, 0.06136202638923106, 0.9994333239875214, 1.5],
          },
          {
            t: 4.777367618612606,
            v: [25.82236401380847, 8.163455755358939, 36.34926880424543],
            ease: [0, 0.24090214653366723, 0.58, 1],
          },
          {
            t: 5,
            v: [22.808320996747383, -5.474402376762305, -34.85465299871112],
            ease: [0.48050979200063776, 0.06136202638923106, 0.9994333239875214, 1.5],
          },
        ],
        expression: [
          {
            t: 0,
            v: `surprised`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Working_D`,
      duration: 5,
      body: `sphere`,
      squashAnchor: 0,
      workArea: { start: 0, end: 5 },
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 1.5264103096017296,
            v: [0, 0],
            ease: [0.8183794558884002, 0, 0.42063048773799955, 0.8916191063669083],
          },
          {
            t: 2.2538209606986896,
            v: [0.13302558581350077, 0.08599672420051416],
            ease: [0.7164816671975539, -0.07059803322016199, 0.15856161687281733, 1],
          },
          { t: 2.636972068926158, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0,
            v: [-2.97589945531819, -26.234478989223906, -3.2544499064295738],
            ease: [
              0.7818125791576046, 0.15346315752484826, 0.32687664998404986, 1.1173618829561318,
            ],
          },
          {
            t: 0.003820960698689868,
            v: [2.4615600363954893, -24.921015876700608, 2.790543200988768],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.5222436429350663,
            v: [20.16565207199379, -20.644446669166673, 22.47273384376682],
            ease: [
              0.36229770668640776, -0.17418027527991467, 0.2875659277885649, 1.2452842602722636,
            ],
          },
          {
            t: 1.5264103096017296,
            v: [-20.98869306129836, -21.248460672675545, -6.20573622722674],
            ease: [0.49415439617951884, -0.031041466813226757, 0.2907565775851124, 1],
          },
          {
            t: 2.2538209606986896,
            v: [-23.757982259034762, 24.83627384870201, 18.82083960330674],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 2.636972068926158,
            v: [8.316132781421524, -27.390741199393897, -9.531735566337252],
            ease: [
              0.12247552635300568, -0.002557518043474879, 0.7043012111749869, 0.5773041000961353,
            ],
          },
          {
            t: 3.494456667932666,
            v: [6.3335276735657375, -0.1762970079864843, 0.6565665872756274],
            ease: [0.42, 0.5038392468370619, 0.58, 1],
          },
          {
            t: 4.25382096069869,
            v: [8.1703683326745, 24.729657859977713, 10.395084291173474],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 4.971120960698738,
            v: [2.4615600363954893, -24.921015876700608, 2.790543200988768],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0.003820960698689868,
            v: `calm`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Working_E`,
      duration: 4,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.6167064755838638,
            v: [0, 0],
            ease: [0.5771393784786643, 0, 0.41654104823747684, 1],
          },
          { t: 1.4190773177636233, v: [-0.16387514369529332, 0], ease: [0.42, 0, 0.58, 1] },
          {
            t: 2.2684226822363764,
            v: [-0.16387514369529332, 0.05904395257747427],
            ease: [0.580719503710575, 0, 0, 1],
          },
          {
            t: 3.1610281808035716,
            v: [0, 0],
            ease: [0.5771393784786643, 0, 0.41654104823747684, 1],
          },
        ],
        rotation: [
          {
            t: 0,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 0.6167064755838638,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.8625910776088882, -0.041613616273912, 0.25952275632662025, 1.049784301761229],
          },
          {
            t: 1.4190773177636233,
            v: [-2.97589945531819, -26.234478989223906, -3.2544499064295738],
            ease: [
              0.7818125791576046, 0.15346315752484826, 0.32687664998404986, 1.1173618829561318,
            ],
          },
          {
            t: 2.2684226822363764,
            v: [-31.58476211869586, -3.710798107118315, 24.071416454447956],
            ease: [
              0.36229770668640776, -0.17418027527991467, 0.2875659277885649, 1.2452842602722636,
            ],
          },
          {
            t: 2.7962446921443735,
            v: [-27.874087487241205, 0.739249290532289, 5.007074162025872],
            ease: [0.42, 0.044881803684311196, 0.58, 1],
          },
          {
            t: 3.2725893489030398,
            v: [-19.255583925594408, -17.414119894980235, -7.023063437300964],
            ease: [0.49415439617951884, -0.031041466813226757, 0.2907565775851124, 1],
          },
          {
            t: 3.8435756138392856,
            v: [-10.064416055441825, 12.982763466855692, 19.192265328801522],
            ease: [0.42, 0, 0.58, 1],
          },
          {
            t: 3.9805733816964284,
            v: [-15.896271043294888, 33.29315635042974, 25.38480127460161],
            ease: [0.42, 0, 0.58, 1],
          },
        ],
        expression: [
          {
            t: 0.05960518973214285,
            v: `neutral`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
          {
            t: 2.2434315286624202,
            v: `surprised`,
            ease: [
              0.7416814271255061, 0.03220016891891886, 0.26459703947368424, 1.0216427364864864,
            ],
          },
        ],
      },
    },
    {
      name: `Working_F`,
      duration: 5,
      body: `sphere`,
      squashAnchor: 0,
      workArea: null,
      inspect: { bias: -1, follow: !0 },
      tracks: {
        position: [
          {
            t: 0.4874467656537753,
            v: [0, 0],
            ease: [0.6778358120868745, -0.22439715100065685, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-0.14647919001828796, 0.027266090496135924],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.5961328343722427,
            v: [0.06209379465135341, 0.0363636826260471],
            ease: [0.6823010997778416, 0.03975119923438924, 0.58, 0.7462988396745895],
          },
          {
            t: 3.066377943544433,
            v: [-0.016487420591570615, 0.0804209848791122],
            ease: [
              0.8034080182827295, -0.08276325518488785, 0.6510110561346553, 0.8128258749805829,
            ],
          },
          {
            t: 3.426085780646072,
            v: [-0.008916270094194876, -0.2135819760518346],
            ease: [0.1744021985074266, -0.5, 0.8865519014643501, -0.2214168917492133],
          },
          {
            t: 4.00439785911593,
            v: [-0.0052248049102180776, -0.12515593913381462],
            ease: [
              0.023812816055625345, 0.31341394515796384, 0.0448947139696587, 1.0658309377957906,
            ],
          },
          { t: 4.893926749555462, v: [0, 0], ease: [0.42, 0, 0.58, 1] },
        ],
        rotation: [
          {
            t: 0.4874467656537753,
            v: [0, 0, 0],
            ease: [0.6778358120868745, -0.22439715100065685, 0.15951040179591214, 1],
          },
          {
            t: 1.3832000000000173,
            v: [-11.013174031248813, -20.059833580125414, -12.896783267756348],
            ease: [
              0.5825263567433967, 0.31017058172003364, 0.04617913732408452, 1.3610608114532912,
            ],
          },
          {
            t: 1.77965296961326,
            v: [-17.48975478197329, -18.703976724880516, -12.678205332257816],
            ease: [
              0.22005965712189499, 0.31017058172003364, 0.04617913732408452, 0.9652306378531971,
            ],
          },
          {
            t: 2.5961328343722427,
            v: [-14.554913391638532, 17.164836260093473, 9.376528927180779],
            ease: [0.6823010997778416, 0.03975119923438924, 0.58, 0.9240336563778733],
          },
          {
            t: 3.1796016343940767,
            v: [-24.586251970533304, 0.14133926125606477, -0.7477216271856462],
            ease: [
              0.8034080182827295, -0.08276325518488785, 0.9143306014396848, 0.4851034680582119,
            ],
          },
          {
            t: 3.4679142027965795,
            v: [-1.0943281912285556, -1.1346215368163393, -0.7116952620126241],
            ease: [
              0.12040927423864656, -0.18872517040581954, 0.9481776569383256, -0.20917925086224787,
            ],
          },
          {
            t: 4.001861402631413,
            v: [-147.11069531984157, -0.6757806869448113, -0.4238857605398247],
            ease: [0.03131913716814155, 0.8644907690193963, 0.0448947139696587, 1.0658309377957906],
          },
          {
            t: 4.893926749555462,
            v: [-360, 0, 0],
            ease: [0.7970933306500759, -0.5, 0.24118105710043447, 0.7361553789450831],
          },
        ],
        expression: [
          {
            t: 1.8508295659644571,
            v: `surprised`,
            ease: [0.7394673582995951, 0.10409628378378377, 0.6676682692307693, 1.5],
          },
          {
            t: 4.893926749555462,
            v: `neutral`,
            ease: [
              0.8458217358299596, 0.40487753378378377, 0.13769926619433198, 0.9154349662162162,
            ],
            cut: !0,
          },
        ],
        lids: [
          { t: 1.1672000000000002, v: [0], ease: [0.42, 0, 0.58, 1] },
          { t: 1.2797000000000003, v: [1], ease: [0.42, 0, 0.58, 1] },
          { t: 1.4172000000000002, v: [0], ease: [0.42, 0, 0.58, 1] },
        ],
      },
    },
  ],
  aZ = 120,
  oZ = { clips: [`Working_A`, `Working_B`, `Working_C`, `Working_D`, `Working_E`, `Working_F`] },
  sZ = {
    idle: { clips: [`Idle_B`, `Idle_B`, `Idle_D`, `Idle_B`, `Idle_A`], compactClips: [`Idle_B`] },
    listening: { clips: [`Idle_D`], face: `calm` },
    thinking: { clips: [`Idle_B`], morph: `thinking` },
    streaming: { clips: [`Streaming_A`, `Streaming_B`, `Streaming_C`] },
    searching: { clips: [`Idle_B`], morph: `radar` },
    reading: oZ,
    working: oZ,
    coding: oZ,
    running: oZ,
    computing: oZ,
    controlling: oZ,
    waiting: { clips: [`Idle_B`], morph: `orbit` },
    blocked: { clips: [`Blocked_A`], next: `drowsy`, holdSeconds: aZ },
    finished: { clips: [`Done_B`, `Done_A`], face: `happy`, next: `idle` },
    failed: { clips: [`Blocked_B`], next: `idle` },
    sleeping: { clips: [`Idle_B`], face: `sleepy` },
    waking: { clips: [`Idle_B`], face: `surprised`, next: `idle`, holdSeconds: 1.6 },
    happy: { clips: [`Done_A`] },
    excited: { clips: [`Done_C`] },
    laughing: { clips: [`Done_B`] },
    proud: { clips: [`Marketing_B`] },
    curious: { clips: [`Working_B`], face: `inspecting` },
    playful: { clips: [`Bodymoves_A`] },
    shy: { clips: [`Idle_D`], face: `calm` },
    surprised: { clips: [`Idle_B`], face: `surprised` },
    suspicious: { clips: [`Idle_D`], face: `squinted` },
    angry: { clips: [`Blocked_A`], face: `squinted` },
    confused: { clips: [`Blocked_A`] },
    sad: { clips: [`Blocked_B`] },
    drowsy: { clips: [`Blocked_C`] },
    bored: { clips: [`Idle_B`], face: `sleepy` },
    scared: { clips: [`Idle_D`], face: `surprised` },
    celebrate: { clips: [`Rotation_A`], face: `happy` },
    approving: { clips: [`Rotation_C`], next: `idle` },
    orbit: { clips: [`Idle_B`], morph: `orbit` },
    radar: { clips: [`Idle_B`], morph: `radar` },
    progress: { clips: [`Idle_B`], morph: `progress` },
    spawning: { clips: [`Idle_B`], morph: `spawning` },
    loading: { clips: [`Idle_B`], morph: `progress` },
    dictating: { clips: [`Idle_B`], morph: `dictating` },
    sending: { clips: [`Idle_B`], morph: `sending` },
    receiving: { clips: [`Idle_B`], morph: `receiving` },
    uploading: { clips: [`Idle_B`], morph: `uploading` },
    writing: { clips: [`Idle_B`], morph: `writing` },
    alerting: { clips: [`Idle_B`], morph: `alerting` },
    bouncing: { clips: [`Idle_B`], morph: `bouncing` },
    "powering-down": { clips: [`Idle_B`], morph: `powering-down` },
    humming: { clips: [`Idle_B`], face: `calm` },
    notifying: { clips: [`Done_B`], face: `surprised` },
    dragging: { clips: [`Idle_B`], face: `surprised` },
    logo: { clips: [`Logo_A`, `Logo_B`] },
    showcase: { clips: [`Marketing_A`, `Marketing_B`, `Marketing_C`, `Marketing_D`] },
    turntable: { clips: [`Rotation_B`] },
  },
  cZ = new Map(iZ.map((e) => [e.name, e]));
function lZ(e) {
  let t = cZ.get(e);
  if (t == null) throw Error(`No motion recipe named ${e}`);
  return t;
}
var uZ = `surprised`;
function dZ(e, t, n) {
  let r = [...e];
  for (let e = r.length - 1; e > 0; --e) fZ(r, e, Math.floor(t() * (e + 1)));
  let i = r.findIndex((e) => e !== n);
  return (i > 0 && fZ(r, 0, i), r);
}
function fZ(e, t, n) {
  let r = e[t],
    i = e[n];
  r !== void 0 && i !== void 0 && ((e[t] = i), (e[n] = r));
}
function pZ(e, t, n = {}) {
  let r = II(n.seed ?? 1),
    i = new Map(),
    a = n.isCompact ?? !1,
    o = n.isResting ?? !1,
    s = !1,
    c = o,
    l = t,
    u = sZ[t],
    d = 0,
    f = 0,
    p = e.loopCount,
    m = null,
    h = () => (a && u.compactClips != null ? u.compactClips : u.clips),
    g = () => u.next != null && u.holdSeconds == null,
    _ = (e = m) => {
      let t = h(),
        n = i.get(t) ?? [];
      return (n.length === 0 && n.push(...dZ(t, r, e)), i.set(t, n), n.shift());
    },
    v = () => {
      let t = g() ? h()[f] : _();
      if (((p = e.loopCount), t === void 0 || t === m)) return;
      let i = c || g();
      (e.load(lZ(t), { phase: i ? 0 : (n.firstPhase ?? r()) }),
        (c = !0),
        (m = t),
        (p = e.loopCount));
    },
    y = () => {
      e.holdFace(u.face ?? (s ? uZ : null));
    },
    b = (t) => {
      ((l = t), (u = sZ[t]), (d = 0), (f = 0), e.setMorph(u.morph ?? null), y(), o || v());
    };
  return (
    o && e.rest(),
    b(t),
    {
      get state() {
        return l;
      },
      get clip() {
        return m;
      },
      get isSingleClipLoop() {
        if (o || u.next != null) return !1;
        let e = h();
        if (e.length === 0) return !0;
        let t = e[0];
        if (m !== t) return !1;
        for (let n = 1; n < e.length; n++) if (e[n] !== t) return !1;
        return !0;
      },
      get hasPendingTransition() {
        return !o && e.loopCount !== p;
      },
      get secondsUntilHandover() {
        return o || u.next == null || u.holdSeconds == null
          ? 1 / 0
          : Math.max(0, u.holdSeconds - d);
      },
      setState(e) {
        e !== l && b(e);
      },
      setCompact(e) {
        a = e;
      },
      setEmphasis(e) {
        e !== s && ((s = e), y());
      },
      setResting(t) {
        t !== o && ((o = t), o ? (e.rest(), (m = null)) : v());
      },
      advance(t) {
        if (o) return;
        d += t;
        let n = u.next;
        n != null && u.holdSeconds != null && d >= u.holdSeconds
          ? b(n)
          : e.loopCount !== p &&
            (n != null && u.holdSeconds == null && ((f += 1), f >= h().length) ? b(n) : v());
      },
      skipSteady(t, n = !1) {
        o || t <= 0 || ((d += t), n && (p = e.loopCount));
      },
      skipCompletedClips(t, n) {
        if (
          o ||
          u.next != null ||
          t <= n ||
          !e.isSteadyClipPlayback ||
          e.loopCount !== p ||
          m == null
        )
          return 0;
        let r = h();
        if (r.length <= 1) return 0;
        let a = (e, t) => {
            let r = e,
              i = 0;
            for (; r < t;) ((r += n), (i += 1));
            return { ticks: i, endTime: r };
          },
          s = a(0, LP).ticks,
          c = Math.floor(t / n + 1e-9),
          l = a(e.time, e.duration);
        if (l.ticks + 1 >= c) return 0;
        let f = l.ticks,
          g = l.endTime - e.duration;
        g >= e.duration && (g = 0);
        let v = !1,
          y = 1,
          b = m,
          x = _(b);
        if (x === void 0) return 0;
        for (; x !== void 0;) {
          let t = x === b,
            o = lZ(x).duration,
            l = a(t ? g : 0, o),
            u = (t ? 0 : s) + l.ticks;
          if (f + u + 1 >= c) {
            if (t) {
              if (!v) {
                let t = y - 1;
                if ((i.get(r)?.unshift(x), t <= 0)) return 0;
                let n = t * e.duration;
                return (e.skipHiddenClipTime(n, t), (d += n), (p = e.loopCount), n);
              }
              let t = f * n;
              return (e.skipToClip(lZ(x), t, y), (d += t), (m = x), (p = e.loopCount), t);
            }
            if (c - f > s + 1) {
              let t = (f + s) * n;
              return (e.skipToClip(lZ(x), t, y), (d += t), (m = x), (p = e.loopCount), t);
            }
            let a = f * n;
            return (
              e.skipToBridge(b === m ? null : lZ(b), lZ(x), a, y),
              (d += a),
              (m = x),
              (p = e.loopCount),
              a
            );
          }
          (t || (v = !0),
            (f += u),
            (g = l.endTime - o),
            g >= o && (g = 0),
            (y += 1),
            (b = x),
            (x = _(b)));
        }
        return 0;
      },
    }
  );
}
var mZ = 114.5,
  hZ = 0.62,
  gZ = 96,
  _Z = Math.PI * 2,
  vZ = {
    dots: 22,
    orbit: 19,
    radar: 19,
    progress: 19,
    gather: 19,
    wave: 16,
    send: 20,
    receive: 20,
    dock: 20,
    ball: 18,
    pencil: 17,
    bang: 13,
    standby: 13,
  },
  yZ = {
    dots: 1.5,
    orbit: 1.14,
    radar: 1.14,
    progress: 1.32,
    gather: 1.15,
    wave: 1.42,
    send: 1.12,
    receive: 1.12,
    dock: 1.3,
    ball: 1.22,
    pencil: 1.18,
    bang: 1.28,
    standby: 1.75,
  },
  bZ = 22,
  xZ = 62,
  SZ = 0.84,
  CZ = 0.22,
  wZ = 1.02,
  TZ = 9,
  EZ = 1400,
  DZ = 1500,
  OZ = 1700,
  kZ = 2500,
  AZ = 0.68,
  jZ = kZ * AZ,
  MZ = 2.4,
  NZ = 120,
  PZ = LI(`progress`) * 1e3,
  FZ = LI(`spawning`) * 1e3,
  IZ = [-2, -1, 1, 2],
  LZ = (e) => ((e % 1) + 1) % 1,
  RZ = (e, t) => {
    let n = e.length,
      r = (t / n) * Math.PI * 2,
      i = Math.cos(r),
      a = Math.sin(r);
    return Array.from({ length: n }, (r, o) => {
      let [s, c] = e[(((o - t) % n) + n) % n],
        l = s - K,
        u = c - K;
      return [K + l * i - u * a, K + l * a + u * i];
    });
  },
  zZ = Array.from({ length: gZ }, (e, t) => {
    let n = (t / gZ) * _Z;
    return [K + Math.cos(n) * K, K + Math.sin(n) * K];
  });
function BZ(e) {
  return e === zZ;
}
var VZ = gz(88, 18).ring,
  HZ = RZ(VZ, VZ.length / 2),
  UZ = (e) => (e === `pencil` ? HZ : zZ),
  WZ = (e, t) => {
    let n = e / 2,
      r = K - t / 2 + n,
      i = K + t / 2 - n;
    return `M${K - n} ${r}A${n} ${n} 0 0 1 ${K + n} ${r}L${K + n} ${i}A${n} ${n} 0 0 1 ${K - n} ${i}Z`;
  },
  GZ = (e, t, n) => {
    let r = e / 2,
      i = t / 2,
      a = K - n / 2,
      o = K + n / 2;
    return `M${K - r} ${a + r}A${r} ${r} 0 0 1 ${K + r} ${a + r}L${K + i} ${o - i}A${i} ${i} 0 0 1 ${K - i} ${o - i}Z`;
  },
  KZ = WZ(30, 88),
  qZ = GZ(30, 17, 96),
  JZ = (e, t, n, r, i) => ({ type: `disc`, key: e, cx: t, cy: n, r, opacity: i }),
  YZ = (e, t, n, r) => ({ type: `ring`, key: e, cx: K, cy: K, r: t, width: n, opacity: r }),
  XZ = (e, t, n, r) => ({ type: `shape`, key: e, d: t, transform: n, opacity: r }),
  ZZ = (e, t, n, r) => ({ type: `stroke`, key: e, d: t, width: n, opacity: r }),
  QZ = { lift: 0, pop: 1, tone: 1 },
  $Z = (e, t, n, r) => {
    let i = LZ((e.stateTime * 1e3) / EZ + 0.119),
      a = Math.abs(i - t / 3),
      o = Math.min(a, 1 - a),
      s = r ? 1 : Math.exp(-(o * o) / 0.045),
      c = +!r;
    return { lift: s * TZ * n * c, pop: 1 + c * (SZ + CZ * s - 1), tone: 1 - c * 0.5 * (1 - s) };
  },
  eQ = (e) =>
    0.42 + 0.29 * Math.sin(e * 0.0021) * Math.sin(e * 0.0034) + 0.29 * Math.sin(e * 0.0013 + 1.7),
  tQ = (e, t) => eQ(e) * (0.55 + 0.45 * Math.sin(e * 0.012 - Math.abs(t) * 1.05)),
  nQ = (e) => -Math.PI * 1.25 + II(e)() * Math.PI * 1.5,
  rQ = (e) => {
    let t = 0.62,
      n = 416 / (t * t),
      r = Math.sqrt(80 / n);
    if (e < r) return 0.5 * n * e * e;
    let i = LZ((e - r) / t);
    return 40 - 208 * i * (1 - i);
  },
  iQ = (e) => {
    let t = LZ(e / kZ);
    if (t < AZ) {
      let n = t / AZ,
        r = n * n * (3 - 2 * n),
        i = G(n / 0.08, 0, 1) * G((1 - n) / 0.08, 0, 1);
      return {
        x: -54 + 118 * r,
        y: 26,
        wig: Math.sin(n * 24) * 3.2 * i,
        rot: 17 + Math.sin(e * 6e-4) * 1,
      };
    }
    let n = AP((t - AZ) / 0.31999999999999995);
    return {
      x: 64 - 118 * n,
      y: 26 - 20 * Math.sin(n * Math.PI),
      wig: 0,
      rot: 17 - 2 * Math.sin(n * Math.PI) + Math.sin(e * 6e-4) * 1,
    };
  },
  aQ = (e) => {
    let t = iQ(e);
    return [K + t.x, K + t.y + t.wig + 19];
  },
  oQ = (() => {
    let e = [];
    for (let t = 0; t < jZ; t++) {
      let n = aQ(t),
        r = e[e.length - 1];
      (r === void 0 || Math.hypot(n[0] - r.point[0], n[1] - r.point[1]) > MZ) &&
        e.push({ at: t, point: n });
    }
    return e;
  })(),
  sQ = (e) => {
    let t = LZ(e / kZ) * kZ,
      n = Math.min(t, jZ),
      r = oQ.filter((e) => e.at <= n),
      i = n > (r.length > 0 ? r[r.length - 1].at : n) ? [aQ(n)] : [],
      a = [...r.map((e) => e.point), ...i].slice(-64);
    return t < jZ ? a : a.slice(Math.floor(((t - jZ) / 1e3) * NZ));
  },
  cQ = (e) => {
    let t = e.length,
      n = `M${e[0][0].toFixed(1)} ${e[0][1].toFixed(1)}`;
    if (t === 2) return n + `L${e[1][0].toFixed(1)} ${e[1][1].toFixed(1)}`;
    for (let r = 0; r < t - 1; r++) {
      let i = e[Math.max(r - 1, 0)],
        a = e[r],
        o = e[r + 1],
        s = e[Math.min(r + 2, t - 1)],
        c = a[0] + (o[0] - i[0]) / 6,
        l = a[1] + (o[1] - i[1]) / 6,
        u = o[0] - (s[0] - a[0]) / 6,
        d = o[1] - (s[1] - a[1]) / 6;
      n += `C${c.toFixed(1)} ${l.toFixed(1)} ${u.toFixed(1)} ${d.toFixed(1)} ${o[0].toFixed(1)} ${o[1].toFixed(1)}`;
    }
    return n;
  },
  lQ = (e, t, n) => {
    let r = [K - xZ, K + xZ],
      i = [];
    for (let a = 0; a < 2; a++) {
      let o = G((e - a * 0.12) / (1 - a * 0.12), 0, 1);
      if (o <= 0.004) continue;
      let s = jP(o),
        c = MP(o),
        l = $Z(t, a === 0 ? 0 : 2, e, n);
      i.push(JZ(`dots.${a}`, K + (r[a] - K) * c, K - l.lift, bZ * s * l.pop * wZ, s * l.tone));
    }
    return i;
  },
  uQ = (e, t) => {
    let n = jP(e),
      r = 52 * MP(e),
      i = t.stateTime * 1e3 * 0.0017;
    return Array.from({ length: 5 }, (e, t) => {
      let a = i + (t * Math.PI * 2) / 5,
        o = Math.cos(a),
        s = 0.5 + 0.5 * G(o, 0, 1);
      return JZ(
        `orbit.${t}`,
        K + r * Math.sin(a),
        K - r * 0.42 * Math.cos(a),
        Math.max(12 * s * n, 0.3),
        G((o + 0.4) / 0.6, 0.18, 1) * n,
      );
    });
  },
  dQ = (e, t, n) => {
    let r = jP(e);
    return Array.from({ length: 3 }, (e, i) => {
      let a = LZ((t.stateTime * 1e3) / 1300 + i / 3);
      return YZ(`radar.${i}`, n + (104 - n) * a, 3.4 * (1 - a * 0.55), r * (1 - a) * 0.9);
    });
  },
  fQ = (e, t) => {
    let n = jP(e),
      r = 62 * MP(e),
      i = G(G((t.shotTime * 1e3) / PZ, 0, 1) / 0.85, 0, 1),
      a = YZ(`progress.track`, r, 5, n * 0.16);
    return i <= 0
      ? [a]
      : [
          a,
          {
            type: `ring`,
            key: `progress.arc`,
            cx: K,
            cy: K,
            r,
            width: 5,
            opacity: n,
            arc: { fraction: i, startDeg: -90 },
          },
        ];
  },
  pQ = (e, t) => {
    let n = jP(e),
      r = [];
    for (let e = 0; e < 5; e++) {
      let i = G(((t.shotTime * 1e3) / FZ - e * 0.09) / 0.62, 0, 1);
      if (i >= 1) continue;
      let a = 1 - (1 - i) ** 3,
        o = e * 2.4 + i * 2.2,
        s = 96 * (1 - a);
      r.push(
        JZ(
          `gather.${e}`,
          K + s * Math.cos(o),
          K + s * Math.sin(o) * 0.8,
          9 * (0.5 + 0.5 * a) * n,
          n * G(i * 5, 0, 1) * (1 - a * 0.25),
        ),
      );
    }
    return r;
  },
  mQ = (e, t) => {
    let n = t.stateTime * 1e3,
      r = [];
    for (let t of IZ) {
      let i = G((e - Math.abs(t) * 0.1) / (1 - Math.abs(t) * 0.1), 0, 1);
      if (i <= 0.004) continue;
      let a = MP(i),
        o = tQ(n, t),
        s = (7 + 9 * G(o, 0.08, 1)) * jP(i),
        c = 6 * G(o, 0, 1) * i;
      r.push(JZ(`wave.${t}`, K + t * 44 * a, K - c, s, i));
    }
    return r;
  },
  hQ = (e, t) => {
    let n = jP(e),
      r = LZ((t.stateTime * 1e3) / DZ),
      i = G((r - 0.18) / 0.55, 0, 1),
      a = i * i * (0.4 + 0.6 * i),
      o = 0.74,
      s = -0.62,
      c = [];
    if (i > 0 && i < 1) {
      let e = 108 * a;
      c.push(JZ(`send.packet`, K + o * e, K + s * e, 10 * (1 - a * 0.55) * n, n * (1 - a * a)));
    }
    let l = G((r - 0.26) / 0.55, 0, 1),
      u = l * l * (0.4 + 0.6 * l);
    if (i > 0 && l > 0 && l < 1) {
      let e = 108 * u;
      c.push(JZ(`send.streak`, K + o * e, K + s * e, 5 * (1 - u * 0.6) * n, n * 0.3 * (1 - u)));
    }
    let d = G((r - 0.18) / 0.3, 0, 1);
    return (
      d > 0 &&
        d < 1 &&
        c.push(YZ(`send.launch`, 20 + 34 * jP(d), 2.8 * (1 - d), n * (1 - d) * 0.8)),
      c
    );
  },
  gQ = (e, t) => {
    let n = jP(e),
      r = t.stateTime * 1e3,
      i = nQ(Math.floor(r / OZ)),
      a = LZ(r / OZ),
      o = G(a / 0.6, 0, 1),
      s = 1 - (1 - o) ** 3,
      c = Math.cos(i),
      l = Math.sin(i),
      u = 108 * (1 - s),
      d = [];
    if (o < 1) {
      let e = 18 * Math.sin(o * Math.PI) * (1 - s * 0.7);
      d.push(
        JZ(
          `receive.packet`,
          K + c * u - l * e,
          K + l * u + c * e,
          3.5 + 6.5 * s,
          n * G(o * 3.5, 0, 1) * (0.3 + 0.7 * s),
        ),
      );
    }
    let f = G((a - 0.58) / 0.32, 0, 1);
    return (
      f > 0 &&
        f < 1 &&
        d.push(YZ(`receive.absorb`, 20 + 26 * jP(f), 2.8 * (1 - f), n * (1 - f) * 0.8)),
      d
    );
  },
  _Q = (e, t) => {
    let n = jP(e),
      r = t.stateTime * 1e3,
      i = [];
    for (let e = 0; e < 2; e++) {
      let a = G((t.stateTime - (0.2 + e * 1.3)) / 0.9, 0, 1);
      if (a <= 0) continue;
      let o = 1 - (1 - a) ** 3,
        s = r * 0.001 * 1.1 + e * Math.PI,
        c = K + 42 * Math.sin(s),
        l = K + 21 * Math.cos(s) + Math.sin(r * 0.003 + e) * 2,
        u = K - 120 + e * 30,
        d = K + 95;
      i.push(
        JZ(`dock.${e}`, u + (c - u) * o, d + (l - d) * o, (7 + 3 * o) * n, n * G(a * 4, 0, 1)),
      );
    }
    return i;
  },
  vQ = (e, t) => {
    let n = t.stateTime * 1e3,
      r = iQ(n),
      i = ((r.rot - 90) * Math.PI) / 180,
      a = Math.cos(i) * 68,
      o = Math.sin(i) * 68,
      s = K + (r.x + a) * e,
      c = K + (r.y + r.wig * 0.15 + o) * e,
      l = [
        XZ(
          `pencil.shaft`,
          KZ,
          `translate(${s.toFixed(1)} ${c.toFixed(1)}) rotate(${(r.rot * e).toFixed(1)}) scale(${jP(e).toFixed(3)}) translate(${-K} ${-K})`,
          G(e * 1.6 - 0.3, 0, 1),
        ),
      ],
      u = sQ(n);
    return (u.length >= 2 && l.push(ZZ(`pencil.ink`, cQ(u), 6, G(e * 1.2, 0, 1))), l);
  },
  yQ = (e, t) => {
    let n = t.stateTime,
      r = jP(G(e * 1.1, 0, 1)),
      i = Math.exp(-(n % 2.2) * 5.5),
      a = Math.sin(n * 42) * 2.2 * i;
    return [
      XZ(
        `bang.bar`,
        qZ,
        `translate(0 ${(-26 - (1 - r) * 70).toFixed(1)}) rotate(${a.toFixed(2)} ${K} ${(K - 74).toFixed(1)}) translate(${K} ${K}) scale(${G(e * 1.2, 0, 1).toFixed(3)}) translate(${-K} ${-K})`,
        G(e * 1.5 - 0.2, 0, 1),
      ),
    ];
  },
  bQ = (e, t) => {
    let n = 0.5 + 0.5 * Math.sin(t.stateTime * 1e3 * 0.0016);
    return [JZ(`standby.halo`, K, K, 26 + 7 * n, jP(e) * (0.06 + 0.1 * n))];
  },
  xQ = (e, t, n, r, i) => {
    switch (e) {
      case `dots`:
        return lQ(t, n, i);
      case `orbit`:
        return uQ(t, n);
      case `radar`:
        return dQ(t, n, r);
      case `progress`:
        return fQ(t, n);
      case `gather`:
        return pQ(t, n);
      case `wave`:
        return mQ(t, n);
      case `send`:
        return hQ(t, n);
      case `receive`:
        return gQ(t, n);
      case `dock`:
        return _Q(t, n);
      case `ball`:
        return [];
      case `pencil`:
        return vQ(t, n);
      case `bang`:
        return yQ(t, n);
      case `standby`:
        return bQ(t, n);
      default:
        throw Error(`Unhandled case: ${String(e)}`);
    }
  };
function SQ(e, t) {
  let { kind: n, isReducedMotion: r } = e,
    i = G(e.amount, 0, 1),
    a = G(e.swap, 0, 1),
    o = a < 0.999 ? e.outgoing : null,
    s = (e) => (e === n ? i * a : e === o ? i * (1 - a) : 0),
    c = (t) => (t === n ? e.clock : e.outgoingClock),
    l = G(i / hZ, 0, 1),
    u = n !== `pencil` && o !== `pencil` ? zZ : a >= 0.999 ? UZ(n) : sR(UZ(o), UZ(n), AP(a)),
    d = n ? vZ[n] * a + (o ? vZ[o] : vZ[n]) * (1 - a) : 19,
    f = s(`dots`),
    p = n === `dots` || o === `dots`,
    m = p ? $Z(c(`dots`), 1, i, r) : QZ,
    h = p ? 1 + (m.pop - 1) * (f / Math.max(i, 0.001)) : 1,
    g = s(`receive`);
  if (g > 0.004) {
    let e = G((LZ((c(`receive`).stateTime * 1e3) / OZ) - 0.58) / 0.34, 0, 1);
    h *= 1 + 0.11 * Math.sin(e * Math.PI) * g;
  }
  let _ = s(`send`);
  if (_ > 0.004) {
    let e = LZ((c(`send`).stateTime * 1e3) / DZ),
      t = e < 0.18 ? -0.06 * Math.sin((e / 0.18) * Math.PI) : 0,
      n = e >= 0.18 && e < 0.42 ? 0.05 * Math.sin(((e - 0.18) / 0.24) * Math.PI) : 0;
    h *= 1 + (t + n) * _;
  }
  let v = s(`bang`);
  v > 0.004 && (h *= 1 + 0.04 * Math.exp(-(c(`bang`).stateTime % 2.2) * 5.5) * v);
  let y = 0,
    b = 0,
    x = 0,
    S = s(`pencil`);
  if (S > 0.004) {
    let e = iQ(c(`pencil`).stateTime * 1e3);
    ((y += e.x * S), (b += (e.y + e.wig * 0.5) * S), (x += e.rot * S));
  }
  v > 0.004 && (b += 58 * v);
  let C = s(`ball`);
  C > 0.004 && (b += rQ(c(`ball`).stateTime) * C);
  let w = (d / K) * h,
    T = s(`standby`),
    E = T > 0 ? (0.28 + 0.2 * Math.sin(c(`standby`).stateTime * 1e3 * 0.0016)) * T : 0,
    D = {
      scale: 1 - i + w * i,
      dx: y * i,
      dy: -m.lift * f + b * i,
      rotation: x * i,
      opacity: (1 - (1 - m.tone) * f) * (1 - E),
      round: AP(l),
      ring: u,
    },
    O = 1 - NP(G((t - 44) / 90, 0, 1)),
    k = n == null ? 1 : yZ[n],
    A = o ? yZ[o] : k,
    j = 1 + (k * a + A * (1 - a) - 1) * i * O,
    M = [];
  for (let e of [o, n]) {
    if (e == null) continue;
    let t = s(e);
    t > 0.004 && M.push(...xQ(e, t, c(e), d, r));
  }
  return { core: D, isFaceVisible: i < 0.5, zoom: j, parts: M.filter((e) => e.opacity > 0) };
}
var CQ = 2,
  wQ = Math.PI * 2,
  TQ = JK(192),
  EQ = tq(96),
  DQ = 0.6,
  OQ = 1e-7,
  kQ = (() => {
    let e = new Float64Array(TQ.length * 2);
    for (let t = 0; t < TQ.length; t += 1) {
      let n = TQ[t];
      ((e[t * 2] = Math.cos(n)), (e[t * 2 + 1] = Math.sin(n)));
    }
    return e;
  })();
function AQ(e) {
  let t = e * 100;
  return Math.abs(t - Math.floor(t) - 0.5) < OQ;
}
function jQ(e, t, n) {
  let r = TQ.length,
    i = new Float64Array(r);
  for (let a = 0; a < r; a += 1) {
    let r = TQ[a],
      o = kQ[a * 2],
      s = kQ[a * 2 + 1],
      c = 1 / Math.hypot(o / n, s / n),
      l = Math.atan2(t + s * c - t, e + o * c - e),
      u = l < 0 ? l + wQ : l;
    if (Math.abs(u - r) > 1e-9) return null;
    i[a] = u < r ? u : r;
  }
  return i;
}
function MQ(e, t, n, r) {
  let i = e.length,
    a = new Float64Array(i),
    o = new Float64Array(i);
  if (i === 0) return { angles: a, reaches: o, count: 0 };
  let s = r / K,
    c = !0;
  for (let r = 0; r < i; r += 1) {
    let i = e[r],
      l = t + (i[0] - K) * s,
      u = n + (i[1] - K) * s,
      d = Math.atan2(u - n, l - t),
      f = d < 0 ? d + wQ : d;
    ((a[r] = f), (o[r] = Math.hypot(l - t, u - n)), r > 0 && f < a[r - 1] && (c = !1));
  }
  if (!c) {
    let e = new Int32Array(i);
    for (let t = 0; t < i; t += 1) e[t] = t;
    e.sort((e, t) => a[e] - a[t]);
    let t = new Float64Array(i),
      n = new Float64Array(i);
    for (let r = 0; r < i; r += 1) {
      let i = e[r];
      ((t[r] = a[i]), (n[r] = o[i]));
    }
    return { angles: t, reaches: n, count: i };
  }
  return { angles: a, reaches: o, count: i };
}
function NQ(e, t, n, r, i) {
  let a = t[0],
    o = t[1],
    s = r.length,
    c = MQ(e.core.ring, a, o, n),
    l = c.count;
  if (l === 0) {
    let e = Array(s);
    for (let t = 0; t < s; t += 1) e[t] = [a, o];
    return e;
  }
  let u = c.angles,
    d = c.reaches,
    f = Array(s),
    p = 0,
    m = -1 / 0;
  for (let e = 0; e < s; e += 1) {
    let t = r[e];
    if (t >= m) for (; p < l && u[p] < t;) p += 1;
    else {
      let e = 0,
        n = l;
      for (; e < n;) {
        let r = (e + n) >> 1;
        u[r] < t ? (e = r + 1) : (n = r);
      }
      p = e;
    }
    m = t;
    let n = p < l ? p : 0,
      s = u[n],
      c = d[n],
      h = n === 0 ? l - 1 : n - 1,
      g = u[h],
      _ = d[h],
      v = (s - g + wQ) % wQ,
      y = v === 0 ? c : _ + (c - _) * (((t - g + wQ) % wQ) / v),
      b = i && t === TQ[e] ? kQ[e * 2] : Math.cos(t),
      x = i && t === TQ[e] ? kQ[e * 2 + 1] : Math.sin(t);
    f[e] = [a + b * y, o + x * y];
  }
  return f;
}
function PQ(e, t, n, r, i, a) {
  let o = r.length;
  if (o === 0) return ``;
  let s = t[0],
    c = t[1],
    l = MQ(e.core.ring, s, c, n),
    u = l.count;
  if (u === 0) {
    if (!a && (AQ(s) || AQ(c))) return null;
    let e = Math.round(s * 100) / 100,
      t = Math.round(c * 100) / 100,
      n = `M${e} ${t}`;
    for (let r = 1; r < o; r += 1) n += `L${e} ${t}`;
    return `${n}Z`;
  }
  let d = l.angles,
    f = l.reaches,
    p = ``,
    m = 0,
    h = -1 / 0;
  for (let e = 0; e < o; e += 1) {
    let t = r[e];
    if (t >= h) for (; m < u && d[m] < t;) m += 1;
    else {
      let e = 0,
        n = u;
      for (; e < n;) {
        let r = (e + n) >> 1;
        d[r] < t ? (e = r + 1) : (n = r);
      }
      m = e;
    }
    h = t;
    let n = m < u ? m : 0,
      o = d[n],
      l = f[n],
      g = n === 0 ? u - 1 : n - 1,
      _ = d[g],
      v = f[g],
      y = (o - _ + wQ) % wQ,
      b = y === 0 ? l : v + (l - v) * (((t - _ + wQ) % wQ) / y),
      x = i && t === TQ[e] ? kQ[e * 2] : Math.cos(t),
      S = i && t === TQ[e] ? kQ[e * 2 + 1] : Math.sin(t),
      C = s + x * b,
      w = c + S * b;
    if (!a && (AQ(C) || AQ(w))) return null;
    p += `${e === 0 ? `M` : `L`}${Math.round(C * 100) / 100} ${Math.round(w * 100) / 100}`;
  }
  return `${p}Z`;
}
function FQ(e, t, n) {
  return t === `sphere` ? lJ({ ...e, body: t }, n) : yX({ ...e, body: t }, n);
}
function IQ(e, t) {
  return (
    Number.isFinite(t) &&
    Number.isFinite(e.zoom) &&
    Number.isFinite(e.offset[0]) &&
    Number.isFinite(e.offset[1]) &&
    Number.isFinite(e.squash[0]) &&
    Number.isFinite(e.squash[1]) &&
    Number.isFinite(e.squashAnchor)
  );
}
function LQ(e, t, n, r) {
  let i = e.morph == null ? null : SQ(e.morph, n),
    a = (HI * t) / 2 / K,
    o = i?.core.round ?? 0,
    s = e.bodies.length === 1 ? e.bodies[0] : void 0;
  if (
    i != null &&
    e.morph != null &&
    o >= 1 &&
    e.eyes == null &&
    s != null &&
    s.body === `sphere` &&
    Number.isFinite(s.weight) &&
    s.weight > 0 &&
    Math.abs(e.squash[0]) === 1 &&
    Math.abs(e.squash[1]) === 1 &&
    IQ(e, t)
  ) {
    let { center: n, radius: o } = cJ(e, t),
      s = BZ(i.core.ring);
    if (o > 0 && n[0] > o && n[1] > o) {
      let c = jQ(n[0], n[1], o);
      if (c != null) {
        if (r) {
          let r = PQ(i, n, o, c, !0, s);
          if (r != null)
            return {
              mark: {
                size: t,
                center: n,
                body: [],
                eyes: [],
                painted: [],
                paintedOpacity: 0,
                head: VQ(i, e.morph.amount, e.zoom, a),
                parts: i.parts,
                markScale: a,
                zoom: i.zoom,
              },
              directBodyPath: r,
            };
        } else if (s)
          return {
            mark: {
              size: t,
              center: n,
              body: NQ(i, n, o, c, !0),
              eyes: [],
              painted: [],
              paintedOpacity: 0,
              head: VQ(i, e.morph.amount, e.zoom, a),
              parts: i.parts,
              markScale: a,
              zoom: i.zoom,
            },
            directBodyPath: null,
          };
      }
    }
  }
  let c = e.bodies
      .map(({ body: n, weight: r }) => ({ shape: FQ(e, n, t), weight: r }))
      .sort((e, t) => t.weight - e.weight),
    l = c[0]?.shape.center ?? [t / 2, t / 2],
    u = c[0]?.shape.radius ?? 0,
    d = XK([TQ, ...c.map(({ shape: e }) => YK(KK(e), e.center))]),
    f = 0,
    p = !0;
  for (let e = 0; e < c.length; e += 1) {
    let t = c[e].weight;
    (Number.isFinite(t) || (p = !1), (f += t));
  }
  let m,
    h = null;
  if (
    (r &&
      i != null &&
      o >= 1 &&
      p &&
      c.length > 0 &&
      f !== 0 &&
      IQ(e, t) &&
      (h = PQ(i, l, u, d, !1, !1)),
    h != null)
  )
    m = [];
  else {
    let e = rq(
      c.map(({ shape: e, weight: t }) => ({ outline: ZK(KK(e), e.center, d), weight: t })),
    );
    m = i == null || o === 0 ? e : iq(e, BQ(i, l, u, d), o);
  }
  let g = c.find(({ shape: e }) => (e.painted?.length ?? 0) > 0),
    _ = g == null ? 0 : g.weight ** CQ;
  return {
    mark: {
      size: t,
      center: l,
      body: m,
      eyes: c.length === 1 ? (c[0]?.shape.eyes ?? []) : UQ(c),
      painted: g?.shape.painted ?? [],
      paintedOpacity: (1 - o) * _,
      head: i == null || e.morph == null ? null : VQ(i, e.morph.amount, e.zoom, a),
      parts: i?.parts ?? [],
      markScale: a,
      zoom: i?.zoom ?? 1,
    },
    directBodyPath: h,
  };
}
function RQ(e, t, n, r, i = n, a = n) {
  let { mark: o, directBodyPath: s } = LQ(e, n, i, !0);
  return zQ(o, s, t, r, a);
}
function zQ(e, t, n, r, i = e.size) {
  let { size: a, center: o } = e,
    s = vW(n),
    c = e.eyes.length === 0 ? `` : e.eyes.map(sq).join(``),
    l = [],
    u = t ?? sq(e.body),
    d = [Z(`path`, { d: u, fill: s })];
  if (
    (c !== `` && n.cutout
      ? (l.push(
          Z(
            `mask`,
            { id: `${r}-holes`, maskUnits: `userSpaceOnUse`, x: 0, y: 0, width: a, height: a },
            [Z(`rect`, { width: a, height: a, fill: `#fff` }), Z(`path`, { d: c, fill: `#000` })],
          ),
        ),
        (d[0] = Z(`path`, { d: u, fill: s, mask: `url(#${r}-holes)` })))
      : c !== `` &&
        (l.push(Z(`clipPath`, { id: `${r}-body` }, [Z(`path`, { d: u })])),
        d.push(Z(`path`, { d: c, fill: yW(n), "clip-path": `url(#${r}-body)` }))),
    e.paintedOpacity > 0)
  ) {
    let t = e.paintedOpacity < 1 ? { opacity: X(e.paintedOpacity, 3) } : {};
    for (let { fill: n, loops: r } of e.painted)
      d.push(Z(`path`, { d: r.map(sq).join(``), fill: n, ...t }));
  }
  let f = e.head,
    p =
      f == null
        ? d
        : [
            Z(
              `g`,
              {
                transform: `translate(${X(o[0] + f.translate[0])} ${X(o[1] + f.translate[1])}) rotate(${X(f.rotation)}) scale(${X(f.scale, 5)}) translate(${X(-o[0])} ${X(-o[1])})`,
                ...(f.opacity < 1 ? { opacity: X(f.opacity, 3) } : {}),
              },
              d,
            ),
          ],
    m =
      e.parts.length === 0
        ? []
        : [
            Z(
              `g`,
              {
                transform: `translate(${a / 2} ${a / 2}) scale(${X(e.markScale, 5)}) translate(${-K} ${-K})`,
              },
              e.parts.map((e) => HQ(e, s)),
            ),
          ],
    h = a / 2 + (mZ - K) * e.markScale,
    g =
      e.zoom === 1
        ? [...m, ...p]
        : [
            Z(
              `g`,
              {
                transform: `translate(${X(h)} ${X(h)}) scale(${X(e.zoom, 5)}) translate(${X(-h)} ${X(-h)})`,
              },
              [...m, ...p],
            ),
          ];
  return Gq(a, r, i, [...(l.length === 0 ? [] : [Z(`defs`, {}, l)]), ...g]);
}
function BQ(e, t, n, r) {
  return NQ(e, t, n, r, !1);
}
function VQ(e, t, n, r) {
  let { core: i } = e,
    a = 1 - t,
    o = t > 0 ? (i.scale - a) / t : 0;
  return {
    translate: [i.dx * r, i.dy * r],
    rotation: i.rotation,
    scale: a + (HI / n) * o * t,
    opacity: i.opacity,
  };
}
function HQ(e, t) {
  let n = e.opacity < 1 ? { opacity: X(e.opacity, 3) } : {};
  switch (e.type) {
    case `disc`:
      return Z(`circle`, { cx: X(e.cx), cy: X(e.cy), r: X(e.r), fill: t, ...n });
    case `ring`: {
      let r = 2 * Math.PI * e.r,
        i =
          e.arc == null
            ? {}
            : {
                "stroke-dasharray": `${X(r * e.arc.fraction)} ${X(r)}`,
                transform: `rotate(${X(e.arc.startDeg)} ${X(e.cx)} ${X(e.cy)})`,
              };
      return Z(`circle`, {
        cx: X(e.cx),
        cy: X(e.cy),
        r: X(e.r),
        fill: `none`,
        stroke: t,
        "stroke-width": X(e.width),
        ...i,
        ...n,
      });
    }
    case `shape`:
      return Z(`path`, { d: e.d, transform: e.transform, fill: t, ...n });
    case `stroke`:
      return Z(`path`, {
        d: e.d,
        fill: `none`,
        stroke: t,
        "stroke-width": X(e.width),
        "stroke-linecap": `round`,
        "stroke-linejoin": `round`,
        ...n,
      });
    default:
      throw Error(`Unhandled case`);
  }
}
function UQ(e) {
  let t = (e[0]?.shape.radius ?? 0) * DQ,
    n = [];
  return (
    e.forEach(({ shape: r }, i) => {
      for (let a of r.eyes) {
        let r = oq(a),
          o = WQ(n, i, r, t);
        if (o != null) {
          o.loops[i] = a;
          continue;
        }
        let s = e.map(() => null);
        ((s[i] = a), n.push({ anchor: r, loops: s }));
      }
    }),
    n.map((t) => {
      let n = t.loops.map((e) => (e == null ? null : $K(e))),
        r = nq([EQ, ...n.map((e) => e?.stations ?? [])]);
      return rq(
        e.map(({ weight: e }, i) => {
          let a = n[i];
          return { outline: a == null ? aq(t.anchor, r.length) : eq(a, r), weight: e };
        }),
      );
    })
  );
}
function WQ(e, t, n, r) {
  let i = null,
    a = r;
  for (let r of e) {
    if (r.loops[t] != null) continue;
    let e = Math.hypot(r.anchor[0] - n[0], r.anchor[1] - n[1]);
    e < a && ((i = r), (a = e));
  }
  return i;
}
function GQ(e, t, n, r, i = {}) {
  return Kq(KQ(e, t, n, r, i));
}
function KQ(e, t, n, r, i = {}) {
  let [a, ...o] = e.bodies;
  if (a == null || o.length > 0 || e.morph != null) {
    let s = a != null && o.length === 0 ? gF[a.body] : void 0;
    return RQ(e, s == null ? t : { ...t, inkPaint: s }, n, r, i.displaySize ?? n, i.extent);
  }
  return a.body === `sphere`
    ? dJ(oJ({ ...e, body: a.body }, t, n, i), t, r, i.extent)
    : xX(_X({ ...e, body: a.body }, t, n, i), r, i.extent);
}
var qQ = new WeakMap(),
  JQ = `http://www.w3.org/2000/svg`,
  YQ = `/`;
function XQ(e, t) {
  let n = qQ.get(e);
  if (n != null && e.firstChild === n.root && ZQ(t, n.names, 0) === n.names.length) {
    QQ(t, n.slots, n.values, 0);
    return;
  }
  let r = [],
    i = [];
  $Q(t, r, i);
  let a = e$(e.ownerDocument, t);
  e.replaceChildren(a);
  let o = [a, ...a.querySelectorAll(`*`)].flatMap((e) => [...e.attributes]);
  qQ.set(e, { root: a, names: r, slots: o, values: i });
}
function ZQ(e, t, n) {
  let r = n;
  if (t[r++] !== e.tag) return -1;
  let { attrs: i } = e;
  for (let e in i) if (Object.hasOwn(i, e) && t[r++] !== e) return -1;
  let { children: a } = e;
  for (let e = 0; e < a.length; e++) if (((r = ZQ(a[e], t, r)), r < 0)) return -1;
  return t[r] === YQ ? r + 1 : -1;
}
function QQ(e, t, n, r) {
  let i = r,
    { attrs: a } = e;
  for (let e in a)
    if (Object.hasOwn(a, e)) {
      let r = String(a[e]);
      (r !== n[i] && ((t[i].value = r), (n[i] = r)), i++);
    }
  let { children: o } = e;
  for (let e = 0; e < o.length; e++) i = QQ(o[e], t, n, i);
  return i;
}
function $Q(e, t, n) {
  t.push(e.tag);
  let { attrs: r } = e;
  for (let e in r) Object.hasOwn(r, e) && (t.push(e), n.push(String(r[e])));
  let { children: i } = e;
  for (let e = 0; e < i.length; e++) $Q(i[e], t, n);
  t.push(YQ);
}
function e$(e, t) {
  let n = e.createElementNS(JQ, t.tag),
    { attrs: r } = t;
  for (let e in r) Object.hasOwn(r, e) && n.setAttribute(e, String(r[e]));
  let { children: i } = t;
  for (let t = 0; t < i.length; t++) n.append(e$(e, i[t]));
  return n;
}
function t$(e) {
  switch (e) {
    case `blob`:
      return `sphere`;
    case `flower`:
      return `starFlower`;
    case `heart`:
      return `heartChubby`;
    case `star`:
      return `star6`;
    default:
      return e;
  }
}
var n$ = [0, 0, 0];
function r$(e, t) {
  return t == null
    ? { ink: n$, spot: n$, cutout: !0, inkPaint: e }
    : { ink: n$, spot: n$, cutout: !1, inkPaint: e, spotPaint: t };
}
var i$ = 48,
  a$ = 30,
  o$ = 60,
  s$ = 0.1;
function c$(e) {
  let t = 2166136261;
  for (let n = 0; n < e.length; n++) t = Math.imul(t ^ e.charCodeAt(n), 16777619);
  return t >>> 0;
}
function l$() {
  return typeof window > `u` || typeof window.matchMedia != `function`
    ? !1
    : window.matchMedia(`(prefers-reduced-motion: reduce)`).matches;
}
function u$(e) {
  return {
    id: e.id,
    body: e.body,
    appearance: e.appearance,
    state: e.state,
    clip: e.clip ?? null,
    morph: e.morph ?? null,
    size: e.size,
    fill: e.fill ?? 0.6,
    resolution: e.resolution,
    maxFrameRate: e.maxFrameRate ?? 60,
    isPlaying: e.isPlaying ?? !0,
    isVisible: e.isVisible,
    isEmphasized: e.isEmphasized ?? !1,
    isFollowingPointer: e.isFollowingPointer ?? !1,
    gazeStyle: e.gazeStyle ?? `smooth`,
    isStatic: e.isStatic ?? !1,
    isProof: e.isProof ?? !1,
  };
}
function d$(e) {
  let t = u$(e),
    n = e.frameClock ?? rZ,
    r = l$(),
    i = () => t.isStatic || r,
    a = () => t.isPlaying && !i(),
    o = xL({ body: t.body, gazeStyle: t.gazeStyle }),
    s =
      t.state === void 0
        ? null
        : pZ(o, t.state, {
            seed: c$(e.seed ?? e.id),
            isCompact: typeof t.size != `number` || t.size < i$,
            isResting: !a(),
          }),
    c = typeof t.size == `number` ? t.size : 0,
    l = null,
    u = null,
    d = null,
    f = null,
    p = null,
    leader = null,
    unfollow = null,
    painted = new Set(),
    m = () => {
      let e = l?.canvas,
        { appearance: n, fill: r, isProof: i, resolution: a } = t,
        s = a ?? Math.round(c * KX(r) * 100) / 100;
      e == null ||
        s <= 0 ||
        XQ(
          e,
          KQ((leader ?? o).frame(), n, s, t.id, {
            isProof: i,
            displaySize: c > 0 ? c : s,
            extent: `100%`,
          }),
        );
      for (let e of painted) e();
    },
    h = () => {
      if (i()) {
        (o.pause(), o.seek(0));
        for (let e = 0; e < o$; e++) o.advance(s$);
        m();
      } else (m(), u?.wake());
    },
    g = () => {
      (o.setBody(t.body, { isInstant: i() }), h());
    },
    _ = () => {
      (s == null && t.clip != null && o.load(t.clip, { isPlaying: a() }), h());
    },
    v = () => {
      (s ?? o.setMorph(t.morph, { isInstant: i() }), h());
    },
    y = () => {
      (t.state !== void 0 && s?.setState(t.state), h());
    },
    b = () => {
      (s?.setEmphasis(t.isEmphasized), h());
    },
    x = () => {
      (s == null ? (a() ? o.play() : o.pause()) : s.setResting(!a()), h());
    },
    S = () => {
      s != null && (a() ? o.play() : o.rest());
    },
    C = (e) => {
      let { size: n } = t;
      if (typeof n == `number`) return ((c = n), s?.setCompact(n < i$), h(), null);
      if (typeof ResizeObserver > `u`) return null;
      let r = new ResizeObserver((e) => {
        let t = e.at(-1)?.contentRect.width ?? 0;
        t !== c && ((c = t), s?.setCompact(t < i$), h());
      });
      return (r.observe(e), () => r.disconnect());
    },
    w = (e) => {
      if ((o.setGazeAlways(t.isFollowingPointer), !t.isFollowingPointer)) return null;
      let n = (t) => {
        (o.setGaze(OI(e.getBoundingClientRect(), { x: t.clientX, y: t.clientY })), u?.wake());
      };
      return (
        window.addEventListener(`pointermove`, n, { passive: !0 }),
        () => {
          (window.removeEventListener(`pointermove`, n), o.setGaze(null), u?.wake());
        }
      );
    },
    T = (e) => {
      if (i()) return null;
      let r = 1e3 / Math.max(1, t.maxFrameRate),
        c = null,
        l = t.isVisible ?? !0,
        d = () => !a() && o.isSettled,
        f = l || d() ? null : performance.now(),
        p = (e) => {
          if (!Number.isFinite(e) || e <= 0 || d()) return;
          let t = 1 / 60,
            n = a(),
            r = e;
          if (n && s != null) {
            let e = s.secondsUntilHandover;
            Number.isFinite(e) &&
              r > a$ &&
              r >= e &&
              (o.skipHiddenClipTime(e, 0), s.advance(e + 1e-9), (r -= e));
          }
          if (n && (s == null || s.isSingleClipLoop)) {
            let e = o.loopCount,
              n = o.skipSteady(r, t, { isSingleClipLoop: !0 });
            n > 0 && (s?.skipSteady(n, o.loopCount !== e), (r -= n));
          }
          for (r = Math.min(a$, r); r > 1e-9 && (n || !o.isSettled);) {
            let e = n && (s == null || s.isSingleClipLoop),
              i = n && s != null && s.hasPendingTransition;
            if (n && s != null && !e && !i) {
              let e = s.skipCompletedClips(r, t);
              if (e > 0) {
                r -= e;
                continue;
              }
            }
            let a = n && s != null ? s.secondsUntilHandover : 1 / 0,
              c = i ? 0 : a < r ? Math.floor((a - 1e-9) / t) * t : r,
              l = o.loopCount,
              u = c > 0 ? o.skipSteady(c, t, { isSingleClipLoop: e }) : 0;
            if (u > 0) {
              (n && s != null && s.skipSteady(u, o.loopCount !== l), (r -= u));
              continue;
            }
            let d = r > t ? t : r;
            (n && s?.advance(d), o.advance(d), (r -= d));
          }
        },
        h = () => {
          if (f === null) return;
          if (d()) {
            f = null;
            return;
          }
          let e = performance.now();
          (p((e - f) / 1e3), (f = l || d() ? null : e));
        },
        g = {
          frameMs: r,
          tick: (e) => {
            if (!document.hidden) {
              if (f !== null) {
                let e = (performance.now() - f) / 1e3;
                ((f = null), p(e));
              } else (a() && s?.advance(e), o.advance(e));
              m();
            }
            return !a() && o.isSettled ? ((c = null), !1) : !0;
          },
        },
        _ = () => {
          if (c === null) return;
          let e = c;
          ((c = null), e());
        },
        v = (e = !1) => {
          l
            ? c === null
              ? (c = n.register(g, e ? { isImmediate: !0 } : void 0))
              : n.wake()
            : d() || (f ??= performance.now());
        },
        y = (e) => {
          if (e !== l) {
            if (((l = e), l)) {
              if (d()) {
                f = null;
                return;
              }
              v(f !== null);
            } else (d() || (f ??= performance.now()), _());
          }
        },
        b =
          t.isVisible !== void 0 || typeof IntersectionObserver > `u`
            ? null
            : new IntersectionObserver((e) => {
                y(e.at(-1)?.isIntersecting ?? !0);
              });
      return (
        b?.observe(e),
        (u = { wake: v, setVisible: y, catchUpHidden: h }),
        v(),
        () => {
          (_(), b?.disconnect(), (u = null));
        }
      );
    },
    E = () => {
      (d?.(), (d = l == null ? null : C(l.host)));
    },
    D = () => {
      (f?.(), (f = null), l == null ? o.setGazeAlways(t.isFollowingPointer) : (f = w(l.host)));
    },
    O = () => {
      (p?.(), (p = l == null ? null : T(l.host)));
    },
    k = () => {
      (p?.(), f?.(), d?.(), (p = null), (f = null), (d = null), (l = null));
    },
    A = (e) => {
      let n = t,
        o = u$({ ...t, ...e }),
        s = (e) => !Object.is(n[e], o[e]),
        c = n.isStatic || r,
        l = n.isPlaying && !c,
        d = o.isStatic || r,
        f = o.isPlaying && !d;
      ((s(`body`) ||
        s(`clip`) ||
        s(`morph`) ||
        s(`state`) ||
        s(`isEmphasized`) ||
        l !== f ||
        s(`maxFrameRate`)) &&
        u?.catchUpHidden(),
        (t = o),
        s(`body`) && g(),
        s(`clip`) && _(),
        s(`morph`) && v(),
        s(`state`) && y(),
        s(`isEmphasized`) && b(),
        l !== a() && x(),
        c && !i() && S(),
        (s(`appearance`) || s(`fill`) || s(`resolution`) || s(`isProof`)) && h(),
        s(`size`) && E(),
        s(`isFollowingPointer`) && D(),
        c !== i() || s(`maxFrameRate`) || (n.isVisible === void 0) != (t.isVisible === void 0)
          ? O()
          : s(`isVisible`) && t.isVisible !== void 0 && u?.setVisible(t.isVisible));
    };
  return (
    o.setBody(t.body, { isInstant: i() }),
    s == null && t.clip != null && o.load(t.clip, { isPlaying: a() }),
    s ?? o.setMorph(t.morph, { isInstant: i() }),
    s?.setEmphasis(t.isEmphasized),
    s == null ? (a() ? o.play() : o.pause()) : s.setResting(!a()),
    o.setGazeAlways(t.isFollowingPointer),
    {
      attach: (e) => (
        k(),
        (l = e),
        h(),
        (d = C(e.host)),
        (f = w(e.host)),
        (p = T(e.host)),
        () => {
          l === e && k();
        }
      ),
      update: A,
      setState: (e) => A({ state: e }),
      setBody: (e) => A({ body: e }),
      setPlaying: (e) => A({ isPlaying: e }),
      setExpression: (e, t) => {
        (o.setExpression(e, t), h());
      },
      blink: () => {
        (o.blink(), h());
      },
      look: (e) => {
        (o.look(e), h());
      },
      restart: () => {
        (o.seek(0), o.play(), h());
      },
      poke: (e, t) => {
        r || (o.poke(e, t), h());
      },
      gaze: (e) => {
        r || (o.setGaze(e), h());
      },
      setVisible: (e) => {
        t.isVisible !== e && ((t = { ...t, isVisible: e }), u?.setVisible(e));
      },
      frame: () => o.frame(),
      onPaint: (e) => (painted.add(e), () => painted.delete(e)),
      follow: (e) => {
        e !== leader && (unfollow?.(), (leader = e), (unfollow = e?.onPaint(m) ?? null), m());
      },
    }
  );
}
export {
  d$ as createBotMark,
  t$ as shapeToBody,
  r$ as makeAppearance,
  OI as pointerToGaze,
  xL as createBotSim,
  KQ as renderFrame,
};
export { pZ as createStatePlayer };
