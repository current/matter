import Foundation

extension VoiceOrbShaders {
  static let wave = #"""
// Matter's voice wave: VOICE_WAVE_FRAG in matter/island/voiceWave.ts, line for line; the comments
// there explain the looks. Positions reach it in points from the middle, y down.
// p[0]: width, height (pt), seconds, seconds in this state;
// p[1]: how much of idle, connecting, listening, thinking;
// p[2]: how much of speaking, error; loudness now, held;
// p[3]: on a dark ground; p[4], p[5]: loudness from now (the middle) to 0.6 s ago (the ends).

static float waveCover(float d, float scale) { return clamp(0.5 - d * scale, 0.0, 1.0); }
static float waveBell(float t) { return exp(-t * t); }

static float4 waveSpline(float4 t) {
  float4 outer = max(2.0 - abs(t), 0.0);
  float4 inner = max(1.0 - abs(t), 0.0);
  return (outer * outer * outer - 4.0 * inner * inner * inner) / 6.0;
}

static float waveTrail(float at, constant OrbFrame& f) {
  return dot(f.p[4], waveSpline(at - float4(0.0, 1.0, 2.0, 3.0)))
       + dot(f.p[5], waveSpline(at - float4(4.0, 5.0, 6.0, 7.0)));
}

static float waveSwell(float x, float reach, constant OrbFrame& f) {
  float4 states = f.p[1];
  float4 voice = f.p[2];
  float d = abs(x) / reach;
  float v = waveBell(d / 0.32) * (0.65 * voice.z + 0.35 * voice.w)
          + waveBell(d / 0.50) * 0.5 * waveTrail(min(d, 1.0) * 7.0, f) * smoothstep(0.0, 0.5, d);
  v = (1.0 - exp(-0.9 * v)) / 0.5934;
  float open = (0.15 + 0.015 * sin(f.p[0].z * 1.7)) * states.z + 0.2 * voice.x;
  float h = (v * (1.0 - open) + open * waveBell(d / 0.34)) * (states.z + voice.x);
  return h + 0.46 * waveBell((x - sin(f.p[0].w * 2.1) * reach * 0.56) / (reach * 0.2)) * states.w;
}

static float4 orbVisual(float2 pt, constant OrbFrame& f) {
  float2 size = f.p[0].xy;
  float scale = f.view.z;
  float4 states = f.p[1];
  float4 voice = f.p[2];
  float2 p = float2(pt.x, -pt.y);
  float reach = 0.5 * size.x - 1.0;
  float height = min(0.5 * size.y - 1.5, 0.33 * size.x);
  float big = smoothstep(24.0, 120.0, size.y);
  float stroke = mix(0.6, 1.2, big);
  float d = abs(p.x) / reach;

  float y = abs(p.y + sign(p.x) * mix(1.5, 5.0, big) * voice.y);
  float h = height * waveSwell(p.x, reach, f);
  float slope = y > h + 8.0 ? 0.0 : (height * waveSwell(p.x + 0.5, reach, f) - h) * 2.0;
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float k = 1.0 - 0.36 * float(i);
    float away = (y - h * k) / sqrt(1.0 + slope * slope * k * k);
    a = max(a, waveCover(abs(away) - stroke, scale) * (1.0 - 0.24 * float(i) * (1.0 - voice.x)));
    if (i == 1) a = max(a, waveCover(away, scale) * voice.x);
  }
  a *= mix(1.0, smoothstep(0.08, 0.08 + 1.0 / reach, d), voice.y);

  if (states.y > 0.0) {
    float pitch = max(5.0, 0.055 * size.x);
    float at = floor(p.x / pitch + 0.5) * pitch;
    float lit = 0.28 + 0.72 * pow(0.5 + 0.5 * cos(abs(at) / reach * 4.2 - f.p[0].w * 4.6), 3.0);
    a = mix(a, waveCover(length(float2(p.x - at, p.y)) - 1.8 * stroke, scale) * lit, states.y);
  }

  a *= (1.0 - smoothstep(0.74, 1.0, d)) * (1.0 - 0.5 * states.x);
  float3 ink = mix(float3(0.102, 0.102, 0.11), float3(0.961, 0.961, 0.969), f.p[3].x);
  float3 red = mix(float3(0.769, 0.137, 0.106), float3(1.0, 0.373, 0.341), f.p[3].x);
  return float4(mix(ink, red, voice.y) * a, a);
}
"""#
}
