import Foundation

extension VoiceOrbShaders {
  static let wave = #"""
// Matter's voice wave: VOICE_WAVE_FRAG in matter/island/voiceWave.ts, line for line. Positions
// reach it in points from the middle, y down.
// p[0]: width, height (pt), seconds, seconds in this state;
// p[1]: how much of idle, connecting, listening, thinking;
// p[2]: how much of speaking, error; loudness now, held;
// p[3]: on a dark ground, how far the voice has carried.
constant float WAVE_PI = 3.14159265;

// Each lobe's height at t, from -1 to 1 along the line. Every lobe leans its own way and drifts, so
// they part, cross and gather without ever repeating the same picture.
static float4 waveLobes(float t, float phase, constant OrbFrame& f){
  float4 lean = float4(0.0, 0.55, 2.75, 3.75) + 0.5*sin(f.p[0].z*float4(0.61, 0.47, 0.53, 0.71) + float4(0.0, 1.7, 3.1, 4.4));
  float4 size = float4(1.0, 0.9, 0.94, 0.98);
  return size*cos(t*float4(3.1, 2.7, 3.3, 2.9) - phase - lean);
}

// Tall in the middle, long and thin at the ends.
static float waveShape(float t){
  float q = max(1.0 - t*t, 0.0);
  return q*q*(0.12 + 0.88*q*q);
}

static float3 waveDots(float2 p, float unit, constant OrbFrame& f){
  float sum = 0.0;
  float halo = 0.0;
  for (int i = 0; i < 5; i++) {
    float n = float(i);
    float turn = f.p[0].w*(1.05 + 0.13*n) + n*2.51;
    float2 at = unit*float2(0.62*cos(turn), 0.27*sin(turn*1.31 + n));
    float r = unit*(0.105 + 0.035*sin(f.p[0].w*1.9 + n*1.9));
    float d = length(p - at);
    sum += r*r*r*r/max(d*d*d*d, 0.01);
    halo += exp(-d/(unit*0.12));
  }
  return float3(smoothstep(0.6, 1.5, sum*f.p[1].w), halo, 0.0);
}

static float4 orbVisual(float2 pt, constant OrbFrame& f){
  float2 p = float2(pt.x, -pt.y);
  float reach = 0.5*f.p[0].x - 1.0;
  float t = p.x/reach;
  float soft = clamp(min(0.07*f.p[0].y, 0.022*f.p[0].x), 1.4, 6.0);
  // Its width bounds its height, so the loudest voice still draws a wave and not a ball.
  float tall = min(0.5*f.p[0].y - 1.1*soft, 0.16*f.p[0].x - 0.9*soft);
  float voice = 0.7*f.p[2].z + 0.3*f.p[2].w;
  float amp = 1.12*tall*(0.10*f.p[1].x + 0.50*f.p[1].y + (0.62 + 0.38*voice)*f.p[1].z
                  + (0.82 + 0.18*voice)*f.p[2].x + 0.75*f.p[2].y);
  float phase = mix(WAVE_PI*f.p[3].y, 1.1, f.p[2].y);

  float env = amp*waveShape(t);
  float4 crest = env*waveLobes(t, phase, f);
  float4 slope = (amp*waveShape(t + 0.5/reach)*waveLobes(t + 0.5/reach, phase, f) - crest)*2.0;
  float4 tilt = sqrt(1.0 + slope*slope);
  // Every lobe rises from one gently swinging thread, so colours meet along a curve, not a flat seam.
  // (`cord` here is `thread` on the web, a reserved word in Metal.)
  float cord = 0.36*env*sin(t*3.4 - phase + 0.9*sin(f.p[0].z*0.43));
  float4 up = sign(crest - cord);
  float4 deep = abs(crest - cord);
  // Distance past the crest and below the foot.
  float4 past = (p.y - crest)*up/tilt;
  float4 under = (cord - p.y)*up;
  float4 inside = saturate(0.5 - past*f.view.z)*saturate(0.5 - under*f.view.z);
  float4 rise = saturate(1.0 + (p.y - crest)*up/max(deep, float4(0.5)));
  float4 there = smoothstep(float4(0.0), float4(2.5), deep);
  float4 rim = exp(-past*past/(0.10*soft*soft))*step(under, float4(0.0));
  float4 body = there*(inside*(0.46 + 0.34*rise*rise) + 0.6*rim);
  // The glow hugs the crest it leaves, so it takes the wave's outline and never a circle.
  // It is gone before the canvas ends.
  float room = smoothstep(0.0, 1.8*soft, 0.5*f.p[0].y - abs(p.y));
  float4 glow = room*mix(0.6, 1.0, f.p[3].x)*there*exp(-max(max(past*tilt, under), float4(0.0))/soft)*(0.24 + 0.14*f.p[2].x)*smoothstep(float4(0.0), float4(0.9*tall), deep)*1.25;
  float4 lit = body + glow;

  float3 blue = float3(0.02, 0.20, 1.0);
  float3 violet = float3(0.46, 0.05, 0.95);
  float3 green = float3(0.08, 0.74, 0.22);
  float3 orange = mix(float3(1.0, 0.52, 0.04), float3(1.0, 0.10, 0.12), smoothstep(-0.15, 0.4, t));
  blue = mix(blue, float3(1.0, 0.16, 0.10), f.p[2].y);
  violet = mix(violet, float3(0.95, 0.10, 0.14), f.p[2].y);
  green = mix(green, float3(0.95, 0.72, 0.10), f.p[2].y);
  orange = mix(orange, float3(1.0, 0.55, 0.08), f.p[2].y);
  float3 light = lit.x*blue + lit.y*violet + lit.z*green + lit.w*orange
             + min(body.z, body.w)*mix(float3(0.7, 0.05, 1.6), float3(-0.6, 0.5, 1.6), 0.5 + 0.5*sin(t*4.2 + phase))*(1.0 - f.p[2].y);

  // The line they swing about, thinning out to nothing.
  float ends = max(1.0 - t*t, 0.0);
  light += float3(0.75, 0.78, 0.95)*exp(-(p.y - cord)*(p.y - cord)/(0.10*soft*soft))*0.75*ends*ends*(1.0 - f.p[1].w);
  light = mix(light, float3(dot(light, float3(0.33))), 0.6*f.p[1].x);
  if (f.p[1].w > 0.002) {
    float3 d = waveDots(p, 0.5*f.p[0].y, f);
    light = light*(1.0 - f.p[1].w) + float3(2.2)*d.x*smoothstep(0.05, 0.5, f.p[1].w) + f.p[1].w*float3(0.10, 0.10, 0.14)*d.y;
  }

  light = 1.0 - exp(-2.0*max(light, float3(0.0)));
  float a = max(max(light.r, light.g), light.b);
  float3 hue = light/max(a, 0.001);
  // White light can't show on a white page, so there it turns to a pale violet grey.
  float pale = min(min(hue.r, hue.g), hue.b);
  float3 page = mix(hue*mix(0.90, 1.0, f.p[2].y), 0.62 + 0.30*hue, smoothstep(0.55, 0.95, pale));
  page = mix(page, float3(0.50, 0.47, 1.0), f.p[1].w);
  // Muted is one thin line, so on a page it needs an ink of its own to be seen.
  page = mix(page, float3(0.44, 0.44, 0.49), 0.9*f.p[1].x);
  float3 colour = mix(page, hue, f.p[3].x);
  a *= smoothstep(0.0, 0.10, 1.0 - abs(t));
  // Soft light over a wide area would band without a little grain.
  a = clamp(a + step(0.004, a)*(fract(52.98*fract(dot(pt*f.view.z, float2(0.0671, 0.00584)))) - 0.5)/255.0, 0.0, 1.0);
  return float4(colour*a, a);
}
"""#
}
