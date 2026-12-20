// Core engine and simulation constants

export const GM = {
  BUTTON_ORIGIN_X: -1200,
  BUTTON_ORIGIN_Y: -1000,
  DEBUG_BUTTON_ORIGIN_X: -2000,
  DEBUG_BUTTON_ORIGIN_Y: -2000,
  ETERNAL: 360000,
  VOICE_MAX: 5,
  ORIGINAL_SOUND_MAX: 5,
  IMAGE_SCALE_MAX: 4,
  IMAGE_SCALE_MIN: 0.8,
  EXTRA_HIP_HOLE_MAX: 9,
  INI_FILE_NAME: 'FartGenerator.ini',
  SAV_FILE_NAME: 'FartGenerator.sav',
  GAS_PATTERN_MAX: 10,
  EMIT_MODE_MAX: 5,
  GAS_NUM_SCALE_MAX: 20,
  GAS_NUM_SCALE_MIN: 0.1,
  GAS_SIZE_SCALE_MAX: 20,
  GAS_SIZE_SCALE_MIN: 0.1,
  GAS_SPEED_SCALE_MAX: 20,
  GAS_SPEED_SCALE_MIN: 0.1,
  GAS_AMOUNT_SCALE_MAX: 20,
  GAS_AMOUNT_SCALE_MIN: 0.1,
  TIME_MAX: 600,
  TIME_MIN: 0.01,
  BURST_THRESH: 3600,
  MEMORY_TIME_MAX: 10,
  MEMORY_AREA_MAX: 5,
  DEFAULT_BG_COLOR: [18 / 255, 21 / 255, 30 / 255] as [number, number, number], // #12151e modern dark canvas
} as const;

export const enum PtShape {
  PIXEL = 0,
  DISK = 1,
  SQUARE = 2,
  LINE = 3,
  STAR = 4,
  CIRCLE = 5,
  RING = 6,
  SPHERE = 7,
  FLARE = 8,
  SPARK = 9,
  EXPLOSION = 10,
  CLOUD = 11,
  SMOKE = 12,
  SNOW = 13,
}

export const PT_SHAPE_FILES: readonly string[] = [
  './assets/engine_particles/00_pt_shape_pixel.png',
  './assets/engine_particles/01_pt_shape_disk.png',
  './assets/engine_particles/02_pt_shape_square.png',
  './assets/engine_particles/03_pt_shape_line.png',
  './assets/engine_particles/04_pt_shape_star.png',
  './assets/engine_particles/05_pt_shape_circle.png',
  './assets/engine_particles/06_pt_shape_ring.png',
  './assets/engine_particles/07_pt_shape_sphere.png',
  './assets/engine_particles/08_pt_shape_flare.png',
  './assets/engine_particles/09_pt_shape_spark.png',
  './assets/engine_particles/10_pt_shape_explosion.png',
  './assets/engine_particles/11_pt_shape_cloud.png',
  './assets/engine_particles/12_pt_shape_smoke.png',
  './assets/engine_particles/13_pt_shape_snow.png',
];

export const enum PsShape {
  RECTANGLE = 0,
  ELLIPSE = 1,
  DIAMOND = 2,
  LINE = 3,
}

export const enum PsDistr {
  LINEAR = 0,
  GAUSSIAN = 1,
  INVGAUSSIAN = 2,
}

export const enum PsForce {
  CONSTANT = 0,
  LINEAR = 1,
  QUADRATIC = 2,
}

export const enum PsDeflect {
  VERTICAL = 0,
  HORIZONTAL = 1,
}

export const enum PsChange {
  ALL = 0,
  SHAPE = 1,
  MOTION = 2,
}

export type RGB = [number, number, number]; // 0..255 each

export function rgb(r: number, g: number, b: number): RGB {
  return [
    Math.max(0, Math.min(255, r)),
    Math.max(0, Math.min(255, g)),
    Math.max(0, Math.min(255, b)),
  ];
}

export function bgrIntToRgb(bgr: number): RGB {
  return [bgr & 0xff, (bgr >> 8) & 0xff, (bgr >> 16) & 0xff];
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
    ];
  }
  return [220, 188, 48];
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export const DEFAULT_COLOR_1: RGB = [220, 188, 48];
export const DEFAULT_COLOR_2: RGB = [225, 228, 155];

export type SoundCategoryKey =
  | 'small'
  | 'medium'
  | 'big'
  | 'huge'
  | 'sneaky'
  | 'special'
  | 'original1'
  | 'original2'
  | 'original3'
  | 'original4'
  | 'original5';

export const SOUND_CATEGORIES: { key: SoundCategoryKey; label: string }[] = [
  { key: 'small', label: '轻小' },
  { key: 'medium', label: '中等' },
  { key: 'big', label: '响亮' },
  { key: 'huge', label: '震撼' },
  { key: 'sneaky', label: '闷声' },
  { key: 'special', label: '特殊' },
  { key: 'original1', label: '自定义1' },
  { key: 'original2', label: '自定义2' },
  { key: 'original3', label: '自定义3' },
  { key: 'original4', label: '自定义4' },
  { key: 'original5', label: '自定义5' },
];

export const SHAKE_MODE_NAMES = [
  '关闭',
  '垂直抖动',
  '水平抖动',
  '弹跳缩放',
  '随机震颤',
] as const;

// Default sound category mapping per mode & pattern (mode * 10 + pattern)
export const DEFAULT_MODPAT_SOUND: SoundCategoryKey[] = [
  // Mode 0 (SHOT)
  'small', 'small', 'medium', 'medium', 'medium', 'big', 'huge', 'sneaky', 'sneaky', 'sneaky',
  // Mode 1 (MIST)
  'medium', 'big', 'small', 'huge', 'huge', 'medium', 'huge', 'sneaky', 'sneaky', 'big',
  // Mode 2 (STORM/TORNADO)
  'sneaky', 'huge', 'medium', 'big', 'huge', 'medium', 'big', 'sneaky', 'huge', 'sneaky',
  // Mode 3 (BURST)
  'medium', 'sneaky', 'sneaky', 'sneaky', 'sneaky', 'sneaky', 'sneaky', 'sneaky', 'huge', 'huge',
  // Mode 4 (EXPERIMENT)
  'special', 'special', 'sneaky', 'sneaky', 'sneaky', 'huge', 'sneaky', 'huge', 'sneaky', 'sneaky',
];

export const MODE_TITLES = [
  '1 · 单发喷射',
  '2 · 强力扩散',
  '3 · 狂风龙卷',
  '4 · 持续释放',
  '5 · 趣味特效',
] as const;

export type GpuPowerPreference = 'default' | 'high-performance' | 'low-power';

export interface IniConfig {
  formWidth: number;
  formHeight: number;
  fps: number;
  shake: number;
  shakeSpeed: number;
  shakeSynchro: boolean;
  readRecursive: boolean;
  voiceCount: number;
  memoryTime: number;
  showOsd: boolean;
  slideshowInterval: number;
  synchroMode: boolean;
  fartPitchRandom: boolean;
  voicePitchRandom: boolean;
  intervalMin: number;
  intervalMax: number;
  emitTimeMin: number;
  emitTimeMax: number;
  countToChangeImage: number;
  debug: number;
  // Modern Web performance & visual scale settings
  maxParticles: number;
  minBurstParticles: number;
  globalParticleScale: number;
  scaleByResolution: boolean;
  globalParticleAlpha: number;
  clipParticlesToImage: boolean;
  gpuPreference: GpuPowerPreference;
}

export const DEFAULT_INI: IniConfig = {
  formWidth: 1024,
  formHeight: 768,
  fps: 30,
  shake: 10,
  shakeSpeed: 1,
  shakeSynchro: true,
  readRecursive: true,
  voiceCount: 5,
  memoryTime: 20,
  showOsd: true,
  slideshowInterval: 10,
  synchroMode: true,
  fartPitchRandom: true,
  voicePitchRandom: true,
  intervalMin: 2,
  intervalMax: 5,
  emitTimeMin: 3,
  emitTimeMax: 5,
  countToChangeImage: 3,
  debug: 0,
  maxParticles: 4000,
  minBurstParticles: 5,
  globalParticleScale: 1.0,
  scaleByResolution: true,
  globalParticleAlpha: 1.0,
  clipParticlesToImage: true,
  gpuPreference: 'default',
};
