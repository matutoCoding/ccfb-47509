// 领域模型：台阶 / 岩性 / 炮孔 / 起爆网路 / 仿真结果

/** 自由面方向：+z 为台阶正面（朝向爆堆 / 采场），x 为沿台阶走向 */
export type FreeFace = 'front' | 'right' | 'left';

export interface BenchConfig {
  name: string;
  /** 台阶高度 m */
  height: number;
  /** 台阶坡面角（与水平面夹角，度） */
  faceAngle: number;
  /** 台阶沿走向长度 m */
  crestLength: number;
  /** 台阶顶面宽度（ crest 到后缘） m */
  benchWidth: number;
  /** 存在的自由面 */
  freeFaces: FreeFace[];
  /** 坐标系中正面朝向角（度，0 = +z，顺时针为 +x 方向旋转），用于整体转向 */
  azimuth: number;
  /** 地面/台阶基准高程 */
  baseElev: number;
}

export interface LithologyConfig {
  /** 岩石名称 */
  rockName: string;
  /** 普氏硬度系数 f（2~20） */
  hardness: number;
  /** 单轴抗压强度 MPa（展示用，可由 f 推算） */
  ucs: number;
  /** 天然密度 kg/m3 */
  density: number;
  /** 节理间距 m */
  jointSpacing: number;
  /** 节理走向与台阶走向(x轴)夹角，度 */
  jointStrike: number;
  /** 节理倾角，度 */
  jointDip: number;
  /** 节理发育程度 0~1（越多裂隙越碎、方向性越强） */
  jointDevelopment: number;
  /** 岩体颜色基调 [r,g,b] 0~1 */
  rockColor: [number, number, number];
}

export interface HolePatternConfig {
  /** 孔距（沿走向 x） m */
  spacing: number;
  /** 排距（沿垂直走向 z） m */
  rowSpacing: number;
  /** 炮孔直径 mm */
  diameter: number;
  /** 超深 m（孔底低于台阶底） */
  subdrill: number;
  /** 每孔装药量 kg */
  chargeKg: number;
  /** 填塞长度 m */
  stemming: number;
  /** 行数（垂直走向） */
  rows: number;
  /** 每行孔数（沿走向） */
  cols: number;
  /** 首排孔距 crest 的距离（≈ 前排负担） m */
  frontBurden: number;
  /** 孔网整体在 x 方向偏移 m */
  offsetX: number;
}

export type NetworkPattern = 'simultaneous' | 'row' | 'hole' | 'diagonal' | 'custom';

export interface NetworkConfig {
  pattern: NetworkPattern;
  /** 排间延时 ms */
  rowDelayMs: number;
  /** 同排孔间延时 ms */
  holeDelayMs: number;
  /** 波浪/对角线推进方向：1 = 沿 +x，-1 = 沿 -x，0 = 对称中间向两边 */
  waveDir: 1 | -1 | 0;
  /** 自定义每孔延时 ms（按 holes 生成顺序）；pattern=custom 时使用 */
  customDelays: number[];
}

export interface SimSettings {
  /** 岩块总数（1万 / 2.5万 / 5万） */
  rockCount: number;
  /** 固定物理步长 s */
  dt: number;
  /** 回放速率（仅播放用） */
  playbackRate: number;
  /** 飞石警戒安全系数 */
  safetyFactor: number;
}

export interface Hole {
  id: number;
  row: number; // 0 = 最前排
  col: number; // 0 = 最左
  x: number;
  z: number;
  /** 孔口高程（台阶顶面） */
  collarY: number;
  /** 孔底高程 */
  bottomY: number;
  /** 装药段起止高程 */
  chargeTopY: number;
  chargeBottomY: number;
  chargeKg: number;
  delayMs: number;
}

/** 块度分布直方图一个 bin */
export interface SizeBin {
  label: string;
  minMm: number;
  maxMm: number;
  count: number;
  volume: number;
}

/** 爆堆沿推进方向(z)的剖面采样 */
export interface ProfilePoint {
  z: number;
  /** 爆堆表面高程（含台阶地形） */
  surfaceY: number;
  /** 仅爆堆堆积厚度 */
  pileThick: number;
  /** 该断面岩块数 */
  count: number;
}

/** 爆堆平面密度热力图（行=z，列=x），值为堆积厚度 m */
export interface PileHeatmap {
  xMin: number;
  zMin: number;
  cell: number;
  nx: number;
  nz: number;
  /** row-major [iz * nx + ix] 堆积厚度 */
  data: number[];
}

export interface SimMetrics {
  rockCount: number;
  settledCount: number;
  /** 仿真总时长 s（映射后的慢放时间） */
  durationS: number;
  /** 真实起爆网路跨度 ms */
  networkSpanMs: number;
  /** 飞石最大水平距离（距爆区中心） m */
  flyrockMaxDist: number;
  /** 飞石最远落点距台阶趾线 m */
  flyrockFromToe: number;
  /** 建议警戒半径 m */
  safetyRadius: number;
  /** 越界飞石数量（超出警戒半径） */
  flyrockBeyond: number;
  /** 爆堆沿 x 长度 m */
  pileLengthX: number;
  /** 爆堆沿 z 宽度 m */
  pileWidthZ: number;
  /** 爆堆最大高度（相对地面） m */
  pileMaxHeight: number;
  /** 爆堆中心 z */
  pileCenterZ: number;
  /** d10/d50/d80 等效块径 mm */
  d10: number;
  d50: number;
  d80: number;
  /** 大块率（>800mm） % */
  boulderRatio: number;
  /** 平均块径 mm */
  meanSizeMm: number;
  /** 爆堆松散系数（堆积体积/原岩体积） */
  swellFactor: number;
  /** 铲装效率评分 0~100（由块度+爆堆集中/分散度推算） */
  loadingScore: number;
  /** 爆堆形态评分 0~100 */
  shapeScore: number;
  /** 延时序列质量分 0~100 */
  sequenceScore: number;
}

export interface SimResult {
  ranAt: number;
  rockCount: number;
  /** 实际使用的延时快照（孔 id -> delayMs），用于结果与设计对应 */
  delaySnapshot: number[];
  metrics: SimMetrics;
  sizeBins: SizeBin[];
  sizeCum: { sizeMm: number; passPct: number }[];
  profile: ProfilePoint[];
  heatmap: PileHeatmap;
  /** 飞石落点（抽样，用于 2D 图） [x,z,dist] */
  flyrockPoints: [number, number, number][];
  /** 当前警戒半径 m（分析页可拖动） */
  warningRadius?: number;
  /** 每块岩块距爆心最大水平距离（N） */
  rockMaxD?: Float32Array;
  /** 每块岩块最终落点 xz 交错数组（2N） */
  landingXZ?: Float32Array;
  /** 关键结论 */
  verdict: string[];
}

export interface Design {
  id: string;
  name: string;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
  bench: BenchConfig;
  lithology: LithologyConfig;
  holes: HolePatternConfig;
  network: NetworkConfig;
  sim: SimSettings;
  result?: SimResult;
}

export type PageId = 'bench' | 'lithology' | 'holes' | 'network' | 'sim' | 'analysis' | 'compare';
