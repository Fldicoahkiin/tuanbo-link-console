import { z } from 'zod';
import { mtcFrameRateSchema } from './link-project';
import { obsWebSocketUrlSchema } from './obs-address';

/** Where OBS and P1 install by default; a new profile starts with these. */
export const DEFAULT_PROGRAM_PATHS = { obs: 'C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe', p1: 'C:\\P1\\P1.exe' } as const;

const executableProfileSchema = z.object({
  executablePath: z.string().min(1),
  arguments: z.array(z.string()).default([]),
  workingDirectory: z.string().min(1),
  startupTimeoutMs: z.number().int().min(1_000).max(120_000),
  shutdownTimeoutMs: z.number().int().min(1_000).max(120_000)
});

const pixelAddress = z.ipv4().refine(value => {
  const octets = value.split('.').map(Number);
  return octets[0]! > 0 && octets[0]! < 224;
}, '请输入灯箱接收器的单播 IPv4 地址');

export const pixelChannelOrders = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR', 'RGBW', 'RGWB', 'RBGW', 'RBWG', 'RWGB', 'RWBG', 'GRBW', 'GRWB', 'GBRW', 'GBWR', 'GWRB', 'GWBR', 'BRGW', 'BRWG', 'BGRW', 'BGWR', 'BWRG', 'BWGR', 'WRGB', 'WRBG', 'WGRB', 'WGBR', 'WBRG', 'WBGR'] as const;
export const pixelDestinationSchema = z.object({
  address: pixelAddress,
  viaRelay: z.literal(true).optional(),
  universe: z.number().int().min(1).max(63999),
  universes: z.number().int().min(1).max(63999),
  layout: z.enum(['rows', 'snakeRows', 'columns', 'snakeColumns']).optional(),
  origin: z.enum(['topLeft', 'topRight', 'bottomLeft', 'bottomRight']).optional(),
  channels: z.enum(pixelChannelOrders).optional(),
  whiteMix: z.number().min(0).max(1).optional(),
  cid: z.uuid()
}).strict().refine(value => value.universe + value.universes - 1 <= 63999, '灯箱输出范围超过 63999');
export const pixelRelayConfigSchema = z.object({
  source: pixelAddress, receiver: pixelAddress,
  universe: z.number().int().min(1).max(63999), universes: z.number().int().min(1).max(63999)
}).strict().refine(value => value.source !== value.receiver && value.universe + value.universes - 1 <= 63999, '请检查两台设备的地址和域范围');
export type PixelRelayConfig = z.infer<typeof pixelRelayConfigSchema>;
export const pixelRelayCountsSchema = z.object({
  received: z.number().int().nonnegative(), forwarded: z.number().int().nonnegative(),
  lastReceivedAt: z.number().nonnegative().nullable()
}).strict();
export const pixelRelayStatusSchema = pixelRelayCountsSchema.extend({
  active: z.boolean(), config: pixelRelayConfigSchema.nullable(), error: z.string()
}).strict();
export type PixelRelayStatus = z.infer<typeof pixelRelayStatusSchema>;
export const pixelRouteSchema = z.object({
  address: z.ipv4(), localAddress: z.ipv4(),
  relay: pixelRelayCountsSchema.extend({ receiver: pixelAddress }).strict().optional()
}).strict();
export type PixelRoute = z.infer<typeof pixelRouteSchema>;
export type PixelDestination = z.infer<typeof pixelDestinationSchema>;

export const integrationProfileSchema = z.object({
  schemaVersion: z.literal(1),
  profileId: z.string().min(1),
  name: z.string().min(1),
  pixelDestination: pixelDestinationSchema.optional(),
  pixelRelay: pixelRelayConfigSchema.optional(),
  loopMidi: z.object({ autoStart: z.boolean() }).optional(),
  ma2: executableProfileSchema.extend({ connectOnDemand: z.boolean() }).optional(),
  ma3d: executableProfileSchema.extend({ connectOnDemand: z.boolean() }).optional(),
  updatedAt: z.string().datetime({ offset: true }),
  obs: executableProfileSchema.extend({
    connectionMethod: z.enum(['automatic', 'manual']).optional(),
    autoConnectOnLaunch: z.boolean().optional(),
    webSocketUrl: obsWebSocketUrlSchema,
    credentialId: z.string().min(1)
  }),
  p1: executableProfileSchema.extend({
    mtcInputPortProfileId: z.string().min(1),
    controlOutputPortProfileId: z.string().min(1),
    expectedFrameRate: mtcFrameRateSchema,
    obsAudioInputName: z.string().max(256).optional()
  }),
  midiPortProfiles: z.array(z.object({
    id: z.string().min(1),
    direction: z.enum(['input', 'output']),
    portName: z.string().max(256)
  })).min(2),
  internalPlayer: z.object({
    masterVolume: z.number().int().min(0).max(100).optional(),
    audioEngine: z.enum(['browser', 'native']).optional(),
    nativeAudioOutputDeviceId: z.string().min(1).max(1023).optional(),
    controlInputPortProfileId: z.string().min(1).nullable().optional(),
    doubleClickPlayback: z.boolean().optional(),
    arrowKeyPlayback: z.boolean().optional(),
    preload: z.boolean().optional(),
    fadeInMs: z.number().int().min(0).max(30_000).optional(),
    fadeOutMs: z.number().int().min(0).max(30_000).optional(),
    mtcOutputPortProfileId: z.string().min(1).nullable().default(null),
    /** How timecode relocates the console: standard sends a Full Frame first, quarter-frames sends quarter frames only. */
    mtcSendMode: z.enum(['standard', 'quarter-frames']).optional(),
    audioOutputDeviceId: z.string().default('default'),
    audioSampleRate: z.union([z.literal(44100), z.literal(48000)]).optional()
  }).optional(),
  lighting: z.object({ mscDeviceId: z.number().int().min(0).max(127) }).optional(),
  acceptedVersions: z.object({
    obs: z.string().min(1),
    p1: z.string().min(1)
  }),
  lastSuccessfulPreflight: z.object({
    checkedAt: z.string().datetime({ offset: true }),
    applicationVersion: z.string().min(1),
    mode: z.enum(['rehearsal', 'live']),
    checks: z.array(z.object({
      id: z.string().min(1),
      label: z.string().min(1),
      status: z.enum(['passed', 'warning']),
      detail: z.string()
    }))
  }).optional()
}).superRefine((profile, ctx) => {
  const ids = new Set<string>();
  for (const [index, port] of profile.midiPortProfiles.entries()) {
    if (ids.has(port.id)) {
      ctx.addIssue({ code: 'custom', message: `MIDI 端口设置 ID 重复：${port.id}`, path: ['midiPortProfiles', index, 'id'] });
    }
    ids.add(port.id);
  }
  const input = profile.midiPortProfiles.find((port) => port.id === profile.p1.mtcInputPortProfileId);
  if (input?.direction !== 'input') {
    ctx.addIssue({ code: 'custom', message: 'P1 MTC 输入端口设置不存在或方向不对', path: ['p1', 'mtcInputPortProfileId'] });
  }
  const output = profile.midiPortProfiles.find((port) => port.id === profile.p1.controlOutputPortProfileId);
  const internalOutputId = profile.internalPlayer?.mtcOutputPortProfileId;
  const controlInputId = profile.internalPlayer?.controlInputPortProfileId;
  if (controlInputId && profile.midiPortProfiles.find((port) => port.id === controlInputId)?.direction !== 'input') {
    ctx.addIssue({ code: 'custom', message: '播放控制的 MIDI 输入端口不存在或方向不对', path: ['internalPlayer', 'controlInputPortProfileId'] });
  }
  if (internalOutputId && profile.midiPortProfiles.find((port) => port.id === internalOutputId)?.direction !== 'output') {
    ctx.addIssue({ code: 'custom', message: '时间码输出端口设置不存在或方向不对', path: ['internalPlayer', 'mtcOutputPortProfileId'] });
  }
  if (output?.direction !== 'output') {
    ctx.addIssue({ code: 'custom', message: 'P1 控制输出端口设置不存在或方向不对', path: ['p1', 'controlOutputPortProfileId'] });
  }
});

export type IntegrationProfile = z.infer<typeof integrationProfileSchema>;

export function parseIntegrationProfile(value: unknown): IntegrationProfile {
  return integrationProfileSchema.parse(value);
}
