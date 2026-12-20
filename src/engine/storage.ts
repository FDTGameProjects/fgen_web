import {
  DEFAULT_COLOR_1,
  DEFAULT_COLOR_2,
  DEFAULT_INI,
  GM,
  clamp,
  type IniConfig,
  type RGB,
  type SoundCategoryKey,
} from './constants';
import { HF_HOST_MODELSCOPE } from './depthService';
import {
  DEFAULT_CATEGORY_RECIPES,
  randomSeed,
  resolveSynthParams,
  type SynthParams,
} from './fartSynth';

export interface DepthSettings {
  enabled: boolean;
  autoEstimate: boolean;
  autoEstimateManualOff: boolean;
  remoteHost: string;
  dtype: 'q8' | 'fp16';
  preferWebGPU: boolean;
  depthShakeEnabled: boolean;
  shakeFocus: number; // 0..1 (0=whole subject layer, 1=localized elastic jiggle near hole)
  shakePulse: number; // 0..2 (radial pressure bulge)
  occlusionEnabled: boolean;
  depthOffset: number; // -0.25..+0.25 relative to hole depth
  occlusionSoftness: number; // 0.01..0.15
  volumetricStrength: number; // 0..1 (3D puff lighting)
  depthDrift: number; // 0..1 (Z-axis drift)
  depthSizeEnabled: boolean; // true = scale particles by 3D depth (near larger, far smaller)
  depthSizeStrength: number; // 0..2 perspective size intensity
  showHeatmap: boolean;
}

export function createDefaultDepthSettings(): DepthSettings {
  return {
    enabled: false,
    autoEstimate: false,
    autoEstimateManualOff: false,
    remoteHost: HF_HOST_MODELSCOPE,
    dtype: 'q8',
    preferWebGPU: true,
    depthShakeEnabled: true,
    shakeFocus: 0.68,
    shakePulse: 1.0,
    occlusionEnabled: true,
    depthOffset: -0.02,
    occlusionSoftness: 0.045,
    volumetricStrength: 0.55,
    depthDrift: 0.45,
    depthSizeEnabled: true,
    depthSizeStrength: 0.85,
    showHeatmap: false,
  };
}

export type SeSourceMode = 'synth' | 'files' | 'mixed';

export interface SynthAudioConfig {
  mode: SeSourceMode;
  followCategory: boolean;
  randomSeedEachTrigger: boolean;
  globalParams: SynthParams;
  categoryOverrides: Partial<Record<SoundCategoryKey, SynthParams>>;
}

export function createDefaultSynthConfig(): SynthAudioConfig {
  return {
    mode: 'synth',
    followCategory: true,
    randomSeedEachTrigger: true,
    globalParams: resolveSynthParams({ preset: 'normal', seed: randomSeed() }),
    categoryOverrides: {},
  };
}

export function getEffectiveCategoryRecipe(
  cfg: SynthAudioConfig,
  category: SoundCategoryKey,
): SynthParams {
  const override = cfg.categoryOverrides[category];
  if (override) return resolveSynthParams(override);
  const def = DEFAULT_CATEGORY_RECIPES[category] ?? DEFAULT_CATEGORY_RECIPES.medium;
  return resolveSynthParams({ ...def, seed: cfg.globalParams.seed });
}

export interface HoleColorOverride {
  c1: RGB;
  c2: RGB;
}

export interface Point2D {
  x: number;
  y: number;
  color?: HoleColorOverride;
}

export interface HoleRecord {
  x: number;
  y: number;
  color?: HoleColorOverride;
  depthOffset?: number;
  extras: Point2D[]; // up to GM.EXTRA_HIP_HOLE_MAX (9)
}

const LS_HOLES_KEY = 'fgen_web_holes_v1';
const LS_INI_KEY = 'fgen_web_ini_v1';
const LS_MODPAT_SND_KEY = 'fgen_web_modpat_sound_v1';
const LS_THEME_KEY = 'fgen_web_theme_v1';
const LS_SYNTH_CFG_KEY = 'fgen_web_synth_cfg_v1';
const LS_DEPTH_CFG_KEY = 'fgen_web_depth_cfg_v1';
const LS_SESSION_KEY = 'fgen_web_session_v1';
const LS_WELCOME_SEEN_KEY = 'fgen_web_welcome_seen_v1';

export function hasSeenWelcomeLocal(): boolean {
  try {
    return localStorage.getItem(LS_WELCOME_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomeSeenLocal(): void {
  try {
    localStorage.setItem(LS_WELCOME_SEEN_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export interface UserSessionState {
  currentMode: number;
  currentPattern: number;
  gasNumScale: number;
  gasSizeScale: number;
  gasSpeedScale: number;
  gasAmountScale: number;
  gasColor1: RGB;
  gasColor2: RGB;
  useCustomColor: boolean;
  shakable: 0 | 1 | 2 | 3 | 4;
  reverseShot: boolean;
  partBlend: boolean;
  volume: number;
  muted: boolean;
  currentVoice: number;
  playVoiceWithEffect: boolean;
  selectionRule: 'Random' | 'AllRandom' | 'Single';
  activeImageName: string;
  curBgIndex: number;
  victimStatus: number;
}

export function createDefaultSessionState(): UserSessionState {
  return {
    currentMode: 0,
    currentPattern: 1,
    gasNumScale: 2.0,
    gasSizeScale: 2.0,
    gasSpeedScale: 2.0,
    gasAmountScale: 1.0,
    gasColor1: [...DEFAULT_COLOR_1] as RGB,
    gasColor2: [...DEFAULT_COLOR_2] as RGB,
    useCustomColor: false,
    shakable: 0,
    reverseShot: false,
    partBlend: false,
    volume: 1.0,
    muted: false,
    currentVoice: 0,
    playVoiceWithEffect: false,
    selectionRule: 'Random',
    activeImageName: '',
    curBgIndex: 0,
    victimStatus: 0,
  };
}

export function saveSessionStateLocal(state: UserSessionState): void {
  try {
    localStorage.setItem(LS_SESSION_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function loadSessionStateLocal(): UserSessionState | null {
  const def = createDefaultSessionState();
  try {
    const raw = localStorage.getItem(LS_SESSION_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<UserSessionState>;
    const parseRgb = (v: unknown, fb: RGB): RGB =>
      Array.isArray(v) && v.length === 3
        ? [
            clamp(Math.round(Number(v[0]) || 0), 0, 255),
            clamp(Math.round(Number(v[1]) || 0), 0, 255),
            clamp(Math.round(Number(v[2]) || 0), 0, 255),
          ]
        : [...fb] as RGB;
    const sh = Number(p.shakable);
    const shakable = (sh >= 0 && sh <= 4 ? Math.round(sh) : def.shakable) as 0 | 1 | 2 | 3 | 4;
    const rule =
      p.selectionRule === 'AllRandom' || p.selectionRule === 'Single' || p.selectionRule === 'Random'
        ? p.selectionRule
        : def.selectionRule;
    const vs = Number(p.victimStatus);
    return {
      currentMode: clamp(Math.round(Number(p.currentMode ?? def.currentMode)), 0, GM.EMIT_MODE_MAX - 1),
      currentPattern: clamp(Math.round(Number(p.currentPattern ?? def.currentPattern)), 0, GM.GAS_PATTERN_MAX - 1),
      gasNumScale: clamp(Number(p.gasNumScale ?? def.gasNumScale), GM.GAS_NUM_SCALE_MIN, GM.GAS_NUM_SCALE_MAX),
      gasSizeScale: clamp(Number(p.gasSizeScale ?? def.gasSizeScale), GM.GAS_SIZE_SCALE_MIN, GM.GAS_SIZE_SCALE_MAX),
      gasSpeedScale: clamp(Number(p.gasSpeedScale ?? def.gasSpeedScale), GM.GAS_SPEED_SCALE_MIN, GM.GAS_SPEED_SCALE_MAX),
      gasAmountScale: clamp(Number(p.gasAmountScale ?? def.gasAmountScale), GM.GAS_AMOUNT_SCALE_MIN, GM.GAS_AMOUNT_SCALE_MAX),
      gasColor1: parseRgb(p.gasColor1, def.gasColor1),
      gasColor2: parseRgb(p.gasColor2, def.gasColor2),
      useCustomColor: Boolean(p.useCustomColor),
      shakable,
      reverseShot: Boolean(p.reverseShot),
      partBlend: Boolean(p.partBlend),
      volume: clamp(Number(p.volume ?? def.volume), 0, 1),
      muted: Boolean(p.muted),
      currentVoice: clamp(Math.round(Number(p.currentVoice ?? def.currentVoice)), 0, 255),
      playVoiceWithEffect: Boolean(p.playVoiceWithEffect),
      selectionRule: rule,
      activeImageName: typeof p.activeImageName === 'string' ? p.activeImageName : '',
      curBgIndex: Math.max(0, Math.round(Number(p.curBgIndex ?? 0))),
      victimStatus: Number.isFinite(vs) && vs >= -1 && vs <= 4 ? Math.round(vs) : 0,
    };
  } catch {
    return null;
  }
}

export function clearAllLocalSettings(): void {
  try {
    localStorage.removeItem(LS_HOLES_KEY);
    localStorage.removeItem(LS_INI_KEY);
    localStorage.removeItem(LS_MODPAT_SND_KEY);
    localStorage.removeItem(LS_SYNTH_CFG_KEY);
    localStorage.removeItem(LS_DEPTH_CFG_KEY);
    localStorage.removeItem(LS_SESSION_KEY);
  } catch {
    // ignore
  }
}

// ==================== IndexedDB User Asset Store (Images / Backgrounds / Mouse / Sounds) ====================
const USER_ASSETS_DB = 'fgen_web_user_assets_v1';
const USER_ASSETS_VERSION = 1;
const STORE_IMAGES = 'images';
const STORE_BACKGROUNDS = 'backgrounds';
const STORE_MOUSE = 'mouse';
const STORE_SOUNDS = 'sounds';

export interface StoredImageAsset {
  id: string;
  name: string;
  blob: Blob;
  createdAt: number;
}

export interface StoredMouseAsset {
  id: 'mouse_image';
  name: string;
  blob: Blob;
  updatedAt: number;
}

export interface StoredSoundAsset {
  id: string;
  kind: 'se' | 'voice';
  category?: SoundCategoryKey;
  slotIndex0?: number;
  name: string;
  buffer: ArrayBuffer;
  createdAt: number;
}

function openUserAssetsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(USER_ASSETS_DB, USER_ASSETS_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_IMAGES)) db.createObjectStore(STORE_IMAGES, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORE_BACKGROUNDS)) db.createObjectStore(STORE_BACKGROUNDS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORE_MOUSE)) db.createObjectStore(STORE_MOUSE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(STORE_SOUNDS)) db.createObjectStore(STORE_SOUNDS, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(storeName: string, value: unknown): Promise<void> {
  const db = await openUserAssetsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openUserAssetsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openUserAssetsDb();
  if (!db) return [];
  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveUserImageAsset(rec: StoredImageAsset): Promise<void> {
  await idbPut(STORE_IMAGES, rec);
}

export async function deleteUserImageAsset(id: string): Promise<void> {
  await idbDelete(STORE_IMAGES, id);
}

export async function loadAllUserImageAssets(): Promise<StoredImageAsset[]> {
  const list = await idbGetAll<StoredImageAsset>(STORE_IMAGES);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveUserBackgroundAsset(rec: StoredImageAsset): Promise<void> {
  await idbPut(STORE_BACKGROUNDS, rec);
}

export async function loadAllUserBackgroundAssets(): Promise<StoredImageAsset[]> {
  const list = await idbGetAll<StoredImageAsset>(STORE_BACKGROUNDS);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveUserMouseAsset(name: string, blob: Blob): Promise<void> {
  await idbPut(STORE_MOUSE, { id: 'mouse_image', name, blob, updatedAt: Date.now() } satisfies StoredMouseAsset);
}

export async function deleteUserMouseAsset(): Promise<void> {
  await idbDelete(STORE_MOUSE, 'mouse_image');
}

export async function loadUserMouseAsset(): Promise<StoredMouseAsset | null> {
  const list = await idbGetAll<StoredMouseAsset>(STORE_MOUSE);
  return list[0] ?? null;
}

export async function saveUserSoundAsset(rec: StoredSoundAsset): Promise<void> {
  await idbPut(STORE_SOUNDS, rec);
}

export async function loadAllUserSoundAssets(): Promise<StoredSoundAsset[]> {
  const list = await idbGetAll<StoredSoundAsset>(STORE_SOUNDS);
  return list.sort((a, b) => a.createdAt - b.createdAt);
}

export async function clearAllUserAssets(): Promise<void> {
  const db = await openUserAssetsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_IMAGES, STORE_BACKGROUNDS, STORE_MOUSE, STORE_SOUNDS], 'readwrite');
      tx.objectStore(STORE_IMAGES).clear();
      tx.objectStore(STORE_BACKGROUNDS).clear();
      tx.objectStore(STORE_MOUSE).clear();
      tx.objectStore(STORE_SOUNDS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function stripF8(filename: string): string {
  return filename.replace(/\[F8\]/g, '');
}

/**
 * Parser for legacy emitter coordinate (.sav) text files.
 */
export function parseSavText(text: string): Map<string, HoleRecord> {
  const map = new Map<string, HoleRecord>();
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let readFlag = 0;
  let currentName = '';
  let bufX = 0;

  for (const line of lines) {
    if (readFlag === 0) {
      if (line.includes('.')) {
        currentName = stripF8(line);
        map.set(currentName, { x: 0, y: 0, extras: [] });
        readFlag = 1;
      } else {
        bufX = Number(line) || 0;
        readFlag = 3;
      }
    } else if (readFlag === 1) {
      const rec = map.get(currentName);
      if (rec) rec.x = Number(line) || 0;
      readFlag = 2;
    } else if (readFlag === 2) {
      const rec = map.get(currentName);
      if (rec) rec.y = Number(line) || 0;
      readFlag = 0;
    } else if (readFlag === 3) {
      const rec = map.get(currentName);
      const ey = Number(line) || 0;
      if (rec && rec.extras.length < GM.EXTRA_HIP_HOLE_MAX && (bufX !== 0 || ey !== 0)) {
        rec.extras.push({ x: bufX, y: ey });
      }
      readFlag = 0;
    }
  }
  return map;
}

/**
 * Serializer for legacy emitter coordinate (.sav) text files.
 */
export function serializeSavText(holes: Map<string, HoleRecord>): string {
  const out: string[] = [];
  for (const [name, rec] of holes.entries()) {
    out.push(stripF8(name));
    out.push(String(Math.round(rec.x)));
    out.push(String(Math.round(rec.y)));
    for (let i = 0; i < Math.min(rec.extras.length, GM.EXTRA_HIP_HOLE_MAX); i++) {
      const ex = rec.extras[i];
      if (ex.x === 0 && ex.y === 0) break;
      out.push(String(Math.round(ex.x)));
      out.push(String(Math.round(ex.y)));
    }
  }
  return out.join('\r\n');
}

/**
 * Parser for INI configuration text files.
 */
export function parseIniText(text: string, base: IniConfig = DEFAULT_INI): IniConfig {
  const cfg: IniConfig = { ...base };
  let section = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim();
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    const num = Number(val);
    const bool = num !== 0 && val.toLowerCase() !== 'false';

    if (section === 'Form') {
      if (key === 'Width' && !Number.isNaN(num)) cfg.formWidth = num;
      if (key === 'Height' && !Number.isNaN(num)) cfg.formHeight = num;
    } else if (section === 'Effect') {
      if (key === 'Fps' && !Number.isNaN(num)) cfg.fps = clamp(num, 10, 120);
      if (key === 'Shake' && !Number.isNaN(num)) cfg.shake = clamp(num, 0, 50);
      if (key === 'ShakeSpeed' && !Number.isNaN(num)) cfg.shakeSpeed = clamp(num, 0, 1.99);
      if (key === 'ShakeSynchro') cfg.shakeSynchro = bool;
      if (key === 'MaxParticles' && !Number.isNaN(num)) cfg.maxParticles = clamp(Math.round(num), 500, 30000);
      if (key === 'MinBurstParticles' && !Number.isNaN(num)) cfg.minBurstParticles = clamp(Math.round(num), 0, 30);
      if (key === 'GlobalParticleScale' && !Number.isNaN(num)) cfg.globalParticleScale = clamp(num, 0.15, 3.0);
      if (key === 'ScaleByResolution') cfg.scaleByResolution = bool;
      if (key === 'GlobalParticleAlpha' && !Number.isNaN(num)) cfg.globalParticleAlpha = clamp(num, 0.2, 1.0);
      if (key === 'ClipParticlesToImage') cfg.clipParticlesToImage = bool;
      if (key === 'GpuPreference' && (val === 'default' || val === 'high-performance' || val === 'low-power')) {
        cfg.gpuPreference = val;
      }
    } else if (section === 'Directory') {
      if (key === 'ReadRecursive') cfg.readRecursive = bool;
    } else if (section === 'Parameter') {
      if (key === 'Voice' && !Number.isNaN(num)) cfg.voiceCount = clamp(Math.floor(num), 0, 255);
      if (key === 'MemoryTime' && !Number.isNaN(num)) cfg.memoryTime = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'ShowOSD') cfg.showOsd = bool;
      if (key === 'SlideshowInterval' && !Number.isNaN(num)) cfg.slideshowInterval = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'SynchroMode') cfg.synchroMode = bool;
      if (key === 'FartPitchRandom') cfg.fartPitchRandom = bool;
      if (key === 'VoicePitchRandom') cfg.voicePitchRandom = bool;
      if (key === 'Debug' && !Number.isNaN(num)) cfg.debug = Math.floor(num);
    } else if (section === 'AutoFire') {
      if (key === 'IntervalMin' && !Number.isNaN(num)) cfg.intervalMin = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'IntervalMax' && !Number.isNaN(num)) cfg.intervalMax = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'EmitTimeMin' && !Number.isNaN(num)) cfg.emitTimeMin = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'EmitTimeMax' && !Number.isNaN(num)) cfg.emitTimeMax = clamp(num, GM.TIME_MIN, GM.TIME_MAX);
      if (key === 'CountToChangeImage' && !Number.isNaN(num)) cfg.countToChangeImage = clamp(Math.floor(num), 1, 100);
    }
  }
  return cfg;
}

export function serializeIniText(cfg: IniConfig): string {
  return [
    '[Form]',
    `Width=${cfg.formWidth}`,
    `Height=${cfg.formHeight}`,
    '',
    '[Effect]',
    `Fps=${cfg.fps}`,
    `Shake=${cfg.shake}`,
    `ShakeSpeed=${cfg.shakeSpeed}`,
    `ShakeSynchro=${cfg.shakeSynchro ? 1 : 0}`,
    `MaxParticles=${cfg.maxParticles}`,
    `MinBurstParticles=${cfg.minBurstParticles}`,
    `GlobalParticleScale=${cfg.globalParticleScale}`,
    `ScaleByResolution=${cfg.scaleByResolution ? 1 : 0}`,
    `GlobalParticleAlpha=${cfg.globalParticleAlpha}`,
    `ClipParticlesToImage=${cfg.clipParticlesToImage ? 1 : 0}`,
    `GpuPreference=${cfg.gpuPreference}`,
    '',
    '[Directory]',
    'ImageDir=.\\img',
    'ImageDirRoot=',
    `ReadRecursive=${cfg.readRecursive ? 1 : 0}`,
    '',
    '[Parameter]',
    `Voice=${cfg.voiceCount}`,
    `MemoryTime=${cfg.memoryTime}`,
    `ShowOSD=${cfg.showOsd ? 1 : 0}`,
    `SlideshowInterval=${cfg.slideshowInterval}`,
    'UseExtraSoundSystem=2',
    `SynchroMode=${cfg.synchroMode ? 1 : 0}`,
    `FartPitchRandom=${cfg.fartPitchRandom ? 1 : 0}`,
    `VoicePitchRandom=${cfg.voicePitchRandom ? 1 : 0}`,
    `Debug=${cfg.debug}`,
    '',
    '[AutoFire]',
    `IntervalMin=${cfg.intervalMin}`,
    `IntervalMax=${cfg.intervalMax}`,
    `EmitTimeMin=${cfg.emitTimeMin}`,
    `EmitTimeMax=${cfg.emitTimeMax}`,
    `CountToChangeImage=${cfg.countToChangeImage}`,
    '',
  ].join('\r\n');
}

export function saveHolesLocal(holes: Map<string, HoleRecord>): void {
  try {
    const obj: Record<string, HoleRecord> = {};
    for (const [k, v] of holes.entries()) obj[k] = v;
    localStorage.setItem(LS_HOLES_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota errors
  }
}

export function loadHolesLocal(): Map<string, HoleRecord> | null {
  try {
    const raw = localStorage.getItem(LS_HOLES_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw) as Record<string, HoleRecord>;
    const m = new Map<string, HoleRecord>();
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v.depthOffset === 'number' && Number.isFinite(v.depthOffset)) {
        v.depthOffset = clamp(Math.round(v.depthOffset * 100) / 100, -0.25, 0.25);
      } else {
        delete v.depthOffset;
      }
      m.set(k, v);
    }
    return m;
  } catch {
    return null;
  }
}

export function saveIniLocal(cfg: IniConfig): void {
  try {
    localStorage.setItem(LS_INI_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadIniLocal(): Partial<IniConfig> | null {
  try {
    const raw = localStorage.getItem(LS_INI_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<IniConfig>;
  } catch {
    return null;
  }
}

export function saveModPatSoundLocal(arr: string[]): void {
  try {
    localStorage.setItem(LS_MODPAT_SND_KEY, JSON.stringify(arr));
  } catch {
    // ignore
  }
}

export function loadModPatSoundLocal(): string[] | null {
  try {
    const raw = localStorage.getItem(LS_MODPAT_SND_KEY);
    if (!raw) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.length === 50 ? (arr as string[]) : null;
  } catch {
    return null;
  }
}

export function saveThemeLocal(theme: 'modern' | 'classic'): void {
  try {
    localStorage.setItem(LS_THEME_KEY, theme);
  } catch {
    // ignore
  }
}

export function loadThemeLocal(): 'modern' | 'classic' {
  try {
    const v = localStorage.getItem(LS_THEME_KEY);
    return v === 'classic' ? 'classic' : 'modern';
  } catch {
    return 'modern';
  }
}

export function saveSynthConfigLocal(cfg: SynthAudioConfig): void {
  try {
    localStorage.setItem(LS_SYNTH_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadSynthConfigLocal(): SynthAudioConfig {
  const fallback = createDefaultSynthConfig();
  try {
    const raw = localStorage.getItem(LS_SYNTH_CFG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SynthAudioConfig>;
    const mode: SeSourceMode =
      parsed.mode === 'files' || parsed.mode === 'mixed' || parsed.mode === 'synth'
        ? parsed.mode
        : fallback.mode;
    const categoryOverrides: Partial<Record<SoundCategoryKey, SynthParams>> = {};
    if (parsed.categoryOverrides && typeof parsed.categoryOverrides === 'object') {
      for (const [k, v] of Object.entries(parsed.categoryOverrides)) {
        if (v && typeof v === 'object') {
          categoryOverrides[k as SoundCategoryKey] = resolveSynthParams(v as Partial<SynthParams>);
        }
      }
    }
    return {
      mode,
      followCategory: parsed.followCategory !== false,
      randomSeedEachTrigger: parsed.randomSeedEachTrigger !== false,
      globalParams: resolveSynthParams(parsed.globalParams),
      categoryOverrides,
    };
  } catch {
    return fallback;
  }
}

export function saveDepthSettingsLocal(cfg: DepthSettings): void {
  try {
    localStorage.setItem(LS_DEPTH_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function loadDepthSettingsLocal(): DepthSettings {
  const def = createDefaultDepthSettings();
  try {
    const raw = localStorage.getItem(LS_DEPTH_CFG_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<DepthSettings>;
    const rawHost =
      typeof p.remoteHost === 'string' && p.remoteHost.startsWith('http')
        ? p.remoteHost
        : def.remoteHost;
    // Migrate broken hf-mirror.com (which 302-redirects ONNX LFS to blocked xethub.hf.co) to ModelScope CN CDN
    const remoteHost = rawHost.includes('hf-mirror.com') ? HF_HOST_MODELSCOPE : rawHost;
    return {
      enabled: Boolean(p.enabled),
      autoEstimate: Boolean(p.autoEstimate),
      autoEstimateManualOff: Boolean(p.autoEstimateManualOff),
      remoteHost,
      dtype: p.dtype === 'fp16' ? 'fp16' : 'q8',
      preferWebGPU: p.preferWebGPU !== false,
      depthShakeEnabled: p.depthShakeEnabled !== false,
      shakeFocus: clamp(Number(p.shakeFocus ?? def.shakeFocus), 0, 1),
      shakePulse: clamp(Number(p.shakePulse ?? def.shakePulse), 0, 2),
      occlusionEnabled: p.occlusionEnabled !== false,
      depthOffset: clamp(Number(p.depthOffset ?? def.depthOffset), -0.25, 0.25),
      occlusionSoftness: clamp(Number(p.occlusionSoftness ?? def.occlusionSoftness), 0.01, 0.15),
      volumetricStrength: clamp(Number(p.volumetricStrength ?? def.volumetricStrength), 0, 1),
      depthDrift: clamp(Number(p.depthDrift ?? def.depthDrift), 0, 1),
      depthSizeEnabled: p.depthSizeEnabled !== false,
      depthSizeStrength: clamp(Number(p.depthSizeStrength ?? def.depthSizeStrength), 0, 2),
      showHeatmap: Boolean(p.showHeatmap),
    };
  } catch {
    return def;
  }
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
