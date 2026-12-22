import { create } from 'zustand';
import { z } from 'zod';
import { choreographyEffects, pictureTuningSchema, type ChoreographyEffect, type PictureTuning } from '@tb/schema';

const shelfSchema = z.object({
  favorites: z.array(z.string()).max(500), recent: z.array(z.string()).max(12),
  saved: z.array(z.object({ name: z.string().trim().min(1).max(32), kind: z.enum(choreographyEffects),
    tuning: pictureTuningSchema, duration: z.number().int().positive() })).max(80)
});
type Shelf = z.infer<typeof shelfSchema>;
const name = 'tblink.picture.library';
const empty: Shelf = { favorites: [], recent: [], saved: [] };
function read() {
  try {
    const raw = window.localStorage.getItem(name);
    return { data: raw ? shelfSchema.parse(JSON.parse(raw)) : empty, error: '' };
  } catch (error) {
    return { data: empty, error: '无法读取本机特效库，' + String(error) };
  }
}
export const useDanceLibrary = create<ReturnType<typeof read> & {
  edit: (change: (s: Shelf) => Shelf) => void;
}>(set => ({ ...read(), edit: change => set(state => {
  try {
    const data = shelfSchema.parse(change(state.data));
    window.localStorage.setItem(name, JSON.stringify(data));
    return { data, error: '' };
  } catch (error) {
    return { error: '保存失败，请检查本机存储空间。' + String(error) };
  }
}) }));

export function saveDance(name: string, kind: ChoreographyEffect, tuning: PictureTuning, duration: number) {
  const copy = { ...tuning };
  delete copy.rhythm;
  useDanceLibrary.getState().edit(s => ({ ...s, saved: [{ name: name.trim(), kind, tuning: copy, duration }, ...s.saved] }));
}

export const danceLengths = [0.25,0.5,1,2,4,8,16];
export const danceUses: Record<string, string[]> = {
  开场登场: ['queenEntrance','cinema','backGlow','iris','laserFan','boxOpen','silhouette'],
  重拍卡点: ['beatCards','drumDrop','shockRing','speedPush','stomp','triplePunch','cameraFlash','monoBeat','rackFocus','colorFringe'],
  副歌高潮: ['risingCards','sparkJets','goldCurtain','flameJets','smokeJets','paperBurst','speedInk','shatter','zoomBlur','splitBurst'],
  独舞特写: ['floatingCards','flipCards','ghostStep','posePrint','soulSplit','outlineGlow','wristTrail','keepColor','punchHold','freezeTime','dissolveEdge'],
  齐舞群舞: ['laserFan','crowdFlash','pullReveal','sparkJets','anamorphic','groundCloud','goldCurtain'],
  慢歌情绪: ['lensPulse','bloomLights','rackFocus','diamondStars','slowShutter','mist','starDust','snow'],
  古风仙气: ['fairyDance','groundCloud','ripple','petals','fireflies','sunShaft','windSnow','backGlow'],
  性感律动: ['sway','glide','rimLight','lightPaint','rearSync','soulSplit','lensPulse'],
  电音机械: ['machineWake','beatSlices','digitalDust','infinityZoom','kaleido','glitch','colorFringe','silhouette'],
  结束谢幕: ['goldCurtain','crowdFlash','confetti','paperBurst','fadeOut','curtainClose','irisClose']
};
