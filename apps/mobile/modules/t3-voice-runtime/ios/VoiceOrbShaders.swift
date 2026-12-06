import Foundation

// The orbs' Metal shaders, compiled at runtime (`makeLibrary(source:)`): one source per style,
// the shared head and foot around the style's `orbVisual`. Ported line for line from the web's
// GLSL (apps/web/src/island/voiceOrb, matter/island/siriWaveShaders.ts); the comments there
// explain the looks.
enum VoiceOrbShaders {
  static func source(for style: VoiceOrbStyle) -> String {
    let body =
      switch style {
      case .cloud: cloud
      case .glassMarble: glassMarble
      case .siriGlassDrop: siriGlassDrop
      case .liveOrb: liveOrb
      case .edgeGlow: edgeGlow
      case .siriWave: siriWave
      }
    return head + "\n" + body + "\n" + foot
  }

  static let head = #"""
#include <metal_stdlib>
using namespace metal;

// One draw per frame covers the whole view: the style's visual, the halo behind it, and the CSS
// filters the web orbs wear (as colour matrices), all in premultiplied alpha. Positions reach
// the style in points from the view's centre, y down.
struct OrbFrame {
  float4 view;       // xy: view size (pt), z: device px per pt, w: sphere diameter (pt)
  float4 entrance;   // x: scale, y: opacity
  float4 haloShape;  // xy: radii (pt), z: clip radius in radii (0: none), w: opacity
  float4 haloStops;  // xyz: gradient stops in radii
  float4 haloAlpha;  // xyz: alpha at each stop
  float4 haloColor;  // rgb
  float4 tone;       // x: colour matrices in toneRows, y: opacity
  float4 toneRows[18];
  float4 p[16];      // the style's own values
};

struct OrbVertexOut {
  float4 position [[position]];
};

vertex OrbVertexOut orb_vertex(uint vid [[vertex_id]]) {
  OrbVertexOut out;
  out.position = float4(vid == 1 ? 3.0 : -1.0, vid == 2 ? 3.0 : -1.0, 0.0, 1.0);
  return out;
}

// GLSL's mod: floored, unlike fmod.
inline float glmod(float x, float y) { return x - y * floor(x / y); }
"""#

  static let foot = #"""

static float4 orbHalo(float2 pt, constant OrbFrame& f) {
  float opacity = f.haloShape.w;
  if (opacity <= 0.0) return float4(0.0);
  float d = length(pt / max(f.haloShape.xy, float2(1e-3)));
  if (f.haloShape.z > 0.0 && d > f.haloShape.z) return float4(0.0);
  float3 s = f.haloStops.xyz;
  float3 a = f.haloAlpha.xyz;
  float alpha = d <= s.x ? a.x
    : d <= s.y ? mix(a.x, a.y, (d - s.x) / (s.y - s.x))
    : d <= s.z ? mix(a.y, a.z, (d - s.y) / (s.z - s.y))
    : a.z;
  alpha *= opacity;
  return float4(f.haloColor.rgb * alpha, alpha);
}

// CSS filter functions as colour matrices, each clamped as CSS clamps (premultiplied: to alpha).
static float4 orbTone(float4 c, constant OrbFrame& f) {
  int count = int(f.tone.x);
  for (int i = 0; i < count; i++) {
    float3 rgb = float3(dot(f.toneRows[i * 3].xyz, c.rgb),
                        dot(f.toneRows[i * 3 + 1].xyz, c.rgb),
                        dot(f.toneRows[i * 3 + 2].xyz, c.rgb));
    c.rgb = clamp(rgb, float3(0.0), float3(c.a));
  }
  return c * f.tone.y;
}

fragment float4 orb_fragment(OrbVertexOut in [[stage_in]], constant OrbFrame& f [[buffer(0)]]) {
  float2 pt = (in.position.xy / f.view.z - f.view.xy * 0.5) / max(f.entrance.x, 1e-3);
  float4 visual = orbVisual(pt, f);
  float4 c = visual + (1.0 - visual.a) * orbHalo(pt, f);
  return orbTone(c, f) * f.entrance.y;
}
"""#

  static let cloud = #"""
// Cloud (Lilt's @lilt/orb cloud theme, adapted from orb-ui, MIT, Alexander Chen).
// p[0]: time, activity, turn, twist; p[1]: think, sphere diameter (pt), buffer px across.

static float cloudHash(float2 p) {
  p = fract(p * float2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

static float cloudNoise(float2 p) {
  float2 i = floor(p);
  float2 f = fract(p);
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cloudHash(i), cloudHash(i + float2(1.0, 0.0)), u.x),
    mix(cloudHash(i + float2(0.0, 1.0)), cloudHash(i + float2(1.0, 1.0)), u.x),
    u.y);
}

static float cloudFbm(float2 p) {
  float value = 0.0;
  float amplitude = 0.52;
  float2x2 rotation = float2x2(0.80, 0.60, -0.60, 0.80);
  for (int octave = 0; octave < 5; octave++) {
    value += amplitude * cloudNoise(p);
    p = rotation * p * 1.92 + float2(9.7, 4.3);
    amplitude *= 0.5;
  }
  return value;
}

static float4 orbVisual(float2 pt, constant OrbFrame& f) {
  float t = f.p[0].x;
  float activity = f.p[0].y;
  float turn = f.p[0].z;
  float twist = f.p[0].w;
  float think = f.p[1].x;
  float size = max(f.p[1].y, 1e-3);

  float2 uv = float2(pt.x, -pt.y) / size + 0.5;
  float2 fragCoord = uv * f.p[1].z;
  float2 centered = uv - 0.5;
  float radius = length(centered);
  float edge = 1.0 - smoothstep(0.488, 0.5, radius);
  if (edge <= 0.0) return float4(0.0);

  // Matter: thinking turns the cloud about its centre, twisting the middle further.
  float angle = turn + twist * (1.0 - smoothstep(0.0, 0.5, radius));
  centered = float2x2(cos(angle), sin(angle), -sin(angle), cos(angle)) * centered;
  uv = centered + 0.5;
  float2 p = centered * 2.0;

  float2 warp = float2(
    cloudFbm(p * 1.02 + float2(t * 0.34, -t * 0.24)),
    cloudFbm(p * 1.08 + float2(-t * 0.27, t * 0.32) + float2(6.7, 2.9)));
  float2 curl = float2(
    sin(p.y * 2.4 + t * 0.68 + warp.y * 3.2),
    cos(p.x * 2.1 - t * 0.61 + warp.x * 3.0));
  float2 warped = p + (warp - 0.5) * (1.18 + activity * 0.38) + curl * (0.035 + activity * 0.07);
  float broad = cloudFbm(warped * 0.92 + float2(t * 0.14, -t * 0.18));
  float folded = cloudFbm(warped * 1.66 + float2(-t * 0.23, t * 0.19) + 5.2);
  float field = mix(broad, folded, 0.3 + activity * 0.14);

  float horizon = 0.46 + 0.08 * sin((uv.x + warp.x * 0.2) * 5.4 + t * 0.42) + 0.16 * (broad - 0.5);
  float upper = smoothstep(horizon - 0.12, horizon + 0.08, uv.y);
  float bandX = (uv.y - horizon) * (5.2 + activity * 0.8);
  float band = exp(-bandX * bandX);
  float cloud = smoothstep(0.24, 0.79, field);

  float3 deepPeriwinkle = float3(0.36, 0.39, 0.985);
  float3 upperPeriwinkle = float3(0.48, 0.56, 0.985);
  float3 lowerLavender = float3(0.72, 0.78, 0.975);
  float3 milk = float3(0.89, 0.92, 0.995);

  float3 color = mix(lowerLavender, upperPeriwinkle, upper);
  float upperDepth = upper * (0.14 + smoothstep(0.42, 0.78, folded) * 0.5);
  color = mix(color, deepPeriwinkle, upperDepth);
  float milkAmount = clamp(band * (0.42 + cloud * 0.62), 0.0, 0.88);
  color = mix(color, milk, milkAmount);
  float lowerMist = (1.0 - upper) * smoothstep(0.58, 0.9, broad) * 0.18;
  color = mix(color, milk, lowerMist);

  // Matter: thinking deepens the cloud toward its periwinkle.
  color = mix(color, deepPeriwinkle * 0.92 + color * 0.12, think * 0.38);
  color += (cloudNoise(fragCoord * 0.64) - 0.5) / 255.0;

  return float4(color * edge, edge);
}
"""#

  static let liveOrb = #"""
// Live Orb: Matter's own marbled violet, teal and rose sphere with two capsule eyes.
// p[0]: time, look yaw, look pitch, eye open; p[1]: think, sphere radius (pt), buffer px across.

constant float3 LIVE_VIOLET = float3(0.486, 0.416, 0.969);
constant float3 LIVE_TEAL = float3(0.490, 0.827, 0.780);
constant float3 LIVE_ROSE = float3(0.910, 0.706, 0.831);
constant float3 LIVE_INK = float3(0.043, 0.043, 0.063);
constant float3 LIVE_SNOW = float3(0.980, 0.980, 0.984);

static float liveHash(float2 p) {
  float3 q = fract(float3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

static float liveNoise(float2 p) {
  float2 cell = floor(p);
  float2 t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  return mix(
    mix(liveHash(cell), liveHash(cell + float2(1.0, 0.0)), t.x),
    mix(liveHash(cell + float2(0.0, 1.0)), liveHash(cell + float2(1.0, 1.0)), t.x),
    t.y);
}

static float liveLayered(float2 p) {
  float sum = 0.0;
  float weight = 0.55;
  for (int i = 0; i < 5; i++) {
    sum += weight * liveNoise(p);
    p = float2x2(1.7, -1.1, 1.1, 1.7) * p + float2(3.1, 7.9);
    weight *= 0.48;
  }
  return sum;
}

// Turn a direction by the gaze: yaw about y, then pitch about x.
static float3 liveGaze(float3 v, float2 look) {
  float cy = cos(look.x), sy = sin(look.x);
  float cp = cos(look.y), sp = sin(look.y);
  v = float3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
  return float3(v.x, v.y * cp + v.z * sp, -v.y * sp + v.z * cp);
}

// Coverage of one capsule eye sitting on the sphere at direction c.
static float liveEye(float3 n, float3 c, float3 across, float3 upward, float px, float open) {
  float2 d = float2(dot(n - c, across), dot(n - c, upward));
  float halfLength = 0.11 * open;
  d.y -= clamp(d.y, -halfLength, halfLength);
  float dist = length(d) - 0.044;
  return (1.0 - smoothstep(-px, px, dist)) * smoothstep(0.1, 0.3, dot(n, c));
}

static float4 orbVisual(float2 pt, constant OrbFrame& f) {
  float t = f.p[0].x;
  float2 look = f.p[0].yz;
  float open = f.p[0].w;
  float think = f.p[1].x;
  float2 p = float2(pt.x, -pt.y) / max(f.p[1].y, 1e-3);
  float px = 2.0 / f.p[1].z;
  float r = length(p);
  float cover = 1.0 - smoothstep(1.0 - 1.5 * px, 1.0, r);
  if (cover <= 0.0) return float4(0.0);
  float3 n = float3(p, sqrt(max(1.0 - r * r, 0.0)));

  // Marble: the wash wraps the sphere, so its veins crowd toward the rim.
  float2 s = p * (1.05 / (0.6 + 0.4 * n.z));
  float2 bend = float2(
    liveLayered(s * 1.1 + float2(t * 0.21, -t * 0.13)),
    liveLayered(s * 1.1 + float2(-t * 0.17, t * 0.19) + 5.3));
  float2 w = s + (bend - 0.5) * 1.9;
  float body = liveLayered(w * 1.5 + float2(0.0, t * 0.1));
  float wisp = liveLayered(w * 2.6 + float2(t * 0.07, 1.9));
  float vein = liveLayered(float2(w.x * 4.2, w.y * 2.6) - float2(t * 0.16, 0.0) + 2.7);
  float3 wash = mix(LIVE_VIOLET, LIVE_TEAL,
    smoothstep(0.46, 0.74, body) * (0.6 + 0.4 * smoothstep(0.35, 0.7, wisp)));
  float fleck = smoothstep(0.6, 0.8, vein) * smoothstep(0.35, 0.55, body);
  wash = mix(wash, LIVE_ROSE, fleck * 0.7);
  wash = mix(wash, LIVE_VIOLET * 0.9, (1.0 - smoothstep(0.16, 0.36, body)) * 0.3);

  float3 col = mix(wash, LIVE_VIOLET, 0.45 * think);
  col *= mix(0.84, 1.0, pow(n.z, 0.6));

  float3 across = liveGaze(float3(1.0, 0.0, 0.0), look);
  float3 upward = liveGaze(float3(0.0, 1.0, 0.0), look);
  float3 left = liveGaze(normalize(float3(-0.25, 0.04, 1.0)), look);
  float3 right = liveGaze(normalize(float3(0.25, 0.04, 1.0)), look);
  float eyes = max(liveEye(n, left, across, upward, px, open), liveEye(n, right, across, upward, px, open));
  col = mix(col, mix(LIVE_INK, LIVE_SNOW, think), eyes);

  return float4(col * cover, cover);
}
"""#

  static let edgeGlow = #"""
// Edge glow (Lilt's @lilt/visuals edge-glow): a multicolour glow round the inside of a rounded
// edge, as one shader drawing Lilt's three layers (wide glow, tighter counter-turning glow, rim).
// p[0]: box size (pt), corner radius, band; p[1]: blur wide, blur tight, turn a, turn b;
// p[2]: rim, wide, error, opacity; p[3]: light page, box centre (pt, from the view's centre);
// p[4...8]: the five colour stops.

constant float EDGE_TAU = 6.28318530718;

static float3 edgeStops(float u, constant OrbFrame& f) {
  float x = fract(u) * 5.0;
  float3 a = f.p[4].rgb, b = f.p[5].rgb;
  if (x >= 4.0) { a = f.p[8].rgb; b = f.p[4].rgb; }
  else if (x >= 3.0) { a = f.p[7].rgb; b = f.p[8].rgb; }
  else if (x >= 2.0) { a = f.p[6].rgb; b = f.p[7].rgb; }
  else if (x >= 1.0) { a = f.p[5].rgb; b = f.p[6].rgb; }
  return mix(a, b, fract(x));
}

static float3 edgeErrorStops(float u) {
  float x = fract(u) * 5.0;
  float3 red = float3(1.0, 0.271, 0.227);
  float3 coral = float3(1.0, 0.42, 0.369);
  float3 deep = float3(0.839, 0.184, 0.184);
  float3 salmon = float3(1.0, 0.541, 0.478);
  float3 a = red, b = coral;
  if (x >= 4.0) { a = red; b = red; }
  else if (x >= 3.0) { a = salmon; b = red; }
  else if (x >= 2.0) { a = deep; b = salmon; }
  else if (x >= 1.0) { a = coral; b = deep; }
  return mix(a, b, fract(x));
}

static float edgeRoundBox(float2 p, float2 halfSize, float radius) {
  float2 q = abs(p) - (halfSize - radius);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

// A band from the edge to depth band, blurred: the Gaussian's cumulative across the band's inner
// edge, whose corners are rounded by the blur as a CSS blur rounds them.
static float edgeBlurredBand(float2 pos, float2 halfSize, float radius, float band, float blur) {
  float2 inner = max(halfSize - band, float2(0.5));
  float corner = min(max(radius - band, 2.0 * blur), min(inner.x, inner.y));
  return 1.0 / (1.0 + exp(-1.702 * edgeRoundBox(pos, inner, corner) / max(blur, 0.01)));
}

// On a light page the pastel stops would fade into it: deeper, more saturated stops keep it.
static float3 edgeInk(float3 c, float light) {
  return mix(c, pow(c, float3(1.9)), light);
}

static float4 edgeOver(float4 top, float4 under) {
  return top + (1.0 - top.a) * under;
}

static float4 orbVisual(float2 pt, constant OrbFrame& f) {
  float2 size = f.p[0].xy;
  float uRadius = f.p[0].z;
  float uBand = f.p[0].w;
  float2 uBlur = f.p[1].xy;
  float2 uTurn = f.p[1].zw;
  float uRim = f.p[2].x;
  float uWide = f.p[2].y;
  float uErr = f.p[2].z;
  float uOpacity = f.p[2].w;
  float uLight = f.p[3].x;

  float2 pos = pt - f.p[3].yz;
  float2 halfSize = size * 0.5;
  float radius = min(uRadius, min(halfSize.x, halfSize.y));
  float outside = edgeRoundBox(pos, halfSize, radius);
  // The box clips the glow, as the web's overflow: hidden does.
  float px = 1.0 / f.view.z;
  float clipMask = 1.0 - smoothstep(-0.5 * px, 0.5 * px, outside);
  if (clipMask <= 0.0) return float4(0.0);
  float depth = -outside;
  if (depth > uBand * 1.3 + uBlur.x * 4.0) return float4(0.0);

  float angle = atan2(pos.x, -pos.y) / EDGE_TAU;
  float a = uTurn.x / EDGE_TAU;
  float b = uTurn.y / EDGE_TAU;
  float3 wide = edgeInk(mix(edgeStops(angle - a, f), edgeErrorStops(angle - a), uErr), uLight);
  float3 tight = edgeInk(mix(edgeStops(-(angle - b), f), edgeErrorStops(angle - a), uErr), uLight);
  float3 rim = mix(mix(edgeStops(angle - a, f), float3(1.0), 0.45 * (1.0 - uLight)), edgeErrorStops(angle - a), uErr);
  rim = edgeInk(rim, uLight);
  float wideCover = edgeBlurredBand(pos, halfSize, radius, uBand * 1.3, uBlur.x);
  float tightCover = edgeBlurredBand(pos, halfSize, radius, uBand * 0.6, uBlur.y);
  float rimCover = edgeBlurredBand(pos, halfSize, radius, 1.5, 0.4) * uRim;
  wideCover *= uWide;
  float4 col = float4(wide * wideCover, wideCover);
  col = edgeOver(float4(tight * tightCover, tightCover), col);
  col = edgeOver(float4(rim * rimCover, rimCover), col);
  return col * uOpacity * clipMask;
}
"""#
}
