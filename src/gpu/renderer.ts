// WebGPU 场景渲染：地形网格（完整/爆区切除两套索引）+ 5 万实例岩块 + 炮孔/冲击波/警戒圈线框
import type { Design } from '../core/types';
import type { BlastEngine } from '../core/engine';
import { terrainHeight } from '../core/design';
import { composeMat4, mat4Perspective, mat4LookAt, mat4Mul, clamp } from '../core/mathx';

export function isWebGPUSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

const ROCK_WGSL = /* wgsl */ `
struct Cam {
  vp: mat4x4<f32>,
  root: mat4x4<f32>,
  eye: vec4<f32>,
  light: vec4<f32>,
  fog: vec4<f32>,
};
@group(0) @binding(0) var<uniform> cam: Cam;

struct Instance { model: mat4x4<f32>, color: vec4<f32> };
@group(1) @binding(0) var<storage, read> inst: array<Instance>;

struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) n: vec3<f32>,
  @location(1) col: vec3<f32>,
  @location(2) world: vec3<f32>,
};

@vertex
fn vs(@location(0) p: vec3<f32>, @location(1) n: vec3<f32>, @builtin(instance_index) ii: u32) -> VOut {
  let ins = inst[ii];
  let wp = cam.root * ins.model * vec4<f32>(p, 1.0);
  var out: VOut;
  out.pos = cam.vp * wp;
  out.n = normalize((cam.root * ins.model * vec4<f32>(n, 0.0)).xyz);
  out.col = ins.color.rgb;
  out.world = wp.xyz;
  return out;
}

@fragment
fn fs(in: VOut) -> @location(0) vec4<f32> {
  let L = normalize(cam.light.xyz);
  let diff = max(dot(normalize(in.n), L), 0.0);
  let hemi = 0.30 + 0.18 * max(in.n.y, 0.0);
  let c = in.col * (hemi + 0.72 * diff);
  let d = distance(in.world, cam.eye.xyz);
  let f = clamp((d - 70.0) / 230.0, 0.0, 1.0);
  let fogCol = vec3<f32>(0.051, 0.075, 0.118);
  return vec4<f32>(mix(c, fogCol, f * 0.9), 1.0);
}
`;

const TERRAIN_WGSL = /* wgsl */ `
struct Cam {
  vp: mat4x4<f32>, root: mat4x4<f32>, eye: vec4<f32>, light: vec4<f32>, fog: vec4<f32>,
};
@group(0) @binding(0) var<uniform> cam: Cam;
struct VOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) n: vec3<f32>,
  @location(1) col: vec3<f32>,
  @location(2) world: vec3<f32>,
};
@vertex
fn vs(@location(0) p: vec3<f32>, @location(1) n: vec3<f32>, @location(2) col: vec3<f32>) -> VOut {
  let wp = cam.root * vec4<f32>(p, 1.0);
  var out: VOut;
  out.pos = cam.vp * wp;
  out.n = normalize((cam.root * vec4<f32>(n, 0.0)).xyz);
  out.col = col;
  out.world = wp.xyz;
  return out;
}
@fragment
fn fs(in: VOut) -> @location(0) vec4<f32> {
  let L = normalize(cam.light.xyz);
  let diff = max(dot(normalize(in.n), L), 0.0);
  let hemi = 0.34 + 0.2 * max(in.n.y, 0.0);
  let c = in.col * (hemi + 0.7 * diff);
  let d = distance(in.world, cam.eye.xyz);
  let f = clamp((d - 80.0) / 260.0, 0.0, 1.0);
  let fogCol = vec3<f32>(0.051, 0.075, 0.118);
  return vec4<f32>(mix(c, fogCol, f * 0.92), 1.0);
}
`;

const LINE_WGSL = /* wgsl */ `
struct Cam {
  vp: mat4x4<f32>, root: mat4x4<f32>, eye: vec4<f32>, light: vec4<f32>, fog: vec4<f32>,
};
@group(0) @binding(0) var<uniform> cam: Cam;
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) col: vec4<f32> };
@vertex
fn vs(@location(0) p: vec3<f32>, @location(1) col: vec4<f32>) -> VOut {
  var out: VOut;
  out.pos = cam.vp * cam.root * vec4<f32>(p, 1.0);
  out.col = col;
  return out;
}
@fragment
fn fs(in: VOut) -> @location(0) vec4<f32> { return in.col; }
`;

/** 轨道相机（指针拖拽 / 滚轮 / 右键平移 / 触摸） */
export class OrbitCamera {
  yaw = 0.0;
  pitch = 0.32;
  dist = 95;
  target: [number, number, number] = [0, 6, 6];
  autoRotate = false;
  private canvas: HTMLCanvasElement;
  private dragging = false;
  private panning = false;
  private lastX = 0;
  private lastY = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private cleanupFns: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) {
        this.dragging = true;
        this.panning = e.button === 2 || e.shiftKey;
        this.lastX = e.clientX; this.lastY = e.clientY;
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this.dragging = false;
      }
    };
    const move = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.pinchDist > 0) this.dist = clamp(this.dist * (this.pinchDist / d), 10, 420);
        this.pinchDist = d;
        return;
      }
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
      if (this.panning) {
        const k = this.dist * 0.0016;
        // 相机右向量 / 上向量（近似）
        const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
        this.target[0] -= dx * k * cy;
        this.target[2] += dx * k * sy;
        this.target[1] += dy * k;
      } else {
        this.yaw -= dx * 0.0052;
        this.pitch = clamp(this.pitch + dy * 0.0052, -0.12, 1.52);
      }
    };
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) { this.dragging = false; this.panning = false; }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      this.dist = clamp(this.dist * Math.exp(e.deltaY * 0.0011), 10, 420);
    };
    const ctx = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('contextmenu', ctx);
    this.cleanupFns.push(() => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('contextmenu', ctx);
    });
  }

  dispose() { this.cleanupFns.forEach((f) => f()); }

  preset(name: 'front' | 'top' | 'side' | 'corner' | 'wide') {
    if (name === 'front') { this.yaw = 0; this.pitch = 0.28; this.dist = 88; }
    if (name === 'top') { this.yaw = 0; this.pitch = 1.46; this.dist = 120; }
    if (name === 'side') { this.yaw = Math.PI / 2; this.pitch = 0.22; this.dist = 95; }
    if (name === 'corner') { this.yaw = -0.6; this.pitch = 0.42; this.dist = 105; }
    if (name === 'wide') { this.yaw = -0.35; this.pitch = 0.5; this.dist = 175; }
  }

  update(dt: number) {
    if (this.autoRotate) this.yaw += dt * 0.06;
  }

  eye(): [number, number, number] {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    return [
      this.target[0] + this.dist * cp * Math.sin(this.yaw),
      this.target[1] + this.dist * sp,
      this.target[2] + this.dist * cp * Math.cos(this.yaw),
    ];
  }
}

interface TerrainMesh {
  vb: GPUBuffer;
  ibFull: GPUBuffer;
  ibCut: GPUBuffer;
  fullCount: number;
  cutCount: number;
}

export class WebGPUScene {
  private canvas: HTMLCanvasElement;
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private camBuf!: GPUBuffer;
  private camData = new Float32Array(64);
  private camBG!: GPUBindGroup;
  private terrainPipe!: GPURenderPipeline;
  private rockPipe!: GPURenderPipeline;
  private linePipe!: GPURenderPipeline;
  private camBGL!: GPUBindGroupLayout;
  private instBGL!: GPUBindGroupLayout;
  private rockVB!: GPUBuffer;
  private rockVertCount = 0;
  private instBuf: GPUBuffer | null = null;
  private instData: Float32Array | null = null;
  private instBG: GPUBindGroup | null = null;
  private N = 0;
  private terrain: TerrainMesh | null = null;
  private lineVB!: GPUBuffer;
  private lineData = new Float32Array(8192 * 2 * 7);
  private rootMat = new Float32Array(16);
  private vp = new Float32Array(16);
  private proj = new Float32Array(16);
  private view = new Float32Array(16);
  private vpTmp = new Float32Array(16);
  private resizeObs: ResizeObserver | null = null;
  private dpr = 1;

  /** 统一的缓冲上传（兼容新版 TS TypedArray 泛型与 @webgpu/types） */
  private upload(buf: GPUBuffer, data: Float32Array | Uint32Array): void {
    this.device.queue.writeBuffer(buf, 0, data as unknown as BufferSource);
  }

  private constructor(canvas: HTMLCanvasElement) { this.canvas = canvas; }

  static async create(canvas: HTMLCanvasElement, design: Design): Promise<WebGPUScene> {
    if (!isWebGPUSupported()) throw new Error('当前浏览器不支持 WebGPU');
    const scene = new WebGPUScene(canvas);
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未获取到 WebGPU 适配器');
    scene.device = await adapter.requestDevice();
    scene.format = navigator.gpu.getPreferredCanvasFormat();
    const ctx = canvas.getContext('webgpu') as unknown as GPUCanvasContext | null;
    if (!ctx) throw new Error('无法创建 WebGPU 画布上下文');
    scene.context = ctx;
    ctx.configure({ device: scene.device, format: scene.format, alphaMode: 'opaque' });
    scene.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    scene.resize();
    scene.resizeObs = new ResizeObserver(() => scene.resize());
    if (canvas.parentElement) scene.resizeObs.observe(canvas.parentElement);
    await scene.initPipelines();
    scene.buildRockGeometry();
    scene.buildTerrain(design);
    scene.buildLineBuffer();
    return scene;
  }

  private resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(320, parent ? parent.clientWidth : this.canvas.clientWidth);
    const h = Math.max(240, parent ? parent.clientHeight : this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.dpr = dpr;
    const bw = Math.floor(w * dpr), bh = Math.floor(h * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw; this.canvas.height = bh;
    }
  }

  private async initPipelines() {
    const device = this.device;
    this.camBuf = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.camBGL = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    this.instBGL = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }],
    });
    this.camBG = device.createBindGroup({ layout: this.camBGL, entries: [{ binding: 0, resource: { buffer: this.camBuf } }] });

    const camLayout = device.createPipelineLayout({ bindGroupLayouts: [this.camBGL] });
    const rockLayout = device.createPipelineLayout({ bindGroupLayouts: [this.camBGL, this.instBGL] });

    this.terrainPipe = await device.createRenderPipelineAsync({
      layout: camLayout,
      vertex: {
        module: device.createShaderModule({ code: TERRAIN_WGSL }),
        entryPoint: 'vs',
        buffers: [{
          arrayStride: 36,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x3' },
          ],
        }],
      },
      fragment: { module: device.createShaderModule({ code: TERRAIN_WGSL }), entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    this.rockPipe = await device.createRenderPipelineAsync({
      layout: rockLayout,
      vertex: {
        module: device.createShaderModule({ code: ROCK_WGSL }),
        entryPoint: 'vs',
        buffers: [{
          arrayStride: 24,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
          ],
        }],
      },
      fragment: { module: device.createShaderModule({ code: ROCK_WGSL }), entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    this.linePipe = await device.createRenderPipelineAsync({
      layout: camLayout,
      vertex: {
        module: device.createShaderModule({ code: LINE_WGSL }),
        entryPoint: 'vs',
        buffers: [{
          arrayStride: 28,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x4' },
          ],
        }],
      },
      fragment: {
        module: device.createShaderModule({ code: LINE_WGSL }),
        entryPoint: 'fs',
        targets: [{
          format: this.format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'line-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });
  }

  /** 低多边形不规则岩块几何（细分二十面体 + 逐面扰动 + 平面法线，非索引） */
  private buildRockGeometry() {
    const t = (1 + Math.sqrt(5)) / 2;
    const verts: number[][] = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map((v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; });
    const faces: [number, number, number][] = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    const mid = (a: number[], b: number[]) => {
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const l = Math.hypot(m[0], m[1], m[2]);
      return [m[0] / l, m[1] / l, m[2] / l];
    };
    const hash3 = (x: number, y: number, z: number, seed: number) => {
      const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19) * 43758.5453;
      return s - Math.floor(s);
    };
    const out: number[] = [];
    let tri = 0;
    const emitTri = (a: number[], b: number[], c: number[]) => {
      // 逐顶点径向扰动，形成棱角
      const jitter = (p: number[]) => {
        const h = hash3(Math.round(p[0] * 100), Math.round(p[1] * 100), Math.round(p[2] * 100), tri);
        const k = 1 + (h - 0.5) * 0.34;
        return [p[0] * k, p[1] * k, p[2] * k];
      };
      const A = jitter(a), B = jitter(b), C = jitter(c);
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      for (const P of [A, B, C]) out.push(P[0], P[1], P[2], nx, ny, nz);
      tri++;
    };
    for (const [ia, ib, ic] of faces) {
      const a = verts[ia], b = verts[ib], c = verts[ic];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      emitTri(a, ab, ca);
      emitTri(ab, b, bc);
      emitTri(ca, bc, c);
      emitTri(ab, bc, ca);
    }
    this.rockVertCount = out.length / 6;
    this.rockVB = this.device.createBuffer({
      size: out.length * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.upload(this.rockVB, new Float32Array(out));
  }

  /** 岩块数量变化时重建实例缓冲 */
  setRockCount(n: number) {
    if (n === this.N && this.instBuf) return;
    this.N = n;
    this.instData = new Float32Array(n * 20);
    if (this.instBuf) this.instBuf.destroy();
    this.instBuf = this.device.createBuffer({
      size: n * 80,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.instBG = this.device.createBindGroup({
      layout: this.instBGL,
      entries: [{ binding: 0, resource: { buffer: this.instBuf } }],
    });
  }

  private buildTerrain(design: Design) {
    const b = design.bench;
    // 与引擎网格相近的范围，保证飞石/爆堆都在视野地形内
    const x0 = -Math.max(b.crestLength / 2 + 40, 60) - 10;
    const x1 = Math.max(b.crestLength / 2 + 40, 60) + 10;
    const z0 = -b.benchWidth - 16;
    const z1 = faceRunShort(b) + 100;
    const step = 1.6;
    const nx = Math.ceil((x1 - x0) / step) + 1;
    const nz = Math.ceil((z1 - z0) / step) + 1;
    const verts = new Float32Array(nx * nz * 9);
    const e = 1.4;
    const color = b ? design.lithology.rockColor : [0.4, 0.36, 0.32];
    for (let iz = 0; iz < nz; iz++) {
      const z = z0 + iz * step;
      for (let ix = 0; ix < nx; ix++) {
        const x = x0 + ix * step;
        const y = terrainHeight(b, x, z);
        const hx = (terrainHeight(b, x + e, z) - terrainHeight(b, x - e, z)) / (2 * e);
        const hz = (terrainHeight(b, x, z + e) - terrainHeight(b, x, z - e)) / (2 * e);
        let nxv = -hx, nyv = 1, nzv = -hz;
        const nl = Math.hypot(nxv, nyv, nzv);
        nxv /= nl; nyv /= nl; nzv /= nl;
        const noise = hash2(ix, iz) * 0.22 - 0.11;
        const faceDark = z > 0 && z < faceRunShort(b) ? 0.9 : 1.0;
        const o = (iz * nx + ix) * 9;
        verts[o] = x; verts[o + 1] = y; verts[o + 2] = z;
        verts[o + 3] = nxv; verts[o + 4] = nyv; verts[o + 5] = nzv;
        verts[o + 6] = clamp(color[0] * (1 + noise) * faceDark, 0, 1);
        verts[o + 7] = clamp(color[1] * (1 + noise) * faceDark, 0, 1);
        verts[o + 8] = clamp(color[2] * (1 + noise) * faceDark, 0, 1);
      }
    }
    const idxFull: number[] = [];
    const cut = design.holes;
    // 爆区切除矩形（局部坐标）：由孔网参数推算
    const patX = (cut.cols - 1) * cut.spacing + cut.spacing;
    const cutX0 = cut.offsetX - patX / 2 - 1.5;
    const cutX1 = cut.offsetX + patX / 2 + 1.5;
    const cutZ0 = -cut.frontBurden - (cut.rows - 1) * cut.rowSpacing - cut.rowSpacing / 2 - 1.5;
    const cutZ1 = faceRunShort(b) + 0.6;
    const idxCut: number[] = [];
    const inCut = (x: number, z: number) => x > cutX0 && x < cutX1 && z > cutZ0 && z < cutZ1;
    for (let iz = 0; iz < nz - 1; iz++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        const a = iz * nx + ix, bb = a + 1, c = a + nx, dd = c + 1;
        const cx = x0 + (ix + 0.5) * step, cz = z0 + (iz + 0.5) * step;
        const tri1 = [a, c, bb], tri2 = [bb, c, dd];
        idxFull.push(...tri1, ...tri2);
        if (!inCut(cx, cz)) idxCut.push(...tri1, ...tri2);
      }
    }
    const vb = this.device.createBuffer({ size: verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.upload(vb, verts);
    const ibFull = this.device.createBuffer({ size: idxFull.length * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.upload(ibFull, new Uint32Array(idxFull));
    const ibCut = this.device.createBuffer({ size: idxCut.length * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    this.upload(ibCut, new Uint32Array(idxCut));
    this.terrain = { vb, ibFull, ibCut, fullCount: idxFull.length, cutCount: idxCut.length };
  }

  private buildLineBuffer() {
    this.lineVB = this.device.createBuffer({
      size: this.lineData.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }

  /** 每帧渲染。drawRocks=false 时为设计预览（只显示完整台阶+孔位） */
  render(engine: BlastEngine | null, cam: OrbitCamera, azimuthDeg: number, opts: {
    drawRocks: boolean; showHoles: boolean; showWarning: boolean; warningRadius: number;
  }) {
    const device = this.device;
    this.resize();
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    mat4Perspective(this.proj, (52 * Math.PI) / 180, aspect, 0.5, 2500);
    const eye = cam.eye();
    mat4LookAt(this.view, eye, cam.target, [0, 1, 0]);
    mat4Mul(this.vpTmp, this.proj, this.view);
    this.vp.set(this.vpTmp);
    // 方位角根旋转（局部坐标 -> 世界）
    const az = (azimuthDeg * Math.PI) / 180;
    const qy = Math.sin(az / 2), qw = Math.cos(az / 2);
    composeMat4(this.rootMat, 0, 0, 0, 0, qy, 0, qw, 1, 1, 1);

    const cd = this.camData;
    cd.set(this.vp, 0); cd.set(this.rootMat, 16);
    cd[32] = eye[0]; cd[33] = eye[1]; cd[34] = eye[2]; cd[35] = 0;
    // 光向（归一化）
    let lx = -0.45, ly = 0.85, lz = 0.38;
    const ll = Math.hypot(lx, ly, lz); lx /= ll; ly /= ll; lz /= ll;
    cd[36] = lx; cd[37] = ly; cd[38] = lz; cd[39] = 1;
    cd[40] = 0.051; cd[41] = 0.075; cd[42] = 0.118; cd[43] = 1;
    this.upload(this.camBuf, cd);

    if (engine && this.N !== engine.N) this.setRockCount(engine.N);
    if (engine && this.instData && this.instBuf && this.instBG) {
      const data = this.instData;
      const N = engine.N;
      const m = new Float32Array(16);
      for (let i = 0; i < N; i++) {
        const sx = engine.rad[i] * engine.shape[i * 3];
        const sy = engine.rad[i] * engine.shape[i * 3 + 1];
        const sz = engine.rad[i] * engine.shape[i * 3 + 2];
        composeMat4(m, engine.px[i], engine.py[i], engine.pz[i],
          engine.q[i * 4], engine.q[i * 4 + 1], engine.q[i * 4 + 2], engine.q[i * 4 + 3],
          sx, sy, sz);
        data.set(m, i * 20);
        data[i * 20 + 16] = engine.col[i * 3];
        data[i * 20 + 17] = engine.col[i * 3 + 1];
        data[i * 20 + 18] = engine.col[i * 3 + 2];
        data[i * 20 + 19] = 1;
      }
      this.upload(this.instBuf, data);
    }

    // 线框叠加
    const lineVerts = this.buildOverlay(engine, opts);
    if (lineVerts > 0) this.upload(this.lineVB, this.lineData.subarray(0, lineVerts * 7));

    const texture = this.context.getCurrentTexture();
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: texture.createView(),
        clearValue: { r: 0.051, g: 0.075, b: 0.118, a: 1 },
        loadOp: 'clear', storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.ensureDepth(this.canvas.width, this.canvas.height),
        depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
      },
    });

    if (this.terrain) {
      const t = this.terrain;
      // 始终渲染完整台阶地形；5 万岩块从地形表面起爆抛出（物理高度场与渲染一致），
      // 爆区切除索引仅保留给可选的剖切视图。
      pass.setPipeline(this.terrainPipe);
      pass.setBindGroup(0, this.camBG);
      pass.setVertexBuffer(0, t.vb);
      pass.setIndexBuffer(t.ibFull, 'uint32');
      pass.drawIndexed(t.fullCount);
    }

    if (opts.drawRocks && engine && this.rockPipe && this.instBG) {
      pass.setPipeline(this.rockPipe);
      pass.setBindGroup(0, this.camBG);
      pass.setBindGroup(1, this.instBG);
      pass.setVertexBuffer(0, this.rockVB);
      pass.draw(this.rockVertCount, engine.N);
    }

    if (lineVerts > 0) {
      pass.setPipeline(this.linePipe);
      pass.setBindGroup(0, this.camBG);
      pass.setVertexBuffer(0, this.lineVB);
      pass.draw(lineVerts);
    }
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  private depthTex: GPUTexture | null = null;
  private depthW = 0; private depthH = 0;
  private ensureDepth(w: number, h: number): GPUTextureView {
    if (!this.depthTex || this.depthW !== w || this.depthH !== h) {
      this.depthTex?.destroy();
      this.depthTex = this.device.createTexture({
        size: { width: w, height: h }, format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.depthW = w; this.depthH = h;
    }
    return this.depthTex.createView();
  }

  /** 构造线框顶点（每顶点 7 floats：xyz + rgba），返回顶点数 */
  private buildOverlay(engine: BlastEngine | null, opts: { showHoles: boolean; showWarning: boolean; warningRadius: number }): number {
    const d = this.lineData;
    let v = 0;
    const push = (x1: number, y1: number, z1: number, r1: number, g1: number, b1: number, a1: number,
      x2: number, y2: number, z2: number, r2: number, g2: number, b2: number, a2: number) => {
      if (v + 2 > d.length / 7) return;
      let o = v * 7;
      d[o] = x1; d[o + 1] = y1; d[o + 2] = z1; d[o + 3] = r1; d[o + 4] = g1; d[o + 5] = b1; d[o + 6] = a1;
      o += 7;
      d[o] = x2; d[o + 1] = y2; d[o + 2] = z2; d[o + 3] = r2; d[o + 4] = g2; d[o + 5] = b2; d[o + 6] = a2;
      v += 2;
    };
    const delayColor = (ms: number, max: number): [number, number, number] => {
      const t = clamp(ms / Math.max(1, max), 0, 1);
      // 蓝->青->绿->黄->红
      const stops: [number, [number, number, number]][] = [
        [0, [0.35, 0.6, 1.0]], [0.33, [0.2, 0.9, 0.85]], [0.6, [0.45, 0.85, 0.35]],
        [0.8, [1.0, 0.78, 0.25]], [1, [1.0, 0.32, 0.25]],
      ];
      for (let i = 0; i < stops.length - 1; i++) {
        const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
        if (t <= t1) {
          const k = (t - t0) / (t1 - t0);
          return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
        }
      }
      return stops[stops.length - 1][1];
    };

    if (engine && opts.showHoles) {
      let maxD = 1;
      for (const h of engine.holes) maxD = Math.max(maxD, h.delayMs);
      for (const h of engine.holes) {
        const [r, g, b] = delayColor(h.delayMs, maxD);
        const topY = h.collarY + 2.4;
        push(h.x, h.collarY + 0.05, h.z, r, g, b, 0.95, h.x, topY, h.z, r, g, b, 0.95);
        // 孔口十字
        push(h.x - 0.9, h.collarY + 0.12, h.z, r, g, b, 0.8, h.x + 0.9, h.collarY + 0.12, h.z, r, g, b, 0.8);
        push(h.x, h.collarY + 0.12, h.z - 0.9, r, g, b, 0.8, h.x, h.collarY + 0.12, h.z + 0.9, r, g, b, 0.8);
      }
      // 起爆冲击波环（按仿真时间年龄）
      for (const ev of engine.events) {
        const age = engine.t - ev.t;
        if (age < 0 || age > 1.5) continue;
        const k = age / 1.5;
        const rad = 1.5 + age * 13;
        const alpha = (1 - k) * 0.85;
        const seg = 44;
        const y = engine.design.bench.height + 0.25;
        for (let s = 0; s < seg; s++) {
          const a0 = (s / seg) * Math.PI * 2, a1 = ((s + 1) / seg) * Math.PI * 2;
          push(ev.x + Math.cos(a0) * rad, y, ev.z + Math.sin(a0) * rad, 1.0, 0.62, 0.22, alpha,
            ev.x + Math.cos(a1) * rad, y, ev.z + Math.sin(a1) * rad, 1.0, 0.62, 0.22, alpha);
        }
      }
    }

    if (engine && opts.showWarning && opts.warningRadius > 0) {
      const R = opts.warningRadius;
      const y = engine.design.bench.height + 0.3;
      const cx = engine.centerX, cz = engine.centerZ;
      const seg = 140;
      for (let s = 0; s < seg; s++) {
        const a0 = (s / seg) * Math.PI * 2, a1 = ((s + 1) / seg) * Math.PI * 2;
        push(cx + Math.cos(a0) * R, y, cz + Math.sin(a0) * R, 1.0, 0.72, 0.2, 0.5,
          cx + Math.cos(a1) * R, y, cz + Math.sin(a1) * R, 1.0, 0.72, 0.2, 0.5);
      }
    }
    return v;
  }

  dispose() {
    this.resizeObs?.disconnect();
    this.depthTex?.destroy();
    this.instBuf?.destroy();
    this.camBuf?.destroy();
    this.rockVB?.destroy();
    this.lineVB?.destroy();
    this.terrain?.vb.destroy();
    this.terrain?.ibFull.destroy();
    this.terrain?.ibCut.destroy();
    this.device.destroy();
  }
}

function faceRunShort(b: Design['bench']): number {
  const a = (b.faceAngle * Math.PI) / 180;
  return b.height / Math.tan(a);
}

function hash2(ix: number, iz: number): number {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
