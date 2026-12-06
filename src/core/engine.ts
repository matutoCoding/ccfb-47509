// 台阶爆破仿真引擎（纯 TypeScript，无 DOM / GPU 依赖，可在 Node 中无头运行）
//
// 性能设计（5 万岩块 ≥30fps）：
//  - 全部岩块使用 Structure-of-Arrays TypedArray；
//  - 固定步长 1/60s，每步 O(N)，无岩块间两两碰撞；
//  - 爆堆用 1m 网格高度场沉积 + 坡度休止角滑动，碰撞只做高度场采样；
//  - 延时耦合参数在生成阶段一次性预算，发射速度预存于速度数组。
import type { Design, Hole } from './types';
import { Rng, clamp, integrateQuat } from './mathx';
import { buildHoles, faceRun, terrainHeight, designSeed, type BuiltHoles } from './design';
import { evaluateNetwork, type HoleCoupling } from './network-model';

export const GRAVITY = 9.81;
/** 真实延时 ms -> 仿真时间 s 的拉伸系数（让起爆顺序可慢放观察） */
export const DELAY_TIME_SCALE = 0.012;
const REPOSE_TAN = Math.tan((34 * Math.PI) / 180); // 破碎岩石休止角 ~34°
export const CELL = 1.0; // 爆堆网格边长 m

export type RockState = 0 | 1 | 2; // 0 待爆(原位) 1 运动/滚动 2 已沉降

export interface BlastEvent {
  t: number;
  holeId: number;
  x: number;
  y: number;
  z: number;
  delayMs: number;
}

export class BlastEngine {
  design: Design;
  seed: number;
  N: number;
  dt: number;
  holes: Hole[];
  built: BuiltHoles;
  couplings: HoleCoupling[];
  rng: Rng;

  // ---- 岩块 SoA ----
  px: Float32Array; py: Float32Array; pz: Float32Array;
  vx: Float32Array; vy: Float32Array; vz: Float32Array;
  q: Float32Array; // 4N
  wx: Float32Array; wy: Float32Array; wz: Float32Array;
  rad: Float32Array; // 等效半径 m
  shape: Float32Array; // 3N 三轴形状系数
  col: Float32Array; // 3N 颜色
  sizeMm: Float32Array;
  activateAt: Float32Array;
  holeOf: Int32Array;
  state: Uint8Array;
  bounces: Uint8Array;
  landX: Float32Array; landZ: Float32Array;
  rockMaxD: Float32Array;

  // ---- 爆堆高度场 ----
  gx0: number; gz0: number; nx: number; nz: number;
  pile: Float32Array;
  depositScale = 1;

  // ---- 时序 / 统计 ----
  t = 0;
  acc = 0;
  finished = false;
  forceFinished = false;
  settleCount = 0;
  flyMax = 0;
  events: BlastEvent[] = [];
  private firedHole: Uint8Array;
  fireAt: Float32Array;
  maxT: number;
  centerX: number;
  centerZ: number;
  faceRunM: number;
  private terrainTan: number;
  private terrainRun: number;

  constructor(design: Design, rockCount?: number, seed?: number) {
    this.design = design;
    this.N = rockCount ?? design.sim.rockCount;
    this.dt = design.sim.dt || 1 / 60;
    this.seed = seed ?? designSeed(design) ^ this.N;
    this.rng = new Rng(this.seed);

    const net = evaluateNetwork(design);
    this.holes = net.holes;
    this.couplings = net.couplings;
    this.built = buildHoles(design.bench, design.holes);
    // 让 built.holes 带上延时（位置一致）
    for (const h of this.built.holes) h.delayMs = this.holes[h.id].delayMs;

    this.faceRunM = faceRun(design.bench);
    this.terrainTan = Math.tan((design.bench.faceAngle * Math.PI) / 180);
    this.terrainRun = design.bench.height / this.terrainTan;
    this.centerX = this.built.center.x;
    this.centerZ = this.built.center.z;

    // 爆堆网格范围（覆盖爆区 + 抛掷区）
    const b = design.bench;
    this.gx0 = Math.min(-b.crestLength / 2 - 14, this.built.bounds.xMin - 6) - 42;
    const gx1 = Math.max(b.crestLength / 2 + 14, this.built.bounds.xMax + 6) + 42;
    this.gz0 = this.built.bounds.zMin - 8;
    const gz1 = this.faceRunM + 66;
    this.nx = Math.ceil((gx1 - this.gx0) / CELL) + 1;
    this.nz = Math.ceil((gz1 - this.gz0) / CELL) + 1;
    this.pile = new Float32Array(this.nx * this.nz);

    const nH = this.holes.length;
    this.firedHole = new Uint8Array(nH);
    this.fireAt = new Float32Array(nH);
    let spanSim = 0;
    for (const h of this.holes) {
      this.fireAt[h.id] = h.delayMs * DELAY_TIME_SCALE;
      spanSim = Math.max(spanSim, this.fireAt[h.id]);
    }
    this.maxT = Math.min(22, Math.max(11, spanSim + 9));

    // 分配数组
    const N = this.N;
    this.px = new Float32Array(N); this.py = new Float32Array(N); this.pz = new Float32Array(N);
    this.vx = new Float32Array(N); this.vy = new Float32Array(N); this.vz = new Float32Array(N);
    this.q = new Float32Array(N * 4);
    this.wx = new Float32Array(N); this.wy = new Float32Array(N); this.wz = new Float32Array(N);
    this.rad = new Float32Array(N);
    this.shape = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3);
    this.sizeMm = new Float32Array(N);
    this.activateAt = new Float32Array(N);
    this.holeOf = new Int32Array(N);
    this.state = new Uint8Array(N);
    this.bounces = new Uint8Array(N);
    this.landX = new Float32Array(N); this.landZ = new Float32Array(N);
    this.rockMaxD = new Float32Array(N);

    this.generateFragments();
  }

  // ---------------------------------------------------------------- 生成
  private generateFragments(): void {
    const d = this.design;
    const P = d.holes;
    const L = d.lithology;
    const b = d.bench;
    const rng = this.rng;
    const H = b.height;
    const tanA = Math.tan((b.faceAngle * Math.PI) / 180);

    // 按装药量分配岩块数
    const weights = this.holes.map((h) => Math.max(1, h.chargeKg));
    const W = weights.reduce((a, c) => a + c, 0);
    const counts = weights.map((w) => Math.floor((this.N * w) / W));
    let assigned = counts.reduce((a, c) => a + c, 0);
    const frac = weights
      .map((w, i) => ({ i, f: (this.N * w) / W - counts[i] }))
      .sort((a, c) => c.f - a.f);
    let k = 0;
    while (assigned < this.N) {
      counts[frac[k % frac.length].i]++;
      assigned++; k++;
    }

    const baseColor = L.rockColor;
    let idx = 0;
    let sampledVol = 0;

    for (let hi = 0; hi < this.holes.length; hi++) {
      const h = this.holes[hi];
      const cpl = this.couplings[h.id];
      const qCharge = h.chargeKg / (P.spacing * P.rowSpacing * H); // 单耗 kg/m3
      // Rosin-Rammler 特征中位径（工程标定）
      const jointFactor = clamp(0.7 + L.jointSpacing * 0.18, 0.8, 1.6) * (1 - 0.25 * L.jointDevelopment);
      const d50 =
        0.42 *
        Math.pow(L.hardness / 10, 0.55) *
        Math.pow(0.5 / qCharge, 0.5) *
        jointFactor *
        (1 - 0.18 * cpl.seqH) *
        (1 + 0.12 * cpl.crossSyncN);
      const nRR = clamp(1.1 + (L.hardness - 10) * 0.03 + L.jointDevelopment * 0.5 + cpl.seqH * 0.25, 0.7, 2.2);
      const x0 = d50 / Math.pow(Math.LN2, 1 / nRR); // 使中位径=d50

      const cnt = counts[hi];
      for (let j = 0; j < cnt && idx < this.N; j++, idx++) {
        // ---- 块度抽样 ----
        const u = Math.max(1e-6, rng.next());
        let dia = x0 * Math.pow(-Math.log(1 - u), 1 / nRR);
        // 节理控制的大块尾
        if (rng.next() < L.jointDevelopment * 0.22) {
          dia = rng.range(L.jointSpacing * 0.55, L.jointSpacing * 1.15);
        }
        dia = clamp(dia, 0.06, 1.8);
        const r = (dia / 2) * rng.range(0.85, 1.15);
        this.rad[idx] = r;
        this.sizeMm[idx] = dia * 1000;
        this.shape[idx * 3] = rng.range(0.82, 1.22);
        this.shape[idx * 3 + 1] = rng.range(0.72, 1.08);
        this.shape[idx * 3 + 2] = rng.range(0.82, 1.22);
        sampledVol += 4.2 * r * r * r;

        // ---- 原位位置（炮孔负担 cell 内，约束在台阶岩体中）----
        let x = h.x + rng.range(-0.5, 0.5) * P.spacing * 0.92 + rng.gauss() * P.spacing * 0.06;
        let z = h.z + rng.range(-0.5, 0.5) * P.rowSpacing * 0.92;
        if (h.row === 0) z += rng.range(0, 0.9);
        let y = rng.range(h.bottomY + 0.7, h.collarY - Math.max(0.6, r * 0.9));
        y = clamp(y, h.bottomY + r, H - r * 0.8);
        const faceZAtY = (H - y) / tanA;
        if (z > faceZAtY - 0.15) z = faceZAtY - rng.range(0.25, 0.9);

        this.px[idx] = x; this.py[idx] = y; this.pz[idx] = z;
        this.holeOf[idx] = h.id;
        this.landX[idx] = x; this.landZ[idx] = z;

        // ---- 颜色（岩性基调 + 随机扰动）----
        const cv = rng.range(0.8, 1.14);
        this.col[idx * 3] = clamp(baseColor[0] * cv + rng.range(-0.02, 0.02), 0, 1);
        this.col[idx * 3 + 1] = clamp(baseColor[1] * cv + rng.range(-0.02, 0.02), 0, 1);
        this.col[idx * 3 + 2] = clamp(baseColor[2] * cv + rng.range(-0.02, 0.02), 0, 1);

        // ---- 初始随机姿态 ----
        const qx = rng.gauss(), qy = rng.gauss(), qz = rng.gauss(), qw = rng.gauss();
        const ql = Math.hypot(qx, qy, qz, qw) || 1;
        this.q[idx * 4] = qx / ql; this.q[idx * 4 + 1] = qy / ql;
        this.q[idx * 4 + 2] = qz / ql; this.q[idx * 4 + 3] = qw / ql;
        this.wx[idx] = rng.gauss() * 9; this.wy[idx] = rng.gauss() * 9; this.wz[idx] = rng.gauss() * 9;

        // ---- 发射方向 / 速度（延时耦合）----
        let rx = x - h.x, rz = z - h.z;
        const rl = Math.hypot(rx, rz) || 1;
        rx /= rl; rz /= rl;
        // 水平方向 = 炮孔径向发散(弱) + 正面自由面定向(强) + 波浪侧向偏抛 + 随机离散
        const fanW = 0.34;
        let hdx = rx * fanW + cpl.waveBiasX * 1.1
          + rng.gauss() * (0.10 + cpl.jitterAdd * 0.30)
          + rng.gauss() * cpl.chaosN * 0.55;
        let hdz = rz * fanW + 0.55 + cpl.frontBoost * 0.85
          + rng.gauss() * (0.08 + cpl.jitterAdd * 0.22)
          + rng.gauss() * cpl.chaosN * 0.40;
        const hl = Math.hypot(hdx, hdz) || 1;
        hdx /= hl; hdz /= hl;
        let theta = rng.range(0.38, 0.72) + cpl.thetaDelta + rng.gauss() * 0.05;
        theta = clamp(theta, 0.08, 1.25);
        const ct = Math.cos(theta), st = Math.sin(theta);
        let dx = hdx * ct, dy = st, dz = hdz * ct;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl; dy /= dl; dz /= dl;

        const sizeF = clamp(Math.pow(0.3 / Math.max(r, 0.05), 0.25), 0.6, 1.5);
        const hardF = clamp(14 / L.hardness, 0.72, 1.4);
        let v = (4.0 + 5.2 * clamp(qCharge / 0.55, 0.55, 1.7)) * hardF * sizeF * cpl.speedMul * rng.range(0.85, 1.18);
        v = clamp(v, 3, 24);
        this.vx[idx] = dx * v; this.vy[idx] = dy * v; this.vz[idx] = dz * v;

        this.activateAt[idx] = h.delayMs * DELAY_TIME_SCALE + rng.range(0, 0.15);
        this.state[idx] = 0;
      }
    }
    // 注：爆堆高度场直接使用各岩块自身几何体积沉积，与 5 万实例的视觉尺寸一致；
    // 松散系数在分析层按块度分布做工程估算。
    this.depositScale = 1;
  }

  // ---------------------------------------------------------------- 高度场
  private cellIndex(x: number, z: number): number {
    const ix = clamp(Math.floor((x - this.gx0) / CELL), 0, this.nx - 1);
    const iz = clamp(Math.floor((z - this.gz0) / CELL), 0, this.nz - 1);
    return iz * this.nx + ix;
  }

  pileAt(x: number, z: number): number {
    if (x < this.gx0 || z < this.gz0 || x > this.gx0 + this.nx * CELL || z > this.gz0 + this.nz * CELL) return 0;
    const fx = (x - this.gx0) / CELL;
    const fz = (z - this.gz0) / CELL;
    const ix = Math.min(this.nx - 2, Math.floor(fx));
    const iz = Math.min(this.nz - 2, Math.floor(fz));
    const tx = fx - ix, tz = fz - iz;
    const i00 = iz * this.nx + ix, i10 = i00 + 1, i01 = i00 + this.nx, i11 = i01 + 1;
    const p = this.pile;
    const a = p[i00] * (1 - tx) + p[i10] * tx;
    const b = p[i01] * (1 - tx) + p[i11] * tx;
    return a * (1 - tz) + b * tz;
  }

  surfaceAt(x: number, z: number): number {
    const H = this.design.bench.height;
    let ty: number;
    if (z <= 0) ty = H;
    else if (z >= this.terrainRun) ty = 0;
    else ty = H - (z / this.terrainRun) * H;
    return ty + this.pileAt(x, z);
  }

  /** 沉积一块岩块的体积到爆堆网格（高斯核，体积守恒；使用岩块自身几何体积，与渲染一致） */
  private deposit(x: number, z: number, r: number): void {
    // 落点在网格外（极远飞石）不向边界挤压堆积
    if (x < this.gx0 || z < this.gz0 || x > this.gx0 + this.nx * CELL || z > this.gz0 + this.nz * CELL) return;
    const vol = 4.2 * r * r * r;
    const R = clamp(r * 3.0, 1.5, 3.4);
    const sigma = R * 0.62;
    const cx = (x - this.gx0) / CELL;
    const cz = (z - this.gz0) / CELL;
    const radCells = Math.ceil(R / CELL);
    const icx = Math.round(cx), icz = Math.round(cz);
    let wSum = 0;
    const weights: [number, number, number][] = [];
    for (let dz = -radCells; dz <= radCells; dz++) {
      for (let dx = -radCells; dx <= radCells; dx++) {
        const ix = icx + dx, iz = icz + dz;
        if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) continue;
        const wx = (ix - cx) * CELL, wz = (iz - cz) * CELL;
        const dist2 = wx * wx + wz * wz;
        const w = Math.exp(-dist2 / (2 * sigma * sigma));
        if (w < 0.02) continue;
        weights.push([ix, iz, w]);
        wSum += w;
      }
    }
    if (wSum <= 0) {
      this.pile[this.cellIndex(x, z)] += vol / (CELL * CELL);
      return;
    }
    const dhBase = vol / (CELL * CELL) / wSum;
    for (const [ix, iz, w] of weights) this.pile[iz * this.nx + ix] += dhBase * w;
  }

  /** 沉降一块岩块：沉积体积、落到当前爆堆表面 */
  settle(i: number): void {
    this.state[i] = 2;
    this.settleCount++;
    const x = this.px[i], z = this.pz[i];
    this.landX[i] = x; this.landZ[i] = z;
    this.deposit(x, z, this.rad[i]);
    const cr = this.rad[i] * 0.85;
    this.py[i] = this.surfaceAt(x, z) + cr;
    this.vx[i] = this.vy[i] = this.vz[i] = 0;
    this.wx[i] = this.wy[i] = this.wz[i] = 0;
  }

  // ---------------------------------------------------------------- 步进
  /** 真实帧时间推进（带固定步长累加器）；rate 为播放速率（慢放<1） */
  advance(frameDt: number, rate = 1): void {
    if (this.finished) return;
    this.acc += Math.min(frameDt, 0.05) * rate;
    let steps = 0;
    while (this.acc >= this.dt && steps < 6) {
      this.step(this.dt);
      this.acc -= this.dt;
      steps++;
      if (this.finished) { this.acc = 0; break; }
    }
    if (steps === 6) this.acc = 0; // 掉帧时不追帧，保证实时性
  }

  /** 无头运行用：直接推进一个固定步 */
  step(dt: number = this.dt): void {
    if (this.finished) return;
    this.t += dt;

    // 起爆事件
    for (let id = 0; id < this.holes.length; id++) {
      if (!this.firedHole[id] && this.t >= this.fireAt[id]) {
        this.firedHole[id] = 1;
        const h = this.holes[id];
        this.events.push({ t: this.t, holeId: id, x: h.x, y: this.design.bench.height * 0.55, z: h.z, delayMs: h.delayMs });
      }
    }

    const N = this.N;
    const g = GRAVITY;
    for (let i = 0; i < N; i++) {
      const st = this.state[i];
      if (st === 2) continue;
      if (st === 0) {
        if (this.t < this.activateAt[i]) continue;
        this.state[i] = 1;
      }

      // 积分
      this.vy[i] -= g * dt;
      const drag = 1 - 0.04 * dt;
      this.vx[i] *= drag; this.vy[i] *= drag; this.vz[i] *= drag;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      integrateQuat(this.q, this.wx[i], this.wy[i], this.wz[i], dt);
      this.wx[i] *= 0.992; this.wy[i] *= 0.992; this.wz[i] *= 0.992;

      // 飞石距离统计（距爆区中心水平距离）
      const dx = this.px[i] - this.centerX;
      const dz = this.pz[i] - this.centerZ;
      const dd = Math.hypot(dx, dz);
      if (dd > this.rockMaxD[i]) this.rockMaxD[i] = dd;
      if (dd > this.flyMax) this.flyMax = dd;

      // 高度场碰撞
      const cr = this.rad[i] * 0.85;
      const surf = this.surfaceAt(this.px[i], this.pz[i]);
      if (this.py[i] - cr < surf) {
        this.py[i] = surf + cr;
        const e = 0.7;
        const gx = (this.surfaceAt(this.px[i] + e, this.pz[i]) - this.surfaceAt(this.px[i] - e, this.pz[i])) / (2 * e);
        const gz = (this.surfaceAt(this.px[i], this.pz[i] + e) - this.surfaceAt(this.px[i], this.pz[i] - e)) / (2 * e);
        let nx = -gx, ny = 1, nz = -gz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        const vn = this.vx[i] * nx + this.vy[i] * ny + this.vz[i] * nz;
        if (vn < 0) {
          const rest = 0.14;
          this.vx[i] -= (1 + rest) * vn * nx;
          this.vy[i] -= (1 + rest) * vn * ny;
          this.vz[i] -= (1 + rest) * vn * nz;
          // 切向摩擦（滚动阻力）
          this.vx[i] *= 0.74;
          this.vz[i] *= 0.74;
          this.vy[i] *= 0.92;
          this.bounces[i]++;
          // 滚动角速度
          const iv = 1 / Math.max(cr, 0.05);
          this.wx[i] = (ny * this.vz[i] - nz * this.vy[i]) * iv;
          this.wy[i] = (nz * this.vx[i] - nx * this.vz[i]) * iv;
          this.wz[i] = (nx * this.vy[i] - ny * this.vx[i]) * iv;
        }
        const slope = Math.atan(Math.hypot(gx, gz));
        const speed = Math.hypot(this.vx[i], this.vy[i], this.vz[i]);
        if ((slope <= REPOSE_TAN && speed < 2.1) || this.bounces[i] >= 4 || speed < 0.7) {
          this.settle(i);
          continue;
        }
        // 坡面上重力切向分量助滑
        const gm = g / Math.sqrt(1 + gx * gx + gz * gz);
        this.vx[i] += (-gx / (Math.hypot(gx, gz) || 1)) * gm * Math.sin(slope) * dt * 0.5;
        this.vz[i] += (-gz / (Math.hypot(gx, gz) || 1)) * gm * Math.sin(slope) * dt * 0.5;
      }

      // 越界保护：飞出网格很远则就地沉降
      if (
        this.px[i] < this.gx0 - 10 || this.px[i] > this.gx0 + this.nx * CELL + 10 ||
        this.pz[i] < this.gz0 - 10 || this.pz[i] > this.gz0 + this.nz * CELL + 10 ||
        this.py[i] < -5
      ) {
        this.settle(i);
      }
    }

    if (this.settleCount >= N) {
      this.finished = true;
    } else if (this.t >= this.maxT) {
      // 超时：将仍在运动的岩块就地沉积，保证分析完整
      for (let i = 0; i < N; i++) if (this.state[i] !== 2) this.settle(i);
      this.finished = true;
      this.forceFinished = true;
    }
  }

  /** 无头跑完整个仿真 */
  runToCompletion(maxSteps = 2000, onStep?: (s: number) => void): void {
    let s = 0;
    while (!this.finished && s < maxSteps) {
      this.step(this.dt);
      s++;
      if (onStep && s % 120 === 0) onStep(s);
    }
    if (!this.finished) {
      for (let i = 0; i < this.N; i++) if (this.state[i] !== 2) this.settle(i);
      this.finished = true;
    }
  }
}
