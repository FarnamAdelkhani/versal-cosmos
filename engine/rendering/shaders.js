// WGSL for the HDR renderer. SPDX-License-Identifier: Apache-2.0
const FRAME = /* wgsl */`
struct Frame {
  view: mat4x4f,
  proj: vec4f,      // x scale, y scale, near, viewport height in pixels
  view2: vec4f,     // viewport width, exposure, time, colour mode
  body: vec4f,      // luminosity, sprite size, velocity reference, log10 density reference
  trail: vec4f,     // newest slot, valid length, slots, strength
  hole: vec4f,      // attractor xyz, Schwarzschild-like radius (0 = lensing off)
  post: vec4f,      // bloom, dust, vignette, capacity
};
@group(0) @binding(0) var<uniform> F: Frame;`;

const SCENE = FRAME + /* wgsl */`
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read> rho: array<f32>;
@group(0) @binding(4) var<storage, read> attr: array<vec4f>;
@group(0) @binding(5) var<storage, read> hist: array<vec4f>;

struct Placed { v: vec3f, mag: f32 };

// Weak-field thin-lens equation, image = (b +- sqrt(b^2 + 4 E^2)) / 2, applied to anything behind
// the attractor. An optical effect drawn over Newtonian dynamics; it is not general relativity.
fn place(world: vec3f, sgn: f32) -> Placed {
  var v = (F.view * vec4f(world, 1)).xyz;
  if (F.hole.w <= 0) { return Placed(v, 1.0); }
  let h = (F.view * vec4f(F.hole.xyz, 1)).xyz;
  let Dl = -h.z; let Ds = -v.z;
  if (Dl <= 0.1 || Ds <= Dl) { return Placed(v, select(1.0, 0.0, sgn < 0)); }
  let E2 = 2.0 * F.hole.w * (Ds - Dl) / (Dl * Ds);
  let c = h.xy / Dl; let d = v.xy / Ds - c;
  let b = max(length(d), 1e-5); let s = sqrt(b * b + 4.0 * E2);
  let t = c + d / b * 0.5 * (b + sgn * s);
  let u2 = b * b / E2; let u = sqrt(u2);
  let mag = 0.5 * ((u2 + 2.0) / (u * sqrt(u2 + 4.0)) + sgn);
  return Placed(vec3f(t * Ds, v.z), clamp(mag, 0.0, 3.5));
}
fn clip(v: vec3f) -> vec4f { return vec4f(v.x * F.proj.x, v.y * F.proj.y, F.proj.z, -v.z); }  // reversed infinite Z

fn ramp(t: f32, a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
  let x = clamp(t, 0.0, 1.0) * 3.0;
  return mix(mix(a, b, clamp(x, 0.0, 1.0)), mix(c, d, clamp(x - 2.0, 0.0, 1.0)), smoothstep(1.0, 2.0, x));
}
fn stellar(t: f32) -> vec3f { return ramp(t, vec3f(1.0, 0.36, 0.10), vec3f(1.0, 0.72, 0.42), vec3f(0.62, 0.78, 1.0), vec3f(0.20, 0.42, 1.0)); }
fn colour(i: u32) -> vec3f {
  let a = attr[i];
  switch (u32(F.view2.w)) {
    case 1u: { return ramp(length(vel[i].xyz) / F.body.z * 0.5, vec3f(0.12, 0.18, 0.9), vec3f(0.1, 0.75, 0.95), vec3f(1.0, 0.85, 0.6), vec3f(1.0, 0.35, 0.08)); }
    case 2u: { return ramp((log2(max(rho[i], 1e-12)) * 0.30103 - F.body.w + 1.5) / 4.0, vec3f(0.22, 0.10, 0.75), vec3f(0.1, 0.55, 1.0), vec3f(1.0, 0.75, 0.4), vec3f(1.0, 0.95, 0.9)); }
    case 3u: { return ramp((log2(max(pos[i].w, 1e-9)) * 0.30103 + 3.0) / 6.0, vec3f(0.15, 0.4, 1.0), vec3f(0.2, 0.9, 0.9), vec3f(1.0, 0.7, 0.3), vec3f(1.0, 0.25, 0.3)); }
    case 4u: { return select(vec3f(1.0, 0.55, 0.22), vec3f(0.22, 0.58, 1.0), a.w > 0.5); }
    case 5u: {
      let los = dot(vel[i].xyz, vec3f(F.view[0].z, F.view[1].z, F.view[2].z)) / F.body.z;   // + is approaching
      return mix(vec3f(0.75, 0.72, 0.8), select(vec3f(1.0, 0.16, 0.08), vec3f(0.1, 0.35, 1.0), los > 0), clamp(abs(los) * 1.1, 0.0, 1.0));
    }
    default: { return stellar(a.x); }
  }
}
const QUAD = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
fn hash(n: u32) -> f32 { var x = n * 747796405u + 2891336453u; x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u; return f32((x >> 22u) ^ x) / 4294967295.0; }
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) c: vec3f, @location(2) k: f32 };
const HIDDEN = V(vec4f(2, 2, 2, 1), vec2f(0), vec3f(0), 0.0);
`;

export const STARS = SCENE + /* wgsl */`
fn sprite(corner: u32, v: vec3f, radius: f32, c: vec3f, k: f32) -> V {
  if (-v.z < 0.05) { return HIDDEN; }
  let px = radius * F.proj.y / -v.z * F.proj.w * 0.5;
  let r = clamp(px, 1.1, F.proj.w * 0.4);             // keep sub-pixel stars stable, conserve their flux
  let flux = min(1.0, px * px / (1.1 * 1.1));
  var o = clip(v); let q = QUAD[corner];
  o.x += q.x * r * 2.0 / F.view2.x * o.w; o.y += q.y * r * 2.0 / F.proj.w * o.w;
  return V(o, q, c * flux, k);
}
@vertex fn bodies(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
  let n = arrayLength(&pos); let i = ii % n; let sgn = select(1.0, -1.0, ii >= n);
  let a = attr[i];
  let w = place(pos[i].xyz, sgn);
  if (pos[i].w < 0 || w.mag < 0.02) { return HIDDEN; }
  if (a.z > 1.5) {
    if (F.hole.w > 0) { return HIDDEN; }
    let c = mix(vec3f(1.0, 0.62, 0.32), vec3f(0.6, 0.75, 1.0), step(0.75, a.x));
    return sprite(vi, w.v, 1.6, c * 3.0 * F.view2.y, 1.0);
  }
  let lum = a.y * F.body.x * w.mag;
  return sprite(vi, w.v, F.body.y * (0.7 + 0.3 * a.y), colour(i) * lum, 0.0);
}
@fragment fn star(v: V) -> @location(0) vec4f {
  let r2 = dot(v.uv, v.uv);
  if (r2 > 1) { discard; }
  let edge = (1.0 - r2) * (1.0 - r2);
  let core = exp(-r2 * 9.0);
  let shape = mix(core + 0.10 * edge, (0.9 * exp(-r2 * 60.0) + 0.05 * exp(-r2 * 9.0)) * edge, v.k);
  return vec4f(mix(v.c, vec3f(dot(v.c, vec3f(0.33))), core * 0.45) * shape, 0);
}
// Decorative sky. These 2600 points are not simulated bodies.
@vertex fn sky(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
  let z = hash(ii * 3u) * 2.0 - 1.0; let a = hash(ii * 3u + 1u) * 6.2832; let s = sqrt(1.0 - z * z); let b = hash(ii * 3u + 2u);
  let eye = -(transpose(mat3x3f(F.view[0].xyz, F.view[1].xyz, F.view[2].xyz)) * F.view[3].xyz);
  let w = place(eye + vec3f(s * cos(a), z, s * sin(a)) * 4000.0, 1.0);
  if (-w.v.z < 1) { return HIDDEN; }
  var o = clip(w.v); let q = QUAD[vi]; let r = 1.0 + b * b * b * 1.1;
  o.x += q.x * r * 2.0 / F.view2.x * o.w; o.y += q.y * r * 2.0 / F.proj.w * o.w;
  return V(o, q, stellar(hash(ii * 7u + 5u)) * (0.05 + 0.75 * pow(b, 9.0)) * min(w.mag, 2.0), 0.0);
}
// Gas glow: a wide, faint halo carried by real bodies in gas-rich arms, never extra particles.
@vertex fn dust(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> V {
  let i = ii * 3u;
  if (i >= arrayLength(&pos) || pos[i].w <= 0 || attr[i].z > 1.5) { return HIDDEN; }
  let v = (F.view * vec4f(pos[i].xyz, 1)).xyz;
  let gas = attr[i].z; let h = hash(i);
  let tint = mix(vec3f(1.0, 0.45, 0.17) * 0.5, mix(vec3f(0.16, 0.30, 1.0), vec3f(0.95, 0.18, 0.42), step(0.86, h)), gas);
  let near = smoothstep(2.0, 9.0, -v.z);
  return sprite(vi, v, 0.5 + 0.9 * h, mix(tint, colour(i) * 0.5, step(0.5, F.view2.w)) * F.post.y * F.body.x * 0.011 * near, 0.0);
}
@fragment fn puff(v: V) -> @location(0) vec4f { let q = max(0.0, 1.0 - dot(v.uv, v.uv)); return vec4f(v.c * q * q, 0); }
@vertex fn shadow(@builtin(vertex_index) vi: u32) -> V {
  let v = (F.view * vec4f(F.hole.xyz, 1)).xyz;
  var o = clip(v); let q = QUAD[vi]; let r = 2.6 * F.hole.w;                    // photon capture radius
  o.x += q.x * r * F.proj.x; o.y += q.y * r * F.proj.y;
  return V(o, q, vec3f(0), 0.0);
}
@fragment fn black(v: V) -> @location(0) vec4f {
  let r2 = dot(v.uv, v.uv);
  if (r2 > 1) { discard; }
  return vec4f(0, 0, 0, 1 - smoothstep(0.1, 1.0, r2));   // alpha only fades bloom towards the centre
}`;

export const TRAILS = SCENE + /* wgsl */`
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) i: u32) -> V {
  let age = (vi >> 1u) + (vi & 1u); let slots = u32(F.trail.z);
  if (pos[i].w < 0 || attr[i].z > 1.5) { return HIDDEN; }
  var p = pos[i].xyz;
  if (age > 0) { p = hist[((u32(F.trail.x) + slots - (age - 1u)) % slots) * u32(F.post.w) + i].xyz; }
  let w = place(p, 1.0);
  if (-w.v.z < 0.05) { return HIDDEN; }
  let f = 1.0 - f32(age) / F.trail.y;
  return V(clip(w.v), vec2f(0), colour(i) * attr[i].y * F.body.x * F.trail.w * f * f * smoothstep(1.0, 6.0, -w.v.z), 0.0);
}
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.c, 0); }`;

const FULL = /* wgsl */`
struct Q { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> Q { let u = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return Q(vec4f(u * 2 - 1, 0, 1), vec2f(u.x, 1 - u.y)); }`;

export const BLOOM = FULL + /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
fn at(uv: vec2f, o: vec2f) -> vec3f { return textureSampleLevel(src, smp, uv + o / vec2f(textureDimensions(src)), 0).rgb; }
@fragment fn down(q: Q) -> @location(0) vec4f {
  let c = at(q.uv, vec2f(-1, -1)) + at(q.uv, vec2f(1, -1)) + at(q.uv, vec2f(-1, 1)) + at(q.uv, vec2f(1, 1));
  return vec4f(min(c * 0.125 + at(q.uv, vec2f(0)) * 0.5, vec3f(60)), 1);
}
@fragment fn up(q: Q) -> @location(0) vec4f {
  var c = at(q.uv, vec2f(0)) * 4;
  c += (at(q.uv, vec2f(-1, 0)) + at(q.uv, vec2f(1, 0)) + at(q.uv, vec2f(0, -1)) + at(q.uv, vec2f(0, 1))) * 2;
  c += at(q.uv, vec2f(-1, -1)) + at(q.uv, vec2f(1, -1)) + at(q.uv, vec2f(-1, 1)) + at(q.uv, vec2f(1, 1));
  return vec4f(c / 16, 1);
}`;

export const COMPOSITE = FRAME + FULL + /* wgsl */`
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var gas: texture_2d<f32>;
@group(0) @binding(4) var smp: sampler;
fn h3(p: vec3f) -> f32 { let q = fract(p * 0.3183099 + 0.1) * 17.0; return fract(q.x * q.y * q.z * (q.x + q.y + q.z)); }
fn noise(x: vec3f) -> f32 {
  let i = floor(x); let f = fract(x); let u = f * f * (3 - 2 * f); let e = vec2f(0, 1);
  return mix(mix(mix(h3(i), h3(i + e.yxx), u.x), mix(h3(i + e.xyx), h3(i + e.yyx), u.x), u.y),
             mix(mix(h3(i + e.xxy), h3(i + e.yxy), u.x), mix(h3(i + e.xyy), h3(i + e.yyy), u.x), u.y), u.z);
}
@fragment fn fs(q: Q) -> @location(0) vec4f {
  let ndc = vec2f(q.uv.x * 2 - 1, 1 - q.uv.y * 2);
  let ray = normalize(transpose(mat3x3f(F.view[0].xyz, F.view[1].xyz, F.view[2].xyz)) * vec3f(ndc.x / F.proj.x, ndc.y / F.proj.y, -1));
  let s = textureSampleLevel(hdr, smp, q.uv, 0);
  let neb = noise(ray * 2.2) * 0.55 + noise(ray * 5.1 + 7) * 0.3 + noise(ray * 11.3) * 0.15;
  var c = s.rgb + (vec3f(0.0016, 0.0026, 0.0062) + vec3f(0.004, 0.005, 0.016) * pow(neb, 3.0)) * (1 - s.a);
  c += textureSampleLevel(gas, smp, q.uv, 0).rgb;
  c += textureSampleLevel(bloom, smp, q.uv, 0).rgb * F.post.x * (1 - 0.9 * s.a);   // keep the shadow dark
  c *= F.view2.y * (1 - F.post.z * dot(ndc, ndc) * 0.5);
  // Lupton asinh stretch: compresses cores and lifts faint tails while preserving hue.
  let peak = max(c.r, max(c.g, c.b)); let t = min(asinh(peak * 9.0) / asinh(9.0 * 14.0), 1.0);
  var o = c / max(peak, 1e-6); o = mix(vec3f(dot(o, vec3f(0.3, 0.5, 0.2))), o, 1.18);
  o = max(mix(o, vec3f(1), smoothstep(0.62, 1.02, t) * 0.92), vec3f(0)) * pow(t, 1.55);
  o = select(1.055 * pow(o, vec3f(1 / 2.4)) - 0.055, o * 12.92, o < vec3f(0.0031308));
  let g = fract(52.9829189 * fract(dot(q.p.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;   // dither
  return vec4f(o + g / 255, 1);
}`;
