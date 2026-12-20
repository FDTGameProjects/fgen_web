import type { SoundCategoryKey } from './constants';

/**
 * TypeScript port of the PFFT! physical-modeling fart synthesizer (fart_gen/engine.js).
 * All audio is synthesized in memory at 48 kHz mono Float32Array with zero external assets.
 */

export const SYNTH_SAMPLE_RATE = 48000;
const TAU = 2 * Math.PI;

export type SynthPresetKey = 'normal' | 'bass' | 'burst' | 'air' | 'wet' | 'bubble';

export type SynthNumericParamKey =
  | 'force'
  | 'volume'
  | 'duration'
  | 'pitch'
  | 'air'
  | 'wet'
  | 'flutter'
  | 'reverb'
  | 'room'
  | 'damp';

export interface SynthPresetDef {
  readonly name: string;
  readonly force: number;
  readonly volume: number;
  readonly duration: number;
  readonly pitch: number;
  readonly air: number;
  readonly wet: number;
  readonly flutter: number;
  readonly reverb: number;
  readonly room: number;
  readonly damp: number;
}

export interface SynthParams {
  preset: SynthPresetKey;
  seed: number;
  force: number;
  volume: number;
  duration: number;
  pitch: number;
  air: number;
  wet: number;
  flutter: number;
  reverb: number;
  room: number;
  damp: number;
}

export type SynthOptions = Partial<SynthParams>;

export interface SynthRenderResult {
  samples: Float32Array;
  sampleRate: number;
  seed: number;
  params: SynthParams;
}

export const SYNTH_RANGES: Readonly<Record<SynthNumericParamKey, readonly [number, number]>> = {
  force: [0, 100],
  volume: [0, 100],
  duration: [0.15, 6],
  pitch: [-7, 7],
  air: [0, 100],
  wet: [0, 100],
  flutter: [0, 100],
  reverb: [0, 100],
  room: [0, 100],
  damp: [0, 100],
};

export const SYNTH_PRESETS: Readonly<Record<SynthPresetKey, SynthPresetDef>> = {
  normal: { name: '经典屁', force: 62, volume: 80, duration: 1.2, pitch: 0, air: 12, wet: 6, flutter: 36, reverb: 35, room: 45, damp: 45 },
  bass:   { name: '低沉屁', force: 58, volume: 84, duration: 1.65, pitch: -6, air: 3, wet: 0, flutter: 24, reverb: 38, room: 50, damp: 55 },
  burst:  { name: '爆发屁', force: 98, volume: 92, duration: 0.55, pitch: -2, air: 9, wet: 5, flutter: 51, reverb: 34, room: 48, damp: 42 },
  air:    { name: '气流屁', force: 43, volume: 57, duration: 1.15, pitch: 0, air: 88, wet: 0, flutter: 12, reverb: 24, room: 40, damp: 55 },
  wet:    { name: '湿屁', force: 55, volume: 78, duration: 1.35, pitch: 1, air: 19, wet: 94, flutter: 53, reverb: 38, room: 52, damp: 38 },
  bubble: { name: '连环屁', force: 68, volume: 80, duration: 2.4, pitch: -1, air: 10, wet: 24, flutter: 95, reverb: 35, room: 45, damp: 45 },
};

export const SYNTH_PRESET_KEYS: readonly SynthPresetKey[] = [
  'normal',
  'bass',
  'burst',
  'air',
  'wet',
  'bubble',
];

export const SYNTH_FIELD_META: Readonly<
  Record<SynthNumericParamKey, { label: string; unit: string; step: number }>
> = {
  force:    { label: '力度', unit: '%', step: 1 },
  volume:   { label: '响度', unit: '%', step: 1 },
  duration: { label: '时长', unit: '秒', step: 0.05 },
  pitch:    { label: '音高', unit: '半音', step: 1 },
  air:      { label: '气流', unit: '%', step: 1 },
  wet:      { label: '湿度', unit: '%', step: 1 },
  flutter:  { label: '颤动', unit: '%', step: 1 },
  reverb:   { label: '混响', unit: '%', step: 1 },
  room:     { label: '空间', unit: '%', step: 1 },
  damp:     { label: '阻尼', unit: '%', step: 1 },
};

/**
 * Default PFFT! synth recipes mapped to each SE category.
 */
export const DEFAULT_CATEGORY_RECIPES: Readonly<Record<SoundCategoryKey, Omit<SynthParams, 'seed'>>> = {
  small:     { preset: 'normal', force: 52, volume: 78, duration: 0.45, pitch: 2,  air: 10, wet: 4,  flutter: 26, reverb: 30, room: 40, damp: 48 },
  medium:    { preset: 'normal', force: 62, volume: 82, duration: 1.05, pitch: 0,  air: 12, wet: 8,  flutter: 36, reverb: 35, room: 45, damp: 45 },
  big:       { preset: 'bass',   force: 72, volume: 86, duration: 1.55, pitch: -4, air: 5,  wet: 6,  flutter: 30, reverb: 38, room: 50, damp: 55 },
  huge:      { preset: 'burst',  force: 96, volume: 92, duration: 1.25, pitch: -3, air: 10, wet: 14, flutter: 55, reverb: 40, room: 55, damp: 42 },
  sneaky:    { preset: 'air',    force: 43, volume: 64, duration: 1.15, pitch: 0,  air: 88, wet: 0,  flutter: 12, reverb: 24, room: 40, damp: 55 },
  special:   { preset: 'bubble', force: 68, volume: 82, duration: 2.0,  pitch: -1, air: 12, wet: 52, flutter: 92, reverb: 36, room: 48, damp: 42 },
  original1: { preset: 'wet',    force: 55, volume: 80, duration: 1.35, pitch: 1,  air: 19, wet: 94, flutter: 53, reverb: 38, room: 52, damp: 38 },
  original2: { preset: 'bubble', force: 68, volume: 80, duration: 2.4,  pitch: -1, air: 10, wet: 24, flutter: 95, reverb: 35, room: 45, damp: 45 },
  original3: { preset: 'bass',   force: 58, volume: 84, duration: 1.65, pitch: -6, air: 3,  wet: 0,  flutter: 24, reverb: 38, room: 50, damp: 55 },
  original4: { preset: 'burst',  force: 98, volume: 92, duration: 0.55, pitch: -2, air: 9,  wet: 5,  flutter: 51, reverb: 34, room: 48, damp: 42 },
  original5: { preset: 'air',    force: 55, volume: 70, duration: 1.4,  pitch: 2,  air: 96, wet: 0,  flutter: 15, reverb: 24, room: 40, damp: 55 },
};

export function randomSeed(): number {
  if (globalThis.crypto?.getRandomValues) {
    return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return Math.floor(Math.random() * 4294967296);
}

// Independent streams keep e.g. wetness edits from redrawing the pressure gesture.
function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), s | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolveSynthParams(options: SynthOptions = {}): SynthParams {
  const preset: SynthPresetKey =
    options.preset && Object.prototype.hasOwnProperty.call(SYNTH_PRESETS, options.preset)
      ? options.preset
      : 'normal';
  const rawSeed = options.seed;
  const seed =
    typeof rawSeed === 'number' && Number.isFinite(rawSeed)
      ? Math.max(0, Math.min(0xffffffff, Math.floor(rawSeed))) >>> 0
      : randomSeed();

  const base = SYNTH_PRESETS[preset];
  const clampRange = (key: SynthNumericParamKey): number => {
    const [min, max] = SYNTH_RANGES[key];
    const v = options[key];
    const chosen = typeof v === 'number' && Number.isFinite(v) ? v : base[key];
    return Math.max(min, Math.min(max, chosen));
  };

  return {
    preset,
    seed,
    force: clampRange('force'),
    volume: clampRange('volume'),
    duration: clampRange('duration'),
    pitch: clampRange('pitch'),
    air: clampRange('air'),
    wet: clampRange('wet'),
    flutter: clampRange('flutter'),
    reverb: clampRange('reverb'),
    room: clampRange('room'),
    damp: clampRange('damp'),
  };
}

export function randomizeSynthParams(prevSeed?: number): SynthParams {
  const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));
  const preset = SYNTH_PRESET_KEYS[randInt(0, SYNTH_PRESET_KEYS.length - 1)];
  let seed = randomSeed();
  if (prevSeed !== undefined && seed === prevSeed) seed = (seed + 1) >>> 0;
  const duration = Number((0.25 + Math.round(Math.random() ** 1.45 * 51) * 0.05).toFixed(2));
  const isAir = preset === 'air';
  return resolveSynthParams({
    preset,
    seed,
    force: randInt(25, 100),
    volume: randInt(60, 95),
    duration,
    pitch: randInt(-7, 7),
    air: isAir ? randInt(60, 100) : randInt(0, 75),
    wet: isAir ? randInt(0, 30) : randInt(0, 100),
    flutter: randInt(0, 100),
    reverb: randInt(12, 62),
    room: randInt(15, 78),
    damp: randInt(22, 82),
  });
}

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const smooth = (x: number): number => {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

// Aperiodic smooth curves in seconds, independent of audio rate.
function wander(rand: () => number, scale: number): (t: number) => number {
  let last = rand();
  let next = rand();
  let start = 0;
  let end = scale * (0.3 + rand());
  return (t: number) => {
    while (t >= end) {
      start = end;
      end += scale * (0.55 + rand());
      last = next;
      next = rand();
    }
    return mix(last, next, smooth((t - start) / (end - start))) * 2 - 1;
  };
}

interface SequenceEvent {
  offset: number;
  size: number;
  level: number;
  tuning: number;
}

// Plan separate releases. Use the same body for an entire sequence and
// restart the pressure and the pulse clock from rest for each event.
function sequence(p: SynthParams): SequenceEvent[] {
  const rng = stream(p.seed ^ 0x32dc018f);
  const total = Math.round(p.duration * SYNTH_SAMPLE_RATE);
  const series = smooth((p.flutter - 69) / 25);
  const step = mix(1.35, 0.91, series) * (0.91 + rng() * 0.18);
  const n = series && p.duration >= 0.55 ? Math.max(2, Math.round(p.duration / step + 0.35)) : 1;
  if (n === 1) return [{ offset: 0, size: total, level: 1, tuning: 1 }];
  const lengths: number[] = [];
  const gaps: number[] = [];
  const accel = rng() * 0.54 - 0.36;
  const drift = rng() * 0.24 - 0.13;
  for (let j = 0; j < n; j++) {
    const u = j / (n - 1);
    lengths.push((0.77 + rng() * 0.48) * (1 - 0.18 * u));
    if (j < n - 1) gaps.push((0.78 + 0.44 * rng()) * (1 + accel * u));
  }
  const quiet = total * mix(0.22, 0.37 + 0.08 * rng(), series);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const soundingUnit = (total - quiet) / sum(lengths);
  const gapUnit = quiet / sum(gaps);
  let offset = 0;
  return lengths.map((len, j) => {
    const rawSize = j === n - 1 ? total - offset : Math.round(len * soundingUnit);
    const size = Math.max(1, Math.min(total - Math.min(offset, total - 1), rawSize));
    const safeOffset = Math.max(0, Math.min(total - size, offset));
    const level = j ? (0.83 + 0.17 * rng()) * (1 - (0.09 * j) / (n - 1)) : 1;
    const tuning = 1 + (drift * j) / (n - 1) + (rng() - 0.5) * 0.17;
    const entry = { offset: safeOffset, size, level, tuning };
    offset = safeOffset + size + Math.round((gaps[j] || 0) * gapUnit);
    return entry;
  });
}

interface GestureControl {
  pressure: Float32Array;
  tension: Float32Array;
  closing: Float32Array;
  coating: Float32Array;
  burst: number;
  jet: number;
}

function gesture(p: SynthParams, seed: number, rawDuration: number): GestureControl {
  const duration = Math.max(0.01, rawDuration);
  const rand = stream(seed);
  const force = p.force / 100;
  const flutter = p.flutter / 100;
  const air = p.air / 100;
  const jet = smooth((air - 0.48) / 0.41);
  const burst = p.preset === 'burst' ? 0.35 + 0.65 * force : force ** 8 * 0.72;
  const breath = wander(rand, 0.15 + rand() * 0.18);
  const pinch = wander(rand, 0.05 + rand() * 0.08);
  const tissue = wander(rand, 0.023);
  const film = wander(stream(seed ^ 0xdf4297de), 0.062);
  const attack = Math.max(
    0.001,
    Math.min(
      duration * 0.15,
      mix((0.008 + (1 - force) ** 1.5 * 0.13) * (0.45 + rand()) * (1 - 0.48 * jet), 0.002, burst),
    ),
  );
  const release = Math.max(0.001, Math.min(duration * 0.36, (0.075 + rand() * 0.16) * (1 + air * 0.65)));
  const decay = 0.08 + rand() * 0.34 + jet * 0.29;
  const bend = mix(rand() * 0.48 - 0.39, -0.19, jet);
  const arc = rand() * 0.29 - 0.14;
  const ventLen = Math.min(duration * 0.6, 0.085 + 0.37 * rand() ** 1.5);
  const hold = 0.05 + 0.21 * rand();
  const pressureDrop = 0.24 + 0.48 * rand();
  const choke = 0.36 + 0.52 * rand();
  const bite = 0.46 * rand() ** 2;
  const tail = rand() * Math.min(0.15, duration * 0.21);
  const count = Math.ceil(duration * 1000) + 2;
  const pressure = new Float32Array(count);
  const tension = new Float32Array(count);
  const closing = new Float32Array(count);
  const coating = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / 1000;
    const u = t / duration;
    const slow = breath(t);
    const rapid = pinch(t);
    const fine = tissue(t);
    closing[i] =
      smooth((duration - t) / (tail * 1.9 + 0.006)) *
      (1 - jet * (0.84 + 0.16 * air) * smooth((t - 0.017) / ventLen));
    coating[i] = clamp01(0.57 + 0.71 * film(t));
    const bleed = 1 - pressureDrop * smooth((u - hold) / (1 - hold));
    const chokeWidth = Math.min(0.17, 0.063 / duration);
    const squeeze = Math.exp(-(((u - choke) / chokeWidth) ** 2));
    const contour =
      smooth(t / attack) *
      smooth((duration - t) / release) *
      mix((1 - decay * u) * (1 - bite * squeeze), bleed, jet);
    const impact = burst * Math.exp(-Math.max(0, t - 0.046) / Math.min(0.096, duration * 0.24));
    const push = 0.92 + (0.23 * slow + (0.08 + flutter * 0.1) * rapid + 0.052 * fine) * (1 - 0.65 * jet);
    pressure[i] = contour * (push * (1 - 0.51 * burst) + impact * 1.45);
    tension[i] = Math.max(
      0.48,
      1 +
        bend * u +
        arc * Math.sin(Math.PI * u) +
        (0.105 * slow + 0.065 * rapid + 0.028 * fine - 0.41 * bite * squeeze) * (1 - 0.72 * jet) +
        0.26 * impact -
        0.075 * (1 - closing[i]),
    );
  }
  return { pressure, tension, closing, coating, burst, jet };
}

function mode(out: Float32Array, index: number, hz: number, seconds: number, gain: number, phase: number): void {
  if (seconds <= 0 || hz <= 0 || !Number.isFinite(gain) || gain === 0) return;
  const safeHz = Math.min(SYNTH_SAMPLE_RATE * 0.45, Math.max(20, hz));
  const omega = (TAU * safeHz) / SYNTH_SAMPLE_RATE;
  const r = Math.max(0.001, Math.exp(-1 / (seconds * SYNTH_SAMPLE_RATE)));
  const a = 2 * r * Math.cos(omega);
  const b = -r * r;
  let x = gain * Math.cos(phase);
  let y = (gain * Math.cos(phase - omega)) / r;
  const end = Math.min(out.length, index + Math.ceil(6 * seconds * SYNTH_SAMPLE_RATE));
  const rise = Math.max(3, Math.min(18, (0.11 * SYNTH_SAMPLE_RATE) / safeHz));
  for (let i = index; i < end; i++) {
    out[i] += x * Math.min(1, (i - index) / rise);
    const next = a * x + b * y;
    y = x;
    x = next;
  }
}

function seal(out: Float32Array, index: number, width: number, gain: number): void {
  const n = Math.round(width * SYNTH_SAMPLE_RATE);
  if (n <= 0 || !Number.isFinite(gain) || gain === 0) return;
  for (let j = -2 * n; j < n; j++) {
    const k = index + j;
    if (k < 0 || k >= out.length) continue;
    const u = j / n;
    out[k] += gain * (u < 0 ? 0.5 * Math.sin((-Math.PI * u) / 2) : -Math.sin(Math.PI * u));
  }
}

function bubble(out: Float32Array, j: number, freq: number, gain: number): void {
  if (freq <= 0 || !Number.isFinite(gain) || gain === 0) return;
  const safeFreq = Math.min(SYNTH_SAMPLE_RATE * 0.45, Math.max(40, freq));
  const turns = 1.75;
  const dt = safeFreq / SYNTH_SAMPLE_RATE;
  const end = Math.min(out.length, j + Math.ceil((6 * turns) / dt));
  const decay = Math.exp(-dt / turns);
  let amp = gain;
  for (let i = j; i < end; i++) {
    const t = (i - j) * dt;
    out[i] += amp * Math.sin(TAU * t * (1 + 0.027 * t));
    amp *= decay;
  }
}

function vibrate(
  out: Float32Array,
  p: SynthParams,
  control: GestureControl,
  seed: number,
  tuning: number,
  voiced: number,
): Float32Array {
  const anatomy = stream(p.seed ^ 0x9d42f7a5);
  const rand = stream(seed ^ 0xe441d32b);
  const spray = stream(seed ^ 0xc2b2ae35);
  const force = p.force / 100;
  const wet = p.wet / 100;
  const flutter = p.flutter / 100;
  const pitch = 2 ** (p.pitch / 12);
  const low = smooth(-p.pitch / 6);
  const air = p.air / 100;
  const { jet, burst } = control;
  const voice = (1 - smooth((air - 0.4) / 0.6)) * voiced;
  const width = (0.8 + 0.39 * anatomy()) / (pitch ** 0.54 * (1 - 0.16 * low));
  const body = (159 + 72 * anatomy()) / width;
  const ordinary = (37 + 45 * anatomy() + 10 * force) * pitch;
  const base = mix(ordinary, (114 + 38 * anatomy()) * pitch ** 0.7, jet) * tuning;
  const jitter = mix(0.026 + anatomy() * 0.07 + 0.11 * flutter + 0.09 * wet + 0.11 * burst, 0.085, jet);
  const flip = anatomy() < 0.5 ? -1 : 1;
  const asymmetry = (0.025 + anatomy() * 0.12) * (0.65 + flutter) * (1 - jet);
  const duration = out.length / SYNTH_SAMPLE_RATE;
  const pulse = new Float32Array(out.length);
  const slack = wander(rand, 0.043 + rand() * 0.041);
  const snapWidth = 0.73 + 0.47 * anatomy();
  const roughness = 0.14 + 0.29 * anatomy() + burst * 0.2;
  const seam = 0.77 + 0.56 * anatomy();
  const rattle = wander(stream(seed ^ 0xbb3dea12), 0.055);
  const laxity = 0.04 + 0.34 * anatomy();

  if (burst > 0) {
    const j = Math.round(SYNTH_SAMPLE_RATE * 0.009);
    const g = flip * burst * (1 - air) * 2.15 * voiced;
    seal(out, j, 0.00285 * width, g);
    mode(out, j, (89 + 32 * rand()) / width, 0.013, g * 0.72, 1.45);
    seal(out, j + 162, 0.0013 * width, g * 0.75);
    mode(out, j + 155, body * 1.17, 0.0053, g * 0.55, 0.96);
    const shock = stream(seed ^ 0x2e8295bc);
    for (let tap = 0; tap < 17; tap++) {
      const t = shock() ** 1.5;
      const at = j + Math.floor(SYNTH_SAMPLE_RATE * t * 0.076);
      const gain = (shock() > 0.5 ? 1 : -1) * (0.3 + 0.42 * shock()) * (1 - 0.61 * t);
      seal(out, at, (0.00039 + 0.00059 * shock()) * width, g * gain);
    }
  }

  if (jet > 0 && voice > 0) {
    const j = Math.round(SYNTH_SAMPLE_RATE * Math.min(duration * 0.18, 0.024));
    const g = flip * voice * jet * (0.96 + 0.72 * force);
    seal(out, j, 0.0018 * width, g);
    mode(out, j, body, 0.007, g * 0.51, 0.86);
  }

  let lag = 0;
  let odd = 1;
  let elapsed = mix(0.005, 0.011, burst);
  while (elapsed < duration) {
    const i = Math.round(elapsed * SYNTH_SAMPLE_RATE);
    const k = Math.floor(elapsed * 1000);
    const h = control.pressure[k];
    lag = 0.63 * lag + 0.37 * (2 * rand() - 1);
    const hz = base * control.tension[k] * (1 + lag * (0.105 - jet * 0.075));
    const interval = Math.max(0.0034, (1 + jitter * (rand() + rand() - 1) + odd * asymmetry * 0.19) / hz);
    const rocking = rattle(elapsed) * laxity;
    const strength = 1 + (rand() - 0.5) * (0.52 - 0.23 * jet) + odd * (asymmetry + rocking) + 0.27 * lag;
    const coating = control.coating[k];
    const amp = flip * strength * h * voice * control.closing[k] * (1 - wet * coating * 0.41);
    const flex = slack(elapsed);
    const w = width * (1 + 0.14 * flex + 0.13 * (rand() - 0.5));
    const snap = mix((0.00048 + 0.00049 * (1 - force)) * snapWidth, 0.00036, jet);
    const press = amp * (1 - 0.78 * jet);
    const edge = amp * (0.84 + 0.62 * force + 0.16 * jet) * (1 - low * 0.27) * seam;
    seal(out, i, 0.00215 * w, press * (0.48 + 0.15 * low));
    seal(out, i + 15, snap * w, edge);
    mode(out, i, body * (0.93 + 0.14 * rand()), 0.0045 * width, press * (0.31 + 0.23 * low), 1.34);
    const delay = Math.round((0.00145 + 0.0019 * rand()) * SYNTH_SAMPLE_RATE * w);
    seal(out, i + delay, snap * w * 1.44, -edge * (0.21 + 0.23 * rand()));
    if (rand() < roughness + 0.26 * flutter + 0.34 * flex) {
      const j = i + Math.round(SYNTH_SAMPLE_RATE * interval * (0.28 + 0.35 * rand()));
      seal(out, j, snap * w, edge * (0.16 + 0.45 * rand()));
    }
    if (i < out.length) pulse[i] = strength;

    if (spray() < 0.06 + wet * (0.34 + 0.63 * coating)) {
      const drops = 1 + Math.floor(spray() * (1 + 4 * wet));
      for (let m = 0; m < drops; m++) {
        const j = i + Math.floor(SYNTH_SAMPLE_RATE * interval * spray() ** 2 * 1.4);
        const freq = (360 + 2450 * spray() ** 2) / width;
        const g = (spray() < 0.5 ? -1 : 1) * wet * h * (0.44 + coating * 0.56) * (0.26 + 1.32 * spray() ** 2);
        bubble(out, j, freq, g);
        seal(out, j, 0.32 / freq, -g * 0.62);
      }
    }
    odd = -odd;
    elapsed += interval;
  }
  return pulse;
}

function band(q: number) {
  let a = 0;
  let b = 0;
  let c = 0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return {
    tune(hz: number) {
      const safeHz = Math.min(SYNTH_SAMPLE_RATE * 0.45, Math.max(20, hz));
      const w = (TAU * safeHz) / SYNTH_SAMPLE_RATE;
      const alpha = Math.sin(w) / (2 * q);
      a = alpha / (1 + alpha);
      b = (2 * Math.cos(w)) / (1 + alpha);
      c = (alpha - 1) / (1 + alpha);
    },
    tick(x: number) {
      const y = a * (x - x2) + b * y1 + c * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    },
  };
}

function airflow(
  out: Float32Array,
  p: SynthParams,
  control: GestureControl,
  pulse: Float32Array,
  seed: number,
  voiced: number,
): void {
  const rand = stream(seed ^ 0xae184341);
  const air = p.air / 100;
  const { jet } = control;
  const low = smooth(-p.pitch / 6);
  const narrow = band(1.13);
  const wide = band(0.86);
  const size = (0.85 + 0.29 * rand()) * 2 ** (p.pitch / 25);
  narrow.tune((1460 + 630 * jet) * size);
  wide.tune((530 + 490 * jet) * size);
  const amount = (1 - low * 0.8) * air * (0.21 + 0.17 * jet) * voiced;
  const jetRise = 0.014 + 0.078 * rand();
  const jetRelease = 0.12 + 0.49 * rand();
  let moving = 0;
  let gate = 0;
  for (let i = 0; i < out.length; i++) {
    const k = Math.floor(i / 48);
    const pressure = mix(control.pressure[k], control.pressure[k + 1], (i % 48) / 48);
    moving = Math.max(pulse[i], moving * 0.988);
    gate += 0.088 * (moving - gate);
    const u = rand() + rand() + rand() - 1.5;
    const color = wide.tick(u) * (1 - 0.5 * jet) + narrow.tick(u) * (0.22 + 0.76 * jet);
    const flow = 1 - jet * (0.69 * (1 - smooth(i / (SYNTH_SAMPLE_RATE * jetRise))) + (jetRelease * i) / out.length);
    const gain =
      amount *
      pressure *
      (0.12 + 0.64 * jet + gate * (1.2 - 0.68 * jet)) *
      flow *
      (1 - 0.21 * jet * control.closing[k]);
    out[i] += color * gain;
  }
}

function vent(out: Float32Array, p: SynthParams, seed: number, tuning: number, amount: number): void {
  const shape = stream(seed ^ 0x918c57e3);
  const noise = stream(seed ^ 0x57f9bea2);
  const force = p.force / 100;
  const flutter = p.flutter / 100;
  const seconds = out.length / SYNTH_SAMPLE_RATE;
  const size = 2 ** (p.pitch / 20) * (0.9 + 0.2 * shape()) * tuning;
  const steam = smooth((p.air - 70) / 30);
  const heavy = smooth(-p.pitch / 7);
  const attack = Math.min(seconds * 0.21, (0.014 + 0.135 * (1 - force) ** 2) * (0.78 + shape()));
  const flush = Math.min(seconds * 0.15, 0.035 + 0.062 * shape());
  const kick = 0.18 + 0.82 * force * force + 0.24 * heavy;
  const hold = 0.14 + 0.35 * shape();
  const loss = 0.3 + 0.57 * force + 0.51 * shape();
  const release = Math.min(seconds * (0.27 + 0.14 * shape()), 0.69);
  const weight = (1.34 - steam + 0.69 * heavy) * (0.75 + 0.5 * shape());
  const slow = wander(shape, 0.17);
  const gust = wander(shape, 0.045);
  const fine = wander(shape, 0.013);
  const eddy = wander(stream(seed ^ 0xf98ac314), 0.074);
  const body = band(1.08);
  const throat = band(1.4);
  const edge = band(2.3 + shape());
  const hiss = band(1.45);
  const mist = band(0.85);
  const lip = band(4.5 + 2.5 * shape());
  const lipHz = (4400 + 1450 * shape()) * size;
  body.tune(325 * size);
  throat.tune(1080 * size);
  edge.tune((2730 + 740 * shape()) * size);
  hiss.tune((7100 + 2250 * shape()) * Math.sqrt(size));
  mist.tune(10100 * Math.sqrt(size));

  let low = 0;
  let mid = 0;
  let high = 0;
  let jet = 0;
  for (let i = 0; i < out.length; i += 48) {
    const t = (i + 48) / SYNTH_SAMPLE_RATE;
    const u = t / seconds;
    const surge = slow(t);
    const ripple = gust(t);
    const detail = fine(t);
    const curl = eddy(t);
    const open = smooth(t / attack);
    const blast = Math.exp(-Math.max(0, t - attack) / flush);
    const pressure = Math.exp(-loss * Math.max(0, u - hold));
    const fall = smooth((seconds - t) / release);
    const flow = amount * 0.24 * fall * (1 + 0.21 * surge + (0.12 + 0.25 * flutter) * ripple);
    const core = flow * open * pressure;
    const soften = smooth((u - 0.54) / 0.44);
    const nextLow = core * weight * (0.87 + 2.25 * kick * blast + 0.27 * ripple + 0.42 * soften);
    const nextMid = core * (0.41 + 0.33 * pressure + kick * blast + 0.18 * detail - 0.18 * surge - 0.16 * curl);
    const nextHigh =
      flow *
      smooth(t / (0.65 * attack)) *
      pressure ** 1.6 *
      (0.58 + 0.58 * steam - 0.18 * heavy) *
      (1 - 0.7 * soften) *
      (0.95 + 1.28 * kick * blast + 0.11 * detail + 0.13 * surge + 0.13 * curl);
    lip.tune(lipHz * (1 + 0.039 * curl + 0.022 * ripple));
    const nextJet = core * (0.35 + 0.22 * curl - 0.08 * detail + 0.1 * ripple);
    const end = Math.min(i + 48, out.length);
    for (let j = i; j < end; j++) {
      const f = (j - i) / 48;
      const wind = body.tick(noise() - noise());
      const rush = throat.tick(noise() - noise());
      const rim = edge.tick(noise() - noise());
      const airSample = noise() - noise();
      const spray = mist.tick(hiss.tick(airSample));
      out[j] +=
        (wind + 0.62 * rush) * mix(low, nextLow, f) +
        rim * mix(mid, nextMid, f) +
        spray * mix(high, nextHigh, f) +
        lip.tick(airSample) * mix(jet, nextJet, f);
    }
    low = nextLow;
    mid = nextMid;
    high = nextHigh;
    jet = nextJet;
  }
}

function finish(out: Float32Array, p: SynthParams, ventMix: number): void {
  const air = p.air / 100;
  const force = p.force / 100;
  const cutoff = (1720 + (1780 * p.wet) / 100 + 300 * force + 1160 * air) * 2 ** (p.pitch / 20);
  const lp = 1 - Math.exp((-TAU * mix(cutoff, 14000, ventMix)) / SYNTH_SAMPLE_RATE);
  const hp = 1 - Math.exp((-TAU * 34) / SYNTH_SAMPLE_RATE);
  const n = out.length;
  if (n === 0) return;
  let dc = 0;
  let a = 0;
  let b = 0;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = Number.isFinite(out[i]) ? out[i] : 0;
    dc += (x - dc) * hp;
    a += (x - dc - a) * lp;
    b += (a - b) * lp;
    const v = b * smooth(i / 96) * smooth((n - i - 1) / 640);
    out[i] = v;
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
  }
  const rms = Math.sqrt(sum / n);
  const target = (0.112 + 0.108 * force) * (1 - 0.62 * air ** 2.5);
  const ceiling = p.preset === 'burst' ? 2.5 : mix(1.56, 0.68 + 0.48 * smooth((p.wet - 24) / 76), ventMix);
  const gain = Math.min((target * (1 - 0.15 * ventMix)) / (rms + 1e-9), ceiling / (peak + 1e-9));
  for (let i = 0; i < out.length; i++) {
    const v = out[i] * gain;
    const level = Math.abs(v);
    out[i] = level < 0.59 ? v : Math.sign(v) * (0.59 + 0.26 * Math.tanh((level - 0.59) / 0.26));
  }
}

// Normal-room ambience: discrete early reflections for body and proximity,
// plus a short damped 4-channel Hadamard FDN tail. Never cathedral-scale.
function roomReverb(samples: Float32Array, p: SynthParams): void {
  const mixAmt = p.reverb / 100;
  const room = p.room / 100;
  const damp = p.damp / 100;
  const scale = mix(0.48, 1.42, room);
  const rt60 = mix(0.18, 0.92, room ** 1.15);

  // Pre-conditioning filters: remove sub-bass mud and match wall absorption.
  const erHp = 1 - Math.exp((-TAU * 65) / SYNTH_SAMPLE_RATE);
  const erLp = 1 - Math.exp((-TAU * mix(10500, 2000, damp)) / SYNTH_SAMPLE_RATE);
  const lateHp = 1 - Math.exp((-TAU * 115) / SYNTH_SAMPLE_RATE);
  const dampCoeff = 1 - Math.exp((-TAU * mix(8500, 1200, damp ** 0.85)) / SYNTH_SAMPLE_RATE);

  // Early reflections tap table (seconds at nominal room scale, alternating signs).
  const erSpec: readonly (readonly [number, number])[] = [
    [0.0037,  0.44], [0.0059, -0.39], [0.0083,  0.34], [0.0113, -0.30], [0.0149,  0.26],
    [0.0187, -0.22], [0.0229,  0.19], [0.0277, -0.16], [0.0331,  0.13], [0.0391, -0.10],
  ];
  const erDelays = erSpec.map(([sec]) => Math.max(1, Math.round(sec * scale * SYNTH_SAMPLE_RATE)));
  const erGains = erSpec.map(([, g]) => g);
  const erLen = erDelays[erDelays.length - 1] + 1;
  const erBuf = new Float32Array(erLen);
  let erPos = 0;

  // Two short series Schroeder all-pass diffusers to smooth sharp valve impulses.
  const ap1Len = Math.max(23, Math.round(0.0023 * scale * SYNTH_SAMPLE_RATE));
  const ap2Len = Math.max(37, Math.round(0.0041 * scale * SYNTH_SAMPLE_RATE));
  const ap1Buf = new Float32Array(ap1Len);
  const ap2Buf = new Float32Array(ap2Len);
  let ap1Pos = 0;
  let ap2Pos = 0;

  // 4-channel Hadamard FDN with mutually incommensurate delay lengths.
  const l0 = Math.max(89, Math.round(0.0193 * scale * SYNTH_SAMPLE_RATE));
  const l1 = Math.max(121, Math.round(0.0261 * scale * SYNTH_SAMPLE_RATE));
  const l2 = Math.max(161, Math.round(0.0347 * scale * SYNTH_SAMPLE_RATE));
  const l3 = Math.max(207, Math.round(0.0446 * scale * SYNTH_SAMPLE_RATE));
  const d0 = new Float32Array(l0);
  const d1 = new Float32Array(l1);
  const d2 = new Float32Array(l2);
  const d3 = new Float32Array(l3);
  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  let p3 = 0;
  const fb0 = Math.min(0.9, 10 ** ((-3 * (l0 / SYNTH_SAMPLE_RATE)) / rt60));
  const fb1 = Math.min(0.9, 10 ** ((-3 * (l1 / SYNTH_SAMPLE_RATE)) / rt60));
  const fb2 = Math.min(0.9, 10 ** ((-3 * (l2 / SYNTH_SAMPLE_RATE)) / rt60));
  const fb3 = Math.min(0.9, 10 ** ((-3 * (l3 / SYNTH_SAMPLE_RATE)) / rt60));
  let lp0 = 0;
  let lp1 = 0;
  let lp2 = 0;
  let lp3 = 0;

  const erWeight = mix(0.95, 0.72, room);
  const lateWeight = mix(0.55, 1.05, room);
  const dryGain = 1 - 0.38 * mixAmt * mixAmt;
  const wetGain = 1.15 * mixAmt;

  const n = samples.length;
  const fadeOut = Math.min(640, Math.floor(n * 0.12));
  let dcEr = 0;
  let erTone = 0;
  let dcLate = 0;

  for (let i = 0; i < n; i++) {
    const dry = samples[i];

    // Early reflections branch
    dcEr += (dry - dcEr) * erHp;
    erTone += (dry - dcEr - erTone) * erLp;
    erBuf[erPos] = erTone;
    let erOut = 0;
    for (let t = 0; t < 10; t++) {
      let idx = erPos - erDelays[t];
      if (idx < 0) idx += erLen;
      erOut += erBuf[idx] * erGains[t];
    }
    if (++erPos === erLen) erPos = 0;

    // Late tail branch: HPF -> 2 all-pass diffusers -> 4x4 Hadamard FDN
    dcLate += (dry - dcLate) * lateHp;
    const lateIn = dry - dcLate;

    const a1d = ap1Buf[ap1Pos];
    const a1v = lateIn + 0.55 * a1d;
    const a1y = a1d - 0.55 * a1v;
    ap1Buf[ap1Pos] = a1v;
    if (++ap1Pos === ap1Len) ap1Pos = 0;

    const a2d = ap2Buf[ap2Pos];
    const a2v = a1y + 0.5 * a2d;
    const diff = a2d - 0.5 * a2v;
    ap2Buf[ap2Pos] = a2v;
    if (++ap2Pos === ap2Len) ap2Pos = 0;

    lp0 += (d0[p0] - lp0) * dampCoeff;
    lp1 += (d1[p1] - lp1) * dampCoeff;
    lp2 += (d2[p2] - lp2) * dampCoeff;
    lp3 += (d3[p3] - lp3) * dampCoeff;
    const y0 = lp0 * fb0;
    const y1 = lp1 * fb1;
    const y2 = lp2 * fb2;
    const y3 = lp3 * fb3;

    const s0 = y0 + y1;
    const s1 = y0 - y1;
    const s2 = y2 + y3;
    const s3 = y2 - y3;
    const inj = diff * 0.5;
    d0[p0] = 0.5 * (s0 + s2) + inj;
    d1[p1] = 0.5 * (s1 + s3) - inj;
    d2[p2] = 0.5 * (s0 - s2) + inj;
    d3[p3] = 0.5 * (s1 - s3) - inj;
    if (++p0 === l0) p0 = 0;
    if (++p1 === l1) p1 = 0;
    if (++p2 === l2) p2 = 0;
    if (++p3 === l3) p3 = 0;

    const lateOut = 0.5 * (lp0 - lp1 + lp2 - lp3);
    const wetSample = erWeight * erOut + lateWeight * lateOut;

    let v = dryGain * dry + wetGain * wetSample;
    const level = Math.abs(v);
    if (level >= 0.59) v = Math.sign(v) * (0.59 + 0.26 * Math.tanh((level - 0.59) / 0.26));
    if (i >= n - fadeOut) v *= smooth((n - i - 1) / fadeOut);
    samples[i] = Number.isFinite(v) ? v + 0 : 0;
  }
}

export function renderFartSynth(options: SynthOptions = {}): SynthRenderResult {
  const params = resolveSynthParams(options);
  const samples = new Float32Array(Math.round(params.duration * SYNTH_SAMPLE_RATE));
  if (params.volume > 0) {
    const events = sequence(params);
    const ventMix = params.preset === 'air' ? smooth((params.air - 55) / 30) : 0;
    const gestureParams = ventMix && params.air > 80 ? { ...params, air: 80 } : params;
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      const seed = (params.seed + Math.imul(index, 0x57737e57)) >>> 0;
      const part = samples.subarray(event.offset, event.offset + event.size);
      if (ventMix < 1 || params.wet > 0) {
        const control = gesture(gestureParams, seed, event.size / SYNTH_SAMPLE_RATE);
        const pulse = vibrate(part, params, control, seed, event.tuning, 1 - ventMix);
        if (ventMix < 1) airflow(part, params, control, pulse, seed, 1 - ventMix);
      }
      if (ventMix > 0) vent(part, params, seed, event.tuning, ventMix);
      finish(part, params, ventMix);
      for (let i = 0; i < part.length; i++) part[i] *= event.level;
    }
    if (params.reverb > 0) roomReverb(samples, params);
    const volume = (params.volume / 100) ** 2;
    for (let i = 0; i < samples.length; i++) samples[i] *= volume;
  }
  return { samples, sampleRate: SYNTH_SAMPLE_RATE, seed: params.seed, params };
}

export function encodeWav({ samples, sampleRate }: { samples: Float32Array; sampleRate: number }): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(44 + 2 * samples.length);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const text = (i: number, s: string) => {
    for (let k = 0; k < s.length; k++) bytes[i + k] = s.charCodeAt(k);
  };
  text(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + 2 * i, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  }
  return bytes;
}
