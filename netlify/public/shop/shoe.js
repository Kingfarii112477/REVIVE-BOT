/**
 * The hero of the shop: a 3D shoe floating in a black studio, in front of the REVIVE logo.
 * Plain WebGL 2, no library: the code, the mesh and the pictures together are about 115 kB.
 *
 * The shoe is a mesh traced from img/hero.webp (tools/hero-shoe/build.py). start() fails when WebGL 2 is missing or only
 * runs in software; the page then shows the photo. ?soft3d in the address allows software drawing, for tests.
 */
const TAU = Math.PI * 2;
const REST = { pitch: 0.05, turn: TAU / 15, wait: 2.5 }; // resting angle, one turn in 15 s, seconds until it turns by itself again
const LIMIT = [-0.42, 0.95];
const FLOOR = -1.02; // top of the stage under the shoe
const SPARKS = [[.402, .649], [.599, .651], [.361, .427], [.361, .498], [.577, .546], [.658, .692], [.147, .475], [.352, .146], [.43, .122], [.561, .118], [.862, .664]]; // corners of the logo

const STUDIO = `
uniform vec3 uKey; uniform float uLight;
// Large soft lights: from above, a cool one behind on the left, a violet-white one behind on the right, front and floor.
struct Lamp { vec3 d; float s; vec3 c; };
Lamp lamp(int i) {
  if (i == 0) return Lamp(uKey, 6.5, vec3(1.0, 1.02, 1.06) * 13.0);
  if (i == 1) return Lamp(normalize(vec3(-.86, .30, -.52)), 15.0, vec3(.66, .80, 1.12) * 46.0);
  if (i == 2) return Lamp(normalize(vec3(.88, .24, -.50)), 15.0, vec3(.84, .80, 1.12) * 38.0);
  if (i == 3) return Lamp(normalize(vec3(-.25, .28, 1.0)), 2.6, vec3(.92, .96, 1.05) * .85);
  return Lamp(normalize(vec3(.05, -1., .25)), 2.6, vec3(.62, .70, 1.05) * .8);
}
vec3 film(vec3 x) { x *= uLight; x = x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14); return pow(clamp(x, 0., 1.), vec3(1. / 2.2)); }
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5; }`;

const SHOE_VS = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=2) in vec4 aV; layout(location=3) in vec2 aT;
uniform mat4 uVP; uniform mat3 uM; uniform float uY; uniform float uMirror;
out vec3 vP, vN, vW; out vec4 vV; out vec2 vT; flat out int vMat;
void main() {
  vP = aP; vN = aN.xyz; vMat = int(aN.w * 127. + .5); vV = aV * 1.6; vT = aT;
  vec3 w = uM * aP; w.y += uY; vW = w;
  if (uMirror > 0.) w.y = 2. * ${FLOOR.toFixed(2)} - w.y;
  gl_Position = uVP * vec4(w, 1.);
}`;

const SHOE_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 vP, vN, vW; in vec4 vV; in vec2 vT; flat in int vMat; out vec4 o;
uniform mat3 uM; uniform vec3 uCam; uniform float uMirror; uniform sampler2D uTrace, uKnit;
${STUDIO}
vec2 px(vec3 p) { return vec2(p.x * 400. + 704., 352. - p.y * 400.); }
vec3 trace(vec2 q) { return texture(uTrace, (q - vec2(48., 40.)) / (1.28 * vec2(1024., 512.))).rgb; }
// a thin line where the map crosses the middle; it gets wider and fainter, not broken, when it is smaller than a pixel
float seam(float v) { float w = max(.072, fwidth(v) * .9); return exp(-pow((v - .5) / w, 2.)) * min(1., .1 / w); }
void main() {
  vec3 n = normalize(vN), g = n; vec3 alb = vec3(.02); float rough = .8, F0 = .04, sheen = 0., open = 1.;
  bool wall = vMat == 0 && vT.y < .868;
  if (vMat <= 1) {                                   // upper and tongue: knitted mesh, laid on from three sides
    float s = 400. / 18.; vec3 w = pow(abs(n), vec3(5.)); w /= w.x + w.y + w.z;
    vec4 kz = texture(uKnit, vP.xy * s), ky = texture(uKnit, vP.xz * s), kx = texture(uKnit, vP.zy * s);
    vec4 k = kz * w.z + ky * w.y + kx * w.x;
    vec3 bump = vec3((kz.xy - .5) * w.z, 0.) + vec3((ky.x - .5) * w.y, 0., (ky.y - .5) * w.y) + vec3(0., (kx.y - .5) * w.x, (kx.x - .5) * w.x);
    float cloth = 1.;
    if (wall) {
      vec2 q = px(vP); vec3 t = trace(q), tx = trace(q + vec2(3., 0.)) - trace(q - vec2(3., 0.)), ty = trace(q + vec2(0., 3.)) - trace(q - vec2(0., 3.));
      float aa = max(fwidth(t.r), .004), on = smoothstep(.5 - aa, .5 + aa, t.r) * smoothstep(.25, .5, abs(n.z) + abs(n.x) + .35);
      cloth = 1. - on;
      float lip = seam(t.r); vec2 slope = vec2(tx.r, -ty.r) * lip * 9.;
      float fold = seam(t.g); slope += vec2(tx.g, -ty.g) * fold * 7.; open *= 1. - .55 * fold * on - .35 * lip * cloth;
      vec2 m = q; if (vP.z < 0.) m.x = 2. * 1238. - m.x;   // the R reads the right way round on both sides
      float r = trace(m).b, ra = max(fwidth(r), .01), R = smoothstep(.5 - ra, .5 + ra, r) * step(1160., q.x) * smoothstep(.35, .6, abs(n.z));
      n = normalize(n + vec3(-slope, 0.));
      alb = mix(alb, vec3(.019, .0195, .021), on); rough = mix(rough, .46, on);
      alb = mix(alb, vec3(.34, .35, .38), R); rough = mix(rough, .3, R); F0 = mix(F0, .5, R); cloth *= 1. - R;
    } else if (vMat == 0) cloth = .35;
    n = normalize(n + bump * 1.5 * cloth);
    alb = mix(alb, vec3(.021, .0215, .024) * (.35 + 1.05 * k.z), cloth); open *= mix(1., .3 + .85 * k.z, cloth); sheen = cloth; F0 = mix(F0, .013, cloth);
  } else if (vMat == 2 || vMat == 7) { alb = vec3(vMat == 2 ? .026 : .02); rough = vMat == 2 ? .30 : .38; }
  else if (vMat == 3) {                              // outsole: rubber with grip lines
    vec2 q = vP.xz * 11.; q.y = abs(q.y) + q.x * .0; float z = abs(fract(q.x * .5 + abs(fract(q.y * .5) - .5) * .9) - .5) * 2., d = fwidth(z);
    float cut = smoothstep(.62 - d, .74 + d, z) * smoothstep(.5, .9, -n.y); alb = vec3(.013); rough = .62; open *= 1. - .72 * cut;
  } else if (vMat == 4) {                            // laces: braided
    float a = vT.y * TAU_, b = sin(vT.x * 210. + a * 3.) * sin(vT.x * 210. - a * 3.); float f = clamp(1.6 - fwidth(vT.x) * 210., 0., 1.);
    alb = vec3(.024, .0245, .027); rough = .72; F0 = .02; open *= 1. + .32 * b * f; sheen = .7;
  } else if (vMat == 5) { alb = vec3(.05); rough = .28; F0 = .42; }
  else { alb = vec3(.011); rough = .9; }
  vec3 V = normalize(uCam - (uMirror > 0. ? vec3(vW.x, 2. * ${FLOOR.toFixed(2)} - vW.y, vW.z) : vW)), N = normalize(uM * n), G = normalize(uM * g);
  if (uMirror > 0.) V.y = -V.y;
  if (dot(G, V) < 0. && vMat == 6) { N = -N; }
  float nv = clamp(dot(N, V), .04, 1.), a2 = rough * rough; a2 *= a2; float lob = 2. / a2 / (4. * nv);
  vec3 R = reflect(-V, N), col = vec3(0.); float fres = F0 + (1. - F0) * pow(1. - nv, 5.) * (1. - rough * .55);
  for (int i = 0; i < 5; i++) {
    Lamp l = lamp(i); vec3 od = l.d * uM; float vis = clamp(vV.x + dot(vV.yzw, od), 0., 1.) * open; if (i > 2) vis = clamp(vV.x * 1.5, 0., 1.) * open;
    float c = dot(N, l.d), soft = 1.6 / sqrt(l.s); float e = c > 0. ? (c + soft * .25 * exp(-c * 6.)) : max(0., soft * .25 + c * .5);
    col += alb * l.c * (2. / l.s) * e * vis;
    float hs = lob * l.s / (lob + l.s); col += fres * l.c * (lob / (lob + l.s)) * exp(hs * (dot(R, l.d) - 1.)) * vis * smoothstep(-.12, .1, dot(G, l.d) + .1);
    col += sheen * .012 * l.c * (2. / l.s) * pow(1. - nv, 3.) * smoothstep(-.3, .6, c) * vis;
  }
  col *= .245;
  if (uMirror > 0.) { float h = vW.y - ${FLOOR.toFixed(2)}; if (h < 0.) discard; o = vec4(col, exp(-h * 1.5)); return; }
  o = vec4(film(col) + grain(gl_FragCoord.xy) / 255., 1.);
}`.replace('TAU_', TAU.toFixed(5));

const ROOM_VS = `#version 300 es
out vec2 q; void main() { q = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); gl_Position = vec4(q, .99999, 1.); }`;

const ROOM_FS = `#version 300 es
precision highp float; in vec2 q; out vec4 o;
uniform mat4 uInv; uniform vec3 uCam; uniform sampler2D uLogo, uMirrorTex; uniform vec4 uLogoAt; uniform vec2 uYaw; uniform float uSweep, uPulse, uShow, uReflect, uLift, uEdge; uniform vec3 uSpark[3];
${STUDIO}
float tile(vec2 u, float k) { vec2 c = clamp(u, .002, .998); return texture(uLogo, vec2((c.x + k) / 3., c.y)).r; }
void main() {
  vec4 far = uInv * vec4(q, 1., 1.); vec3 rd = normalize(far.xyz / far.w - uCam), c = vec3(0.);
  // air in the light from above
  vec3 p = uCam + rd * ((-.7 - uCam.z) / rd.z); float w = .55 + (4.6 - p.y) * .42, cone = exp(-pow((p.x - uKey.x * .6) / w * 1.75, 2.)) * smoothstep(-1.6, 3.4, p.y);
  c += vec3(.62, .72, 1.) * (cone * .05 * smoothstep(1.02, .72, q.y) + .007 * exp(-dot(p.xy - vec2(0., -.2), p.xy - vec2(0., -.2)) * .22)) * uKeyOn();
  // the logo, on its own plane behind the shoe
  vec3 b = uCam + rd * ((uLogoAt.z - uCam.z) / rd.z); vec2 u = (b.xy - uLogoAt.xy) / uLogoAt.w * vec2(1., -1.) + .5;
  vec2 fade = smoothstep(vec2(-.32), vec2(0.), u) * smoothstep(vec2(1.32), vec2(1.), u);
  if (u.x > -.3 && u.x < 1.3 && u.y > -.3 && u.y < 1.3) {
    bool in_ = u.x > 0. && u.x < 1. && u.y > 0. && u.y < 1.; float s = in_ ? tile(u, 0.) : 0., g = tile(u, 2.) * fade.x * fade.y, e = 1.6 / 1024.;
    vec2 d = in_ ? vec2(tile(u + vec2(e, 0.), 1.) - tile(u - vec2(e, 0.), 1.), tile(u + vec2(0., e), 1.) - tile(u - vec2(0., e), 1.)) : vec2(0.);
    vec3 n = normalize(vec3(-d.x, d.y, .20)); float along = u.x * .86 + u.y * .5, band = exp(-pow((along - uSweep) * 9., 2.)), thin = exp(-pow((along - uSweep) * 34., 2.));
    float face = .10 + .20 * smoothstep(.85, .15, u.y) + .07 * sin(u.x * 9. + u.y * 13. + uSweep * 1.7);
    vec3 m = vec3(.80, .85, .95) * (face + .75 * max(n.y, 0.) + .10 * max(-n.y, 0.)) + vec3(.22, .42, 1.) * max(-n.x, 0.) * .62 + vec3(.52, .34, 1.) * max(n.x, 0.) * .52;
    m += vec3(.92, .96, 1.) * (band * .55 + thin * .9) * (.6 + .4 * n.y);
    c = mix(c, m * uPulse * .58, s * uShow);
    c += (vec3(.30, .42, .86) * g * .072 + vec3(.55, .68, 1.) * g * band * .30) * uPulse * uShow;
    for (int i = 0; i < 3; i++) { vec2 z = (u - uSpark[i].xy) * 1024.; float r = length(z), star = exp(-abs(z.x) * .055 - abs(z.y) * .9) + exp(-abs(z.y) * .055 - abs(z.x) * .9) + exp(-r * .16) * 1.3; c += vec3(.86, .93, 1.) * star * uSpark[i].z * uShow; }
  }
  // round stage and floor
  const float R = 1.92, T = ${FLOOR.toFixed(2)}, B = T - .13;
  float t = (T - uCam.y) / rd.y; vec3 h = uCam + rd * t; float r = length(h.xz), aa = min(fwidth(r), .05) + 1e-4;
  float tf = (B - uCam.y) / rd.y; vec3 f = uCam + rd * tf; float rf = length(f.xz);
  float ang = f.x / max(rf, 1e-3); vec3 ring = mix(vec3(.62, .78, 1.15), vec3(.58, .46, 1.12), smoothstep(.6, 1., abs(ang)));
  if (rd.y < 0.) {
    float out_ = max(rf - R, 0.); vec3 fl = mix(ring, vec3(.5, .6, .92), .6) * (.032 * exp(-out_ * 3.4) + .014 * exp(-out_ * .9)) * smoothstep(-3.4, .6, f.z); float streak = exp(-out_ * 1.15) * (exp(-pow((abs(ang) - .93) * 7., 2.)) * .05 + exp(-pow((abs(ang) - .42) * 6., 2.)) * .035);
    c = mix(c, vec3(0.), smoothstep(-6., 0., f.z) * .55) ; c += (fl + ring * streak * smoothstep(-2.6, .9, f.z)) * uKeyOn();
    // side wall
    float a = dot(rd.xz, rd.xz), k = dot(uCam.xz, rd.xz), dsc = k * k - a * (dot(uCam.xz, uCam.xz) - R * R);
    if (dsc > 0.) { float ts = (-k - sqrt(dsc)) / a; float y = uCam.y + rd.y * ts; if (y < T && y > B) { float v = (y - B) / (T - B); vec3 e = ring * (.045 + .55 * exp(-(1. - v) * 13.) + .14 * exp(-pow((v - .14) * 13., 2.))); float x = (uCam.x + rd.x * ts) / R; c = (vec3(.006) + e * (.35 + .65 * (exp(-pow(x * 2.2, 2.)) + smoothstep(.55, 1., abs(x))))) * uKeyOn(); } }
    float in2 = r < R + aa ? smoothstep(R + aa, R - aa, r) : 0.;
    if (in2 > 0.) {
      vec2 s = vec2(h.x * uYaw.x - h.z * uYaw.y, h.x * uYaw.y + h.z * uYaw.x); float sh = exp(-(s.x * s.x / 1.4 + s.y * s.y / .2)) * uLift;
      vec3 top = vec3(.0045, .005, .0065) + vec3(.70, .80, 1.) * .115 * exp(-r * r * .85) * (1. - .88 * sh) * uKeyOn();
      if (uReflect > 0.) { vec2 uv = q * .5 + .5; vec4 m = vec4(0.); float bl = .0035; m += texture(uMirrorTex, uv) * .36; m += texture(uMirrorTex, uv + vec2(bl, 0.)) * .16; m += texture(uMirrorTex, uv - vec2(bl, 0.)) * .16; m += texture(uMirrorTex, uv + vec2(0., bl)) * .16; m += texture(uMirrorTex, uv - vec2(0., bl)) * .16;
        top = top * (1. - m.a * .55) + m.rgb / (1. + m.rgb * 5.) * .62; }
      float a2 = h.x / max(r, 1e-3); vec3 rg = mix(vec3(.62, .78, 1.15), vec3(.58, .46, 1.12), smoothstep(.6, 1., abs(a2)));
      float edge = exp(-pow((R - r - .035) / (.012 + aa), 2.)); top += rg * (edge * (.55 + .45 * smoothstep(-1., 1., h.z)) + .06 * exp(-(R - r) * 5.)) * uKeyOn();
      c = mix(c, top, in2);
    }
  }
  float vg = smoothstep(1., uEdge, abs(q.x)) * smoothstep(1., .82, -q.y);
  o = vec4(film(c * vg) + grain(gl_FragCoord.xy) / 255., 1.);
}`.replaceAll('uKeyOn()', 'uLightOn').replace('uniform float uSweep', 'uniform float uLightOn, uSweep');

// ---------------------------------------------------------------- small maths
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Camera that looks along -z and down a little, always at the shoe: moving it sideways only shifts what is behind the shoe. */
function camera(cam, down, fov, aspect, far) {
  const f = 1 / Math.tan(fov / 2); const n = 1; const z = 60; const c = Math.cos(down); const s = Math.sin(down); const side = -cam[0] * f / aspect / far;
  const view = new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, -cam[0], -c * cam[1] + s * cam[2], -s * cam[1] - c * cam[2], 1]);
  const proj = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, side, 0, (z + n) / (n - z), -1, 0, 0, 2 * z * n / (n - z), 0]);
  const back = new Float32Array([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, cam[0], cam[1], cam[2], 1]);
  const lens = new Float32Array([aspect / f, 0, 0, 0, 0, 1 / f, 0, 0, 0, 0, 0, (n - z) / (2 * z * n), aspect / f * side, 0, -1, (z + n) / (2 * z * n)]);
  return { vp: mul(proj, view), inv: mul(back, lens) };
}

/** Unpacks the mesh: grids stored as differences. Normals come from the grid itself. */
function unpack({ parts, data }) {
  const bin = atob(data); const raw = new Uint8Array(bin.length); for (let i = 0; i < raw.length; i++) raw[i] = bin.charCodeAt(i);
  const total = parts.reduce((s, [u, v]) => s + u * v, 0); const buf = new ArrayBuffer(total * 24); const F = new Float32Array(buf); const B = new Int8Array(buf); const H = new Uint16Array(buf); const index = [];
  let lo = 0; let small = total * 6; let base = 0;
  for (const [nu, nv, wu, wv, mat, sign] of parts) {
    const n = nu * nv; const pos = [0, 1, 2].map((k) => { const a = new Int32Array(n); for (let i = 0; i < n; i++) { const z = raw[lo + k * n + i] | (raw[total * 3 + lo + k * n + i] << 8); a[i] = (z >>> 1) ^ -(z & 1); } return a; });
    const vis = [0, 1, 2, 3].map((k) => { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = (raw[small + k * n + i] << 24) >> 24; return a; });
    for (const a of [...pos, ...vis]) { for (let i = 0; i < nu; i++) for (let j = 1; j < nv; j++) a[i * nv + j] += a[i * nv + j - 1]; for (let i = nv; i < n; i++) a[i] += a[i - nv]; }
    const at = (i, j) => { const u = wu ? (i + nu) % nu : clamp(i, 0, nu - 1); const v = wv ? (j + nv) % nv : clamp(j, 0, nv - 1); return u * nv + v; };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const k = i * nv + j; const a = at(i + 1, j); const b = at(i - 1, j); const c = at(i, j + 1); const d = at(i, j - 1); const o = (base + k) * 6;
      const e = pos.map((p) => p[a] - p[b]); const f = pos.map((p) => p[c] - p[d]); const m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; const l = (Math.hypot(...m) || 1) * sign;
      for (let x = 0; x < 3; x++) { F[o + x] = pos[x][k] / 2047.5; B[o * 4 + 12 + x] = Math.round(m[x] / l * 127); }
      B[o * 4 + 15] = mat; for (let x = 0; x < 4; x++) B[o * 4 + 16 + x] = clamp(vis[x][k] * 2, -127, 127);
      H[o * 2 + 10] = i / nu * 65535; H[o * 2 + 11] = j / nv * 65535;
      if ((wu || i < nu - 1) && (wv || j < nv - 1)) { const p = base + k; const q = base + at(i + 1, j); const r = base + at(i, j + 1); const s = base + ((i + 1) % nu) * nv + ((j + 1) % nv); index.push(p, q, r, r, q, s); }
    }
    lo += n * 3; small += n * 4; base += n;
  }
  return { buf, index: new Uint16Array(index) };
}

/** One repeat of the knitted fabric: slope in x and y, height. */
function knit() {
  const n = 64; const h = (x, y) => { let v = 1; for (const [a, b] of [[0, 0], [.5, .5]]) { const u = ((x / n - a + 1.5) % 1) - .5; const w = ((y / n - b + 1.5) % 1) - .5; v -= Math.exp(-((u + w * .35) ** 2 / .022 + w * w / .011)) * .95; } return v * (.9 + .1 * Math.cos(x / n * TAU * 4)); };
  const o = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4; o[i] = clamp(127.5 - (h(x + 1, y) - h(x - 1, y)) * 420, 0, 255); o[i + 1] = clamp(127.5 - (h(x, y + 1) - h(x, y - 1)) * 420, 0, 255); o[i + 2] = clamp(h(x, y), 0, 1) * 255; o[i + 3] = 255; }
  return { n, o };
}
const picture = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };

// ---------------------------------------------------------------- graphics
function renderer(canvas, files) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !/[?&]soft3d/.test(location.search) });
  if (!gl) throw new Error('WebGL 2 is not available');
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n'));
    const at = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const { name } = gl.getActiveUniform(p, i); at[name.replace('[0]', '')] = gl.getUniformLocation(p, name); }
    return { p, at };
  };
  const shoe = program(SHOE_VS, SHOE_FS); const room = program(ROOM_VS, ROOM_FS);
  const texture = (unit, fill, wrap, mips = true) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); fill();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    const ext = mips && gl.getExtension('EXT_texture_filter_anisotropic'); if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  };
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const k = knit();
  texture(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, files.trace), gl.CLAMP_TO_EDGE, false);
  texture(1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, k.n, k.n, 0, gl.RGBA, gl.UNSIGNED_BYTE, k.o), gl.REPEAT);
  texture(2, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, files.logo), gl.CLAMP_TO_EDGE);
  const mirror = texture(3, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null), gl.CLAMP_TO_EDGE, false);
  const { buf, index } = files.mesh; const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STATIC_DRAW);
  [[3, gl.FLOAT, false, 0], [4, gl.BYTE, true, 12], [4, gl.BYTE, true, 16], [2, gl.UNSIGNED_SHORT, true, 20]].forEach(([n, type, norm, off], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, 24, off); });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
  const fbo = gl.createFramebuffer(); const rb = gl.createRenderbuffer(); let fw = 0; let fh = 0;
  const empty = gl.createVertexArray();

  return {
    draw(s) {
      const w = canvas.width; const h = canvas.height; const cam = camera(s.cam, s.down, s.fov, w / h, s.cam[2]);
      const shared = ({ at }) => { gl.uniform3fv(at.uKey, s.key); gl.uniform3fv(at.uCam, s.cam); gl.uniform1f(at.uLight, s.light); };
      const drawShoe = (m) => { gl.useProgram(shoe.p); shared(shoe); const { at } = shoe; gl.uniformMatrix4fv(at.uVP, false, cam.vp); gl.uniformMatrix3fv(at.uM, false, s.m); gl.uniform1f(at.uY, s.y); gl.uniform1f(at.uMirror, m); gl.uniform1i(at.uTrace, 0); gl.uniform1i(at.uKnit, 1); gl.bindVertexArray(vao); gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0); };
      gl.enable(gl.DEPTH_TEST);
      if (s.reflect && s.fade > 0) {
        const mw = Math.max(64, Math.round(w * .42)); const mh = Math.max(64, Math.round(h * .42));
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        if (mw !== fw || mh !== fh) {
          fw = mw; fh = mh; gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, mirror); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, fw, fh);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mirror, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
        }
        gl.viewport(0, 0, fw, fh); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); drawShoe(1); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(room.p); shared(room); const { at } = room; gl.bindVertexArray(empty); gl.depthMask(false);
      gl.uniformMatrix4fv(at.uInv, false, cam.inv); gl.uniform1i(at.uLogo, 2); gl.uniform1i(at.uMirrorTex, 3); gl.uniform4fv(at.uLogoAt, s.logo); gl.uniform2f(at.uYaw, Math.cos(s.yaw), Math.sin(s.yaw));
      gl.uniform1f(at.uSweep, s.sweep); gl.uniform1f(at.uPulse, s.pulse); gl.uniform1f(at.uShow, s.show); gl.uniform1f(at.uLightOn, s.on); gl.uniform1f(at.uReflect, s.reflect && s.fade > 0 ? 1 : 0); gl.uniform1f(at.uLift, s.fade); gl.uniform1f(at.uEdge, w / h > .95 ? .68 : .82); gl.uniform3fv(at.uSpark, s.sparks);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);
      if (s.fade > 0) drawShoe(0);
    },
    free() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

// ---------------------------------------------------------------- the experience
/**
 * flat() shows the photo instead, when the phone gives up on 3D later on.
 * fit: how much of the scene fits in the stage, across and up. nap: seconds without a touch after which the shoe stands still (the dashboard stays open all day).
 */
export async function start(stage, flat, { fit = [4.6, 5.5], nap = Infinity } = {}) {
  const [mesh, trace, logo] = await Promise.all([import('./shoe-mesh.js').then(unpack), picture('/shop/img/shoe-trace.webp'), picture('/shop/img/logo-3d.webp')]);
  const files = { mesh, trace, logo };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const grab = stage.querySelector('.grab'); const hint = stage.querySelector('.hint'); const move = stage.querySelector('.move');
  let canvas; let view; let lost = 0; let over = false; let begun = false;
  const open = () => {
    const c = document.createElement('canvas'); c.setAttribute('aria-hidden', 'true');
    view = renderer(c, files); canvas = c;
    c.addEventListener('webglcontextlost', (e) => { // the phone took the graphics memory back
      e.preventDefault(); if (canvas !== c || !view) return;
      close(); lost++; if (lost > 3) { over = true; flat(); } else setTimeout(wake, 300);
    });
    stage.prepend(c);
  };
  const close = () => { const v = view; const c = canvas; view = null; canvas = null; c?.remove(); v?.free(); };

  // angles and speeds; `auto` blends between the customer's hand (0) and turning by itself (1)
  const a = { yaw: 0, pitch: REST.pitch, vYaw: 0, vPitch: 0, auto: calm ? 0 : 1, still: REST.wait + 1, held: false, tiltX: 0, tiltY: 0, toX: 0, toY: 0 };
  let level = (navigator.deviceMemory && navigator.deviceMemory <= 3) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ? 1 : 0;
  const SCALE = [2, 1.5, 1.15, .85];
  let clock = calm ? 9 : 0; let last = 0; let was = 0; let settled = false; const times = []; let seen = false; let frame = 0; let sweep = -0.6; let rest = 1.2; let dirty = true;
  const sparks = new Float32Array(9); const spark = [0, 1, 2].map((i) => ({ at: 2.4 + i * 1.9, life: 0, k: i }));

  let w = stage.clientWidth || 390; let h = stage.clientHeight || 450;
  function size() {
    const d = Math.min(devicePixelRatio || 1, SCALE[level]); const cw = Math.round(w * d); const ch = Math.round(h * d);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    return w / h;
  }
  const ease = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

  function step(dt) {
    clock += dt;
    if (!a.held) {
      a.still += dt; const drag = Math.exp(-dt * 1.7); a.vYaw *= drag; a.vPitch *= Math.exp(-dt * 4);
      const want = !calm && a.still > REST.wait && a.still < nap ? 1 : 0; a.auto += (want - a.auto) * (1 - Math.exp(-dt / (want ? 1.1 : .12)));
      a.yaw += (a.vYaw + REST.turn * a.auto) * dt; a.pitch = clamp(a.pitch + a.vPitch * dt, ...LIMIT);
      a.pitch += (REST.pitch - a.pitch) * (1 - Math.exp(-dt * .9 * a.auto));
    }
    const f = 1 - Math.exp(-dt * 7); a.tiltX += (a.toX - a.tiltX) * f; a.tiltY += (a.toY - a.tiltY) * f;
    // light runs over the logo, then a pause of random length
    sweep += dt * .62; if (sweep > 1.75) { rest -= dt; if (rest < 0) { sweep = -.35; rest = 1.5 + Math.random() * 4; } }
    spark.forEach((s, i) => { s.life += dt; if (s.life > s.at) { s.life = 0; s.at = 2.6 + Math.random() * 4.5; s.k = Math.floor(Math.random() * SPARKS.length); } const [u, v] = SPARKS[s.k]; sparks.set([u, v, calm ? 0 : Math.exp(-(((s.life - .45) / .2) ** 2)) * .9], i * 3); });
  }
  function paint() {
    const aspect = size(); const t = clock; const on = ease((t - .15) / 1.3); const fade = ease((t - .35) / 1.2); const yaw = a.yaw + a.tiltX * .42; const pitch = a.pitch + a.tiltY * .2;
    const fov = .42; const d = Math.max(fit[0] / aspect, fit[1]) / 2 / Math.tan(fov / 2);
    const cy = Math.cos(yaw); const sy = Math.sin(yaw); const cp = Math.cos(pitch); const sp = Math.sin(pitch); const cam = [a.tiltX * .35, 1.75 - a.tiltY * .15, d];
    const key = [.10 + Math.sin(yaw) * .10, 1, .42 + Math.cos(yaw) * .06]; const l = Math.hypot(...key);
    view.draw({ cam, down: Math.atan2(1.55, d), fov, yaw, key: key.map((x) => x / l), light: .25 + .95 * fade, on, fade: fade > .002 ? fade : 0, reflect: level < 2,
      m: new Float32Array([cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]), y: .02 + (calm ? 0 : Math.sin(t * 1.15) * .032) - (1 - fade) * .12,
      logo: [0, .70, -2.3, 5.95], sweep, pulse: calm ? 1 : .94 + .10 * Math.sin(t * .9) + .03 * Math.sin(t * 2.3), show: ease((t - .5) / 1.6), sparks });
  }
  function loop(now) {
    frame = 0; if (!view || !seen || document.hidden) return;
    const idle = a.still > 60; if (now - last < (idle ? 30 : 9)) { frame = requestAnimationFrame(loop); return; } // half speed when nobody touches it for a minute
    const dt = Math.min(.05, (now - last) / 1000 || .016); const real = now - last; last = now;
    const busy = (!calm && a.still < nap + 4) || a.held || dirty || Math.abs(a.vYaw) > .01 || Math.abs(a.vPitch) > .01 || Math.abs(a.toX - a.tiltX) + Math.abs(a.toY - a.tiltY) > .004;
    if (busy) { step(dt); paint(); dirty = false; }
    // A phone that cannot keep up gets fewer pixels, not a jerky shoe. When that does not help (battery saver runs at 30), the pixels come back.
    if (busy && !idle && !settled && times.push(real) === 40) {
      const usual = times.sort((p, q) => p - q)[20]; times.length = 0;
      if (was && usual > was * .88) { level--; settled = true; } else if (usual > 22 && level < 3) { was = usual; level++; } else was = 0;
    }
    frame = requestAnimationFrame(loop);
  }
  function wake() {
    if (!begun || !seen || document.hidden || frame || over) return;
    clearTimeout(parked); if (!view) { try { open(); } catch { over = true; flat(); return; } }
    if (a.still > nap) a.still = REST.wait + 1;
    last = performance.now(); times.length = 0; dirty = true; frame = requestAnimationFrame(loop);
  }

  // ---------------- hand
  const used = () => { if (hint.classList.contains('done')) return; hint.classList.add('done'); setTimeout(() => move.classList.add('done'), move.classList.contains('ask') ? 8000 : 0); };
  let id = null; let x = 0; let y = 0; let at = 0; let whole = false; let far = 0; let tall = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (id !== null || e.button || e.target.closest('button')) return;
    id = e.pointerId; x = e.clientX; y = e.clientY; at = e.timeStamp; far = 0; tall = 0; whole = e.pointerType === 'mouse' || e.target === grab;
    a.held = true; a.auto = 0; a.vYaw = 0; a.vPitch = 0; stage.classList.add('held'); try { stage.setPointerCapture(id); } catch { /* the pointer is gone already */ }
  });
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - x; const dy = e.clientY - y; const dt = Math.max(.004, (e.timeStamp - at) / 1000); x = e.clientX; y = e.clientY; at = e.timeStamp; far += Math.abs(dx); tall += Math.abs(dy);
    const k = 4.4 / Math.min(520, w); const mix = Math.min(1, dt / .05); a.yaw += dx * k; a.vYaw += (clamp(dx * k / dt, -16, 16) - a.vYaw) * mix;
    if (whole) {
      const want = a.pitch + dy * .0085; a.pitch = clamp(want, ...LIMIT); a.vPitch += (clamp(dy * .0085 / dt, -4, 4) - a.vPitch) * mix;
      // At the end of the vertical range a straight swipe moves the page on, so a finger on the shoe never gets stuck.
      if (e.pointerType !== 'mouse' && want !== a.pitch && tall > far * 1.8) scrollBy({ top: -(want - a.pitch) / .0085, behavior: 'instant' });
    }
    if (Math.abs(dx) + Math.abs(dy) > 2) used();
  });
  const drop = (e) => { if (e.pointerId !== id) return; id = null; a.held = false; a.still = 0; if (e.timeStamp - at > 90) { a.vYaw = 0; a.vPitch = 0; } stage.classList.remove('held'); };
  addEventListener('pointerup', drop); addEventListener('pointercancel', drop); stage.addEventListener('lostpointercapture', drop);
  const push = (h, v) => { a.auto = 0; a.still = 0; a.vYaw += h; a.vPitch += v; used(); };
  stage.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); push(clamp(-e.deltaX * .02, -1, 1), 0); }, { passive: false });
  grab.addEventListener('keydown', (e) => { const p = { ArrowLeft: [-1.3, 0], ArrowRight: [1.3, 0], ArrowUp: [0, -1.4], ArrowDown: [0, 1.4] }[e.key]; if (p) { e.preventDefault(); push(...p); } });

  // ---------------- phone movement: small turns around the way the phone is held now, never needed
  let zero = null; let listening = false;
  const tilt = (e) => {
    if (e.beta === null || e.gamma === null) return;
    const turn = (screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI / 180; const g = clamp(e.gamma, -80, 80); const b = e.beta; const h = g * Math.cos(turn) + b * Math.sin(turn); const v = b * Math.cos(turn) - g * Math.sin(turn);
    if (!zero || Math.abs(v - zero[1]) > 70 || Math.abs(h - zero[0]) > 70) zero = [h, v];
    zero[0] += (h - zero[0]) * .006; zero[1] += (v - zero[1]) * .006; a.toX = clamp((h - zero[0]) / 26, -1, 1); a.toY = clamp((v - zero[1]) / 26, -1, 1);
    if (!listening) { listening = true; move.hidden = false; move.classList.remove('ask'); }
  };
  const phone = matchMedia('(pointer: coarse)').matches && 'DeviceOrientationEvent' in window && !calm;
  if (phone) addEventListener('deviceorientation', tilt);
  if (phone && typeof DeviceOrientationEvent.requestPermission === 'function') setTimeout(() => { // iPhone: the sensor is silent until the customer allows it with a tap on the line
    if (listening) return;
    move.hidden = false; move.classList.add('ask');
    move.addEventListener('click', async () => {
      if (!move.classList.contains('ask')) return;
      let ok = false; try { ok = await DeviceOrientationEvent.requestPermission() === 'granted'; } catch { /* stays with touch */ }
      if (ok) { removeEventListener('deviceorientation', tilt); addEventListener('deviceorientation', tilt); }
      move.classList.add('done');
    });
  }, 800);

  // ---------------- only works while it can be seen; memory is freed when the customer stays on another page
  let parked = 0;
  new IntersectionObserver(([e]) => { seen = e.isIntersecting && stage.isConnected; if (seen) wake(); else { clearTimeout(parked); parked = setTimeout(close, 30000); } }, { rootMargin: '60px' }).observe(stage);
  document.addEventListener('visibilitychange', wake);
  new ResizeObserver(() => { if (stage.clientWidth) { w = stage.clientWidth; h = stage.clientHeight; dirty = true; } }).observe(stage);

  open();
  try { size(); paint(); } catch (err) { close(); throw err; }
  if (/[?&]soft3d/.test(location.search)) window.__shoe = { a, paint, step, set: (o) => Object.assign(a, o), at: (t) => { clock = t; }, sweep: (v) => { sweep = v; }, level: () => level, view: () => view };
  return { look(x, y) { a.toX = x; a.toY = y; if (a.still > nap) a.still = REST.wait + 1; }, begin() { begun = true; if (!calm) clock = 0; stage.classList.add('live'); wake(); } };
}
