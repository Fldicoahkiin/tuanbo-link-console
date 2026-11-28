import type { AccentForm, AxisMove, ColorFlow } from './stage-cue-library';

type Point = readonly [number, number];
export type StageEffectForm = ReturnType<typeof stageEffectForm>;

// One turn is one effect cycle. Level and time are normalized in the MA Form pool.
// Flat segments are deliberate holds. Including both endpoints closes the loop.
const pulses: Record<AccentForm, readonly Point[]> = {
  宽脉冲:[[0,0],[0.12,0],[0.20,1],[0.56,1],[0.70,0],[1,0]],
  短击:[[0,0],[0.15,0],[0.22,1],[0.30,1],[0.46,0],[1,0]],
  渐升:[[0,0],[0.12,0],[0.68,1],[0.77,1],[0.96,0],[1,0]],
  双击:[[0,0],[0.12,0],[0.22,1],[0.38,0],[0.50,0],[0.58,0.72],[0.74,0],[1,0]],
  切分:[[0,0],[0.12,0],[0.25,0.55],[0.36,0],[0.52,0],[0.65,1],[0.82,1],[1,0]],
  呼吸:[[0,0],[0.34,1],[0.53,1],[0.94,0],[1,0]],
  碎拍:[[0,0],[0.10,1],[0.20,0],[0.36,0],[0.43,0.63],[0.54,0],[0.70,0],[0.78,0.83],[0.92,0],[1,0]],
};
const shelf: Point[]=[[0,0.5],[0.16,1],[0.35,1],[0.60,0],[0.85,0],[1,0.5]];
export function stageEffectForm(pulse:AccentForm, move:AxisMove, color:ColorFlow, dimBank:boolean) {
  const reply = pulse==='双击' || pulse==='碎拍' ? '宽脉冲' : pulse==='呼吸' ? '双击' : '切分';
  const shortFlash: Point[]=[[0,0],[0.19,0],[0.21,1],[0.29,1],[0.31,0],[1,0]];
  const tint = color==='交警' ? pulses.短击 : color==='双色' ? shelf : pulses.呼吸;
  return {graphs:[dimBank && pulse==='碎拍' ? shortFlash : pulses[pulse],pulses[reply],tint,shelf],
    sineDim:dimBank && pulse==='呼吸', sineColor:color==='色环' || color==='暖漂' || color==='冷漂',
    motorHold:move==='方轨' || move==='点头'};
}
