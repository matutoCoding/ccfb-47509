// 内置测试数据：4 个测试台阶 + 4 种岩性 + 7 个爆破设计方案
// 设计方案刻意覆盖不同延时策略，便于直接验证“延时改变 → 爆堆形状变化”。

import type { Bench, Lithology, Design } from './types';
import { makeNetwork } from './network';

const T0 = 1764000000000; // 固定种子时间戳，保证首次播种稳定

export function seedBenches(): Bench[] {
  return [
    {
      id: 'bench-1',
      name: '测试台阶① 南山灰岩主采场',
      height: 12,
      faceAngle: 72,
      benchWidth: 20,
      freeFaces: ['front'],
      sideEdgeX: 34,
      sceneHalfX: 46,
      note: '典型中硬灰岩深孔台阶，单一正向自由面，坡面较陡，日常生产台阶。',
      builtin: true,
      createdAt: T0 + 1,
    },
    {
      id: 'bench-2',
      name: '测试台阶② 北岭铁矿花岗岩高台阶',
      height: 15,
      faceAngle: 76,
      benchWidth: 22,
      freeFaces: ['front'],
      sideEdgeX: 38,
      sceneHalfX: 52,
      note: '坚硬完整花岗岩，台阶高、坡面陡，块度偏粗、飞石能量大。',
      builtin: true,
      createdAt: T0 + 2,
    },
    {
      id: 'bench-3',
      name: '测试台阶③ 东沟砂岩双自由面',
      height: 10,
      faceAngle: 62,
      benchWidth: 16,
      freeFaces: ['front', 'right'],
      sideEdgeX: 17,
      sceneHalfX: 42,
      note: '风化砂岩缓坡台阶，处于采场拐角，具正面+右侧两个自由面。',
      builtin: true,
      createdAt: T0 + 3,
    },
    {
      id: 'bench-4',
      name: '测试台阶④ 西坡节理发育高陡台阶',
      height: 18,
      faceAngle: 80,
      benchWidth: 24,
      freeFaces: ['front'],
      sideEdgeX: 42,
      sceneHalfX: 56,
      note: '高陡灰岩台阶，节理密集发育、倾角近直立，易沿节理形成大块与侧向飞石。',
      builtin: true,
      createdAt: T0 + 4,
    },
  ];
}

export function seedLithologies(): Lithology[] {
  return [
    {
      id: 'litho-1',
      name: '中硬石灰岩（f=8）',
      hardness: 8,
      density: 2.7,
      jointSpacing: 1.6,
      jointDip: 68,
      jointStrike: 12,
      jointDevelopment: 0.45,
      color: [0.46, 0.43, 0.38],
      note: '层状灰岩，节理中等发育，爆破块度均匀性较好。',
      builtin: true,
      createdAt: T0 + 101,
    },
    {
      id: 'litho-2',
      name: '坚硬花岗岩（f=14）',
      hardness: 14,
      density: 2.8,
      jointSpacing: 3.2,
      jointDip: 82,
      jointStrike: 5,
      jointDevelopment: 0.2,
      color: [0.56, 0.53, 0.5],
      note: '致密坚硬、节理稀疏，需较高炸药单耗，易产生粗大块。',
      builtin: true,
      createdAt: T0 + 102,
    },
    {
      id: 'litho-3',
      name: '风化砂岩（f=4.5）',
      hardness: 4.5,
      density: 2.35,
      jointSpacing: 0.9,
      jointDip: 45,
      jointStrike: 38,
      jointDevelopment: 0.75,
      color: [0.52, 0.43, 0.32],
      note: '软岩、风化强、节理密集，易破碎，爆堆较散、飞石速度低。',
      builtin: true,
      createdAt: T0 + 103,
    },
    {
      id: 'litho-4',
      name: '节理发育灰岩（f=6）',
      hardness: 6,
      density: 2.65,
      jointSpacing: 0.7,
      jointDip: 72,
      jointStrike: 78,
      jointDevelopment: 0.9,
      color: [0.4, 0.39, 0.35],
      note: '节理极发育且走向与坡面斜交，易沿结构面滑动形成大块与侧冲。',
      builtin: true,
      createdAt: T0 + 104,
    },
  ];
}

function findBench(bs: Bench[], id: string): Bench {
  return bs.find((b) => b.id === id) ?? bs[0];
}
function findLitho(ls: Lithology[], id: string): Lithology {
  return ls.find((l) => l.id === id) ?? ls[0];
}

export function seedDesigns(bs: Bench[], ls: Lithology[]): Design[] {
  const b1 = findBench(bs, 'bench-1');
  const b2 = findBench(bs, 'bench-2');
  const b3 = findBench(bs, 'bench-3');
  const b4 = findBench(bs, 'bench-4');
  const l1 = findLitho(ls, 'litho-1');
  const l2 = findLitho(ls, 'litho-2');
  const l3 = findLitho(ls, 'litho-3');
  const l4 = findLitho(ls, 'litho-4');

  const mk = (
    id: string,
    name: string,
    bench: Bench,
    litho: Lithology,
    drill: Design['drill'],
    preset: Design['network']['preset'],
    stepMs: number,
    rowDelayMs: number,
    ts: number,
  ): Design => ({
    id,
    name,
    benchId: bench.id,
    lithologyId: litho.id,
    bench: structuredClone(bench),
    lithology: structuredClone(litho),
    drill,
    network: makeNetwork(preset, drill.rows, drill.columns, stepMs, rowDelayMs),
    builtin: true,
    createdAt: ts,
    updatedAt: ts,
  });

  return [
    // 台阶①：同一孔网三种延时策略 —— 核心对比组
    mk('design-a-instant', 'A1 灰岩台阶·齐发对照', b1, l1, {
      rows: 3, columns: 8, rowSpacing: 3.2, holeSpacing: 3.0, holeDiameter: 115,
      subdrill: 1.2, chargePerHole: 42, stemLength: 3.2, xOffset: 0,
    }, 'instant', 25, 75, T0 + 201),
    mk('design-a-seq', 'A2 灰岩台阶·逐孔25ms', b1, l1, {
      rows: 3, columns: 8, rowSpacing: 3.2, holeSpacing: 3.0, holeDiameter: 115,
      subdrill: 1.2, chargePerHole: 42, stemLength: 3.2, xOffset: 0,
    }, 'seq-x', 25, 75, T0 + 202),
    mk('design-a-row', 'A3 灰岩台阶·排间75ms', b1, l1, {
      rows: 3, columns: 8, rowSpacing: 3.2, holeSpacing: 3.0, holeDiameter: 115,
      subdrill: 1.2, chargePerHole: 42, stemLength: 3.2, xOffset: 0,
    }, 'row-delay', 25, 75, T0 + 203),
    // 台阶②：硬岩高台阶排间延时
    mk('design-b-granite', 'B 花岗岩高台阶·排间90ms', b2, l2, {
      rows: 4, columns: 7, rowSpacing: 3.6, holeSpacing: 3.4, holeDiameter: 140,
      subdrill: 1.5, chargePerHole: 65, stemLength: 4.0, xOffset: 0,
    }, 'row-delay', 30, 90, T0 + 204),
    // 台阶③：双自由面软岩斜线起爆
    mk('design-c-sandstone', 'C 砂岩双自由面·斜线30ms', b3, l3, {
      rows: 3, columns: 6, rowSpacing: 3.0, holeSpacing: 2.8, holeDiameter: 100,
      subdrill: 1.0, chargePerHole: 30, stemLength: 2.6, xOffset: 0,
    }, 'diagonal', 30, 60, T0 + 205),
    // 台阶④：节理发育高陡台阶 齐发 vs 逐孔
    mk('design-d-jointed-instant', 'D1 节理灰岩·齐发对照', b4, l4, {
      rows: 4, columns: 8, rowSpacing: 3.4, holeSpacing: 3.2, holeDiameter: 130,
      subdrill: 1.5, chargePerHole: 58, stemLength: 3.6, xOffset: 0,
    }, 'instant', 20, 80, T0 + 206),
    mk('design-d-jointed-seq', 'D2 节理灰岩·逐孔20ms', b4, l4, {
      rows: 4, columns: 8, rowSpacing: 3.4, holeSpacing: 3.2, holeDiameter: 130,
      subdrill: 1.5, chargePerHole: 58, stemLength: 3.6, xOffset: 0,
    }, 'seq-x', 20, 80, T0 + 207),
  ];
}
