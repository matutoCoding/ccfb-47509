// WebGPU 渲染器：地形网格 + 5 万岩块单次实例化绘制 + 炮孔标记 + 爆效/警戒环
// 实例布局（stride 64B，16 floats）：
// [px,py,pz, sx,sy,sz, qx,qy,qz,qw, r,g,b, alpha, pad,pad]

import type { TerrainMeshData } from '../core/geometry';
import type { Mat4 } from '../core/math';

const MAX_ROCKS = 50000;
const MAX_MARKERS = 256;
const MAX_FX = 256;
const INST_STRIDE = 64; // bytes

const WGSL = /* wgsl */ `
struct Uniforms {
  vp: mat4x4<f32>,
  camPos: vec4<f32>,
  lightDir: vec4<f32>,
};
@group(0) @binding(0) var<uniform> U: Uniforms;

struct VOut {
  @builtin(position) cp: vec4<f32>,
  @location(0) n: vec3<f32>,
  @location(1) col: vec3<f32>,
  @location(2) world: vec3<f32>,
  @location(3) alpha: f32,
};

fn qrot(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> {
  let qv = q.xyz;
  let t = 2.0 * cross(qv, v);
  return v + q.w * t + cross(qv, t);
}

struct MeshIn {
  @location(0) pos: vec3<f32>,
  @location(1) nrm: vec3<f32>,
  @location(2) col: vec3<f32>,
};
@vertex
fn vs_mesh(in: MeshIn) -> VOut {
  var o: VOut;
  o.cp = U.vp * vec4<f32>(in.pos, 1.0);
  o.n = in.nrm;
  o.col = in.col;
  o.world = in.pos;
  o.alpha = 1.0;
  return o;
}

struct InstIn {
  @location(0) pos: vec3<f32>,
  @location(1) nrm: vec3<f32>,
  @location(2) ipos: vec3<f32>,
  @location(3) iscale: vec3<f32>,
  @location(4) iquat: vec4<f32>,
  @location(5) icolor: vec3<f32>,
  @location(6) ialpha: f32,
};
@vertex
fn vs_inst(in: InstIn) -> VOut {
  var o: VOut;
  let sc = max(in.iscale, vec3<f32>(0.0001));
  let local = in.pos * in.iscale;
  let world = in.ipos + qrot(in.iquat, local);
  o.cp = U.vp * vec4<f32>(world, 1.0);
  o.n = normalize(qrot(in.iquat, in.nrm / sc));
  o.col = in.icolor;
  o.world = world;
  o.alpha = in.ialpha;
  return o;
}

@fragment
fn fs_main(in: VOut) -> @location(0) vec4<f32> {
  let N = normalize(in.n);
  let L = normalize(U.lightDir.xyz);
  let diff = max(dot(N, L), 0.0);
  let hemi = 0.20 + 0.22 * max(N.y, 0.0);
  let shade = hemi + 0.85 * diff;
  var col = in.col * shade;
  let V = normalize(U.camPos.xyz - in.world);
  let rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.10;
  col += rim * vec3<f32>(0.55, 0.62, 0.75);
  let d = distance(in.world, U.camPos.xyz);
  let fog = clamp((d - 115.0) / 190.0, 0.0, 0.82);
  let fogCol = vec3<f32>(0.055, 0.065, 0.085);
  col = mix(col, fogCol, fog);
  return vec4<f32>(col, in.alpha);
}
`;

interface Geo {
  buf: GPUBuffer;
  count: number;
}

export interface FrameScene {
  vp: Mat4;
  eye: [number, number, number];
  lightDir: [number, number, number];
  rockData: Float32Array; // 长度 = rockCount*16
  rockCount: number;
  markerData: Float32Array;
  markerCount: number;
  ringData: Float32Array;
  ringCount: number;
  flashData: Float32Array;
  flashCount: number;
}

export class WebGPURenderer {
  readonly backend = 'WebGPU';
  private canvas!: HTMLCanvasElement;
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private depthTex: GPUTexture | null = null;
  private depthView: GPUTextureView | null = null;
  private dpr = 1;

  private ub!: GPUBuffer;
  private ubData = new Float32Array(32);
  private bg!: GPUBindGroup;
  private pipelineLayout!: GPUPipelineLayout;
  private disposed = false;

  private pipeTerrain!: GPURenderPipeline;
  private pipeInst!: GPURenderPipeline;
  private pipeBlend!: GPURenderPipeline;

  private terrainBuf: GPUBuffer | null = null;
  private terrainCount = 0;
  private rockGeo!: Geo;
  private cylinderGeo!: Geo;
  private ringGeo!: Geo;
  private rockInstBuf!: GPUBuffer;
  private markerInstBuf!: GPUBuffer;
  private ringInstBuf!: GPUBuffer;
  private flashInstBuf!: GPUBuffer;

  async init(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU（需要 Chrome/Edge 113+ 或开启 WebGPU）');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未获取到 WebGPU 适配器（可能显卡驱动过旧或被禁用）');
    this.device = await adapter.requestDevice();
    this.device.lost.then((info) => {
      if (!this.disposed) console.error('WebGPU device lost:', info.message);
    });
    this.device.addEventListener('uncapturederror', (e) => {
      console.error('WebGPU 校验错误:', (e as GPUUncapturedErrorEvent).error.message);
    });
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('无法创建 WebGPU 画布上下文');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    ctx.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    //  uniform buffer
    this.ub = this.device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

    const module = this.device.createShaderModule({ code: WGSL });
    if (module.getCompilationInfo) {
      const info = await module.getCompilationInfo();
      const errs = info.messages.filter((m) => m.type === 'error');
      if (errs.length) throw new Error('WGSL 编译错误: ' + errs.map((e) => e.message).join('; '));
    }

    const depthStencil = { format: 'depth24plus' as GPUTextureFormat, depthWriteEnabled: true, depthCompare: 'less' as GPUCompareFunction };

    // 显式共享管线布局：三个管线（地形/实例/混合）共用同一个 uniform BindGroupLayout，
    // 避免 layout:'auto' 各自生成不兼容的 BGL 导致命令缓冲被校验作废（黑屏）。
    const uniformBgl = this.device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' as GPUBufferBindingType },
        },
      ],
    });
    this.pipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [uniformBgl] });
    this.bg = this.device.createBindGroup({
      layout: uniformBgl,
      entries: [{ binding: 0, resource: { buffer: this.ub } }],
    });

    const terrainLayout: GPUVertexBufferLayout = {
      arrayStride: 36,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x3' },
      ],
    };
    const geoLayout: GPUVertexBufferLayout = {
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
      ],
    };
    const instLayout: GPUVertexBufferLayout = {
      arrayStride: INST_STRIDE,
      stepMode: 'instance',
      attributes: [
        { shaderLocation: 2, offset: 0, format: 'float32x3' },
        { shaderLocation: 3, offset: 12, format: 'float32x3' },
        { shaderLocation: 4, offset: 24, format: 'float32x4' },
        { shaderLocation: 5, offset: 40, format: 'float32x3' },
        { shaderLocation: 6, offset: 52, format: 'float32' },
      ],
    };

    this.pipeTerrain = this.device.createRenderPipeline({
      layout: this.pipelineLayout,
      vertex: { module, entryPoint: 'vs_mesh', buffers: [terrainLayout] },
      fragment: { module, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil,
    });
    this.pipeInst = this.device.createRenderPipeline({
      layout: this.pipelineLayout,
      vertex: { module, entryPoint: 'vs_inst', buffers: [geoLayout, instLayout] },
      fragment: { module, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil,
    });
    this.pipeBlend = this.device.createRenderPipeline({
      layout: this.pipelineLayout,
      vertex: { module, entryPoint: 'vs_inst', buffers: [geoLayout, instLayout] },
      fragment: {
        module,
        entryPoint: 'fs_main',
        targets: [
          {
            format: this.format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });

    // 几何
    this.rockGeo = this.createGeo(buildRockGeometry());
    this.cylinderGeo = this.createGeo(buildCylinderGeometry());
    this.ringGeo = this.createGeo(buildRingGeometry());

    // 实例缓冲
    this.rockInstBuf = this.device.createBuffer({ size: MAX_ROCKS * INST_STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.markerInstBuf = this.device.createBuffer({ size: MAX_MARKERS * INST_STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.ringInstBuf = this.device.createBuffer({ size: MAX_FX * INST_STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.flashInstBuf = this.device.createBuffer({ size: MAX_FX * INST_STRIDE, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });

    this.syncSize(true);
  }

  private createGeo(interleaved: Float32Array): Geo {
    const buf = this.device.createBuffer({ size: interleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.upload(buf, interleaved);
    return { buf, count: interleaved.length / 6 };
  }

  /** 上传 TypedArray（TS 5.7+ 泛型 ArrayBufferLike 与 WebGPU 签名的兼容转换） */
  private upload(buf: GPUBuffer, data: Float32Array): void {
    this.device.queue.writeBuffer(buf, 0, data as unknown as GPUAllowSharedBufferSource);
  }

  setTerrain(mesh: TerrainMeshData): void {
    const interleaved = new Float32Array(mesh.vertexCount * 9);
    for (let v = 0; v < mesh.vertexCount; v++) {
      interleaved[v * 9 + 0] = mesh.positions[v * 3];
      interleaved[v * 9 + 1] = mesh.positions[v * 3 + 1];
      interleaved[v * 9 + 2] = mesh.positions[v * 3 + 2];
      interleaved[v * 9 + 3] = mesh.normals[v * 3];
      interleaved[v * 9 + 4] = mesh.normals[v * 3 + 1];
      interleaved[v * 9 + 5] = mesh.normals[v * 3 + 2];
      interleaved[v * 9 + 6] = mesh.colors[v * 3];
      interleaved[v * 9 + 7] = mesh.colors[v * 3 + 1];
      interleaved[v * 9 + 8] = mesh.colors[v * 3 + 2];
    }
    if (this.terrainBuf) this.terrainBuf.destroy();
    this.terrainBuf = this.device.createBuffer({ size: interleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.upload(this.terrainBuf, interleaved);
    this.terrainCount = mesh.vertexCount;
  }

  private syncSize(force = false): void {
    const c = this.canvas;
    const w = Math.max(2, Math.floor(c.clientWidth * this.dpr));
    const h = Math.max(2, Math.floor(c.clientHeight * this.dpr));
    if (force || c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      if (this.depthTex) this.depthTex.destroy();
      this.depthTex = this.device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.depthView = this.depthTex.createView();
    }
  }

  render(scene: FrameScene): void {
    if (!this.device) return;
    this.syncSize();
    const { device } = this;

    // uniform
    const u = this.ubData;
    u.set(scene.vp, 0);
    u[16] = scene.eye[0]; u[17] = scene.eye[1]; u[18] = scene.eye[2]; u[19] = 1;
    u[20] = scene.lightDir[0]; u[21] = scene.lightDir[1]; u[22] = scene.lightDir[2]; u[23] = 0;
    this.upload(this.ub, u);

    // 实例数据上传（仅有效前缀）
    if (scene.rockCount > 0) this.upload(this.rockInstBuf, scene.rockData.subarray(0, scene.rockCount * 16));
    if (scene.markerCount > 0) this.upload(this.markerInstBuf, scene.markerData.subarray(0, scene.markerCount * 16));
    if (scene.ringCount > 0) this.upload(this.ringInstBuf, scene.ringData.subarray(0, scene.ringCount * 16));
    if (scene.flashCount > 0) this.upload(this.flashInstBuf, scene.flashData.subarray(0, scene.flashCount * 16));

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0.055, g: 0.065, b: 0.085, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.depthView!,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setBindGroup(0, this.bg);

    // 地形
    if (this.terrainBuf) {
      pass.setPipeline(this.pipeTerrain);
      pass.setVertexBuffer(0, this.terrainBuf);
      pass.draw(this.terrainCount);
    }

    // 岩石（不透明）
    pass.setPipeline(this.pipeInst);
    pass.setVertexBuffer(0, this.rockGeo.buf);
    pass.setVertexBuffer(1, this.rockInstBuf);
    if (scene.rockCount > 0) pass.draw(this.rockGeo.count, scene.rockCount);

    // 炮孔标记
    pass.setVertexBuffer(0, this.cylinderGeo.buf);
    pass.setVertexBuffer(1, this.markerInstBuf);
    if (scene.markerCount > 0) pass.draw(this.cylinderGeo.count, scene.markerCount);

    // 特效（混合）：警戒/冲击波环 + 爆闪光球
    pass.setPipeline(this.pipeBlend);
    pass.setVertexBuffer(0, this.ringGeo.buf);
    pass.setVertexBuffer(1, this.ringInstBuf);
    if (scene.ringCount > 0) pass.draw(this.ringGeo.count, scene.ringCount);
    pass.setVertexBuffer(0, this.rockGeo.buf);
    pass.setVertexBuffer(1, this.flashInstBuf);
    if (scene.flashCount > 0) pass.draw(this.rockGeo.count, scene.flashCount);

    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  dispose(): void {
    this.disposed = true;
    try { this.depthTex?.destroy(); } catch { /* noop */ }
    this.device?.destroy();
  }
}

// ---------------- 几何生成（交错 pos+normal，非索引） ----------------

function pushTri(out: number[], a: number[], b: number[], c: number[], normalOverride?: number[]): void {
  let nx: number, ny: number, nz: number;
  if (normalOverride) {
    [nx, ny, nz] = normalOverride;
  } else {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
  }
  for (const p of [a, b, c]) out.push(p[0], p[1], p[2], nx, ny, nz);
}

function buildRockGeometry(): Float32Array {
  const t = (1 + Math.sqrt(5)) / 2;
  const base: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  // 确定性径向扰动，形成棱角岩块
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const verts = base.map((v) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    const r = 1 + (rnd() - 0.5) * 0.42;
    return [v[0] / l * r, v[1] / l * r, v[2] / l * r];
  });
  const out: number[] = [];
  for (const f of faces) {
    const a = verts[f[0]], b = verts[f[1]], c = verts[f[2]];
    const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    // 用法线与面心（相对原点）同向保证朝外
    if (nx * cx + ny * cy + nz * cz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    pushTri(out, a, b, c, [nx, ny, nz]);
  }
  return new Float32Array(out);
}

function buildCylinderGeometry(seg = 16): Float32Array {
  const out: number[] = [];
  const y0 = -0.5, y1 = 0.5;
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p00 = [c0, y0, s0], p10 = [c1, y0, s1], p11 = [c1, y1, s1], p01 = [c0, y1, s0];
    // 侧面（法线径向）
    pushTri(out, p00, p10, p11, [c0, 0, s0]);
    pushTri(out, p00, p11, p01, [c0, 0, s0]);
    // 顶盖
    pushTri(out, [0, y1, 0], p01, p11, [0, 1, 0]);
  }
  return new Float32Array(out);
}

function buildRingGeometry(seg = 72, inner = 0.965, outer = 1.0): Float32Array {
  const out: number[] = [];
  const n = [0, 1, 0];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const i0 = [Math.cos(a0) * inner, 0, Math.sin(a0) * inner];
    const o0 = [Math.cos(a0) * outer, 0, Math.sin(a0) * outer];
    const i1 = [Math.cos(a1) * inner, 0, Math.sin(a1) * inner];
    const o1 = [Math.cos(a1) * outer, 0, Math.sin(a1) * outer];
    pushTri(out, i0, o0, o1, n);
    pushTri(out, i0, o1, i1, n);
  }
  return new Float32Array(out);
}

/** 写入一个实例到 16-float 实例数组 */
export function writeInstance(
  arr: Float32Array,
  idx: number,
  x: number, y: number, z: number,
  sx: number, sy: number, sz: number,
  qx: number, qy: number, qz: number, qw: number,
  r: number, g: number, b: number,
  alpha = 1,
): void {
  const o = idx * 16;
  arr[o] = x; arr[o + 1] = y; arr[o + 2] = z;
  arr[o + 3] = sx; arr[o + 4] = sy; arr[o + 5] = sz;
  arr[o + 6] = qx; arr[o + 7] = qy; arr[o + 8] = qz; arr[o + 9] = qw;
  arr[o + 10] = r; arr[o + 11] = g; arr[o + 12] = b;
  arr[o + 13] = alpha; arr[o + 14] = 0; arr[o + 15] = 0;
}

export { MAX_ROCKS, MAX_MARKERS, MAX_FX };
