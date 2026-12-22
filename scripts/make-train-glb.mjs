// Generates the 3D car models in web/public/models/ so the repo has no third-party asset or
// licence to track. Modelled on New York stainless-steel stock:
//   car-mid.glb     rounded-roof steel shell, sliding doors, windows, trucks and wheels
//   car-head.glb    the same plus a cab face: windscreen, route sign, two white headlamps
//   car-tail.glb    the same plus an end face with two red tail lamps
//   car-livery.glb  white base colour (the layer tints it per line): stripe and roof band
// One model = ONE car. Length runs along +X (front = +X), Y is up, length is 1.0, so the layer's
// sizeScale is the car length in metres. Cars are chained along the track by src/trains/cars.ts.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function box(x0, x1, y0, y1, z0, z1) {
  const P = [], N = [], I = [];
  const faces = [
    [[1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]],
    [[-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
    [[0, 1, 0], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]]],
    [[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
    [[0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
  ];
  for (const [n, vs] of faces) {
    const base = P.length / 3;
    for (const v of vs) { P.push(...v); N.push(...n); }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { P, N, I };
}
const merge = (parts) => parts.reduce((a, b) => {
  const off = a.P.length / 3;
  return { P: [...a.P, ...b.P], N: [...a.N, ...b.N], I: [...a.I, ...b.I.map((i) => i + off)] };
}, { P: [], N: [], I: [] });

function writeGlb(fileName, prims, materials) {
  const chunks = [], views = [], accessors = [];
  let byteOffset = 0;
  const push = (arr, Type, target) => {
    const buf = Buffer.from(new Type(arr).buffer);
    const pad = (4 - (buf.length % 4)) % 4;
    chunks.push(buf, Buffer.alloc(pad));
    views.push({ buffer: 0, byteOffset, byteLength: buf.length, target });
    byteOffset += buf.length + pad;
    return views.length - 1;
  };
  const meshPrims = prims.map(({ m, mat }) => {
    const pv = push(m.P, Float32Array, 34962);
    const nv = push(m.N, Float32Array, 34962);
    const iv = push(m.I, Uint16Array, 34963);
    const c = (k) => m.P.filter((_, i) => i % 3 === k);
    const a = accessors.length;
    accessors.push(
      { bufferView: pv, componentType: 5126, count: m.P.length / 3, type: 'VEC3',
        min: [0, 1, 2].map((k) => Math.min(...c(k))), max: [0, 1, 2].map((k) => Math.max(...c(k))) },
      { bufferView: nv, componentType: 5126, count: m.N.length / 3, type: 'VEC3' },
      { bufferView: iv, componentType: 5123, count: m.I.length, type: 'SCALAR' },
    );
    return { attributes: { POSITION: a, NORMAL: a + 1 }, indices: a + 2, material: mat };
  });
  const gltf = {
    asset: { version: '2.0', generator: 'tracknyc make-train-glb' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: meshPrims }],
    materials, accessors, bufferViews: views, buffers: [{ byteLength: byteOffset }],
  };
  const bin = Buffer.concat(chunks);
  let json = Buffer.from(JSON.stringify(gltf));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  const out = fileURLToPath(new URL(`../public/models/${fileName}`, import.meta.url));
  writeFileSync(out, Buffer.concat([head, jh, json, bh, bin]));
  console.log('wrote', out, total, 'bytes');
}

const H = 0.082; // half width (a little chunky so cars read from a distance)
const BODY_X = 0.485; // shell half-length; the rest is coupler gap and end faces

/** A prism along X from a (z, y) cross-section, with flat end caps. */
function extrude(x0, x1, section) {
  const P = [], N = [], I = [];
  const quad = (vs, n) => {
    const base = P.length / 3;
    for (const v of vs) { P.push(...v); N.push(...n); }
    for (let k = 1; k < vs.length - 1; k++) I.push(base, base + k, base + k + 1);
  };
  for (let i = 0; i < section.length; i++) {
    const [za, ya] = section[i];
    const [zb, yb] = section[(i + 1) % section.length];
    const len = Math.hypot(zb - za, yb - ya);
    // Section is listed counter-clockwise seen from +X, so this normal points outwards.
    const n = [0, -(zb - za) / len, (yb - ya) / len].map((v) => v + 0);
    quad([[x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]], [0, n[1], n[2]]);
  }
  quad(section.map(([z, y]) => [x1, y, z]), [1, 0, 0]);
  quad([...section].reverse().map(([z, y]) => [x0, y, z]), [-1, 0, 0]);
  return { P, N, I };
}

/** A disc facing +X or -X, used for lamps and wheels' hubs. */
function disc(x, y, z, r, facing, segments = 14) {
  const P = [x, y, z], N = [facing, 0, 0], I = [];
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    P.push(x, y + Math.sin(a) * r, z + Math.cos(a) * r);
    N.push(facing, 0, 0);
    const n = 1 + ((k + 1) % segments);
    // Angle runs from +Z towards +Y, which is clockwise seen from +X.
    if (facing > 0) I.push(0, n, k + 1);
    else I.push(0, k + 1, n);
  }
  return { P, N, I };
}

/** A wheel: an octagonal drum with its axle across the car (along Z). */
function wheel(x, z) {
  const P = [], N = [], I = [];
  const r = 0.02, w = 0.008, sides = 10;
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2, b = ((k + 1) / sides) * Math.PI * 2;
    const pa = [x + Math.cos(a) * r, r + Math.sin(a) * r], pb = [x + Math.cos(b) * r, r + Math.sin(b) * r];
    let base = P.length / 3;
    const n = [Math.cos((a + b) / 2), Math.sin((a + b) / 2), 0];
    for (const v of [[...pa, z - w], [...pb, z - w], [...pb, z + w], [...pa, z + w]]) { P.push(...v); N.push(...n); }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    for (const side of [-1, 1]) {
      base = P.length / 3;
      for (const v of [[x, r, z + w * side], [...pa, z + w * side], [...pb, z + w * side]]) { P.push(...v); N.push(0, 0, side); }
      if (side > 0) I.push(base, base + 1, base + 2);
      else I.push(base, base + 2, base + 1);
    }
  }
  return { P, N, I };
}

// Cross-section: straight sides, curved roof.
const SECTION = [
  [-H, 0.055], [H, 0.055], [H, 0.168], [H * 0.9, 0.19], [H * 0.62, 0.205], [H * 0.25, 0.212],
  [-H * 0.25, 0.212], [-H * 0.62, 0.205], [-H * 0.9, 0.19], [-H, 0.168],
];

/** Something flush on both side walls. */
const sides = (x0, x1, y0, y1, out) => [box(x0, x1, y0, y1, H - 0.001, H + out), box(x0, x1, y0, y1, -H - out, -H + 0.001)];

const DOOR_CENTRES = [-0.33, -0.11, 0.11, 0.33];
const WINDOWS = [[-0.455, -0.385], [-0.275, -0.165], [-0.055, 0.055], [0.165, 0.275], [0.385, 0.455]];

const shell = merge([
  extrude(-BODY_X, BODY_X, SECTION),
  // Stainless-steel ribs below the windows.
  ...[0.066, 0.078, 0.09].flatMap((y) => sides(-BODY_X, BODY_X, y, y + 0.004, 0.002)),
  // Roof air-conditioning units.
  box(-0.33, -0.12, 0.207, 0.224, -H * 0.55, H * 0.55),
  box(0.12, 0.33, 0.207, 0.224, -H * 0.55, H * 0.55),
]);
const doors = merge(DOOR_CENTRES.flatMap((c) => sides(c - 0.04, c + 0.04, 0.058, 0.168, 0.003)));
const doorSeams = merge(DOOR_CENTRES.flatMap((c) => sides(c - 0.002, c + 0.002, 0.058, 0.168, 0.004)));
const windows = merge([
  ...WINDOWS.flatMap(([a, b]) => sides(a, b, 0.108, 0.158, 0.003)),
  ...DOOR_CENTRES.flatMap((c) => [
    ...sides(c - 0.033, c - 0.008, 0.11, 0.155, 0.0045),
    ...sides(c + 0.008, c + 0.033, 0.11, 0.155, 0.0045),
  ]),
]);
const under = merge([
  box(-0.44, 0.44, 0.035, 0.056, -H * 0.7, H * 0.7), // equipment frame
  box(-0.15, 0.15, 0.012, 0.036, -H * 0.62, H * 0.62), // equipment boxes
  box(-0.42, -0.24, 0.018, 0.038, -H * 0.55, H * 0.55), // truck frames
  box(0.24, 0.42, 0.018, 0.038, -H * 0.55, H * 0.55),
  box(-0.5, -BODY_X, 0.04, 0.055, -0.012, 0.012), // couplers
  box(BODY_X, 0.5, 0.04, 0.055, -0.012, 0.012),
]);
const wheels = merge([-0.385, -0.275, 0.275, 0.385].flatMap((x) => [wheel(x, -H * 0.68), wheel(x, H * 0.68)]));
const gangway = merge([box(-0.498, -BODY_X, 0.065, 0.185, -H * 0.42, H * 0.42)]);

/** Cab face (dir = +1, front) or rear end (dir = -1). */
function endFace(dir) {
  const slab = (d0, d1, y0, y1, z0, z1) =>
    box(Math.min(dir * d0, dir * d1), Math.max(dir * d0, dir * d1), y0, y1, z0, z1);
  return {
    face: merge([slab(BODY_X - 0.001, BODY_X + 0.004, 0.056, 0.19, -H * 0.93, H * 0.93)]),
    glass: merge([
      slab(BODY_X, BODY_X + 0.006, 0.106, 0.158, -H * 0.82, -H * 0.3),
      slab(BODY_X, BODY_X + 0.006, 0.106, 0.158, H * 0.3, H * 0.82),
      slab(BODY_X, BODY_X + 0.006, 0.106, 0.158, -H * 0.2, H * 0.2), // end door window
    ]),
    sign: merge([slab(BODY_X, BODY_X + 0.007, 0.167, 0.187, -H * 0.38, H * 0.38)]),
    lamps: merge([-H * 0.62, H * 0.62].map((z) => disc(dir * (BODY_X + 0.009), 0.082, z, 0.0125, dir))),
    bezels: merge([-H * 0.62, H * 0.62].map((z) => disc(dir * (BODY_X + 0.0075), 0.082, z, 0.018, dir))),
    bumper: merge([slab(BODY_X, BODY_X + 0.012, 0.035, 0.06, -H * 0.85, H * 0.85)]),
  };
}

const pbr = (rgb, metallic, rough, emissive) => ({
  pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: metallic, roughnessFactor: rough },
  ...(emissive ? { emissiveFactor: emissive } : {}),
});

const materials = [
  pbr([1, 1, 1], 0.15, 0.4), // 0 stainless steel
  pbr([0.1, 0.12, 0.16], 0.2, 0.25, [0.95, 0.9, 0.72]), // 1 lit windows
  pbr([0.09, 0.09, 0.1], 0.2, 0.9), // 2 underframe, wheels
  pbr([0.72, 0.74, 0.78], 0.15, 0.4), // 3 door leaves
  pbr([0.04, 0.05, 0.07], 0.5, 0.15), // 4 dark glass, seams, bezels
  pbr([1, 1, 1], 0, 0.3, [1, 0.97, 0.88]), // 5 headlamp
  pbr([0.6, 0.02, 0.02], 0, 0.3, [1, 0.04, 0.02]), // 6 tail lamp
  pbr([0.05, 0.05, 0.05], 0, 0.6, [0.9, 0.55, 0.1]), // 7 amber route sign
];
const carPrims = [
  { m: shell, mat: 0 }, { m: doors, mat: 3 }, { m: doorSeams, mat: 4 }, { m: windows, mat: 1 },
  { m: under, mat: 2 }, { m: wheels, mat: 2 }, { m: gangway, mat: 2 },
];
const endPrims = (dir, lampMat) => {
  const e = endFace(dir);
  return [
    { m: e.face, mat: 0 }, { m: e.glass, mat: 4 }, { m: e.sign, mat: 7 },
    { m: e.bezels, mat: 4 }, { m: e.lamps, mat: lampMat }, { m: e.bumper, mat: 2 },
  ];
};
writeGlb('car-mid.glb', carPrims, materials);
writeGlb('car-head.glb', [...carPrims, ...endPrims(1, 5)], materials);
writeGlb('car-tail.glb', [...carPrims, ...endPrims(-1, 6)], materials);

// Livery, white so the layer colour tints it to the line colour: stripe under the windows and a
// band along the roof shoulder.
const livery = merge([
  ...sides(-BODY_X, BODY_X, 0.095, 0.106, 0.0055),
  ...sides(-BODY_X, BODY_X, 0.172, 0.186, 0.001),
  box(-0.46, -0.35, 0.21, 0.216, -H * 0.3, H * 0.3),
  box(-0.1, 0.1, 0.21, 0.216, -H * 0.3, H * 0.3),
  box(0.35, 0.46, 0.21, 0.216, -H * 0.3, H * 0.3),
]);
writeGlb('car-livery.glb', [{ m: livery, mat: 0 }], [pbr([1, 1, 1], 0, 0.6, [0.12, 0.12, 0.12])]);
