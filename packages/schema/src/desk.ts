import { z } from 'zod';

const label = z.string().trim().min(1).max(100);
const byte = z.number().int().min(0).max(255);
const level = z.number().min(0).max(1);
const time = z.number().int().min(0).max(86400000);
const unit = z.number().int().min(1).max(32);
const address = z.number().int().min(1).max(512);
const coordinate = z.number().min(-100).max(100);

export const deskAttributes = [
  'unused',
  'dimmer',
  'red',
  'green',
  'blue',
  'white',
  'pan',
  'panFine',
  'tilt',
  'tiltFine',
  'dimmerFine',
  'redFine',
  'greenFine',
  'blueFine',
  'whiteFine',
  'strobe',
  'zoom',
  'prism',
  'gobo',
  'bladeTop',
  'bladeRight',
  'bladeBottom',
  'bladeLeft',
  'rotation',
  'shutter',
  'lamp'
] as const;
export type DeskAttribute = (typeof deskAttributes)[number];
export const deskChannelSchema = z
  .object({ name: label, attribute: z.enum(deskAttributes), home: byte, invert: z.boolean() })
  .strict();
export const deskProfileSchema = z
  .object({
    id: label,
    name: label,
    channels: z.array(deskChannelSchema).min(1).max(512),
    panRange: z.number().min(1).max(720),
    tiltRange: z.number().min(1).max(360),
    aperture: z.number().min(0.01).max(1),
    reviewed: z.boolean()
  })
  .strict();
export const deskFixtureSchema = z
  .object({
    id: label,
    group: label,
    otherGroups: z.array(label).max(512).optional(),
    profile: label,
    universe: unit,
    address,
    x: coordinate,
    y: coordinate,
    z: z.number().min(0).max(50),
    hanging: z.boolean(),
    yaw: z.number().min(-360).max(360),
    pitch: z.number().min(-180).max(180)
  })
  .strict();
export const deskLookSchema = z
  .object({
    fixtures: z.array(label).max(512),
    color: z.string().regex(/^#[\da-f]{6}$/i),
    brightness: level,
    pan: level,
    tilt: level,
    zoom: level,
    strobe: level,
    prism: level,
    gobo: level,
    blades: z.tuple([level, level, level, level]),
    rotation: level,
    effect: z.number().int().min(0).max(257),
    speed: z.number().min(0.05).max(8),
    depth: level,
    spread: z.number().min(-4).max(4)
  })
  .strict();
export const dmxSceneSchema = z
  .object({ slot: z.number().int().min(0).max(47), name: label, layers: z.array(deskLookSchema).min(1).max(64) })
  .strict();
const cue = z.object({ at: time, slot: z.number().int().min(0).max(47), fade: time, auto: z.boolean() }).strict();
const notes = z.object({ feeling: label, rhythm: label, texture: label }).strict();
export const deskNotesSchema = z
  .array(notes.extend({ index: z.number().int().min(0).max(999) }))
  .min(1)
  .max(1000);
export type DeskNotes = z.infer<typeof deskNotesSchema>;
export const deskAnalysisSchema = z
  .object({
    start: time,
    end: time,
    mood: label,
    energy: level,
    attack: level,
    bass: level,
    treble: level.optional(),
    contour: z.array(z.number().int().min(-127).max(127)).max(96).optional(),
    notes: notes.optional()
  })
  .strict();
export const deskPlanSchema = z
  .array(z.object({ index: z.number().int().min(0).max(9999), slot: z.number().int().min(0).max(23) }).strict())
  .min(1)
  .max(10000);
export const deskAiSchema = z
  .object({
    model: z.string().regex(/^[a-zA-Z0-9.\-_:\/]{1,100}$/),
    scenes: z
      .array(z.object({ slot: z.number().int().min(0).max(23), name: label }))
      .min(1)
      .max(24),
    analysis: z.array(deskAnalysisSchema).min(1).max(1000)
  })
  .strict();
export const deskListenSchema = deskAiSchema.omit({ scenes: true }).extend({ bpm: z.number().min(20).max(400) });
export type DeskListen = z.infer<typeof deskListenSchema>;
export type DeskAi = z.infer<typeof deskAiSchema>;
export type DeskPlan = z.infer<typeof deskPlanSchema>;
export const dmxTrackSchema = z
  .object({
    delay: z.number().int().min(0).max(2000),
    bpm: z.number().min(20).max(400),
    cues: z.array(cue).max(10000),
    source: z.string().max(200).optional(),
    analysis: z.array(deskAnalysisSchema).max(10000).optional()
  })
  .strict()
  .refine((t) => t.cues.every((c, i) => !i || c.at > t.cues[i - 1]!.at), '灯光点的时间要从小到大，不能重合');
export const lightingDeskSchema = z
  .object({
    profiles: z.array(deskProfileSchema).min(1).max(512),
    fixtures: z.array(deskFixtureSchema).max(512),
    scenes: z.array(dmxSceneSchema).max(48),
    width: z.number().min(2).max(100),
    depth: z.number().min(2).max(100)
  })
  .strict()
  .superRefine((rig, ctx) => {
    const used = new Map<number, string>();
    const profiles = new Map(rig.profiles.map((p) => [p.id, p]));
    const ids = new Set(rig.fixtures.map((f) => f.id));
    const error = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (
      profiles.size !== rig.profiles.length ||
      ids.size !== rig.fixtures.length ||
      new Set(rig.scenes.map((s) => s.slot)).size !== rig.scenes.length
    )
      error('灯库、灯号或场景编号有重复');
    for (const f of rig.fixtures) {
      const p = profiles.get(f.profile);
      if (!p) {
        error('找不到灯 ' + f.id + ' 的灯库');
        continue;
      }
      if (f.address + p.channels.length - 1 > 512) {
        error('灯 ' + f.id + ' 超出了第 ' + f.universe + ' 域的 512 个地址');
        continue;
      }
      for (let i = 0; i < p.channels.length; i++) {
        const n = f.universe * 512 + f.address + i;
        if (used.has(n)) {
          error('灯 ' + f.id + ' 与 ' + used.get(n) + ' 的地址重叠了');
          break;
        }
        used.set(n, f.id);
      }
    }
    for (const s of rig.scenes)
      for (const layer of s.layers)
        if (!layer.fixtures.length || layer.fixtures.some((id) => !ids.has(id))) error(s.name + ' 引用了不存在的灯具');
  });
export const dmxLiveSchema = z
  .object({
    master: level,
    blackout: z.boolean(),
    base: z.number().int().min(0).max(23).nullable(),
    overlays: z.array(z.number().int().min(24).max(47)).max(24),
    programmer: deskLookSchema.nullable(),
    follow: z.boolean(),
    bpm: z.number().min(20).max(400)
  })
  .strict();
export const deskRouteSchema = z
  .object({
    protocol: z.enum(['Art-Net', 'sACN', 'USB']),
    host: z.ipv4(),
    start: z.number().int().min(0).max(63999),
    count: unit,
    hz: z.number().int().min(1).max(44),
    port: z.string().regex(/^COM[1-9]\d{0,2}$/)
  })
  .strict()
  .refine(
    (r) =>
      r.protocol === 'USB'
        ? r.count === 1
        : r.protocol === 'Art-Net'
          ? r.start + r.count <= 32768
          : r.start >= 1 && r.start + r.count <= 64000,
    '请检查接收器的起始域与域数'
  );
const deskTarget = z.object({
  projectId: label,
  sessionId: z.uuid(),
  route: deskRouteSchema,
  revision: z.number().int().nonnegative()
});
export const dmxRequestSchema = z.discriminatedUnion('kind', [
  deskTarget.extend({ kind: z.literal('start'), live: dmxLiveSchema }),
  z.object({ kind: z.literal('mix'), live: dmxLiveSchema }),
  deskTarget.extend({ kind: z.literal('check') }),
  z.object({ kind: z.literal('stop') }),
  z.object({ kind: z.literal('blackout') }),
  z.object({ kind: z.literal('status') }),
  z.object({ kind: z.literal('monitor'), open: z.boolean() })
]);
const uid = z.string().regex(/^[a-f0-9]{12}$/i);
export const deskNodeRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('discover') }),
  z.object({ kind: z.literal('scan'), host: z.ipv4(), net: z.number().int().min(0).max(32767) }),
  z.object({
    kind: z.literal('address'),
    host: z.ipv4(),
    net: z.number().int().min(0).max(32767),
    changes: z.array(z.object({ uid, from: address, footprint: address, address })).min(1).max(512)
  })
]);
export const deskNodesSchema = z.array(
  z.object({ host: z.ipv4(), name: z.string(), uid: uid.optional(), address: address.optional(), footprint: address.optional() })
);
export type DeskNodeRequest = z.infer<typeof deskNodeRequestSchema>;
export type DeskNodes = z.infer<typeof deskNodesSchema>;
export const deskStatusSchema = z.object({
  active: z.boolean(),
  blackout: z.boolean(),
  sent: z.number().int().nonnegative(),
  message: z.string(),
  error: z.string()
});
export type DeskRoute = z.infer<typeof deskRouteSchema>;
export type DmxRequest = z.infer<typeof dmxRequestSchema>;
export type DeskStatus = z.infer<typeof deskStatusSchema>;
export type LightingDesk = z.infer<typeof lightingDeskSchema>;
export type DmxLive = z.infer<typeof dmxLiveSchema>;
export type DeskLook = z.infer<typeof deskLookSchema>;
export type DeskTrack = z.infer<typeof dmxTrackSchema>;
export type DeskCue = DeskTrack['cues'][number];
export type DmxScene = z.infer<typeof dmxSceneSchema>;
export type DeskProfile = z.infer<typeof deskProfileSchema>;
export type DeskFixture = z.infer<typeof deskFixtureSchema>;
