// 仿真视图：把 Simulation 物理与 WebGPURenderer/OrbitCamera 接到 rAF 循环，
// 负责每帧填充 5 万岩块实例、炮孔标记、冲击波/闪光/警戒环，并提供播放控制与统计。

import type { Design } from '../core/types';
import { Simulation, PHYS_DT, STATE_INACTIVE } from '../core/simulation';
import { buildTerrainMesh } from '../core/geometry';
import { WebGPURenderer, writeInstance, MAX_ROCKS, MAX_MARKERS, MAX_FX, type FrameScene } from './renderer';
import { OrbitCamera, type CameraPreset } from './camera';
import { clamp } from '../core/math';

export interface ViewStats {
  fps: number;
  simTime: number;
  settled: number;
  flying: number;
  fired: number;
  total: number;
  liveFlyrock: number;
  warningRadius: number;
  finished: boolean;
  backend: string;
  frameMs: number;
}

export class SimView {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGPURenderer;
  readonly camera: OrbitCamera;
  private detachControls: () => void;

  sim: Simulation;
  design: Design;

  private rockData = new Float32Array(MAX_ROCKS * 16);
  private markerData = new Float32Array(MAX_MARKERS * 16);
  private ringData = new Float32Array(MAX_FX * 16);
  private flashData = new Float32Array(MAX_FX * 16);

  private raf = 0;
  private lastT = 0;
  private acc = 0;
  playing = true;
  timeScale = 1;
  showMarkers = true;
  showWarning = true;
  showFx = true;
  autoRotate = false;

  fpsEma = 60;
  frameMsEma = 16;
  private finalized = false;
  private disposed = false;

  onFinish: (() => void) | null = null;
  onStats: ((s: ViewStats) => void) | null = null;
  private statsTimer = 0;

  constructor(canvas: HTMLCanvasElement, renderer: WebGPURenderer, design: Design) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.design = design;
    this.camera = new OrbitCamera();
    this.detachControls = this.camera.attach(canvas);
    this.sim = new Simulation(design);
    this.loadTerrain();
    this.lastT = performance.now();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  private loadTerrain(): void {
    const mesh = buildTerrainMesh(this.design.bench, this.design.lithology.color);
    this.renderer.setTerrain(mesh);
  }

  loadDesign(design: Design): void {
    this.design = design;
    this.sim = new Simulation(design);
    this.finalized = false;
    this.acc = 0;
    this.playing = true;
    this.loadTerrain();
  }

  reset(): void {
    this.sim.reset();
    this.finalized = false;
    this.acc = 0;
  }

  setPlaying(p: boolean): void {
    this.playing = p;
    this.lastT = performance.now();
  }

  setTimeScale(s: number): void {
    this.timeScale = s;
  }

  presetCamera(p: CameraPreset): void {
    this.camera.preset(p, Math.max(8, this.sim.rect.cz + 14));
  }

  getStats(): ViewStats {
    const s = this.sim;
    const warn = Math.max(30, Math.ceil((s.liveFlyrock * 1.25) / 5) * 5);
    return {
      fps: this.fpsEma,
      frameMs: this.frameMsEma,
      simTime: s.simTime,
      settled: s.settledCount,
      flying: s.flyingCount,
      fired: s.firedCount,
      total: s.N,
      liveFlyrock: s.liveFlyrock,
      warningRadius: warn,
      finished: s.finished,
      backend: this.renderer.backend,
    };
  }

  private loop(now: number): void {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    let dt = (now - this.lastT) / 1000;
    this.lastT = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0.016;
    dt = clamp(dt, 0, 0.05);
    this.frameMsEma = this.frameMsEma * 0.92 + dt * 1000 * 0.08;
    if (dt > 0) this.fpsEma = this.fpsEma * 0.95 + (1 / dt) * 0.05;

    this.camera.update(dt);
    if (this.autoRotate) this.camera.autoSpin(dt);

    // 物理推进（固定步长 + 累加器，支持慢放/快放）
    if (this.playing && !this.sim.finished) {
      this.acc += dt * this.timeScale;
      let steps = 0;
      while (this.acc >= PHYS_DT && steps < 12) {
        this.sim.update(PHYS_DT);
        this.acc -= PHYS_DT;
        steps++;
        if (this.sim.finished) break;
      }
      if (steps >= 12) this.acc = 0; // 防螺旋
      if (this.sim.finished && !this.finalized) {
        this.finalized = true;
        // 收尾收敛松弛（一次性，约数百 ms），随后通知页面出分析
        this.sim.stabilizePile();
        this.sim.regroundSettled();
        this.onFinish?.();
      }
    }
    // 已堆积岩块贴合松弛后的堆面
    if (this.sim.settledCount > 0) this.sim.regroundSettled();

    this.fillInstances();
    this.renderer.render(this.buildScene());

    this.statsTimer += dt;
    if (this.statsTimer > 0.25) {
      this.statsTimer = 0;
      this.onStats?.(this.getStats());
    }
  }

  private fillInstances(): void {
    const sim = this.sim;
    const f = sim.field;
    const arr = this.rockData;
    const N = sim.N;
    for (let i = 0; i < N; i++) {
      const o = i * 16;
      if (sim.state[i] === STATE_INACTIVE) {
        // 未起爆：缩为零尺度（不绘制），位置给原位
        arr[o] = f.homeX[i]; arr[o + 1] = f.homeY[i]; arr[o + 2] = f.homeZ[i];
        arr[o + 3] = 0; arr[o + 4] = 0; arr[o + 5] = 0;
        arr[o + 6] = 0; arr[o + 7] = 0; arr[o + 8] = 0; arr[o + 9] = 1;
        arr[o + 10] = f.color[i * 3]; arr[o + 11] = f.color[i * 3 + 1]; arr[o + 12] = f.color[i * 3 + 2];
        arr[o + 13] = 1; arr[o + 14] = 0; arr[o + 15] = 0;
        continue;
      }
      const rad = f.radius[i] * 1.5; // 视觉放大，保证 5 万岩块在远景下仍可辨（物理碰撞仍用原始 radius）
      arr[o] = sim.px[i]; arr[o + 1] = sim.py[i]; arr[o + 2] = sim.pz[i];
      arr[o + 3] = rad * f.scaleX[i];
      arr[o + 4] = rad * f.scaleY[i];
      arr[o + 5] = rad * f.scaleZ[i];
      arr[o + 6] = sim.qx[i]; arr[o + 7] = sim.qy[i]; arr[o + 8] = sim.qz[i]; arr[o + 9] = sim.qw[i];
      arr[o + 10] = f.color[i * 3]; arr[o + 11] = f.color[i * 3 + 1]; arr[o + 12] = f.color[i * 3 + 2];
      arr[o + 13] = 1; arr[o + 14] = 0; arr[o + 15] = 0;
    }

    // 炮孔标记
    let mc = 0;
    if (this.showMarkers) {
      const H = this.design.bench.height;
      for (let h = 0; h < sim.holes.length && mc < MAX_MARKERS; h++) {
        const hole = sim.holes[h];
        const fired = h < sim.firedCount || sim.events.some((e) => e.holeIndex === h);
        const pulse = fired ? 1 : 1 + 0.12 * Math.sin(sim.simTime * 6 + h);
        if (fired) {
          writeInstance(this.markerData, mc, hole.x, H + 0.5, hole.z, 0.5, 1.0, 0.5, 0, 0, 0, 1, 0.30, 0.27, 0.23, 1);
        } else {
          writeInstance(this.markerData, mc, hole.x, H + 0.7 * pulse, hole.z, 0.55 * pulse, 1.5 * pulse, 0.55 * pulse, 0, 0, 0, 1, 1.0, 0.62, 0.16, 1);
        }
        mc++;
      }
    }

    // 警戒环（常驻，半径随实时飞石更新）
    let rc = 0;
    if (this.showWarning) {
      const warn = Math.max(30, Math.ceil((sim.liveFlyrock * 1.25) / 5) * 5);
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 480);
      writeInstance(this.ringData, rc++, sim.rect.cx, 0.35, sim.rect.cz, warn, 1, warn, 0, 0, 0, 1, 1.0, 0.28, 0.22, 0.35 + 0.2 * pulse);
    }

    // 冲击波环 + 爆闪光球（按仿真时钟年龄）
    let fc = 0;
    for (const ev of sim.events) {
      const age = sim.simTime - ev.t;
      // 冲击波环
      if (this.showFx && age >= 0 && age < 1.2 && rc < MAX_FX) {
        const k = age / 1.2;
        const ease = 1 - Math.pow(1 - k, 3);
        const maxR = 7 + ev.charge * 0.22;
        const radius = (2.5 + maxR * ease);
        const alpha = (1 - k) * 0.75;
        writeInstance(this.ringData, rc++, ev.x, this.design.bench.height + 0.18, ev.z, radius, 1, radius, 0, 0, 0, 1, 1.0, 0.72, 0.35, alpha);
      }
      // 闪光
      if (this.showFx && age >= 0 && age < 0.5 && fc < MAX_FX) {
        const k = age / 0.5;
        const s = (1.2 + ev.charge * 0.045) * (0.6 + 2.4 * k);
        const alpha = (1 - k) * 0.9;
        writeInstance(this.flashData, fc++, ev.x, this.design.bench.height + 1.2, ev.z, s, s, s, 0, 0, 0, 1, 1.0, 0.78, 0.4, alpha);
      }
    }
    this.markerCount = mc;
    this.ringCount = rc;
    this.flashCount = fc;
  }

  private markerCount = 0;
  private ringCount = 0;
  private flashCount = 0;

  private buildScene(): FrameScene {
    const c = this.canvas;
    const aspect = c.clientWidth / Math.max(1, c.clientHeight);
    return {
      vp: this.camera.viewProj(aspect),
      eye: this.camera.eye(),
      lightDir: [-0.42, 0.85, 0.38],
      rockData: this.rockData,
      rockCount: MAX_ROCKS,
      markerData: this.markerData,
      markerCount: this.markerCount,
      ringData: this.ringData,
      ringCount: this.ringCount,
      flashData: this.flashData,
      flashCount: this.flashCount,
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.detachControls();
  }
}
