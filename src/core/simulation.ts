// 岩块破碎抛掷仿真器（自研）：
// - 5 万岩块 SoA TypedArray，固定步长 1/120s 半隐式欧拉积分 + 重力 + 空气阻力
// - 每个炮孔按网路延时起爆，起爆时激活其岩块并施加延时感知初速
// - 碰撞：台阶地形高度场（含已爆区开挖）+ 爆堆高度场双线性采样；
//   落地反弹/摩擦后沉积体积到堆高网格，堆体按休止角做邻居松弛形成自然爆堆
// - 岩块四元数翻滚；逐块跟踪轨迹到孔网矩形的最大水平距离（飞石）
// 纯 CPU 计算，与渲染解耦：交互式每帧跑若干固定步，对比页可无头跑完整程。

import type { Design, HoleInfo, PileGridData } from './types';
import { mulberry32, clamp, DEG } from './math';
import { terrainHeight, patternBounds, distanceToPatternRect, generateHoles, blastFootprintRect, type PatternRect } from './geometry';
import { buildFragmentField, type FragmentField } from './fragmentation';
import { computeHoleLaunchParams } from './blast';

export const PHYS_DT = 1 / 120;
export const GRAVITY = 9.81;
export const REPOSE_ANGLE = 37; // 爆破岩堆休止角（度）
const REPOSE_TAN = Math.tan(REPOSE_ANGLE * DEG);
const RELAX_EVERY_STEPS = 10;
const MAX_SIM_TIME = 24; // 安全上限 s

// 堆高/碰撞网格范围（覆盖孔网 + 前向抛掷 + 侧向飞石）
export const GRID_MIN_X = -85;
export const GRID_MAX_X = 85;
export const GRID_MIN_Z = -38;
export const GRID_MAX_Z = 108;
export const GRID_CELL = 0.5;
export const GRID_NX = Math.round((GRID_MAX_X - GRID_MIN_X) / GRID_CELL); // 340
export const GRID_NZ = Math.round((GRID_MAX_Z - GRID_MIN_Z) / GRID_CELL); // 292

export const STATE_INACTIVE = 0;
export const STATE_FLYING = 1;
export const STATE_SETTLED = 2;

export interface BlastEvent {
  t: number;
  holeIndex: number;
  x: number;
  y: number;
  z: number;
  charge: number;
  syncN: number;
}

export class Simulation {
  readonly design: Design;
  readonly holes: HoleInfo[];
  readonly field: FragmentField;
  readonly rect: PatternRect;
  readonly seed: number;

  readonly N: number;
  // 运动状态 SoA
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly qx: Float32Array;
  readonly qy: Float32Array;
  readonly qz: Float32Array;
  readonly qw: Float32Array;
  readonly wx: Float32Array;
  readonly wy: Float32Array;
  readonly wz: Float32Array;
  readonly state: Uint8Array;
  readonly age: Float32Array;
  readonly maxRange: Float32Array;

  // 高度场
  readonly pile: Float32Array;
  readonly baseH: Float32Array;
  readonly broken: Uint8Array;

  simTime = 0;
  steps = 0;
  settledCount = 0;
  flyingCount = 0;
  firedCount = 0;
  finished = false;
  events: BlastEvent[] = [];
  /** 当前实时飞石最远 m（供 HUD/警戒圈） */
  liveFlyrock = 0;

  private readonly fireOrder: { t: number; h: number }[];
  private firePtr = 0;
  private rng: () => number;
  private relaxCounter = 0;
  private readonly launchParams;
  /** 堆高活跃区域（沉积边界 + 余量），松弛只扫该子矩形 */
  private rgn = { ix0: GRID_NX, ix1: -1, iz0: GRID_NZ, iz1: -1 };

  constructor(design: Design, seed = 20261206, field?: FragmentField) {
    this.design = design;
    this.seed = seed;
    // 孔位由设计确定性生成（与 UI 一致）
    this.holes = generateHoles(design);
    this.field = field ?? buildFragmentField(design, this.holes, seed);
    this.N = this.field.count;
    // 飞石/碰撞参考系：整个爆破区块足迹（孔网 + 前排至坡脚坡面）
    this.rect = blastFootprintRect(design, this.holes);
    this.launchParams = computeHoleLaunchParams(design, this.holes);

    const n = this.N;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.qx = new Float32Array(n);
    this.qy = new Float32Array(n);
    this.qz = new Float32Array(n);
    this.qw = new Float32Array(n).fill(1);
    this.wx = new Float32Array(n);
    this.wy = new Float32Array(n);
    this.wz = new Float32Array(n);
    this.state = new Uint8Array(n);
    this.age = new Float32Array(n);
    this.maxRange = new Float32Array(n);

    const cells = GRID_NX * GRID_NZ;
    this.pile = new Float32Array(cells);
    this.baseH = new Float32Array(cells);
    this.broken = new Uint8Array(cells);
    for (let iz = 0; iz < GRID_NZ; iz++) {
      const z = GRID_MIN_Z + (iz + 0.5) * GRID_CELL;
      for (let ix = 0; ix < GRID_NX; ix++) {
        const x = GRID_MIN_X + (ix + 0.5) * GRID_CELL;
        this.baseH[iz * GRID_NX + ix] = terrainHeight(design.bench, x, z);
      }
    }

    this.fireOrder = this.launchParams
      .map((p) => ({ t: p.tDet, h: p.holeIndex }))
      .sort((a, b) => a.t - b.t || a.h - b.h);

    this.rng = mulberry32(seed ^ 0x9e3779b9);
    this.markBlastZone();
    this.reset();
  }

  /** 复位到初始未起爆状态（保留 field 与网格分配） */
  reset(): void {
    this.state.fill(STATE_INACTIVE);
    this.vx.fill(0); this.vy.fill(0); this.vz.fill(0);
    this.wx.fill(0); this.wy.fill(0); this.wz.fill(0);
    this.age.fill(0);
    this.maxRange.fill(0);
    this.qx.fill(0); this.qy.fill(0); this.qz.fill(0); this.qw.fill(1);
    this.pile.fill(0);
    this.broken.fill(0);
    this.markBlastZone(); // 爆区开挖范围与运行次数无关，复位后重建
    this.simTime = 0;
    this.steps = 0;
    this.settledCount = 0;
    this.flyingCount = 0;
    this.firedCount = 0;
    this.finished = false;
    this.events = [];
    this.firePtr = 0;
    this.relaxCounter = 0;
    this.rgn = { ix0: GRID_NX, ix1: -1, iz0: GRID_NZ, iz1: -1 };
    this.liveFlyrock = 0;
    this.rng = mulberry32(this.seed ^ 0x9e3779b9);
  }

  get gridData(): PileGridData {
    return { minX: GRID_MIN_X, minZ: GRID_MIN_Z, cell: GRID_CELL, nx: GRID_NX, nz: GRID_NZ, h: this.pile };
  }

  /** 推进一个固定物理步 */
  update(dt: number = PHYS_DT): void {
    if (this.finished) return;
    this.simTime += dt;
    this.steps++;

    // 起爆到期的炮孔（同一时刻可能多个）
    while (this.firePtr < this.fireOrder.length && this.fireOrder[this.firePtr].t <= this.simTime + 1e-9) {
      this.activateHole(this.fireOrder[this.firePtr].h);
      this.firePtr++;
    }

    if (this.flyingCount > 0) this.integrate(dt);

    this.relaxCounter++;
    if (this.relaxCounter >= RELAX_EVERY_STEPS) {
      this.relaxCounter = 0;
      this.relaxPile(2);
    }

    if (this.firedCount === this.holes.length && this.flyingCount === 0) {
      this.relaxPile(24); // 收尾充分松弛，形成休止角爆堆
      this.finished = true;
    } else if (this.simTime > MAX_SIM_TIME) {
      this.forceSettleAll();
      this.relaxPile(24);
      this.finished = true;
    }
  }

  private activateHole(hIdx: number): void {
    const f = this.field;
    const hole = this.holes[hIdx];
    const P = this.launchParams[hIdx];
    const s = f.holeStart[hIdx];
    const e = f.holeEnd[hIdx];
    for (let i = s; i < e; i++) {
      this.state[i] = STATE_FLYING;
      this.px[i] = f.homeX[i];
      this.py[i] = f.homeY[i];
      this.pz[i] = f.homeZ[i];
      this.vx[i] = f.launchVX[i];
      this.vy[i] = f.launchVY[i];
      this.vz[i] = f.launchVZ[i];
      this.wx[i] = f.spinX[i];
      this.wy[i] = f.spinY[i];
      this.wz[i] = f.spinZ[i];
      this.age[i] = 0;
      // 随机初始姿态
      const ex = this.rng() * Math.PI * 2;
      const ey = this.rng() * Math.PI * 2;
      const ez = this.rng() * Math.PI * 2;
      const c1 = Math.cos(ex / 2), s1 = Math.sin(ex / 2);
      const c2 = Math.cos(ey / 2), s2 = Math.sin(ey / 2);
      const c3 = Math.cos(ez / 2), s3 = Math.sin(ez / 2);
      this.qx[i] = s1 * c2 * c3 + c1 * s2 * s3;
      this.qy[i] = c1 * s2 * c3 - s1 * c2 * s3;
      this.qz[i] = c1 * c2 * s3 + s1 * s2 * c3;
      this.qw[i] = c1 * c2 * c3 - s1 * s2 * s3;
    }
    this.flyingCount += e - s;
    this.firedCount++;
    this.events.push({ t: this.simTime, holeIndex: hIdx, x: hole.x, y: hole.yTop, z: hole.z, charge: hole.charge, syncN: P.syncN });
  }

  /**
   * 标记整个爆破区块为“已爆开挖”：碰撞基底不再使用原台阶高度（台面/坡面），
   * 统一按下部地坪 y=0 处理——爆区岩体已被破碎并抛出，避免岩块被原地形高度场
   * 错误地弹回台面。爆区外仍与完整台阶碰撞（侧向飞石撞侧坡/台面）。
   * 范围在足迹矩形基础上外扩，覆盖岩块初始原位与起步段。
   */
  private markBlastZone(): void {
    const r = this.rect;
    const marginX = this.design.drill.holeSpacing + 2.0;
    const minX = r.minX - marginX;
    const maxX = r.maxX + marginX;
    const minZ = r.minZ - this.design.drill.rowSpacing - 4.0; // 后排后侧再多退一排
    const maxZ = r.maxZ + 4.0; // 坡脚前少量延伸（该处原本地形已是 0）
    const ix0 = Math.max(0, Math.floor((minX - GRID_MIN_X) / GRID_CELL));
    const ix1 = Math.min(GRID_NX - 1, Math.ceil((maxX - GRID_MIN_X) / GRID_CELL));
    const iz0 = Math.max(0, Math.floor((minZ - GRID_MIN_Z) / GRID_CELL));
    const iz1 = Math.min(GRID_NZ - 1, Math.ceil((maxZ - GRID_MIN_Z) / GRID_CELL));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) this.broken[iz * GRID_NX + ix] = 1;
    }
  }

  private integrate(dt: number): void {
    const N = this.N;
    const f = this.field;
    const dragK = 0.018;
    for (let i = 0; i < N; i++) {
      if (this.state[i] !== STATE_FLYING) continue;
      this.age[i] += dt;

      this.vy[i] -= GRAVITY * dt;
      const dk = 1 - dragK * dt;
      this.vx[i] *= dk; this.vy[i] *= dk; this.vz[i] *= dk;

      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;

      // 四元数积分（角速度 -> 姿态）
      const hx = this.wx[i] * 0.5 * dt;
      const hy = this.wy[i] * 0.5 * dt;
      const hz = this.wz[i] * 0.5 * dt;
      const qx = this.qx[i], qy = this.qy[i], qz = this.qz[i], qw = this.qw[i];
      const ix = hx * qw + hy * qz - hz * qy;
      const iy = hy * qw + hz * qx - hx * qz;
      const iz = hz * qw + hx * qy - hy * qx;
      const iw = -hx * qx - hy * qy - hz * qz;
      let nqx = qx + ix, nqy = qy + iy, nqz = qz + iz, nqw = qw + iw;
      const ql = Math.hypot(nqx, nqy, nqz, nqw) || 1;
      this.qx[i] = nqx / ql; this.qy[i] = nqy / ql; this.qz[i] = nqz / ql; this.qw[i] = nqw / ql;

      // 飞石距离跟踪
      const dr = distanceToPatternRect(this.px[i], this.pz[i], this.rect);
      if (dr > this.maxRange[i]) this.maxRange[i] = dr;
      if (dr > this.liveFlyrock) this.liveFlyrock = dr;

      // 地形 + 爆堆高度场碰撞。
      // 刚起爆的岩块原位嵌在爆区岩体内（初始 y 可能低于开挖后的碰撞基底），
      // 给 0.12s 破裂起步宽限；且只在“向下运动并穿透表面”时响应，
      // 避免正在向上抛出的岩块被误判为落地（否则会在孔位原地堆积）。
      const gy = this.groundY(this.px[i], this.pz[i]);
      const r = f.radius[i] * 0.9;
      if (this.age[i] > 0.12 && this.vy[i] <= 0 && this.py[i] <= gy + r) {
        const impact = -this.vy[i];
        this.py[i] = gy + r;
        if (impact > 2.4) {
          // 弹跳 + 水平摩擦
          this.vy[i] = impact * 0.26;
          this.vx[i] *= 0.7; this.vz[i] *= 0.7;
          this.wx[i] += (this.rng() - 0.5) * 6;
          this.wz[i] += (this.rng() - 0.5) * 6;
        } else {
          this.settleParticle(i, gy);
        }
      }
    }
  }

  /** 双线性采样碰撞地面高度（已爆区基底为 0）+ 堆高 */
  private groundY(x: number, z: number): number {
    const fx = (x - GRID_MIN_X) / GRID_CELL;
    const fz = (z - GRID_MIN_Z) / GRID_CELL;
    let ix = Math.floor(fx);
    let iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    // 网格外：用解析地形
    if (ix < 0 || iz < 0 || ix >= GRID_NX - 1 || iz >= GRID_NZ - 1) {
      return terrainHeight(this.design.bench, x, z);
    }
    const i00 = iz * GRID_NX + ix;
    const i10 = i00 + 1;
    const i01 = i00 + GRID_NX;
    const i11 = i01 + 1;
    const b00 = this.broken[i00] ? 0 : this.baseH[i00];
    const b10 = this.broken[i10] ? 0 : this.baseH[i10];
    const b01 = this.broken[i01] ? 0 : this.baseH[i01];
    const b11 = this.broken[i11] ? 0 : this.baseH[i11];
    const base =
      b00 * (1 - tx) * (1 - tz) + b10 * tx * (1 - tz) + b01 * (1 - tx) * tz + b11 * tx * tz;
    const p00 = this.pile[i00], p10 = this.pile[i10], p01 = this.pile[i01], p11 = this.pile[i11];
    const pile =
      p00 * (1 - tx) * (1 - tz) + p10 * tx * (1 - tz) + p01 * (1 - tx) * tz + p11 * tx * tz;
    return base + pile;
  }

  private settleParticle(i: number, gy: number): void {
    this.state[i] = STATE_SETTLED;
    this.py[i] = gy + this.field.radius[i] * 0.42;
    this.vx[i] = 0; this.vy[i] = 0; this.vz[i] = 0;
    this.wx[i] = 0; this.wy[i] = 0; this.wz[i] = 0;
    this.flyingCount--;
    this.settledCount++;
    this.deposit(i);
  }

  /** 将岩块松散体积双线性泼溅到堆高网格（体积守恒） */
  private deposit(i: number): void {
    const x = this.px[i];
    const z = this.pz[i];
    const fx = (x - GRID_MIN_X) / GRID_CELL;
    const fz = (z - GRID_MIN_Z) / GRID_CELL;
    const ix = clamp(Math.floor(fx), 0, GRID_NX - 1);
    const iz = clamp(Math.floor(fz), 0, GRID_NZ - 1);
    const tx = clamp(fx - ix, 0, 1);
    const tz = clamp(fz - iz, 0, 1);
    const addH = this.field.depositVol[i] / (GRID_CELL * GRID_CELL);
    const add = (cx: number, cz: number, w: number) => {
      if (cx < 0 || cz < 0 || cx >= GRID_NX || cz >= GRID_NZ) return;
      this.pile[cz * GRID_NX + cx] += addH * w;
    };
    add(ix, iz, (1 - tx) * (1 - tz));
    add(ix + 1, iz, tx * (1 - tz));
    add(ix, iz + 1, (1 - tx) * tz);
    add(ix + 1, iz + 1, tx * tz);

    // 扩展活跃区域（含松弛传播余量）
    const m = 2;
    if (ix - m < this.rgn.ix0) this.rgn.ix0 = Math.max(0, ix - m);
    if (ix + 1 + m > this.rgn.ix1) this.rgn.ix1 = Math.min(GRID_NX - 1, ix + 1 + m);
    if (iz - m < this.rgn.iz0) this.rgn.iz0 = Math.max(0, iz - m);
    if (iz + 1 + m > this.rgn.iz1) this.rgn.iz1 = Math.min(GRID_NZ - 1, iz + 1 + m);
  }

  /** 休止角松弛：相邻格高差超过 tan(θ)·cell 时转移体积（高度）；只扫活跃区域及其外扩带 */
  private relaxPile(passes: number): void {
    const r = this.rgn;
    if (r.ix1 < r.ix0 || r.iz1 < r.iz0) return;
    const M = 8; // 外扩带：保证活跃区边缘与外侧零格之间的“跨边对”也被松弛
    // 成对扫描的索引范围：pair ix 处理 (ix, ix+1)，需覆盖活跃区两侧的跨边对
    const px0 = Math.max(0, r.ix0 - M - 1);
    const px1 = Math.min(GRID_NX - 2, r.ix1 + M);
    const pz0 = Math.max(0, r.iz0 - M - 1);
    const pz1 = Math.min(GRID_NZ - 2, r.iz1 + M);
    const maxDiff = REPOSE_TAN * GRID_CELL;
    for (let pass = 0; pass < passes; pass++) {
      const forward = pass % 2 === 0;
      // 水平方向（沿 x）
      for (let iz = Math.max(0, r.iz0 - M); iz <= Math.min(GRID_NZ - 1, r.iz1 + M); iz++) {
        const zRow = iz * GRID_NX;
        if (forward) {
          for (let ix = px0; ix <= px1; ix++) this.relaxPair(zRow + ix, zRow + ix + 1, maxDiff);
        } else {
          for (let ix = px1; ix >= px0; ix--) this.relaxPair(zRow + ix, zRow + ix + 1, maxDiff);
        }
      }
      // 竖直方向（沿 z）
      const ixLo = Math.max(0, r.ix0 - M);
      const ixHi = Math.min(GRID_NX - 1, r.ix1 + M);
      if (forward) {
        for (let ix = ixLo; ix <= ixHi; ix++) {
          for (let iz = pz0; iz <= pz1; iz++) this.relaxPair(iz * GRID_NX + ix, (iz + 1) * GRID_NX + ix, maxDiff);
        }
      } else {
        for (let ix = ixLo; ix <= ixHi; ix++) {
          for (let iz = pz1; iz >= pz0; iz--) this.relaxPair(iz * GRID_NX + ix, (iz + 1) * GRID_NX + ix, maxDiff);
        }
      }
    }
  }

  private relaxPair(a: number, b: number, maxDiff: number): boolean {
    let diff = this.pile[a] - this.pile[b] - maxDiff;
    if (diff > 0) {
      const move = diff * 0.5;
      this.pile[a] -= move;
      this.pile[b] += move;
      return move > 1e-5;
    }
    diff = this.pile[b] - this.pile[a] - maxDiff;
    if (diff > 0) {
      const move = diff * 0.5;
      this.pile[b] -= move;
      this.pile[a] += move;
      return move > 1e-5;
    }
    return false;
  }

  /**
   * 收尾全网格收敛松弛：交替扫描直到整轮无显著转移（或达上限）。
   * 保证爆堆整体趋近休止角，消除区域松弛的边界坝与局部陡坎。
   * 仅在运行结束时调用一次（无头运行器/交互完成回调）。
   */
  stabilizePile(maxPasses = 160): number {
    const maxDiff = REPOSE_TAN * GRID_CELL;
    let passes = 0;
    for (; passes < maxPasses; passes++) {
      const forward = passes % 2 === 0;
      let moved = false;
      for (let iz = 0; iz < GRID_NZ; iz++) {
        const zRow = iz * GRID_NX;
        if (forward) {
          for (let ix = 0; ix < GRID_NX - 1; ix++) {
            const a = zRow + ix, b = a + 1;
            if (this.pile[a] < 1e-4 && this.pile[b] < 1e-4) continue;
            if (this.relaxPair(a, b, maxDiff)) moved = true;
          }
        } else {
          for (let ix = GRID_NX - 2; ix >= 0; ix--) {
            const a = zRow + ix, b = a + 1;
            if (this.pile[a] < 1e-4 && this.pile[b] < 1e-4) continue;
            if (this.relaxPair(a, b, maxDiff)) moved = true;
          }
        }
      }
      for (let ix = 0; ix < GRID_NX; ix++) {
        if (forward) {
          for (let iz = 0; iz < GRID_NZ - 1; iz++) {
            const a = iz * GRID_NX + ix, b = a + GRID_NX;
            if (this.pile[a] < 1e-4 && this.pile[b] < 1e-4) continue;
            if (this.relaxPair(a, b, maxDiff)) moved = true;
          }
        } else {
          for (let iz = GRID_NZ - 2; iz >= 0; iz--) {
            const a = iz * GRID_NX + ix, b = a + GRID_NX;
            if (this.pile[a] < 1e-4 && this.pile[b] < 1e-4) continue;
            if (this.relaxPair(a, b, maxDiff)) moved = true;
          }
        }
      }
      if (!moved) break;
    }
    this.relaxPile(2); // 区域补扫
    return passes;
  }

  /** 每渲染帧调用：让已堆积岩块贴合松弛后的堆高表面 */
  regroundSettled(): void {
    const r = this.field.radius;
    for (let i = 0; i < this.N; i++) {
      if (this.state[i] === STATE_SETTLED) {
        this.py[i] = this.groundY(this.px[i], this.pz[i]) + r[i] * 0.42;
      }
    }
  }

  private forceSettleAll(): void {
    for (let i = 0; i < this.N; i++) {
      if (this.state[i] === STATE_FLYING) {
        const gy = this.groundY(this.px[i], this.pz[i]);
        this.settleParticle(i, gy);
      }
    }
  }
}
