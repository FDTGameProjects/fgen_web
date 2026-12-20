import { clamp, type SoundCategoryKey } from './constants';
import { renderFartSynth, type SynthOptions, type SynthRenderResult } from './fartSynth';

interface SoundItem {
  name: string;
  rawBuffer?: ArrayBuffer;
  audioBuffer?: AudioBuffer;
  url?: string;
}

interface ActiveInstance {
  id: number;
  source: AudioBufferSourceNode;
  analyserL: AnalyserNode;
  analyserR: AnalyserNode;
  playing: boolean;
}

/**
 * Web Audio API sound engine backend:
 * - Random pitch variation in [1 - range, 1 + range]
 * - Dual-channel 512-sample PCM positive-peak level detection on indices 1..255,
 *   floored at 0.01
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private volume = 1.0;
  private muted = false;

  private seCategories = new Map<SoundCategoryKey, SoundItem[]>();
  private voiceCategories: SoundItem[][] = [];
  private embedded = new Map<'hip_press' | 'vacuum', SoundItem>();

  private nextHandle = 1;
  private active = new Map<number, ActiveInstance>();
  private synthCache = new Map<string, { buf: AudioBuffer; result: SynthRenderResult }>();
  private scratchL = new Float32Array(512);
  private scratchR = new Float32Array(512);
  private static readonly MAX_ACTIVE_VOICES = 6;
  private static readonly MAX_SYNTH_CACHE = 6;

  constructor(voiceMax = 5) {
    for (let i = 0; i < voiceMax; i++) {
      this.voiceCategories.push([]);
    }
  }

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      // Soft safety limiter prevents clipping/crackle when multiple loud/long synth buffers overlap
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.12;
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.masterGain && !this.muted) {
      this.masterGain.gain.value = this.volume;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain) {
      this.masterGain.gain.value = m ? 0 : this.volume;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  getVolume(): number {
    return this.volume;
  }

  async loadManifestSounds(manifestSounds: Record<string, string[]>): Promise<void> {
    const fetchRaw = async (url: string): Promise<ArrayBuffer | undefined> => {
      try {
        const res = await fetch(url);
        if (!res.ok) return undefined;
        return await res.arrayBuffer();
      } catch {
        return undefined;
      }
    };

    const tasks: Promise<void>[] = [];

    // Sound folders (empty by default; PFFT! synthesizer handles real-time audio and users can upload custom files)
    for (const [folder, files] of Object.entries(manifestSounds)) {
      if (folder.startsWith('voice')) {
        const idx = parseInt(folder.slice(5), 10) - 1;
        if (idx >= 0) {
          while (this.voiceCategories.length <= idx) this.voiceCategories.push([]);
          for (const fname of files) {
            const url = `./assets/sound/${folder}/${encodeURIComponent(fname)}`;
            tasks.push(
              fetchRaw(url).then((buf) => {
                if (buf) this.voiceCategories[idx].push({ name: fname, rawBuffer: buf, url });
              }),
            );
          }
        }
      } else {
        const key = folder as SoundCategoryKey;
        if (!this.seCategories.has(key)) this.seCategories.set(key, []);
        const list = this.seCategories.get(key)!;
        for (const fname of files) {
          const url = `./assets/sound/${folder}/${encodeURIComponent(fname)}`;
          tasks.push(
            fetchRaw(url).then((buf) => {
              if (buf) list.push({ name: fname, rawBuffer: buf, url });
            }),
          );
        }
      }
    }

    await Promise.all(tasks);
  }

  addCustomSe(category: SoundCategoryKey, name: string, rawBuffer: ArrayBuffer): void {
    if (!this.seCategories.has(category)) this.seCategories.set(category, []);
    this.seCategories.get(category)!.push({ name, rawBuffer });
  }

  addCustomVoice(slotIndex0: number, name: string, rawBuffer: ArrayBuffer): void {
    while (this.voiceCategories.length <= slotIndex0) this.voiceCategories.push([]);
    this.voiceCategories[slotIndex0].push({ name, rawBuffer });
  }

  clearAllLoadedSounds(): void {
    this.stopAll();
    this.seCategories.clear();
    for (let i = 0; i < this.voiceCategories.length; i++) {
      this.voiceCategories[i] = [];
    }
  }

  getSeCount(category: SoundCategoryKey): number {
    return this.seCategories.get(category)?.length ?? 0;
  }

  getSeNames(category: SoundCategoryKey): string[] {
    return (this.seCategories.get(category) ?? []).map((item) => item.name);
  }

  getVoiceCount(slotIndex0: number): number {
    return this.voiceCategories[slotIndex0]?.length ?? 0;
  }

  getVoiceSlotTotal(): number {
    return this.voiceCategories.length;
  }

  private async decodeItem(item: SoundItem): Promise<AudioBuffer | null> {
    if (item.audioBuffer) return item.audioBuffer;
    if (!item.rawBuffer) return null;
    try {
      const ctx = this.ensureContext();
      // Slice so original ArrayBuffer stays reusable
      const copy = item.rawBuffer.slice(0);
      item.audioBuffer = await ctx.decodeAudioData(copy);
      return item.audioBuffer;
    } catch {
      return null;
    }
  }

  /** Pre-decode all fetched audio buffers once user unlocks AudioContext. */
  unlockAndPredecode(): void {
    this.ensureContext();
    for (const item of this.embedded.values()) void this.decodeItem(item);
    for (const list of this.seCategories.values()) {
      for (const item of list) void this.decodeItem(item);
    }
    for (const list of this.voiceCategories) {
      for (const item of list) void this.decodeItem(item);
    }
  }

  private startAudioBuffer(
    handle: number,
    buf: AudioBuffer,
    rate: number,
    offsetSeconds = 0,
    onEnded?: () => void,
  ): number {
    const ctx = this.ensureContext();
    // Cap simultaneous active voices so rapid triggers with long maxed-out durations cannot overload WebAudio
    while (this.active.size >= AudioEngine.MAX_ACTIVE_VOICES) {
      const oldestKey = this.active.keys().next().value;
      if (oldestKey === undefined) break;
      this.stopHandle(oldestKey);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = Math.max(0.1, rate);

    // Dual-channel PCM waveform analysers (512 samples) mirroring FMODInstanceGetWaveSnapshot2
    const splitter = ctx.createChannelSplitter(2);
    const analyserL = ctx.createAnalyser();
    const analyserR = ctx.createAnalyser();
    analyserL.fftSize = 512;
    analyserR.fftSize = 512;

    src.connect(this.masterGain!);
    src.connect(splitter);
    splitter.connect(analyserL, 0);
    splitter.connect(analyserR, buf.numberOfChannels > 1 ? 1 : 0);

    const inst: ActiveInstance = {
      id: handle,
      source: src,
      analyserL,
      analyserR,
      playing: true,
    };
    this.active.set(handle, inst);

    src.onended = () => {
      inst.playing = false;
      this.active.delete(handle);
      try {
        src.disconnect();
        splitter.disconnect();
        analyserL.disconnect();
        analyserR.disconnect();
      } catch {
        // ignore
      }
      onEnded?.();
    };

    const startTime = ctx.currentTime;
    src.start(startTime, Math.max(0, Math.min(buf.duration, offsetSeconds)));
    return startTime;
  }

  private playItem(item: SoundItem, pitchRange: number): number {
    this.ensureContext();
    const handle = this.nextHandle++;
    const p = clamp(pitchRange, 0, 1);
    const rate = p > 0 ? Math.random() * (p * 2) + 1 - p : 1.0;

    if (item.audioBuffer) {
      this.startAudioBuffer(handle, item.audioBuffer, rate);
    } else {
      // Reserve handle as pending so synchronous isPlaying checks work briefly while decoding
      void this.decodeItem(item).then((buf) => {
        if (buf) this.startAudioBuffer(handle, buf, rate);
      });
    }
    return handle;
  }

  /**
   * Dynamically synthesize a fart sound with the PFFT! physical engine and route it
   * through the exact same dual-analyser pipeline so SynchroMode and ShakeSynchro work 1:1.
   */
  playSynth(options: SynthOptions): { handle: number; result: SynthRenderResult } {
    const ctx = this.ensureContext();
    const cacheKey = JSON.stringify(options);
    const hit = this.synthCache.get(cacheKey);
    const handle = this.nextHandle++;
    if (hit) {
      this.startAudioBuffer(handle, hit.buf, 1.0);
      return { handle, result: hit.result };
    }
    const result = renderFartSynth(options);
    const buf = ctx.createBuffer(1, result.samples.length, result.sampleRate);
    buf.getChannelData(0).set(result.samples);
    if (this.synthCache.size >= AudioEngine.MAX_SYNTH_CACHE) {
      const oldest = this.synthCache.keys().next().value;
      if (oldest !== undefined) this.synthCache.delete(oldest);
    }
    this.synthCache.set(cacheKey, { buf, result });
    this.startAudioBuffer(handle, buf, 1.0);
    return { handle, result };
  }

  /** Play pre-rendered Float32Array samples from an optional offset (used by Synth Studio preview). */
  playSamplesPreview(
    samples: Float32Array,
    sampleRate: number,
    offsetSeconds = 0,
    onEnded?: () => void,
  ): { handle: number; startTime: number } {
    const ctx = this.ensureContext();
    const handle = this.nextHandle++;
    const buf = ctx.createBuffer(1, samples.length, sampleRate);
    buf.getChannelData(0).set(samples);
    const startTime = this.startAudioBuffer(handle, buf, 1.0, offsetSeconds, onEnded);
    return { handle, startTime };
  }

  getCurrentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  stopHandle(handle: number): void {
    const inst = this.active.get(handle);
    if (!inst) return;
    inst.playing = false;
    this.active.delete(handle);
    try {
      inst.source.stop();
    } catch {
      // already stopped
    }
  }

  playSe(category: SoundCategoryKey, pitchRange: number): number {
    const list = this.seCategories.get(category);
    if (!list || list.length === 0) return -1;
    const item = list[Math.floor(Math.random() * list.length)];
    return this.playItem(item, pitchRange);
  }

  playVoice(slotIndex0: number, pitchRange: number): number {
    const list = this.voiceCategories[slotIndex0];
    if (!list || list.length === 0) return -1;
    const item = list[Math.floor(Math.random() * list.length)];
    return this.playItem(item, pitchRange);
  }

  playEmbedded(kind: 'hip_press' | 'vacuum'): number {
    const item = this.embedded.get(kind);
    if (!item) return -1;
    return this.playItem(item, 0);
  }

  isPlaying(handle: number): boolean {
    if (handle <= 0) return false;
    return this.active.get(handle)?.playing === true;
  }

  /**
   * Takes max positive PCM sample in indices 1..255 across L & R channels, floored at 0.01.
   */
  getSoundLevel(handle: number): number {
    const inst = this.active.get(handle);
    if (!inst || !inst.playing) return 0.01;
    inst.analyserL.getFloatTimeDomainData(this.scratchL);
    inst.analyserR.getFloatTimeDomainData(this.scratchR);
    let max1 = 0;
    for (let i = 1; i < 256; i++) {
      const vl = this.scratchL[i];
      const vr = this.scratchR[i];
      if (vl > max1) max1 = vl;
      if (vr > max1) max1 = vr;
    }
    return Math.max(max1, 0.01);
  }

  stopAll(): void {
    for (const inst of Array.from(this.active.values())) {
      inst.playing = false;
      try {
        inst.source.stop();
      } catch {
        // already stopped
      }
    }
    this.active.clear();
  }
}
