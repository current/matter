// Glass marble, Lilt's default orb: a glossy violet marble whose interior is 42 arcs of colour
// fitted to a measured reference loop (uPhase, 2 pi a loop), with nine sparkles carried round by
// uDrift and a faint blue-violet glow behind it. Square canvas; the glass spans 0.5173 of it.
export const GLASS_MARBLE_FRAGMENT = `
uniform vec2 uRes;
uniform vec2 uOffset;
uniform float uScale;
uniform float uPhase;
uniform float uHue;
uniform float uMilk;
uniform float uBright;
uniform float uGlow;
uniform float uMagenta;
uniform float uBlue;
uniform float uSpark;
uniform float uTwinkle;
uniform float uDrift;
uniform float uArc;
uniform float uArcPhase;
uniform float uErr;
uniform vec3 uGlowCol;
uniform vec3 uErrCol;

// The interior: 42 soft arcs of colour fitted to Lilt's reference loop (generated; do not edit).
vec3 lobe(vec3 col, vec2 q, vec2 c, vec3 tint, float a, float r0, float t0, float invW, float spread) {
  vec2 d = q - c;
  float len = max(length(d), 1e-4);
  float x = (len - r0) * invW;
  float w = a * exp(-x * x + spread * (dot(d, vec2(cos(t0), sin(t0))) / len - 1.0));
  return mix(col, tint, w);
}

vec3 marbleInterior(vec2 q, float ph, float gBlue, float gMag, float gMilk) {
  float c1 = cos(ph);
  float s1 = sin(ph);
  float c2 = cos(2.0 * ph);
  float s2 = sin(2.0 * ph);
  vec3 col = vec3(1.0002, 0.103, 0.5912);
  col = lobe(col, q, vec2(0.2067, 0.0635), vec3(1.0, 1.0, 0.9886), clamp((1.1341 - 0.3392 * c1 + 0.1485 * s1 + 0.0362 * c2 - 0.0803 * s2) * gMilk, 0.0, 1.0), 0.603 + 0.0505 * c1 - 0.1203 * s1, 0.0, 2.0192, 0.0);
  col = lobe(col, q, vec2(-0.6848, -0.2525), vec3(0.9723, 1.0, 1.0), clamp((0.553 - 0.0528 * c1 - 0.6475 * s1 - 0.2719 * c2 - 0.1029 * s2) * gMilk, 0.0, 1.0), 0.1696 - 0.0259 * c1 + 0.1204 * s1, 0.0, 3.8031, 0.0);
  col = lobe(col, q, vec2(-0.1241, -0.2788), vec3(0.934, 0.0515, 0.8874), clamp((0.963 + 0.4894 * c1 + 0.2351 * s1 + 0.0529 * c2 + 0.0913 * s2) * gMag, 0.0, 1.0), 0.769 - 0.1107 * c1 - 0.197 * s1, 0.7455 - 0.1198 * c1 + 0.2543 * s1, 2.4791, 4.9408);
  col = lobe(col, q, vec2(0.2787, 0.3129), vec3(0.1257, 0.0, 0.8782), clamp((2.8275 - 0.1764 * c1 + 0.053 * s1 - 0.5437 * c2 - 1.8725 * s2) * gBlue, 0.0, 1.0), 1.2028 - 0.0244 * c1 - 0.1443 * s1, -1.6204 + 0.3497 * c1 - 0.4372 * s1, 4.2964, 2.6547);
  col = lobe(col, q, vec2(0.0461, -0.0428), vec3(1.0, 0.0, 1.0), clamp((0.7769 - 0.0514 * c1 + 0.2141 * s1 + 0.0314 * c2 - 0.0864 * s2) * gMag, 0.0, 1.0), 0.8154 + 0.0275 * c1 - 0.0116 * s1, 3.1275 - 0.3657 * c1 + 0.5863 * s1, 6.8118, 1.6822);
  col = lobe(col, q, vec2(0.1972, 0.1171), vec3(0.0, 0.0, 0.9443), clamp((0.6175 + 0.0669 * c1 + 0.8313 * s1 + 0.074 * c2 + 0.0101 * s2) * gBlue, 0.0, 1.0), 1.0337 + 0.0262 * c1 + 0.074 * s1, -1.8495 - 0.0175 * c1 + 0.0545 * s1, 3.5242, 2.0757);
  col = lobe(col, q, vec2(0.0072, 0.0524), vec3(0.0, 0.0, 0.8946), clamp((0.8607 - 0.8452 * c1 - 0.1832 * s1 + 0.2049 * c2 - 0.4055 * s2) * gBlue, 0.0, 1.0), 1.1129 - 0.1196 * c1 + 0.1375 * s1, 3.2812 + 0.9287 * c1 + 0.3117 * s1 - ph, 4.9891, 1.4812);
  col = lobe(col, q, vec2(0.0271, 0.0835), vec3(0.0, 0.3054, 0.8746), clamp((0.5492 + 0.0159 * c1 + 0.0475 * s1 + 0.002 * c2 + 0.2388 * s2) * gBlue, 0.0, 1.0), 0.9781 + 0.0512 * c1 + 0.096 * s1, 1.3098 - 0.0557 * c1 + 0.3795 * s1, 5.1699, 0.9145);
  col = lobe(col, q, vec2(0.0522, -0.2874), vec3(1.0, 0.0, 0.8986), clamp((0.2008 - 0.1408 * c1 - 0.1409 * s1 + 0.0005 * c2 + 0.1846 * s2) * gMag, 0.0, 1.0), 0.5495 + 0.0071 * c1 - 0.1054 * s1, -1.5159 - 0.0172 * c1 + 0.2426 * s1, 2.4394, 0.5524);
  col = lobe(col, q, vec2(0.0091, -0.2613), vec3(0.6993, 0.0, 0.9136), clamp(0.6787 + 0.2773 * c1 - 0.4961 * s1 - 0.0444 * c2 + 0.1301 * s2, 0.0, 1.0), 0.0978 + 0.0464 * c1 + 0.0817 * s1, 0.0, 2.2475, 0.0);
  col = lobe(col, q, vec2(-0.0688, 0.1006), vec3(1.0, 1.0, 1.0), clamp((0.7127 + 0.103 * c1 - 0.3091 * s1 - 0.0864 * c2 + 0.0746 * s2) * gMilk, 0.0, 1.0), -0.1294 + 0.2254 * c1 + 0.0283 * s1, 0.0, 1.8753, 0.0);
  col = lobe(col, q, vec2(-0.4352, 0.218), vec3(1.0, 1.0, 1.0), clamp((0.5004 + 0.0792 * c1 - 0.6093 * s1 - 0.2116 * c2 + 0.1115 * s2) * gMilk, 0.0, 1.0), 0.8305 + 0.0084 * c1 + 0.01 * s1, -0.9999 - 0.0665 * c1 - 0.1692 * s1, 10.0617, 3.5083);
  col = lobe(col, q, vec2(-0.0608, -0.0017), vec3(0.7772, 0.0, 0.931), clamp((0.5 - 0.1944 * c1 + 0.3335 * s1 - 0.0778 * c2 - 0.0298 * s2) * gMag, 0.0, 1.0), 0.3546 + 0.0218 * c1 - 0.0594 * s1, 1.7239 - 0.3799 * c1 + 2.9271 * s1, 4.3973, 0.2185);
  col = lobe(col, q, vec2(0.0717, -0.1488), vec3(1.0, 0.8657, 1.0), clamp((0.2782 + 0.0921 * c1 + 0.2375 * s1 - 0.1707 * c2 - 0.318 * s2) * gMilk, 0.0, 1.0), 0.7382 - 0.0425 * c1 + 0.0356 * s1, -2.638 + 0.3617 * c1 + 0.2515 * s1, 9.9532, 3.5682);
  col = lobe(col, q, vec2(0.0285, -0.1342), vec3(0.8767, 0.7181, 1.0), clamp(-0.9202 - 1.4173 * c1 + 2.0717 * s1 + 0.9451 * c2 + 0.9391 * s2, 0.0, 1.0), 0.3918 - 0.1021 * c1 + 0.4503 * s1, -0.9664 + 0.5532 * c1 - 1.3776 * s1, 10.332, 6.0);
  col = lobe(col, q, vec2(0.3437, 0.2187), vec3(1.0, 1.0, 1.0), clamp((0.4794 - 0.0326 * c1 + 0.2497 * s1 - 0.0111 * c2 + 0.0021 * s2) * gMilk, 0.0, 1.0), 0.7264 + 0.0346 * c1 - 0.0208 * s1, 3.5049 + 0.1583 * c1 + 0.1436 * s1, 4.495, 5.1707);
  col = lobe(col, q, vec2(-0.1151, -0.1152), vec3(0.4422, 0.2993, 0.9129), clamp((0.29 + 0.0602 * c1 + 0.6073 * s1 + 0.2173 * c2 - 0.0663 * s2) * gBlue, 0.0, 1.0), 0.5809 + 0.1995 * c1 - 0.0724 * s1, -1.1306 + 0.0528 * c1 - 0.0525 * s1, 3.0703, 1.0816);
  col = lobe(col, q, vec2(0.0016, 0.0361), vec3(1.0, 0.7082, 1.0), clamp(0.3441 + 0.121 * c1 + 0.0642 * s1 + 0.0536 * c2 - 0.0452 * s2, 0.0, 1.0), 0.6532 - 0.0313 * c1 - 0.0155 * s1, 2.4462 - 1.3831 * c1 + 0.6388 * s1, 5.7281, 1.2412);
  col = lobe(col, q, vec2(-0.1279, -0.904), vec3(0.6237, 0.0, 1.0), clamp((0.1916 - 0.1089 * c1 - 0.1985 * s1 + 0.0254 * c2 + 0.0124 * s2) * gBlue, 0.0, 1.0), 1.1956 + 0.1182 * c1 - 0.0368 * s1, 1.507 + 0.0857 * c1 + 0.1101 * s1, 3.0911, 6.0);
  col = lobe(col, q, vec2(-0.1012, 0.487), vec3(0.4232, 0.0, 1.0), clamp((0.1607 - 0.1613 * c1 + 0.0666 * s1 - 0.0154 * c2 - 0.1118 * s2) * gBlue, 0.0, 1.0), 0.4885 - 0.0469 * c1 + 0.0423 * s1, 1.0448 + 0.0034 * c1 + 0.205 * s1, 6.3781, 6.0);
  col = lobe(col, q, vec2(-0.0911, -0.0691), vec3(0.9182, 0.556, 1.0), clamp(0.1098 + 0.0404 * c1 + 0.3035 * s1 + 0.1623 * c2 - 0.0575 * s2, 0.0, 1.0), 0.4747 + 0.1061 * c1 + 0.16 * s1, 1.5462 + 2.8744 * c1 + 1.1313 * s1, 9.159, 1.5626);
  col = lobe(col, q, vec2(-0.209, 0.0154), vec3(1.0, 1.0, 1.0), clamp((0.181 - 0.1953 * c1 + 0.1399 * s1 + 0.0781 * c2 - 0.0119 * s2) * gMilk, 0.0, 1.0), 0.741 + 0.1029 * c1 - 0.0065 * s1, -0.9173 - 0.7066 * c1 - 0.0576 * s1, 6.0777, 3.2027);
  col = lobe(col, q, vec2(-0.0439, 0.2442), vec3(1.0, 1.0, 1.0), clamp((0.1 + 0.1459 * c1 + 0.2507 * s1 - 0.0951 * c2 - 0.0618 * s2) * gMilk, 0.0, 1.0), 0.5695 + 0.26 * c1 - 0.1155 * s1, -0.7024 - 1.3772 * c1 - 0.284 * s1, 4.6084, 6.0);
  col = lobe(col, q, vec2(-0.3102, 0.2013), vec3(0.8269, 0.0, 1.0), clamp((0.1658 - 0.1074 * c1 + 0.113 * s1 - 0.0206 * c2 - 0.0536 * s2) * gMag, 0.0, 1.0), 0.4805 - 0.0264 * c1 - 0.3519 * s1, 2.3356 - 2.7561 * c1 + 0.0725 * s1, 4.4809, 1.1191);
  col = lobe(col, q, vec2(-0.1756, 0.0313), vec3(0.8576, 0.4395, 1.0), clamp((1.1165 - 0.2966 * c1 - 0.0568 * s1 + 0.1612 * c2 - 0.0306 * s2) * gMag, 0.0, 1.0), 1.2389 - 0.012 * c1 - 0.0128 * s1, -1.2383 - 0.0826 * c1 - 1.0181 * s1, 6.2818, 0.2566);
  col = lobe(col, q, vec2(0.4895, -0.6349), vec3(0.0, 0.64, 1.0), clamp((0.3554 + 0.0694 * c1 + 0.2965 * s1 - 0.0261 * c2 - 0.0932 * s2) * gBlue, 0.0, 1.0), 0.5602 - 0.0535 * c1 + 0.1079 * s1, -0.5344 - 0.276 * c1 - 0.4111 * s1, 2.4684, 1.3015);
  col = lobe(col, q, vec2(-0.1175, 0.0261), vec3(1.0, 1.0, 1.0), clamp((0.2426 - 0.224 * c1 - 0.0221 * s1 - 0.0901 * c2 - 0.1381 * s2) * gMilk, 0.0, 1.0), 0.2625 - 0.0075 * c1 - 0.038 * s1, -0.6445 + 2.1124 * c1 + 1.467 * s1, 4.8696, 0.1677);
  col = lobe(col, q, vec2(-0.1029, 0.1799), vec3(1.0, 1.0, 1.0), clamp((0.0982 - 0.0556 * c1 - 0.0669 * s1 + 0.1621 * c2 + 0.0491 * s2) * gMilk, 0.0, 1.0), 0.8515 - 0.003 * c1 + 0.0256 * s1, -1.6609 + 0.5052 * c1 - 0.8639 * s1, 8.8117, 3.2563);
  col = lobe(col, q, vec2(-0.1183, 0.0095), vec3(0.8957, 0.0, 1.0), clamp((0.2315 + 0.0283 * c1 - 0.1792 * s1 + 0.0525 * c2 - 0.0058 * s2) * gMag, 0.0, 1.0), 1.0404 + 0.0255 * c1 + 0.0648 * s1, 0.2944 + 0.4261 * c1 + 0.021 * s1, 7.7154, 2.7342);
  col = lobe(col, q, vec2(-0.0096, -0.112), vec3(0.9978, 0.9825, 1.0), clamp((0.4225 - 0.028 * c1 + 0.0834 * s1 - 0.0087 * c2 - 0.0299 * s2) * gMilk, 0.0, 1.0), 1.1017 - 0.0125 * c1 - 0.0535 * s1, 1.2303 - 0.0803 * c1 + 0.1049 * s1, 7.4737, 1.3433);
  col = lobe(col, q, vec2(-0.0013, -0.0118), vec3(1.0, 0.0, 1.0), clamp((0.3749 + 0.0286 * c1 - 0.0905 * s1 + 0.0261 * c2 + 0.0647 * s2) * gMag, 0.0, 1.0), 0.8893 + 0.0128 * c1 + 0.008 * s1, 2.407 - 0.3382 * c1 - 0.184 * s1, 11.8454, 2.9689);
  col = lobe(col, q, vec2(-0.0591, -0.04), vec3(0.6048, 0.0, 0.9436), clamp((0.0583 + 0.1944 * c1 + 0.081 * s1 - 0.0492 * c2 - 0.0097 * s2) * gBlue, 0.0, 1.0), 0.9279 - 0.0221 * c1 + 0.0464 * s1, 0.4219 + 0.4056 * c1 + 0.0254 * s1, 5.1392, 4.7201);
  col = lobe(col, q, vec2(-0.1461, 0.2701), vec3(1.0, 0.8744, 1.0), clamp((0.0218 - 0.1751 * c1 - 0.6349 * s1 + 0.0852 * c2 - 0.1146 * s2) * gMilk, 0.0, 1.0), 0.5967 - 0.0118 * c1 + 0.0106 * s1, -0.3777 - 0.1031 * c1 - 0.102 * s1, 7.6961, 2.9412);
  col = lobe(col, q, vec2(-0.0116, 0.0332), vec3(0.8317, 0.911, 0.9699), clamp(-0.0244 + 0.3141 * c1 + 0.2088 * s1 - 0.0015 * c2 + 0.0368 * s2, 0.0, 1.0), 0.8648 + 0.0048 * c1 + 0.0042 * s1, 1.7997 - 0.0232 * c1 + 0.0775 * s1, 10.2362, 3.3124);
  col = lobe(col, q, vec2(-0.0891, 0.1059), vec3(0.0, 0.0, 1.0), clamp((0.1427 - 0.0225 * c1 - 0.0441 * s1 - 0.0035 * c2 + 0.0342 * s2) * gBlue, 0.0, 1.0), 0.7083 + 0.008 * c1 - 0.0449 * s1, 2.0434 + 0.3238 * c1 + 0.0147 * s1, 6.2954, 2.0376);
  col = lobe(col, q, vec2(0.1533, 0.2048), vec3(0.559, 0.0, 1.0), clamp((0.1406 - 0.0226 * c1 - 0.0376 * s1 - 0.0417 * c2 - 0.0207 * s2) * gBlue, 0.0, 1.0), 0.4359 + 0.0041 * c1 - 0.1515 * s1, 0.0045 - 0.1162 * c1 - 0.6181 * s1, 6.7046, 2.5896);
  col = lobe(col, q, vec2(-0.1104, 0.2475), vec3(1.0, 1.0, 1.0), clamp((0.1823 + 0.0173 * c1 + 0.1609 * s1 + 0.0435 * c2 - 0.0651 * s2) * gMilk, 0.0, 1.0), 0.414 + 0.1116 * c1 - 0.0292 * s1, -1.3546 - 0.7589 * c1 - 0.4163 * s1, 6.2328, 0.8065);
  col = lobe(col, q, vec2(-0.2892, 0.3342), vec3(1.0, 0.8371, 0.9801), clamp((-0.0503 + 0.3137 * c1 - 0.2924 * s1 - 0.182 * c2 + 0.1228 * s2) * gMilk, 0.0, 1.0), 0.8435 + 0.0539 * c1 - 0.1356 * s1, -1.0423 + 0.1084 * c1 + 0.0209 * s1, 5.2535, 3.9239);
  col = lobe(col, q, vec2(-0.1549, -0.0484), vec3(1.0, 0.8269, 1.0), clamp((-0.2673 - 0.3148 * c1 - 0.9516 * s1 + 0.54 * c2 - 0.2386 * s2) * gMilk, 0.0, 1.0), 0.6065 + 0.0104 * c1 + 0.2056 * s1, -1.5903 + 0.1412 * c1 - 1.0867 * s1, 10.7865, 4.264);
  col = lobe(col, q, vec2(-0.5033, 0.1227), vec3(0.0, 0.7217, 1.0), clamp((0.1018 - 0.0682 * c1 + 0.0076 * s1 - 0.0078 * c2 + 0.0096 * s2) * gBlue, 0.0, 1.0), 0.3895 + 0.0142 * c1 - 0.0632 * s1, 2.9214 + 0.0902 * c1 + 0.1269 * s1, 6.0885, 2.204);
  col = lobe(col, q, vec2(-0.1073, -0.4397), vec3(0.6318, 0.0, 1.0), clamp((0.2339 + 0.0061 * c1 + 0.6139 * s1 - 0.0663 * c2 - 0.2181 * s2) * gBlue, 0.0, 1.0), 0.8687 - 0.0229 * c1 + 0.0298 * s1, -0.7261 + 0.3593 * c1 - 0.9485 * s1, 5.7015, 1.6817);
  col = lobe(col, q, vec2(0.0084, 0.0132), vec3(1.0, 1.0, 1.0), clamp((0.4808 - 0.0213 * c1 + 0.0009 * s1 - 0.003 * c2 + 0.0248 * s2) * gMilk, 0.0, 1.0), 1.014 - 0.0042 * c1 - 0.0035 * s1, -2.0076 - 2.4578 * c1 - 3.0828 * s1, 16.1851, 0.0374);
  return col;
}


// Turn the hue by a radians, keeping lightness.
vec3 hueTurn(vec3 c, float a) {
  const vec3 k = vec3(0.57735);
  float ca = cos(a);
  float sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

// The centre of the glass in the sparkles' own coordinates (see qs in main).
const vec2 SPARK_C = vec2(0.0, 0.0994);

// One sparkle. It starts at 'at' (its place in the reference) and is carried round the centre
// of the glass by the swirl: 'turns' is how far round it goes per loop of the interior, and it
// breathes in and out a little on the way, so the nine never move as one sheet. uDrift is kept
// below 80 pi by the caller; every rate here is a multiple of 1/40, so that wrap is seamless.
float sparkle(vec2 q, vec2 at, float rad, float w, float turns, float off) {
  vec2 b = at - SPARK_C;
  float a = turns * uDrift + 0.22 * sin(0.5 * uDrift + off);
  float ca = cos(a);
  float sa = sin(a);
  b = vec2(b.x * ca - b.y * sa, b.x * sa + b.y * ca) * (1.0 + 0.1 * sin(0.75 * uDrift + off * 1.7));
  vec2 d = (q - SPARK_C - b) / rad;
  return exp(-dot(d, d)) * w;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float px = 2.0 / uRes.y;

  // The glass is 0.517 of the canvas across (measured: 185 px in a 358 px frame), in the
  // centre of the canvas. The clamp bounds the silhouette, so the orb itself can never come
  // near the canvas edge.
  float R = 0.5173 * clamp(uScale, 0.5, 1.06);
  vec2 c = uOffset;
  vec2 q = (p - c) / R;
  float r = length(q);

  // ---- glow: a soft halo behind the glass, the same all the way round ----
  // It starts at the rim (so it follows the orb as it breathes), is strongest there at about
  // a third cover, and thins out to exactly zero 0.58 resting radii further out: a hint of
  // light behind the marble, not a pool of it.
  float past = (length(p - c) - R) / 0.5173;
  float ga = pow(clamp(1.0 - past / 0.58, 0.0, 1.0), 2.4) * 0.16 * clamp(uGlow, 0.0, 1.3);
  // Guarantee: the glow never reaches the canvas edge. The mask is 1 in the middle and exactly
  // 0 from 0.86 outward, which leaves a fully transparent band of 7% of the canvas on every
  // side. The glow already ends before it, so it only ever trims a faint tail of a fully
  // enlarged orb.
  float edgeD = length(max(abs(p) - 0.5, 0.0)) + 0.5;
  ga *= 1.0 - smoothstep(0.74, 0.86, edgeD);
  vec3 glowCol = mix(uGlowCol, uErrCol, uErr * 0.7);

  // ---- marble interior ----
  vec3 col = marbleInterior(q, uPhase, uBlue, uMagenta, uMilk);
  col = hueTurn(col, uHue);

  // Connecting: a bright arc orbiting just inside the rim.
  float arc = pow(0.5 + 0.5 * cos(atan(q.y, q.x) - uArcPhase), 12.0) * smoothstep(0.7, 0.96, r);
  col = mix(col, vec3(0.97, 0.86, 1.0), arc * uArc * 0.6);

  col = mix(col, uErrCol * (0.75 + 0.3 * (1.0 - r * r)), uErr * 0.55);
  col *= uBright;

  // Sparkles inside the glass (starting places measured from the reference, y up). The larger,
  // brighter ones read as near the surface and the small faint ones as deeper inside; the deep
  // ones are carried round faster, as the middle of a stirred liquid is.
  // The sparkle positions were measured from a point 0.0497 of the canvas below the centre
  // of the glass, with 0.5 as the unit, on the marble at its resting size. q is in radii of
  // the marble as it is now, so the sparkles (their places and their size) shrink and grow
  // with the glass and always stay inside it.
  vec2 qs = q * (0.5173 / 0.5) + SPARK_C;
  float sr = max(0.04, 1.2 * px / (0.5 * clamp(uScale, 0.5, 1.06)));
  float tw = 0.85 + 0.15 * sin(uTwinkle);
  float sp = 0.0;
  sp += sparkle(qs, vec2(0.07, 0.64), sr, 1.35, 0.25, 0.0);
  sp += sparkle(qs, vec2(-0.22, 0.63), sr * 1.1, 1.0, 0.2, 1.3);
  sp += sparkle(qs, vec2(0.17, 0.61), sr * 0.8, 0.7 * tw, 0.3, 2.1);
  sp += sparkle(qs, vec2(0.12, 0.29), sr * 0.9, 0.8, 0.45, 3.4);
  sp += sparkle(qs, vec2(0.50, 0.23), sr, 1.25 * tw, 0.275, 4.2);
  sp += sparkle(qs, vec2(-0.59, 0.18), sr * 0.9, 0.75, 0.225, 5.0);
  sp += sparkle(qs, vec2(0.63, 0.14), sr * 0.8, 0.65 * tw, 0.35, 0.7);
  sp += sparkle(qs, vec2(-0.03, 0.13), sr * 0.9, 1.0, 0.6, 2.8);
  sp += sparkle(qs, vec2(0.07, -0.08), sr, 1.3 * tw, 0.5, 5.6);
  col = mix(col, vec3(1.0, 0.93, 1.0), clamp(sp * uSpark, 0.0, 1.0) * 0.8);

  col = clamp(col, 0.0, 1.0);

  // Soft edge, about two pixels, as in the reference.
  float aa = px / R;
  float a = 1.0 - smoothstep(1.0 - 1.4 * aa, 1.0 + 0.6 * aa, r);

  vec3 outCol = col * a + glowCol * ga * (1.0 - a);
  float outA = a + ga * (1.0 - a);
  gl_FragColor = vec4(outCol, outA);
}
`;
