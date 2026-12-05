// 基于分析指标的工程解读（规则化，供分析页/对比页给出爆破工程师视角结论）
import type { SimRun } from '../core/types';

export function buildInsights(run: SimRun): string[] {
  const r = run.result;
  const d = run.design;
  const g = r.gradation;
  const out: string[] = [];

  // 飞石与警戒
  if (r.flyrockMax >= 60) {
    out.push(`飞石最远 ${r.flyrockMax.toFixed(1)}m，属高抛掷强度：建议将警戒半径取 ${r.warningRadius}m 以上，核查前排抵抗线与填塞长度，避免齐发/大同步度网路。`);
  } else if (r.flyrockMax >= 35) {
    out.push(`飞石最远 ${r.flyrockMax.toFixed(1)}m，风险中等：模型建议警戒半径 ${r.warningRadius}m；微差起爆与保证填塞可进一步压低远飞石。`);
  } else {
    out.push(`飞石最远仅 ${r.flyrockMax.toFixed(1)}m，抛掷受控，警戒半径 ${r.warningRadius}m 可覆盖主要飞石范围。`);
  }

  // 块度
  const over = g.oversizeRate;
  if (over >= 0.25) {
    out.push(`大块率（>1.0m 质量占比）达 ${(over * 100).toFixed(1)}%，铲装效率受影响且需二次破碎：可提高炸药单耗 5–10%、减小孔距/排距或采用 20–75ms 微差增强碰撞破碎。`);
  } else if (over >= 0.08) {
    out.push(`大块率 ${(over * 100).toFixed(1)}%，块度中等：P50=${Math.round(g.p50 * 1000)}mm、P80=${Math.round(g.p80 * 1000)}mm，可针对硬岩/节理方向微调孔网。`);
  } else {
    out.push(`块度良好：P50=${Math.round(g.p50 * 1000)}mm、P80=${Math.round(g.p80 * 1000)}mm，大块率仅 ${(over * 100).toFixed(1)}%，适合电铲铲装。`);
  }

  // 爆堆形状
  const offset = r.centroidToeOffset;
  if (offset > 14) {
    out.push(`爆堆质心位于坡脚前 ${offset.toFixed(1)}m，堆体偏散、前冲过远：说明网路同步度高或抛速偏大，宜采用 25–75ms 微差、降低齐发比例，使爆堆向坡脚集中。`);
  } else if (offset < 0) {
    out.push(`爆堆质心尚在坡脚线附近（${offset.toFixed(1)}m），堆体集中在台阶根部：铲装作业面紧凑，但需关注堆高 ${r.pileMaxHeight.toFixed(1)}m 是否影响前排采掘与运输道路。`);
  } else {
    out.push(`爆堆质心在坡脚前 ${offset.toFixed(1)}m，分布位置适中：长 ${r.pileLengthX.toFixed(0)}m × 宽 ${r.pileWidthZ.toFixed(0)}m、长宽比 ${r.aspectRatio.toFixed(2)}，前坡角 ${r.frontSlopeAngle.toFixed(0)}°（接近岩堆休止角 37°），利于铲装。`);
  }

  // 延时专项
  const preset = d.network.preset;
  if (preset === 'instant') {
    out.push('当前为齐发网路：无自由面接力，能量叠加导致发散宽、飞石远、块度偏粗——这正是“爆堆太散”的典型成因，建议对比 A2/A3 微差方案。');
  } else if (preset === 'seq-x' || preset === 'diagonal') {
    out.push(`当前为${preset === 'seq-x' ? '逐孔' : '斜线'}微差网路：起爆顺序在爆堆上留下方向性偏斜（质心 x=${r.centroidX.toFixed(1)}m），改变延时步长或顺序可直观看到爆堆轴向与偏斜变化。`);
  } else if (preset === 'row-delay') {
    out.push('当前为排间延时：前排先爆形成自由面、后排接力推进，爆堆沿抛掷方向分层就位，是生产常用的受控堆积方式。');
  } else {
    out.push('当前为自定义延时：可在「起爆网路」页调整任意孔延时，重新仿真后对比爆堆轮廓与指标变化。');
  }

  out.push(`松散系数 ${r.swellFactor.toFixed(2)}（模型标定目标 1.42），爆堆体积约 ${Math.round(r.pileVolume).toLocaleString()} m³，对应原位爆破量 ${Math.round(r.rockVolume).toLocaleString()} m³。`);
  return out;
}
