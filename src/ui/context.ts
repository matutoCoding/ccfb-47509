import type { Design, PageId, SimResult } from '../core/types';

export interface AppState {
  designs: Design[];
  currentId: string;
  page: PageId;
  dirty: boolean;
  saveLabel: string;
}

/** 页面与外壳之间的桥接能力 */
export interface AppCtx {
  state: AppState;
  go(page: PageId): void;
  current(): Design;
  /** 修改当前方案（就地 mutate），自动防抖持久化到 IndexedDB */
  mutate(fn: (d: Design) => void): void;
  saveCurrent(): Promise<void>;
  persistDesign(d: Design): Promise<void>;
  /** 保存仿真结果到当前方案 */
  saveResult(result: SimResult): Promise<void>;
  selectDesign(id: string): void;
  createDesign(): void;
  duplicateCurrent(): void;
  removeCurrent(): Promise<void>;
  resetBuiltins(): Promise<void>;
  toast(msg: string, kind?: 'ok' | 'err'): void;
}
