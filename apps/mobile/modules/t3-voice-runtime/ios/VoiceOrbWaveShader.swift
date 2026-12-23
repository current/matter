import Foundation

extension VoiceOrbShaders {
  static let wave = #"""
// Matter's voice wave: VOICE_WAVE_FRAG in matter/island/voiceWave.ts, line for line, so WAVE_COLOUR
// is its VOICE_WAVE_COLOUR. Positions reach it in points from the middle, y down.
// p[0]: width, height (pt), seconds, seconds in this state;
// p[1]: how much of idle, connecting, listening, thinking;
// p[2]: how much of speaking, error; loudness now, held;
// p[3]: on a dark ground, how far the voice has carried;
// p[4], p[5]: loudness from now (the middle) to 0.6 s ago (the ends).
#define WAVE_COLOUR 0

static float waveCover(float d, float scale) { return clamp(0.5 - d*scale, 0.0, 1.0); }
static float waveBell(float t){ return exp(-t*t); }

// A cubic spline through the trail, so what was heard moves out without steps.
static float4 waveSpline(float4 t){
  float4 outer = max(2.0 - abs(t), float4(0.0));
  float4 inner = max(1.0 - abs(t), float4(0.0));
  return (outer*outer*outer - 4.0*inner*inner*inner)/6.0;
}

static float waveHeard(float d, constant OrbFrame& f){
  float at = min(d, 1.0)*7.0;
  return smoothstep(0.0, 0.5, d)*(dot(f.p[4], waveSpline(at - float4(0.0, 1.0, 2.0, 3.0)))
                                + dot(f.p[5], waveSpline(at - float4(4.0, 5.0, 6.0, 7.0))));
}

// The outer line's height above (side 1) or below (-1). A voice leans the two crests apart, and
// what was heard runs right above and left below, so they never mirror each other into an eye or
// a mouth.
static float waveDrift(float side, constant OrbFrame& f){ return (side*(0.16 + 0.06*f.p[2].w) + 0.10*f.p[2].w*sin(3.14159*f.p[3].y))*f.p[1].z; }

static float waveSwell(float x, float reach, float side, float past, constant OrbFrame& f){
  float d = abs(x/reach - waveDrift(side, f));
  float h = 0.0;
  if (f.p[1].z > 0.002) {
    float v = waveBell(d/0.32)*(0.65*f.p[2].z + 0.35*f.p[2].w) + waveBell(d/0.50)*0.7*past*smoothstep(-0.35, 0.35, side*x/reach);
    v = (1.0 - exp(-0.9*v))/0.5934;
    float open = 0.15 + 0.015*sin(f.p[0].z*1.7);
    h = (v*(1.0 - open) + open*waveBell(d/0.34))*f.p[1].z;
  }
  return h + 0.46*waveBell((x - sin(f.p[0].w*2.1)*reach*0.56)/(reach*0.2))*f.p[1].w;
}

// How far the spoken stroke stands above and below the line.
static float2 waveStroke(float x, float reach, constant OrbFrame& f){
  float t = x/reach;
  float d = abs(t);
  float v = (0.2 + 0.69*f.p[2].z + 0.37*f.p[2].w)*waveBell(d/0.44) + waveBell(d/0.55)*0.4*waveHeard(d, f);
  v = min((1.0 - exp(-1.3*v))/0.7275, 1.0);
  return v*(0.55 + 0.45*cos(6.28319*(1.2*t - f.p[3].y) + float2(0.0, 2.4)));
}

static float4 orbVisual(float2 pt, constant OrbFrame& f){
  float2 size = f.p[0].xy;
  float scale = f.view.z;
  float2 p = float2(pt.x, -pt.y);
  float reach = 0.5*size.x - 1.0;
  float height = min(0.5*size.y - 1.5, 0.33*size.x);
  float big = smoothstep(24.0, 120.0, size.y);
  float thin = mix(0.6, 1.2, big);
  float d = abs(p.x)/reach;
  float a = 0.0;
  float3 ink = mix(float3(0.102, 0.102, 0.11), float3(0.961, 0.961, 0.969), f.p[3].x);
#if WAVE_COLOUR
  float3 cool = mix(float3(0.20, 0.43, 0.76), float3(0.56, 0.76, 1.0), f.p[3].x);
  float3 warm = mix(float3(0.83, 0.44, 0.28), float3(1.0, 0.76, 0.60), f.p[3].x);
  float3 light = ink;
#endif

  if (f.p[2].x < 0.998) {
    float y = p.y + sign(p.x)*mix(1.5, 5.0, big)*f.p[2].y;
    float side = y < 0.0 ? -1.0 : 1.0;
    y = abs(y);
    float past = f.p[1].z > 0.002 ? waveHeard(abs(p.x/reach - waveDrift(side, f)), f) : 0.0;
    float h = height*waveSwell(p.x, reach, side, past, f);
    // The trail moves too gently to matter to the slope.
    float slope = (height*waveSwell(p.x + 0.5, reach, side, past, f) - h)*2.0;
    for (int i = 0; i < 3; i++) {
      float k = 1.0 - 0.5*float(i);
      float away = abs(y - h*k)/sqrt(1.0 + slope*slope*k*k);
      a = max(a, waveCover(away - thin, scale)*(1.0 - 0.22*float(i)));
    }
#if WAVE_COLOUR
    float loud = smoothstep(0.15, 0.6, h/height)*f.p[1].z;
    a = max(a, 0.16*loud*waveCover(y - h, scale)*y/max(h, 1.0));
    light = mix(ink, side > 0.0 ? warm : cool, loud*smoothstep(0.0, 0.4, y/max(h, 1.0)));
#endif
    a *= mix(1.0, smoothstep(0.08, 0.08 + 1.0/reach, d), f.p[2].y)*(1.0 - f.p[2].x);
  }

  if (f.p[2].x > 0.002) {
    float2 edge = height*waveStroke(p.x, reach, f);
    float2 slope = (height*waveStroke(p.x + 0.5, reach, f) - edge)*2.0;
    float up = step(0.0, p.y);
    float steep = mix(slope.y, slope.x, up);
    float body = waveCover((abs(p.y) - mix(edge.y, edge.x, up) - thin)/sqrt(1.0 + steep*steep), scale);
    float lean = 0.5*(slope.x - slope.y);
    float spine = (p.y - 0.5*(edge.x - edge.y))/sqrt(1.0 + lean*lean);
    body *= 1.0 - waveCover(abs(spine) - 0.8*thin, scale)*smoothstep(4.0*thin, 9.0*thin, edge.x + edge.y);
    a = max(a, body*f.p[2].x);
#if WAVE_COLOUR
    float hue = 2.0*spine/max(edge.x + edge.y, 1.0) + 0.5*sin(6.28319*(0.5*p.x/reach - f.p[3].y));
    light = mix(light, mix(cool, warm, smoothstep(-0.8, 0.8, hue)), f.p[2].x);
#endif
  }

  if (f.p[1].y > 0.002) {
    float pitch = max(5.0, 0.055*size.x);
    float at = floor(p.x/pitch + 0.5)*pitch;
    float lit = 0.28 + 0.72*pow(0.5 + 0.5*cos(abs(at)/reach*4.2 - f.p[0].w*4.6), 3.0);
    a = mix(a, waveCover(length(float2(p.x - at, p.y)) - 1.8*thin, scale)*lit, f.p[1].y);
  }

  a *= (1.0 - smoothstep(0.74, 1.0, d))*(1.0 - 0.5*f.p[1].x);
#if WAVE_COLOUR
  // Soft light over a wide area would band without a little grain.
  a = clamp(a + step(0.004, a)*(fract(52.98*fract(dot(pt*scale, float2(0.0671, 0.00584)))) - 0.5)/255.0, 0.0, 1.0);
  ink = light;
#endif
  float3 red = mix(float3(0.769, 0.137, 0.106), float3(1.0, 0.373, 0.341), f.p[3].x);
  return float4(mix(ink, red, f.p[2].y)*a, a);
}
"""#
}
