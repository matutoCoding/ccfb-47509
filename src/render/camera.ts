// 轨道相机 + 指针/触摸交互（自研，无 Three 依赖）

import { mat4Perspective, mat4LookAt, mat4Multiply, clamp, lerp } from '../core/math';

export type CameraPreset = 'perspective' | 'front' | 'top' | 'side';

export class OrbitCamera {
  target: [number, number, number] = [0, 5, 12];
  az = 0.5; // 方位角，0 = 从 +z 方向看（站在坡脚前方）
  el = 0.36; // 仰角 rad
  r = 82; // 距离

  private goalTarget: [number, number, number] = [...this.target] as [number, number, number];
  private goalAz = this.az;
  private goalEl = this.el;
  private goalR = this.r;

  eye(): [number, number, number] {
    const ce = Math.cos(this.el);
    return [
      this.target[0] + this.r * ce * Math.sin(this.az),
      this.target[1] + this.r * Math.sin(this.el),
      this.target[2] + this.r * ce * Math.cos(this.az),
    ];
  }

  viewProj(aspect: number): Float32Array {
    const eye = this.eye();
    const view = mat4LookAt(eye, this.target, [0, 1, 0]);
    const proj = mat4Perspective((52 * Math.PI) / 180, aspect, 0.5, 700);
    return mat4Multiply(proj, view);
  }

  /** 平滑阻尼（每帧调用） */
  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 10);
    this.az = lerp(this.az, this.goalAz, k);
    this.el = lerp(this.el, this.goalEl, k);
    this.r = lerp(this.r, this.goalR, k);
    this.target[0] = lerp(this.target[0], this.goalTarget[0], k);
    this.target[1] = lerp(this.target[1], this.goalTarget[1], k);
    this.target[2] = lerp(this.target[2], this.goalTarget[2], k);
  }

  preset(name: CameraPreset, focusZ = 12): void {
    this.goalTarget = [0, 5, focusZ];
    if (name === 'perspective') { this.goalAz = 0.5; this.goalEl = 0.36; this.goalR = 82; }
    if (name === 'front') { this.goalAz = 0; this.goalEl = 0.16; this.goalR = 95; }
    if (name === 'top') { this.goalAz = 0; this.goalEl = 1.52; this.goalR = 120; }
    if (name === 'side') { this.goalAz = Math.PI / 2; this.goalEl = 0.22; this.goalR = 95; }
  }

  /** 自动环绕（仿真页可选） */
  autoSpin(dt: number, speed = 0.22): void {
    this.goalAz += dt * speed;
  }

  /** 绑定指针交互；返回解绑函数 */
  attach(canvas: HTMLCanvasElement): () => void {
    const pointers = new Map<number, { x: number; y: number }>();
    let mode: 'rotate' | 'pan' | null = null;
    let lastX = 0, lastY = 0;
    let pinchDist = 0;

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        mode = e.button === 2 || e.shiftKey ? 'pan' : 'rotate';
        lastX = e.clientX; lastY = e.clientY;
      } else if (pointers.size === 2) {
        mode = null;
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0) this.goalR = clamp(this.goalR * (pinchDist / dist), 14, 280);
        pinchDist = dist;
        return;
      }
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      if (mode === 'rotate') {
        this.goalAz -= dx * 0.0052;
        this.goalEl = clamp(this.goalEl + dy * 0.0042, 0.04, 1.53);
      } else if (mode === 'pan') {
        const scale = this.goalR * 0.0016;
        // 相机右方向与上方向（在水平面/竖直）
        const eye = this.eye();
        const fx = this.target[0] - eye[0], fz = this.target[2] - eye[2];
        const fl = Math.hypot(fx, fz) || 1;
        const rightX = fz / fl, rightZ = -fx / fl; // 相机右向量（xz）
        this.goalTarget[0] -= dx * scale * rightX;
        this.goalTarget[2] -= dx * scale * rightZ;
        this.goalTarget[1] = clamp(this.goalTarget[1] + dy * scale, -2, 40);
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) mode = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      this.goalR = clamp(this.goalR * Math.exp(e.deltaY * 0.0011), 14, 280);
    };
    const onCtx = (e: Event) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onCtx);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onCtx);
    };
  }
}
