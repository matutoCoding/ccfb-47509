// 领域模型类型定义：台阶 / 岩性 / 炮孔布置 / 起爆网路 / 设计方案 / 分析结果

/** 自由面方向：front=台阶坡面（+z，主自由面）；left/right=侧向自由面（沿 x） */
export type FreeFace = 'front' | 'left' | 'right';

/** 台阶（测试台阶由系统内置 4 个，用户也可新建） */
export interface Bench {
  id: string;
  name: string;
  /** 台阶高度 H，m */
  height: number;
  /** 坡面角（坡面与水平面夹角），度 */
  faceAngle: number;
  /** 台阶平台宽度，m（场景与展示用） */
  benchWidth: number;
  /** 自由面集合 */
  freeFaces: FreeFace[];
  /** 侧向自由面的脊线 x 坐标（距中心），m；仅当含 left/right 时生效 */
  sideEdgeX: number;
  /** 场景沿 x 半宽，m */
  sceneHalfX: number;
  note?: string;
  builtin?: boolean;
  createdAt: number;
}

/** 岩性 */
export interface Lithology {
  id: string;
  name: string;
  /** 普氏坚固性系数 f */
  hardness: number;
  /** 密度 t/m³ */
  density: number;
  /** 节理平均间距，m */
  jointSpacing: number;
  /** 节理倾角，度 */
  jointDip: number;
  /** 节理走向与台阶走向（x 轴）夹角，度 */
  jointStrike: number;
  /** 节理发育程度 0~1（连续性/密度综合） */
  jointDevelopment: number;
  /** 岩块基色 rgb 0~1 */
  color: [number, number, number];
  note?: string;
  builtin?: boolean;
  createdAt: number;
}

/** 炮孔布置参数（孔位由参数确定性生成） */
export interface DrillConfig {
  /** 排数（沿 z，r=0 为最靠近坡顶线的前排） */
  rows: number;
  /** 每排孔数（沿 x） */
  columns: number;
  /** 排距，m（同时作为前排抵抗线） */
  rowSpacing: number;
  /** 孔距，m */
  holeSpacing: number;
  /** 孔径，mm */
  holeDiameter: number;
  /** 超深，m */
  subdrill: number;
  /** 单孔装药量，kg */
  chargePerHole: number;
  /** 填塞长度，m（记录/展示） */
  stemLength: number;
  /** 孔网整体 x 偏移，m */
  xOffset: number;
}

export type NetworkPreset = 'instant' | 'seq-x' | 'row-delay' | 'diagonal' | 'custom';

/** 起爆网路：每个孔 id 对应延时 ms */
export interface NetworkConfig {
  preset: NetworkPreset;
  /** 逐孔起爆步长 ms（seq-x / diagonal 用） */
  stepMs: number;
  /** 排间延时 ms（row-delay 用） */
  rowDelayMs: number;
  /** holeId -> 延时(ms)，绝对延时 */
  delays: Record<string, number>;
}

/** 完整爆破设计方案（内嵌台阶/岩性快照，保证历史方案可复算） */
export interface Design {
  id: string;
  name: string;
  benchId: string;
  lithologyId: string;
  bench: Bench;
  lithology: Lithology;
  drill: DrillConfig;
  network: NetworkConfig;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 生成的炮孔信息 */
export interface HoleInfo {
  id: string;
  row: number;
  col: number;
  /** 孔口平面坐标（m）：x 沿台阶走向，z 垂直走向、+z 指向坡面/自由面 */
  x: number;
  z: number;
  /** 孔口标高 y=H */
  yTop: number;
  /** 孔底标高 y = H - 孔深 = -超深 */
  yBottom: number;
  /** 孔深 m = H + 超深 */
  depth: number;
  charge: number;
  /** 绝对延时 ms */
  delayMs: number;
  /** 起爆顺序（按延时排序，0 起） */
  order: number;
}

export interface HistogramBin {
  label: string;
  min: number;
  max: number;
  /** 块数 */
  count: number;
  /** 质量（按 d³ 加权，相对值） */
  mass: number;
  /** 质量分数 0~1 */
  massFrac: number;
  /** 累计质量分数 0~1 */
  cumFrac: number;
}

export interface GradationStats {
  /** 粒径等效直径样本，m（50000） */
  sizes: Float32Array;
  bins: HistogramBin[];
  /** 通过率曲线（筛孔尺寸 m -> 累计通过质量分数） */
  passing: { size: number; frac: number }[];
  p50: number;
  p80: number;
  mean: number;
  /** 大块阈值 m */
  oversizeThreshold: number;
  /** 大块率（质量分数） */
  oversizeRate: number;
  /** Rosin-Rammler 拟合参数 n（均匀性指数）与 xc（特征粒径 m） */
  rrN: number;
  rrXc: number;
}

export interface ProfilePoint {
  z: number;
  h: number;
}
export interface ProfileXPoint {
  x: number;
  h: number;
}

/** 爆堆分析结果（可序列化部分用于 IndexedDB 缓存/对比） */
export interface AnalysisResult {
  designId: string;
  designName: string;
  seed: number;
  particleCount: number;
  /** 飞石最大水平距离：岩块轨迹到炮孔布置矩形的最大距离，m */
  flyrockMax: number;
  flyrockP99: number;
  /** 建议警戒半径 m = 飞石最远 × 安全系数并取整 */
  warningRadius: number;
  warningFactor: number;
  /** 爆堆沿 x（走向）长度，m */
  pileLengthX: number;
  /** 爆堆沿 z（ throw 方向）宽度，m */
  pileWidthZ: number;
  pileMaxHeight: number;
  /** 爆堆松散体积 m³（高度场积分） */
  pileVolume: number;
  /** 原位爆破岩石体积 m³（孔网负担×孔深） */
  rockVolume: number;
  /** 松散系数 */
  swellFactor: number;
  centroidX: number;
  centroidZ: number;
  /** 堆体质心距坡脚线(z=toeZ)的前向偏移 m */
  centroidToeOffset: number;
  /** 长宽比 */
  aspectRatio: number;
  /** 爆堆前坡角 / 后坡角（度） */
  frontSlopeAngle: number;
  backSlopeAngle: number;
  gradation: GradationStats;
  profileZ: ProfilePoint[];
  profileX: ProfileXPoint[];
  /** 高度场网格（爆堆） */
  grid: PileGridData;
  /** 炮孔布置矩形（plan 视图/警戒圆中心用） */
  patternRect: { minX: number; maxX: number; minZ: number; maxZ: number; cx: number; cz: number };
  toeZ: number;
  /** 模拟总时长 s（仿真时钟） */
  simDuration: number;
  /** 纯计算耗时 ms */
  computeMs: number;
  /** 网络关键参数签名 */
  networkSummary: string;
  /** 收尾松弛收敛轮数（调试/性能信息） */
  relaxPasses?: number;
}

export interface PileGridData {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  /** 堆高（m），长度 nx*nz，行优先：index = iz*nx + ix */
  h: Float32Array;
}

/** 一次完整运行（含仿真数组，供 3D/平面图使用，不持久化） */
export interface SimRun {
  design: Design;
  seed: number;
  sim: import('./simulation').Simulation;
  result: AnalysisResult;
  finishedAt: number;
}
