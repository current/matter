/*
 * SiriGlass.metal (https://github.com/haplollc/SiriGlass), Copyright (c) 2026 Haplo LLC, MIT
 * licence, as Chris's Lilt translated it to GLSL ES 1.00. Unchanged on a dark page but for the
 * island capsule, which Matter never draws, and an error's red ink (light.w); a light page gets its
 * own glass (sgLightDrop).
 */
export const SIRI_GLASS_DROP_FRAGMENT = `
//
//  SiriGlass.metal
//  SiriGlass
//
//  The Siri drop's ink and light. The drop is a bead of Liquid Glass that
//  pours out of the Dynamic Island; the system draws the glass itself (it
//  bends whatever is behind it), and this shader paints everything inside
//  it as a layer over that glass:
//
//    - Shape: a superellipse bead smooth-unioned with the island pill, so
//      it necks out of the island as it grows and pinches back into it.
//    - Glass: thick glass darkens what it shows a touch and lays a little
//      milk over it; a band of light runs round the inside of the rim,
//      brightest underneath, with a specular glint where light catches it.
//    - Ink: the island's black pours into the top of the bead down to a
//      waterline just below its middle. Under the waterline the ink's
//      surface catches the light: a lit band with a soft shadow beneath.
//    - Voice: three strands, the old Siri sine waves, ride the waterline.
//      Each strand and its mirror bound a translucent lobe; lobes are tinted
//      warm, cool and white and turn white where they overlap; every edge is
//      split into a spectrum, like light through a prism.
//
//  The output is premultiplied: colour plus how much of the glass beneath
//  it hides. Light is added on top (its colour can exceed its coverage),
//  so it brightens whatever the glass shows rather than covering it.
//
//  Uniforms (points, in the layer's space):
//    island  - x, y, w, h of the Dynamic Island
//    drop    - centre x, centre y, half width, half height of the bead
//    form    - x: superellipse exponent, y: presence 0...1,
//              z: neck (smooth-union radius), w: time (s)
//    amps    - x, y, z: strand amplitudes (pt), w: voice level 0...1
//    phases  - x, y, z: strand phases (rad), w: dispersion phase (rad)
//    light   - x: ignition 0...1, y: thinking 0...1,
//              z: waterline below the bead's centre (pt),
//              w: (Matter) error 0...1, which tints the dark drop red
//    extra   - x: how grown the bead is (0 a seed in the island, 1 out),
//              y: debug (1 paints nothing, leaving only the glass),
//              z: scale the drop is shown at (1 under the island, ~2 as an orb),
//              w: 1 on a light page, which draws sgLightDrop instead
//

uniform vec4 uIsland;
uniform vec4 uDrop;
uniform vec4 uForm;
uniform vec4 uAmps;
uniform vec4 uPhases;
uniform vec4 uLight;
uniform vec4 uExtra;

// Lilt: where the canvas sits in the layer's space.
uniform vec2 uRes;        // drawing buffer, device px
uniform vec2 uOrigin;     // layer point at the canvas's top-left corner
uniform float uPointPx;   // device px per layer point
// Lilt: the OrbShadow drawn with the drop (see the end of the file).
uniform vec4 uShadow;     // OrbShadow: centre x, centre y, half width, half height (pt)
uniform float uShadowOpacity;

const float M_PI_F = 3.14159265358979;
float saturate(float x) { return clamp(x, 0.0, 1.0); }

// -- Look ----------------------------------------------------

const float kGlass = 0.92;          // thick glass darkens what it shows a touch...
const float kVeil = 0.03;           // ...and lays a little milk over it
const vec3 kInkColour = vec3(0.052, 0.052, 0.058);   // the island reads as blacker
const vec2 kKeyLight = vec2(-0.53, -0.85);           // where the glint comes from (up, left)

// -- Shape ---------------------------------------------------

float sgSq(float x) { return x * x; }

/// A pill: a rounded rect whose ends are fully round, like the island.
float sgPill(vec2 p, vec4 r) {
    vec2 h = r.zw * 0.5;
    vec2 c = r.xy + h;
    float rad = min(h.x, h.y);
    vec2 q = abs(p - c) - (h - rad);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
}

/// |x/a|^n + |y/b|^n = 1 as an approximate signed distance: the implicit
/// value over its gradient, exact on the edge and close near it.
float sgBead(vec2 p, vec4 drop, float n) {
    vec2 q = max(abs(p - drop.xy) / drop.zw, vec2(1e-4));
    vec2 qn = pow(q, vec2(n));
    float s = qn.x + qn.y;
    float r = pow(s, 1.0 / n);
    vec2 g = pow(s, 1.0 / n - 1.0) * (qn / q) / drop.zw;
    return (r - 1.0) / max(length(g), 1e-5);
}

/// Polynomial smooth minimum: the liquid neck between island and bead.
float sgSmin(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / max(k, 1e-4);
    return min(a, b) - h * h * k * 0.25;
}

float sgShape(vec2 p, vec4 island, vec4 drop, float n, float neck) {
    return sgSmin(sgPill(p, island), sgBead(p, drop, n), neck);
}

// -- Voice ---------------------------------------------------

/// The bell every strand lives under: zero at the bead's sides.
float sgEnvelope(float x) {
    float u = saturate(1.0 - x * x);
    return u * sqrt(sqrt(u));
}

struct SGStrands {
    vec3 f;   // signed strand heights (pt)
    vec3 c;   // centre line of each lobe (pt): each leans on another strand
};

SGStrands sgStrands(float x, vec4 amps, vec4 phases) {
    float env = sgEnvelope(x);
    SGStrands s;
    s.f = vec3(amps.x * sin(0.90 * M_PI_F * x + phases.x),
               amps.y * sin(1.30 * M_PI_F * x + phases.y),
               amps.z * sin(1.75 * M_PI_F * x + phases.z)) * env;
    s.c = vec3(0.55 * s.f.y, 0.50 * s.f.z, 0.45 * s.f.x);
    return s;
}

/// Each lobe's light at height y over the waterline: a lens of light
/// between the strand and its mirror, crisp-edged so the prism can split its
/// edges into clean bands of colour, translucent inside and a little
/// brighter along its middle. The second and third strands are fainter.
vec3 sgLobes(float y, SGStrands s, float edgeWidth, float fill) {
    vec3 a = abs(s.f);
    vec3 dy = abs(y - s.c);
    vec3 thick = smoothstep(0.6, 7.0, a);
    vec3 inside = 1.0 - smoothstep(a - edgeWidth, a + edgeWidth, dy);
    vec3 r = dy / (a + edgeWidth);
    vec3 body = inside * (0.62 - 0.22 * r * r) * (0.62 + 0.38 * thick);
    return body * fill * vec3(1.0, 0.72, 0.52);
}

/// The prism: seven wavelengths, red to violet.
vec3 kSpectrum(int k) {
    if (k == 0) return vec3(1.00, 0.10, 0.05);
    if (k == 1) return vec3(1.00, 0.50, 0.00);
    if (k == 2) return vec3(0.95, 0.92, 0.05);
    if (k == 3) return vec3(0.15, 1.00, 0.35);
    if (k == 4) return vec3(0.00, 0.85, 1.00);
    if (k == 5) return vec3(0.05, 0.45, 1.00);
    return vec3(0.30, 0.20, 1.00);
}

/// The lobes' own tints: a warm one, a cool one and a white one.
vec3 kTint(int k) {
    if (k == 0) return vec3(1.00, 0.70, 0.62);
    if (k == 1) return vec3(0.58, 0.80, 1.00);
    return vec3(0.92, 0.90, 1.00);
}

// -- Painting over the glass ---------------------------------

/// What the drop lays over its glass: premultiplied colour, and how much
/// of the glass beneath it hides.
struct SGLayer {
    vec3 rgb;
    float a;
};

/// Everything beneath, glass included, comes through 'k' times as bright.
void sgDim(inout SGLayer l, float k) {
    l.rgb *= k;
    l.a = 1.0 - (1.0 - l.a) * k;
}

/// Paints colour 'c' over everything beneath with opacity 'm'.
void sgPaint(inout SGLayer l, vec3 c, float m) {
    l.rgb = mix(l.rgb, c, m);
    l.a = mix(l.a, 1.0, m);
}

/// Adds light on top of whatever shows.
void sgGlow(inout SGLayer l, vec3 c) {
    l.rgb += c;
}

// -- The voice (Matter: shared by the dark drop and the light one) --

/// The strands' light at (x, y): the soft halo round the lobes and the prism-split lobes
/// themselves, both already tapered to the drop.
void sgVoice(float x, float y, float depth, vec4 amps, vec4 phases,
             float level, float ignite, float think, float time,
             out float halo, out vec3 beam) {
    halo = 0.0;
    beam = vec3(0.0);
    // The line grows out from the middle as the drop wakes, and its tails
    // run all the way to the rim.
    float reach = ignite * 1.15;
    float grow = 1.0 - smoothstep(reach - 0.3, reach, abs(x));
    float gather = mix(1.0, 1.8, think);          // thinking draws the light in
    float taper = pow(sgEnvelope(x * gather), 0.6) * grow * ignite * smoothstep(0.0, 5.0, depth);
    float reachY = amps.x + amps.y + amps.z + 30.0;
    if (taper <= 0.001 || abs(y) >= reachY) return;
    SGStrands s = sgStrands(x * gather, amps, phases);
    vec3 a = abs(s.f);

    // A soft halo lights the ink around the lobes, cooler above them.
    vec3 outside = max(abs(y - s.c) - a, 0.0);
    float haloWidth = 6.0 + 4.0 * level;
    vec3 h3 = exp(-outside / haloWidth);
    halo = (h3.x + h3.y + h3.z) / 3.0 * (0.08 + 0.20 * level) * taper;

    // Lobes through a prism: a white core, edges spread into a spectrum.
    float edgeWidth = 1.1 + 0.35 * level;
    float fill = 0.85 + 0.15 * level;
    float spread = (2.0 + 1.6 * level) * sin(1.35 * x + phases.w);
    spread *= mix(1.0, 1.4 + 0.5 * sin(time * 3.1), think);
    vec3 weights = vec3(0.0);
    for (int k = 0; k < 7; k++) {
        float sk = float(k) / 3.0 - 1.0;
        vec3 lobes = sgLobes(y + sk * spread, s, edgeWidth, fill);
        vec3 rgb = lobes.x * kTint(0) + lobes.y * kTint(1) + lobes.z * kTint(2);
        beam += rgb * kSpectrum(k);
        weights += kSpectrum(k);
    }
    beam /= weights;
    // Thinking: the gathered light breathes.
    beam *= mix(1.0, 1.08 + 0.22 * sin(time * 4.2), think);
    beam = (1.0 - exp(-beam * 1.2)) * taper;
}

// -- Matter: the drop on a light page -------------------------
//
// Dark ink and added light vanish into white or read as a black blob, so on a light page the
// bead is clear glass holding a pale indigo liquid down to the waterline: a darker refracted
// rim and hairline draw its edge, the glint is painted white, and the voice is inked in
// indigo with the prism's colours at its edges.

vec4 sgLightDrop(vec2 q, vec4 drop, vec2 nrm, float depth, float under, float inside,
                 vec4 form, vec4 amps, vec4 phases, vec4 light, vec4 extra) {
    float presence = form.y;
    float time = form.w;
    float level = amps.w;
    float ignite = light.x;
    float think = light.y;
    float x = (q.x - drop.x) / (drop.z * 1.02);
    float y = q.y - (drop.y + light.z);

    SGLayer l = SGLayer(vec3(0.0), 0.0);
    // Clear, cool glass.
    sgPaint(l, vec3(0.955, 0.965, 0.99), 0.6 * presence);
    // The liquid: solid toward the top, half at the waterline, thinning below it; the very
    // edge stays clear so the glass reads as a shell.
    float liquid = y < 0.0
        ? mix(0.5, 1.0, 1.0 - smoothstep(-26.0, 0.0, y))
        : 0.5 * (1.0 - smoothstep(3.0, 40.0, y));
    float rise = smoothstep(-38.0, 0.0, y);
    liquid *= mix(0.1, 1.0, smoothstep(0.0, mix(3.5, 18.0, rise * rise), depth));
    liquid = mix(1.0, liquid, smoothstep(0.7, 1.0, extra.x));
    sgPaint(l, mix(vec3(0.70, 0.74, 0.94), vec3(0.82, 0.85, 0.97), rise), liquid * 0.9 * presence);
    // Light gathers in the foot of the drop.
    float footT = saturate((y - 4.0) / max(drop.w * 0.92 - 4.0, 1.0));
    float foot = smoothstep(0.0, 1.0, footT) * exp(-sgSq(x / 0.62));
    sgPaint(l, vec3(1.0), foot * 0.55 * ignite * presence);

    // The voice, inked: white light becomes indigo, the prism's fringes keep their colour.
    float halo;
    vec3 beam;
    sgVoice(x, y, depth, amps, phases, level, ignite, think, time, halo, beam);
    sgPaint(l, vec3(0.56, 0.60, 0.96), saturate(halo * 1.6) * presence);
    float peak = max(beam.r, max(beam.g, beam.b));
    vec3 hue = beam / max(peak, 1e-4);
    float sat = (peak - min(beam.r, min(beam.g, beam.b))) / max(peak, 1e-4);
    vec3 ink = mix(vec3(0.27, 0.30, 0.78), hue * 0.82, saturate(sat * 1.6));
    sgPaint(l, ink, saturate(peak * 1.25) * presence);

    // The rim: refraction darkens the edge, brightest along the foot; a hairline closes it.
    sgPaint(l, vec3(0.42, 0.45, 0.58), exp(-depth / 2.4) * (0.5 - 0.2 * under) * presence);
    sgPaint(l, vec3(0.30, 0.33, 0.44), exp(-sgSq(depth / 0.6)) * 0.45 * presence);
    float band = exp(-max(depth - 2.0, 0.0) / 2.6) * smoothstep(0.5, 2.0, depth) * 0.6 * under;
    sgPaint(l, vec3(1.0), band * presence);

    // The glint, painted, so it shows on glass this light.
    vec2 key = normalize(kKeyLight);
    float facing = pow(saturate(dot(nrm, key)), 2.0) + 0.45 * pow(saturate(dot(nrm, -key)), 3.0);
    float glint = exp(-sgSq((depth - 1.8) / 1.5)) * facing;
    sgPaint(l, vec3(1.0), saturate(glint) * presence);

    l.rgb = clamp(l.rgb, 0.0, 1.0);
    float cover = inside * smoothstep(0.0, 0.08, presence);
    return vec4(l.rgb * cover, saturate(l.a) * cover);
}

// -- The effect ----------------------------------------------

vec4 siriGlassDrop(vec2 position,
                   vec4 island, vec4 drop, vec4 form,
                   vec4 amps, vec4 phases, vec4 light, vec4 extra) {
    float presence = form.y;
    if (presence <= 0.001) return vec4(0.0);

    float n = form.x;
    float neck = form.z;
    float time = form.w;

    // The drop is designed at the size it has under the island (170 x 126
    // pt); 'scale' shows it bigger, as an orb, by working in that design
    // space around its centre.
    float S = max(extra.z, 0.01);
    vec2 q = drop.xy + (position - drop.xy) / S;

    float d = sgShape(q, island, drop, n, neck);
    float aa = 0.42 * (3.0 / uPointPx) / S;   // a little over one pixel
    if (d > aa) return vec4(0.0);
    float inside = 1.0 - smoothstep(-aa, aa, d);

    // Outward normal from the field.
    const float e = 0.6;
    vec2 grad = vec2(
        sgShape(q + vec2(e, 0.0), island, drop, n, neck) -
        sgShape(q - vec2(e, 0.0), island, drop, n, neck),
        sgShape(q + vec2(0.0, e), island, drop, n, neck) -
        sgShape(q - vec2(0.0, e), island, drop, n, neck));
    vec2 nrm = grad / max(length(grad), 1e-5);
    float depth = max(-d, 0.0);
    float under = smoothstep(-0.15, 0.85, nrm.y);   // 1 along the bottom

    if (extra.y > 0.5) return vec4(0.0);           // debug: the glass alone
    if (extra.w > 0.5) return sgLightDrop(q, drop, nrm, depth, under, inside, form, amps, phases, light, extra);

    // -- Glass: thick, a touch darker than what it shows, a little milky.
    SGLayer l = SGLayer(vec3(0.0), 0.0);
    sgDim(l, kGlass);
    sgGlow(l, vec3(kVeil));

    // -- Where the voice lives ------------------------------
    float level = amps.w;
    float ignite = light.x;
    float think = light.y;
    float span = drop.z * 1.02;
    float x = (q.x - drop.x) / span;
    float y = q.y - (drop.y + light.z);
    float env = sgEnvelope(x);

    // -- Ink: the island's black, fading out round the waterline -
    // Solid ~22 pt above the line; at the line it drops to about half, holds
    // there a few points, then thins away to nothing ~45 pt below.
    float ink = y < 0.0
        ? mix(0.45, 1.0, 1.0 - smoothstep(-22.0, 0.0, y))
        : 0.45 * (1.0 - smoothstep(3.0, 44.0, y));
    // The rim shades from clear glass at the edge into the ink: a hairline
    // at the top, widening to a broad soft gradient toward the waterline,
    // where the sides bend in the light round them. The very edge stays
    // clear all the way round, so the glass reads as a shell.
    float rise = smoothstep(-38.0, 0.0, y);
    float rimWidth = mix(3.5, 24.0, rise * rise);
    ink *= mix(0.12, 1.0, smoothstep(0.0, rimWidth, depth));
    // A bead still coming out of the island is all ink; the glass clears
    // as it reaches full size.
    ink = mix(1.0, ink, smoothstep(0.7, 1.0, extra.x));
    // Matter: an error turns the ink red, as a light page's liquid turns.
    float err = light.w;
    sgPaint(l, mix(kInkColour, vec3(0.50, 0.05, 0.07), err), ink * presence);

    // Under the line: the ink's surface, faintly lit down to an arc that
    // dips mid-drop, with a soft shadow along the arc.
    float arc = 5.0 + 15.0 * env;
    float lit = smoothstep(-1.0, 2.0, y) * (1.0 - smoothstep(arc - 3.0, arc + 0.5, y));
    sgPaint(l, vec3(0.95, 0.95, 0.97), lit * (0.05 + 0.12 * level) * ignite * presence);
    float shadow = exp(-sgSq((y - arc - 1.5) / 4.0)) + 0.5 * smoothstep(arc, arc + 2.0, y) * exp(-max(y - arc, 0.0) / 10.0);
    sgDim(l, 1.0 - 0.12 * shadow * (1.0 - smoothstep(0.5, 1.02, abs(x))) * presence);
    // Light from the line gathers in the foot of the drop, mid-way across.
    float footT = saturate((y - 4.0) / max(drop.w * 0.92 - 4.0, 1.0));
    float footGlow = smoothstep(0.0, 1.0, footT) * exp(-sgSq(x / 0.62));
    sgGlow(l, vec3(footGlow * (0.20 + 0.06 * level) * ignite * presence));
    sgGlow(l, vec3(0.95, 0.25, 0.25) * footGlow * 0.45 * err * presence);

    // -- The voice ------------------------------------------
    float halo;
    vec3 beam;
    sgVoice(x, y, depth, amps, phases, level, ignite, think, time, halo, beam);
    sgGlow(l, halo * (y < 0.0 ? vec3(0.42, 0.48, 0.60) : vec3(0.95, 0.93, 0.92)));
    sgGlow(l, beam);

    // -- Rim: a band of light inside the foot, and a hairline -
    float band = exp(-depth / 3.4) * 0.75 * under;
    sgPaint(l, mix(vec3(1.0), vec3(1.0, 0.62, 0.6), err), band * presence);
    float hair = exp(-sgSq(depth / 0.55)) * (0.22 + 0.5 * under);
    sgGlow(l, vec3(hair * presence));

    // -- Liquid Glass: a specular glint along the edge that faces the light,
    // a fainter one opposite, and a soft brightening just inside the rim.
    vec2 key = normalize(kKeyLight);
    float facing = pow(saturate(dot(nrm, key)), 2.0) + 0.45 * pow(saturate(dot(nrm, -key)), 3.0);
    float glint = exp(-sgSq(depth / 1.1)) * facing;
    float fresnel = exp(-depth / 7.0) * (0.05 + 0.05 * (1.0 - under));
    sgGlow(l, vec3(glint * 0.42 + fresnel) * presence);

    // Keep it SDR: >1 reads as EDR and the system blooms it.
    l.rgb = clamp(l.rgb, 0.0, 1.0);
    float cover = inside * smoothstep(0.0, 0.08, presence);
    return vec4(l.rgb * cover, saturate(l.a) * cover);
}

// -- Not in SiriGlass.metal: the views drawn with the drop ----

// OrbShadow (DropView.swift): an Ellipse w * 1.72 by h * 0.24, filled with a
// circular RadialGradient, black at opacity o, 0.4 o, 0 out to w * 0.86.
float orbShadow(vec2 p, float pxPt) {
    if (uShadowOpacity <= 0.0) return 0.0;
    vec2 d = p - uShadow.xy;
    vec2 r = vec2(uShadow.z * 0.86, uShadow.w * 0.12);   // the ellipse's half axes
    float e = length(d / r);
    float edge = 1.0 - smoothstep(1.0 - 0.7 / (pxPt * r.y), 1.0 + 0.7 / (pxPt * r.y), e);
    float g = clamp(length(d) / (uShadow.z * 0.86), 0.0, 1.0);
    float o = g < 0.5 ? mix(1.0, 0.4, g / 0.5) : mix(0.4, 0.0, (g - 0.5) / 0.5);
    return uShadowOpacity * o * edge;
}

void main() {
    // Device px, y up -> layer points, y down.
    vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
    vec2 position = uOrigin + frag / uPointPx;

    vec4 drop = siriGlassDrop(position, uIsland, uDrop, uForm, uAmps, uPhases, uLight, uExtra);
    // Premultiplied source-over: the drop over its shadow.
    gl_FragColor = drop + (1.0 - drop.a) * vec4(0.0, 0.0, 0.0, orbShadow(position, uPointPx));
}
`;
