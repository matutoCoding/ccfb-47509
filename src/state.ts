// 应用全局状态：IndexedDB 数据加载、当前方案、保存与订阅

import type { Bench, Lithology, Design } from './core/types';
import { ensureSeedData, benchStore, lithoStore, designStore, resetAllData } from './core/storage';

const CURRENT_KEY = 'bb-current-design-id';

type Listener = () => void;

class AppState {
  benches: Bench[] = [];
  lithologies: Lithology[] = [];
  designs: Design[] = [];
  currentDesignId = localStorage.getItem(CURRENT_KEY) || 'design-a-seq';
  ready = false;
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  async init(): Promise<void> {
    const data = await ensureSeedData();
    this.benches = data.benches;
    this.lithologies = data.lithologies;
    this.designs = data.designs;
    if (!this.designs.some((d) => d.id === this.currentDesignId)) {
      this.currentDesignId = this.designs[0]?.id ?? '';
    }
    this.ready = true;
    this.emit();
  }

  async resetData(): Promise<void> {
    const data = await resetAllData();
    this.benches = data.benches;
    this.lithologies = data.lithologies;
    this.designs = data.designs;
    if (!this.designs.some((d) => d.id === this.currentDesignId)) this.currentDesignId = this.designs[0].id;
    this.emit();
  }

  currentDesign(): Design | undefined {
    return this.designs.find((d) => d.id === this.currentDesignId) ?? this.designs[0];
  }

  setCurrentDesign(id: string): void {
    this.currentDesignId = id;
    localStorage.setItem(CURRENT_KEY, id);
    this.emit();
  }

  benchById(id: string): Bench | undefined {
    return this.benches.find((b) => b.id === id);
  }
  lithoById(id: string): Lithology | undefined {
    return this.lithologies.find((l) => l.id === id);
  }

  async saveDesign(d: Design): Promise<void> {
    d.updatedAt = Date.now();
    await designStore.save(d);
    const i = this.designs.findIndex((x) => x.id === d.id);
    if (i >= 0) this.designs[i] = d;
    else this.designs.push(d);
    this.emit();
  }

  async deleteDesign(id: string): Promise<void> {
    await designStore.remove(id);
    this.designs = this.designs.filter((d) => d.id !== id);
    if (this.currentDesignId === id) this.setCurrentDesign(this.designs[0]?.id ?? '');
    this.emit();
  }

  async saveBench(b: Bench): Promise<void> {
    await benchStore.save(b);
    const i = this.benches.findIndex((x) => x.id === b.id);
    if (i >= 0) this.benches[i] = b; else this.benches.push(b);
    this.emit();
  }
  async deleteBench(id: string): Promise<void> {
    await benchStore.remove(id);
    this.benches = this.benches.filter((b) => b.id !== id);
    this.emit();
  }

  async saveLithology(l: Lithology): Promise<void> {
    await lithoStore.save(l);
    const i = this.lithologies.findIndex((x) => x.id === l.id);
    if (i >= 0) this.lithologies[i] = l; else this.lithologies.push(l);
    this.emit();
  }
  async deleteLithology(id: string): Promise<void> {
    await lithoStore.remove(id);
    this.lithologies = this.lithologies.filter((l) => l.id !== id);
    this.emit();
  }

  /** 由当前方案派生一个副本（新 id / 名称），用于“另存为对比方案” */
  duplicateDesign(src: Design, name: string): Design {
    const id = 'design-' + Math.random().toString(36).slice(2, 9);
    const now = Date.now();
    const copy: Design = structuredClone(src);
    copy.id = id;
    copy.name = name;
    copy.builtin = false;
    copy.createdAt = now;
    copy.updatedAt = now;
    return copy;
  }
}

export const app = new AppState();

/** 会话内最近一次仿真运行（仿真页完成后供分析页直接使用） */
export const runStore: { lastRun: import('./core/types').SimRun | null } = { lastRun: null };
