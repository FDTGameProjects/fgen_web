import { AudioEngine } from '../engine/audioEngine';
import {
  clamp,
  DEFAULT_COLOR_1,
  DEFAULT_COLOR_2,
  DEFAULT_INI,
  DEFAULT_MODPAT_SOUND,
  GM,
  PsChange,
  PsDistr,
  PsForce,
  PsShape,
  SOUND_CATEGORIES,
  type IniConfig,
  type RGB,
  type SoundCategoryKey,
} from '../engine/constants';
import {
  getPatternName,
  getShakeModeName,
  getSoundCategoryLabel,
  t,
} from '../i18n';
import {
  DepthEstimatorService,
  depthMapToPngDataUrl,
  imageToDepthMap,
  refineDepthWithGuidedFilter,
  sampleDepthBilinear,
  type DepthMapData,
  type DepthStatus,
} from '../engine/depthService';
import { PartSystem, PartTypeRegistry } from '../engine/particleEngine';
import {
  DEFAULT_CATEGORY_RECIPES,
  randomSeed,
  resolveSynthParams,
  SYNTH_RANGES,
  type SynthParams,
} from '../engine/fartSynth';
import {
  clearAllLocalSettings,
  clearAllUserAssets,
  createDefaultDepthSettings,
  createDefaultSynthConfig,
  deleteUserImageAsset,
  deleteUserMouseAsset,
  getEffectiveCategoryRecipe,
  loadAllUserBackgroundAssets,
  loadAllUserImageAssets,
  loadAllUserSoundAssets,
  loadDepthSettingsLocal,
  loadHolesLocal,
  loadIniLocal,
  loadModPatSoundLocal,
  loadSessionStateLocal,
  loadSynthConfigLocal,
  loadUserMouseAsset,
  parseIniText,
  parseSavText,
  saveDepthSettingsLocal,
  saveHolesLocal,
  saveIniLocal,
  saveModPatSoundLocal,
  saveSessionStateLocal,
  saveSynthConfigLocal,
  saveUserBackgroundAsset,
  saveUserImageAsset,
  saveUserMouseAsset,
  saveUserSoundAsset,
  serializeIniText,
  serializeSavText,
  stripF8,
  type DepthSettings,
  type HoleColorOverride,
  type HoleRecord,
  type Point2D,
  type SeSourceMode,
  type SynthAudioConfig,
} from '../engine/storage';
import {
  applyGmRemoveBack,
  loadImage,
  loadImageFromFile,
  StageRenderer,
  type DepthParticleRenderOptions,
  type TextureAsset,
  type ViewRect,
} from '../engine/webglRenderer';
import {
  buildAllGasPartTypes,
  createHeartPt,
  createSoulPt,
  prepareModePattern,
  setPtColor,
  setPtColor2,
  type GasPartTypes,
} from './particlePresets';

export interface LoadedImageItem {
  name: string; // may include [F8]
  storageId?: string; // present for user-uploaded images persisted in IndexedDB
  objectUrl?: string; // retained blob URL for uploaded images (revoked on remove/reset)
  source: HTMLImageElement;
  opaqueTex: TextureAsset;
  chromaTex: TextureAsset | null; // lazily created on [F8]
  depthMap: DepthMapData | null; // Depth Anything V2 inverse depth map (0..255)
  depthTex: WebGLTexture | null; // R8 linear-filtered GPU depth texture
  width: number;
  height: number;
}

export interface MarkerAnim {
  x: number;
  y: number;
  frame: number;
  isExtra: boolean;
}

export interface OsdItem {
  text: string;
  dispTime: number; // frames remaining (starts at roomSpeed * 1.5)
}

export type AutoSelectionRule = 'Random' | 'AllRandom' | 'Single';

export interface ManifestJson {
  images: string[];
  backgrounds: string[];
  sounds: Record<string, string[]>;
}

const DEFAULT_IMAGE_HOLE_PRESETS: Record<
  string,
  { rx: number; ry: number; extras: { rx: number; ry: number }[] }
> = {
  default: {
    rx: 191.67 / 768,
    ry: 1008.14 / 1360,
    extras: [],
  },
  default2: {
    rx: 905.0686400190622 / 1360,
    ry: 424.77746207449627 / 768,
    extras: [],
  },
  default3: {
    rx: 499.7042923080453 / 1024,
    ry: 644.7549364613747 / 1024,
    extras: [],
  },
  default4: {
    rx: 773.6585147062199 / 1360,
    ry: 582.1237963306628 / 768,
    extras: [
      {
        rx: 201.33283735686686 / 1360,
        ry: 435.1519456518259 / 768,
      },
    ],
  },
};

export class GameController {
  readonly renderer: StageRenderer;
  readonly audio: AudioEngine;
  readonly registry = new PartTypeRegistry();
  readonly ps: PartSystem;
  readonly ps2: PartSystem;
  pts!: GasPartTypes;
  private allPtSet = new Set<number>();

  // Config & persistence
  ini: IniConfig = { ...DEFAULT_INI };
  holesMap = new Map<string, HoleRecord>();
  modpatSound: SoundCategoryKey[] = [...DEFAULT_MODPAT_SOUND];
  synthConfig: SynthAudioConfig = createDefaultSynthConfig();
  depthSettings: DepthSettings = createDefaultDepthSettings();
  readonly depthService = new DepthEstimatorService();
  depthBusy = false;
  private depthPendingItem: LoadedImageItem | null = null;
  lastSynthSeed = 0;
  onDepthStatus: ((st: DepthStatus) => void) | null = null;

  // Depth-aware localized elastic shake & virtual plane preview state
  private depthShakeUvX = 0;
  private depthShakeUvY = 0;
  private depthShakePulse = 0;
  private depthPlaneHolding = false;
  private depthPlaneHoldFrames = 0;
  private depthPlaneAlpha = 0;

  // Images & backgrounds
  images: LoadedImageItem[] = [];
  backgrounds: { name: string; storageId?: string; tex: TextureAsset }[] = [];
  curImgIndex = 0;
  curBgIndex = 0;
  touka = false; // [F8] foreground transparency mode
  private hasSelectedInitialImage = false;
  private restoringSession = false;

  // Primary & extra holes for current image
  primaryHole: Point2D = { x: 512, y: 384 };
  extraHoles: Point2D[] = [];
  nowSetting = false;
  settingExtraHole = false;
  private setHoleAlarm = -1;
  markers: MarkerAnim[] = [];

  // View, Zoom, Pan (deltaX/Y are pure camera pan offsets in world units; bgOffsetX/Y are transient shake only)
  private viewportW = 1024;
  private viewportH = 768;
  imgScale = 1.0;
  superZooming: -1 | 0 | 1 = 0;
  deltaX = 0;
  deltaY = 0;
  bgOffsetX = 0;
  bgOffsetY = 0;
  nowMoving = false;
  private panFromX = 0;
  private panFromY = 0;
  private panStartClientX = 0;
  private panStartClientY = 0;
  currentView: ViewRect = { x: 0, y: 0, w: 1024, h: 768 };

  // Touch gesture state (1-finger emit/aim/place, 2-finger pinch zoom & pan)
  private touchActiveEmit = false;
  private pinchStartDist = 0;
  private pinchStartScale = 1.0;
  private pinchPrevClientX = 0;
  private pinchPrevClientY = 0;

  // Mode, Pattern, Scales
  currentMode = 0;
  currentPattern = 1;
  gasNumScale = 2.0;
  gasSizeScale = 2.0;
  gasSpeedScale = 2.0;
  gasAmountScale = 1.0;
  fartingTime = 0;
  reverseShot = false;
  partBlend = false;
  gasColor1: RGB = [...DEFAULT_COLOR_1];
  gasColor2: RGB = [...DEFAULT_COLOR_2];
  useCustomColor = false;
  debugMessage = 'debug!';
  lastGasName = getPatternName(0, 1);

  // Emit state
  emitParticle: boolean[] = new Array(GM.GAS_PATTERN_MAX).fill(false);
  private releaseAfterEmit: boolean[] = new Array(GM.GAS_PATTERN_MAX).fill(false);
  private emitCarry: number[] = [];
  private hipEm = 0;
  private hipEmEx: number[] = [];
  private vacuumAttr = 0;
  private vacuumActive = false;

  // Extra particles (Debug >= 2)
  private extraEm = 0;
  private extraAt = 0;
  private extraDe = 0;
  private extraCh1 = 0;
  private extraCh2 = 0;
  private extraCh3 = 0;
  private extraCh4 = 0;
  private ptSoulPink = -1;
  private ptSoulYellow = -1;
  private ptSoulBlue = -1;
  private ptSoulSlow = -1;
  private ptAir = -1;
  private ptAirSlow = -1;
  emitSoul = false;
  emitAir = false;
  private backspaceHeld = false;

  // Audio state
  prevFartSound = -1;
  prevVoiceSound = -1;
  currentVoice = 0; // 0 = Off, 1..voiceCount
  playVoiceWithEffect = true;

  // Shaker
  shakable: 0 | 1 | 2 | 3 | 4 = 0;
  private shakeAlarm = -1;
  private shakePreviewing = false;

  // AutoFire
  autoEmit = false;
  autoChangeImage = false;
  fartCount = 3;
  selectionRule: AutoSelectionRule = 'Random';
  private alm0 = -2;
  private alm1 = -2;
  private alm2 = -2;

  // Slideshow
  slideshowAlarm = -1;

  // Memory
  memoryMode: 0 | 1 | 2 = 0; // 0=idle, 1=rec, 2=play
  memoryArea = 0; // 0..4
  memoryMaps: Map<number, number>[] = Array.from({ length: GM.MEMORY_AREA_MAX }, () => new Map());
  playCount = 0;
  private memSpaceDown = false;

  // Mouse & Input
  mouseWorldX = 512;
  mouseWorldY = 384;
  globalMouseAvailable = true;
  private rightMouseHeld = false;
  private numpadPlusHeld = false;
  private numpadMinusHeld = false;
  private ctrlHeld = false;
  private xHeld = false;

  // Custom mouse image
  victimStatus = 0; // 0=off, 1..4=follow+flip, -1=pinned
  victimPosX = 512;
  victimPosY = 384;

  // UI visibility & OSD
  sidebarVisible = true;
  osd: OsdItem | null = null;
  lastFps = 60;
  lastSoundLevel = 0.01;
  onUiDirty: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const savedPref = loadIniLocal()?.gpuPreference ?? DEFAULT_INI.gpuPreference;
    const gpuPref =
      savedPref === 'high-performance' || savedPref === 'low-power' || savedPref === 'default'
        ? savedPref
        : 'default';
    this.renderer = new StageRenderer(canvas, gpuPref);
    this.audio = new AudioEngine(GM.VOICE_MAX);
    this.ps = new PartSystem(this.registry, -1, false);
    this.ps2 = new PartSystem(this.registry, -0.9, false);
  }

  get roomSpeed(): number {
    return this.ini.fps;
  }

  async init(): Promise<void> {
    // 1. Load INI defaults + localStorage overrides
    this.ini = { ...DEFAULT_INI };
    const localIni = loadIniLocal();
    if (localIni) this.ini = { ...this.ini, ...localIni };
    this.fartCount = this.ini.countToChangeImage;
    this.applyParticleLimits();

    // 2. Load saved modpat sound overrides, PFFT synth config & depth settings
    const localSnd = loadModPatSoundLocal();
    if (localSnd) this.modpatSound = localSnd as SoundCategoryKey[];
    this.synthConfig = loadSynthConfigLocal();
    this.depthSettings = loadDepthSettingsLocal();
    this.depthService.onStatusChange = (st) => {
      this.onDepthStatus?.(st);
      this.notifyUi();
    };

    // 3. Load saved emitter holes from localStorage
    const localHoles = loadHolesLocal();
    if (localHoles) {
      for (const [k, v] of localHoles.entries()) this.holesMap.set(k, v);
    }

    // 4. Load engine particle textures + game sprites
    await this.renderer.loadEngineAssets();

    // 5. Build particle types & emitters
    this.rebuildParticleSystems();

    // 6. Load manifest images, backgrounds, sounds, and persisted user uploads (IndexedDB)
    const mRes = await fetch('./assets/manifest.json');
    const manifest = (await mRes.json()) as ManifestJson;

    await Promise.all([
      this.audio.loadManifestSounds(manifest.sounds),
      this.loadDefaultImages(manifest.images),
      this.loadDefaultBackgrounds(manifest.backgrounds),
    ]);

    await this.restorePersistedUserAssets();
    this.restoreSessionState();

    this.notifyUi();
  }

  private async restorePersistedUserAssets(): Promise<void> {
    const [storedImgs, storedBgs, storedMouse, storedSounds] = await Promise.all([
      loadAllUserImageAssets(),
      loadAllUserBackgroundAssets(),
      loadUserMouseAsset(),
      loadAllUserSoundAssets(),
    ]);

    for (const rec of storedImgs) {
      const url = URL.createObjectURL(rec.blob);
      try {
        const img = await loadImage(url);
        const tex = this.renderer.registerImage(`img_saved_${rec.id}`, img, 0, 0);
        this.images.push({
          name: rec.name,
          storageId: rec.id,
          objectUrl: url,
          source: img,
          opaqueTex: tex,
          chromaTex: null,
          depthMap: null,
          depthTex: null,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      } catch {
        URL.revokeObjectURL(url);
      }
    }

    for (const rec of storedBgs) {
      const url = URL.createObjectURL(rec.blob);
      try {
        const img = await loadImage(url);
        const tex = this.renderer.registerImage(`bg_saved_${rec.id}`, img, 0, 0);
        this.backgrounds.push({ name: rec.name, storageId: rec.id, tex });
      } catch {
        // skip
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    if (storedMouse) {
      const url = URL.createObjectURL(storedMouse.blob);
      try {
        const img = await loadImage(url);
        const mCanvas = applyGmRemoveBack(img);
        this.renderer.registerImage('mouse_image', mCanvas, mCanvas.width / 2, mCanvas.height / 2);
      } catch {
        // skip
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    for (const rec of storedSounds) {
      if (rec.kind === 'se' && rec.category) {
        this.audio.addCustomSe(rec.category, rec.name, rec.buffer);
      } else if (rec.kind === 'voice' && typeof rec.slotIndex0 === 'number') {
        this.audio.addCustomVoice(rec.slotIndex0, rec.name, rec.buffer);
      }
    }
  }

  private restoreSessionState(): void {
    const saved = loadSessionStateLocal();
    this.restoringSession = true;
    try {
      if (saved) {
        this.currentMode = saved.currentMode;
        this.currentPattern = saved.currentPattern;
        this.lastGasName = getPatternName(this.currentMode, this.currentPattern);
        this.gasNumScale = saved.gasNumScale;
        this.gasSizeScale = saved.gasSizeScale;
        this.gasSpeedScale = saved.gasSpeedScale;
        this.gasAmountScale = saved.gasAmountScale;
        this.gasColor1 = [...saved.gasColor1];
        this.gasColor2 = [...saved.gasColor2];
        this.useCustomColor = saved.useCustomColor;
        if (this.useCustomColor) {
          for (const pt of this.pts.allPtList) {
            setPtColor2(this.registry, pt, this.gasColor1, this.gasColor2);
          }
        }
        this.shakable = saved.shakable;
        this.reverseShot = saved.reverseShot;
        this.partBlend = saved.partBlend;
        if (this.partBlend) {
          for (const pt of this.pts.allPtList) {
            this.registry.blend(pt, true);
          }
        }
        this.audio.setVolume(saved.volume);
        this.audio.setMuted(saved.muted);
        this.currentVoice = saved.currentVoice;
        this.playVoiceWithEffect = saved.playVoiceWithEffect;
        this.selectionRule = saved.selectionRule;
        if (this.backgrounds.length > 0) {
          this.curBgIndex = clamp(saved.curBgIndex, 0, this.backgrounds.length - 1);
        }
        if (this.hasCustomMouseImage()) {
          this.victimStatus = saved.victimStatus;
        }
      }

      if (this.images.length > 0) {
        let targetIdx = 0;
        if (saved?.activeImageName) {
          const found = this.images.findIndex((x) => stripF8(x.name) === stripF8(saved.activeImageName));
          if (found >= 0) targetIdx = found;
        }
        this.selectImage(targetIdx, false);
      }
    } finally {
      this.restoringSession = false;
    }
  }

  saveSessionState(): void {
    if (this.restoringSession) return;
    saveSessionStateLocal({
      currentMode: this.currentMode,
      currentPattern: this.currentPattern,
      gasNumScale: this.gasNumScale,
      gasSizeScale: this.gasSizeScale,
      gasSpeedScale: this.gasSpeedScale,
      gasAmountScale: this.gasAmountScale,
      gasColor1: [...this.gasColor1] as RGB,
      gasColor2: [...this.gasColor2] as RGB,
      useCustomColor: this.useCustomColor,
      shakable: this.shakable,
      reverseShot: this.reverseShot,
      partBlend: this.partBlend,
      volume: this.audio.getVolume(),
      muted: this.audio.isMuted(),
      currentVoice: this.currentVoice,
      playVoiceWithEffect: this.playVoiceWithEffect,
      selectionRule: this.selectionRule,
      activeImageName: this.currentImage ? stripF8(this.currentImage.name) : '',
      curBgIndex: this.curBgIndex,
      victimStatus: this.hasCustomMouseImage() ? this.victimStatus : 0,
    });
  }

  saveAllStateNow(): void {
    saveIniLocal(this.ini);
    saveHolesLocal(this.holesMap);
    saveModPatSoundLocal(this.modpatSound);
    saveSynthConfigLocal(this.synthConfig);
    saveDepthSettingsLocal(this.depthSettings);
    this.saveSessionState();
    this.showOsd(t('osd.savedAll'));
    this.notifyUi();
  }

  refreshLocalizedState(): void {
    this.lastGasName = getPatternName(this.currentMode, this.currentPattern);
    this.updateDocumentTitle();
    this.notifyUi();
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
    this.saveSessionState();
    this.notifyUi();
  }

  setVolume(vol: number): void {
    this.audio.setVolume(vol);
    this.saveSessionState();
    this.notifyUi();
  }

  setCurrentVoice(slot: number): void {
    this.currentVoice = clamp(Math.round(slot), 0, this.ini.voiceCount);
    this.saveSessionState();
    this.notifyUi();
  }

  setPlayVoiceWithEffect(enabled: boolean): void {
    this.playVoiceWithEffect = enabled;
    this.saveSessionState();
    this.notifyUi();
  }

  setSelectionRule(rule: AutoSelectionRule): void {
    this.selectionRule = rule;
    this.saveSessionState();
    this.notifyUi();
  }

  addCustomSeFile(category: SoundCategoryKey, name: string, rawBuffer: ArrayBuffer): void {
    const copy = rawBuffer.slice(0);
    this.audio.addCustomSe(category, name, copy);
    const id = `se_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    void saveUserSoundAsset({
      id,
      kind: 'se',
      category,
      name,
      buffer: copy.slice(0),
      createdAt: Date.now(),
    });
  }

  addCustomVoiceFile(slotIndex0: number, name: string, rawBuffer: ArrayBuffer): void {
    const copy = rawBuffer.slice(0);
    this.audio.addCustomVoice(slotIndex0, name, copy);
    const id = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    void saveUserSoundAsset({
      id,
      kind: 'voice',
      slotIndex0,
      name,
      buffer: copy.slice(0),
      createdAt: Date.now(),
    });
  }

  private rebuildParticleSystems(): void {
    this.registry.clearAll();
    this.ps.clearParticles();
    this.ps2.clearParticles();
    this.pts = buildAllGasPartTypes(this.registry, this.roomSpeed);
    this.allPtSet = new Set(this.pts.allPtList);

    this.hipEm = this.ps.createEmitter();
    this.hipEmEx = [];
    for (let i = 0; i < GM.EXTRA_HIP_HOLE_MAX; i++) {
      this.hipEmEx.push(this.ps.createEmitter());
    }
    this.vacuumAttr = this.ps.createAttractor();

    // Extra particles system
    const rs = this.roomSpeed;
    createHeartPt(this.registry, 3.25, -0.06, 0.5 * rs, 5, -0.3, 0, 360);
    this.ptSoulPink = createSoulPt(this.registry, 2, 0, 5 * rs, 8, -0.3, 0, 360, [255, 0, 255]);
    this.ptSoulYellow = createSoulPt(this.registry, 2, 0, 5 * rs, 8, -0.3, 0, 360, [255, 255, 0]);
    this.ptSoulBlue = createSoulPt(this.registry, 2, 0, 5 * rs, 8, -0.3, 0, 360, [0, 255, 255]);
    this.ptSoulSlow = createSoulPt(this.registry, 2, -0.05, 5 * rs, 0, -0.1, 0, 0, [255, 255, 255]);
    this.ptAir = createSoulPt(this.registry, 4, 0, 5 * rs, 4, -0.3, 0, 360, [0, 255, 255]);
    this.registry.alpha2(this.ptAir, 0.5, 0.3);
    this.ptAirSlow = createSoulPt(this.registry, 4, -0.1, 5 * rs, 0, -0.2, 0, 360, [0, 255, 255]);

    this.extraEm = this.ps2.createEmitter();
    this.extraAt = this.ps2.createAttractor();
    this.extraDe = this.ps2.createDestroyer();
    this.extraCh1 = this.ps2.createChanger();
    this.extraCh2 = this.ps2.createChanger();
    this.extraCh3 = this.ps2.createChanger();
    this.extraCh4 = this.ps2.createChanger();
    this.ps2.changerTypes(this.extraCh1, this.ptSoulPink, this.ptSoulSlow);
    this.ps2.changerTypes(this.extraCh2, this.ptSoulYellow, this.ptSoulSlow);
    this.ps2.changerTypes(this.extraCh3, this.ptSoulBlue, this.ptSoulSlow);
    this.ps2.changerTypes(this.extraCh4, this.ptAir, this.ptAirSlow);
    this.ps2.changerKind(this.extraCh1, PsChange.MOTION);
    this.ps2.changerKind(this.extraCh2, PsChange.MOTION);
    this.ps2.changerKind(this.extraCh3, PsChange.MOTION);
    this.ps2.changerKind(this.extraCh4, PsChange.MOTION);
  }

  private async loadDefaultImages(names: string[]): Promise<void> {
    for (const name of names) {
      try {
        const img = await loadImage(`./assets/img/${encodeURIComponent(name)}`);
        const tex = this.renderer.registerImage(`img_opaque_${name}`, img, 0, 0);
        this.images.push({
          name,
          source: img,
          opaqueTex: tex,
          chromaTex: null,
          depthMap: null,
          depthTex: null,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      } catch {
        // skip
      }
    }
  }

  private async loadDefaultBackgrounds(names: string[]): Promise<void> {
    for (const name of names) {
      try {
        const img = await loadImage(`./assets/background/${encodeURIComponent(name)}`);
        const tex = this.renderer.registerImage(`bg_${name}`, img, 0, 0);
        this.backgrounds.push({ name, tex });
      } catch {
        // skip
      }
    }
  }

  reportImageImportError(fileName: string, err: unknown): void {
    console.error(`[FartStudio] Failed to import image "${fileName}":`, err);
    if (/\.(heic|heif)$/i.test(fileName)) {
      this.showOsd(t('osd.imgUnsupportedHeic', { name: fileName }));
    } else {
      this.showOsd(t('osd.imgLoadFailed', { name: fileName }));
    }
    this.notifyUi();
  }

  async addCustomImageFile(file: File, selectImmediately = true): Promise<boolean> {
    let loadedUrl: string | undefined;
    try {
      const { img, blob, objectUrl } = await loadImageFromFile(file);
      loadedUrl = objectUrl;
      const storageId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const tex = this.renderer.registerImage(`img_custom_${storageId}`, img, 0, 0);
      this.images.push({
        name: file.name,
        storageId,
        objectUrl,
        source: img,
        opaqueTex: tex,
        chromaTex: null,
        depthMap: null,
        depthTex: null,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
      void saveUserImageAsset({
        id: storageId,
        name: file.name,
        blob,
        createdAt: Date.now(),
      });
      if (selectImmediately) {
        this.selectImage(this.images.length - 1, true);
      }
      this.showOsd(t('osd.importedImg', { name: file.name }));
      this.notifyUi();
      return true;
    } catch (err) {
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
      this.reportImageImportError(file.name, err);
      return false;
    }
  }

  async addCustomBackgroundFile(file: File): Promise<boolean> {
    let loadedUrl: string | undefined;
    try {
      const { img, blob, objectUrl } = await loadImageFromFile(file);
      loadedUrl = objectUrl;
      const storageId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const tex = this.renderer.registerImage(`bg_custom_${storageId}`, img, 0, 0);
      this.backgrounds.push({ name: file.name, storageId, tex });
      this.curBgIndex = this.backgrounds.length - 1;
      void saveUserBackgroundAsset({
        id: storageId,
        name: file.name,
        blob,
        createdAt: Date.now(),
      });
      this.saveSessionState();
      this.showOsd(t('osd.importedBg', { name: file.name }));
      this.notifyUi();
      return true;
    } catch (err) {
      this.reportImageImportError(file.name, err);
      return false;
    } finally {
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    }
  }

  async addCustomMouseImageFile(file: File): Promise<boolean> {
    let loadedUrl: string | undefined;
    try {
      const { img, blob, objectUrl } = await loadImageFromFile(file);
      loadedUrl = objectUrl;
      const mCanvas = applyGmRemoveBack(img);
      this.renderer.registerImage('mouse_image', mCanvas, mCanvas.width / 2, mCanvas.height / 2);
      if (this.victimStatus === 0) this.victimStatus = 1;
      void saveUserMouseAsset(file.name, blob);
      this.saveSessionState();
      this.showOsd(t('osd.loadedMouse', { name: file.name }));
      this.notifyUi();
      return true;
    } catch (err) {
      this.reportImageImportError(file.name, err);
      return false;
    } finally {
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    }
  }

  hasCustomMouseImage(): boolean {
    return Boolean(this.renderer.getTexture('mouse_image'));
  }

  clearCustomMouseImage(): void {
    this.renderer.deleteTexture('mouse_image');
    this.victimStatus = 0;
    this.renderer.canvas.style.cursor = 'default';
    void deleteUserMouseAsset();
    this.saveSessionState();
    this.showOsd(t('osd.clearedMouse'));
    this.notifyUi();
  }

  get currentImage(): LoadedImageItem | null {
    return this.images[this.curImgIndex] ?? null;
  }

  private ensureChromaTex(item: LoadedImageItem): TextureAsset {
    if (!item.chromaTex) {
      const c = applyGmRemoveBack(item.source);
      item.chromaTex = this.renderer.registerImage(
        `img_chroma_${item.name}_${Date.now()}`,
        c,
        0,
        0,
        item.width,
        item.height,
      );
    }
    return item.chromaTex;
  }

  selectImage(idx: number, showTitle = false, forceResetView = false): void {
    if (this.images.length === 0) return;
    const targetIdx = ((idx % this.images.length) + this.images.length) % this.images.length;
    const isSameImage = this.hasSelectedInitialImage && targetIdx === this.curImgIndex && !forceResetView;
    this.curImgIndex = targetIdx;
    this.hasSelectedInitialImage = true;
    const item = this.images[this.curImgIndex];

    // Auto-detect [F8] foreground mode
    this.touka = item.name.includes('[F8]');
    if (this.touka) this.ensureChromaTex(item);

    // Load saved primary + extra holes & per-image 3D depth offset
    const key = stripF8(item.name);
    const saved = this.holesMap.get(key);
    const defaultDepthOffset = createDefaultDepthSettings().depthOffset;
    if (saved) {
      this.primaryHole = {
        x: saved.x,
        y: saved.y,
        color: saved.color
          ? { c1: [...saved.color.c1] as RGB, c2: [...saved.color.c2] as RGB }
          : undefined,
      };
      this.extraHoles = saved.extras.map((p) => ({
        x: p.x,
        y: p.y,
        color: p.color
          ? { c1: [...p.color.c1] as RGB, c2: [...p.color.c2] as RGB }
          : undefined,
      }));
      this.depthSettings.depthOffset =
        typeof saved.depthOffset === 'number' && Number.isFinite(saved.depthOffset)
          ? clamp(Math.round(saved.depthOffset * 100) / 100, -0.25, 0.25)
          : defaultDepthOffset;
    } else {
      const preset = DEFAULT_IMAGE_HOLE_PRESETS[key.replace(/\.[^.]+$/, '')];
      if (preset) {
        this.primaryHole = {
          x: Number((preset.rx * item.width).toFixed(2)),
          y: Number((preset.ry * item.height).toFixed(2)),
        };
        this.extraHoles = preset.extras.map((p) => ({
          x: Number((p.rx * item.width).toFixed(2)),
          y: Number((p.ry * item.height).toFixed(2)),
        }));
      } else {
        this.primaryHole = { x: Math.round(item.width / 2), y: Math.round(item.height / 2) };
        this.extraHoles = [];
      }
      this.depthSettings.depthOffset = defaultDepthOffset;
      this.holesMap.set(key, {
        x: this.primaryHole.x,
        y: this.primaryHole.y,
        extras: this.extraHoles.map((p) => ({ ...p })),
      });
    }

    if (!isSameImage) {
      this.imgScale = 1.0;
      this.deltaX = 0;
      this.deltaY = 0;
    }
    this.bgOffsetX = 0;
    this.bgOffsetY = 0;
    this.depthShakeUvX = 0;
    this.depthShakeUvY = 0;
    this.depthShakePulse = 0;
    this.updateView(this.imgScale);
    this.updateDocumentTitle();
    this.saveSessionState();
    if (showTitle) this.showOsd(`${item.name}`);
    this.notifyUi();

    // Instant load from IndexedDB cache (or auto-infer if enabled)
    void this.tryLoadCachedOrAutoDepth(item);
  }

  private getDepthCacheKey(item: LoadedImageItem): string {
    return `${stripF8(item.name)}_${item.width}x${item.height}`;
  }

  private attachDepthMap(item: LoadedImageItem, map: DepthMapData): void {
    const refined = refineDepthWithGuidedFilter(map, item.source);
    if (item.depthTex) this.renderer.deleteDepthTexture(item.depthTex);
    item.depthMap = refined;
    item.depthTex = this.renderer.createDepthTexture(refined);
    this.notifyUi();
  }

  private async tryLoadCachedOrAutoDepth(item: LoadedImageItem): Promise<void> {
    if (item.depthMap && item.depthTex) return;
    if (item.depthMap && !item.depthTex) {
      item.depthTex = this.renderer.createDepthTexture(item.depthMap);
      this.notifyUi();
      return;
    }
    const key = this.getDepthCacheKey(item);
    const cached = await this.depthService.loadCached(key);
    if (cached) {
      this.attachDepthMap(item, cached);
      return;
    }
    if (this.depthSettings.enabled && this.depthSettings.autoEstimate && this.currentImage === item) {
      if (this.depthBusy) {
        // Queue the newly switched image so it runs immediately once the in-flight inference finishes
        this.depthPendingItem = item;
      } else {
        await this.estimateCurrentImageDepth(false);
      }
    }
  }

  async estimateCurrentImageDepth(forceRecompute = false): Promise<boolean> {
    const item = this.currentImage;
    if (!item) return false;
    if (this.depthBusy) {
      this.depthPendingItem = item;
      return false;
    }
    // Re-enable master switch when user explicitly asks to analyze depth
    if (!this.depthSettings.enabled) {
      this.depthSettings.enabled = true;
      saveDepthSettingsLocal(this.depthSettings);
    }
    // Once user explicitly runs depth analysis, auto-enable switching continuity unless they manually turned it off
    if (!this.depthSettings.autoEstimate && !this.depthSettings.autoEstimateManualOff) {
      this.depthSettings.autoEstimate = true;
      saveDepthSettingsLocal(this.depthSettings);
    }
    this.depthBusy = true;
    if (this.depthPendingItem === item) this.depthPendingItem = null;
    this.notifyUi();
    try {
      const map = await this.depthService.estimate(item.source, this.getDepthCacheKey(item), {
        remoteHost: this.depthSettings.remoteHost,
        dtype: this.depthSettings.dtype,
        preferWebGPU: this.depthSettings.preferWebGPU,
        gpuPreference: this.ini.gpuPreference,
        forceRecompute,
      });
      this.attachDepthMap(item, map);
      if (this.currentImage === item) {
        const tag = map.backend === 'cache' ? t('depthDlg.tagCache') : `${map.backend.toUpperCase()} ${Math.round(map.elapsedMs)}ms`;
        this.showOsd(t('osd.depthReady', { tag }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showOsd(t('osd.depthError', { msg: msg.slice(0, 40) }));
      return false;
    } finally {
      this.depthBusy = false;
      this.notifyUi();
      // If user switched images while busy, automatically process the latest active image now
      const next = this.depthPendingItem ?? (this.depthSettings.enabled && this.depthSettings.autoEstimate ? this.currentImage : null);
      this.depthPendingItem = null;
      if (
        next &&
        next === this.currentImage &&
        next !== item &&
        !next.depthMap &&
        this.depthSettings.enabled &&
        this.depthSettings.autoEstimate
      ) {
        void this.tryLoadCachedOrAutoDepth(next);
      }
    }
  }

  async importDepthPngForCurrentImage(file: File): Promise<boolean> {
    const item = this.currentImage;
    if (!item) return false;
    let loadedUrl: string | undefined;
    try {
      const { img, objectUrl } = await loadImageFromFile(file);
      loadedUrl = objectUrl;
      const map = imageToDepthMap(img);
      this.attachDepthMap(item, map);
      await this.depthService.saveCached(this.getDepthCacheKey(item), map);
      this.showOsd(t('osd.depthImported', { name: file.name }));
      return true;
    } catch (err) {
      this.reportImageImportError(file.name, err);
      return false;
    } finally {
      if (loadedUrl) URL.revokeObjectURL(loadedUrl);
    }
  }

  exportCurrentDepthPng(): void {
    const item = this.currentImage;
    if (!item?.depthMap) return;
    const url = depthMapToPngDataUrl(item.depthMap);
    const a = document.createElement('a');
    a.download = `${stripF8(item.name).replace(/\.[^.]+$/, '')}_depth.png`;
    a.href = url;
    a.click();
    this.showOsd(t('osd.depthExported'));
  }

  saveDepthSettings(): void {
    saveDepthSettingsLocal(this.depthSettings);
    this.notifyUi();
  }

  setCurrentDepthOffset(val: number): void {
    const clamped = clamp(Math.round(val * 100) / 100, -0.25, 0.25);
    this.depthSettings.depthOffset = clamped;
    const item = this.currentImage;
    if (item) {
      const key = stripF8(item.name);
      const existing = this.holesMap.get(key);
      if (existing) {
        existing.depthOffset = clamped;
      } else {
        this.holesMap.set(key, {
          x: this.primaryHole.x,
          y: this.primaryHole.y,
          color: this.primaryHole.color
            ? { c1: [...this.primaryHole.color.c1] as RGB, c2: [...this.primaryHole.color.c2] as RGB }
            : undefined,
          depthOffset: clamped,
          extras: this.extraHoles.map((p) => ({
            x: p.x,
            y: p.y,
            color: p.color
              ? { c1: [...p.color.c1] as RGB, c2: [...p.color.c2] as RGB }
              : undefined,
          })),
        });
      }
      saveHolesLocal(this.holesMap);
    }
    saveDepthSettingsLocal(this.depthSettings);
    this.notifyUi();
  }

  setDepthEnabled(enabled: boolean): void {
    this.depthSettings.enabled = enabled;
    if (!enabled) {
      this.depthShakeUvX = 0;
      this.depthShakeUvY = 0;
      this.depthShakePulse = 0;
      this.depthPlaneHolding = false;
      this.depthPlaneHoldFrames = 0;
      this.depthPlaneAlpha = 0;
      this.depthPendingItem = null;
    }
    saveDepthSettingsLocal(this.depthSettings);
    this.showOsd(enabled ? t('osd.depthEnabled') : t('osd.depthDisabled'));
    this.notifyUi();
    if (enabled && this.currentImage && !this.currentImage.depthMap) {
      void this.tryLoadCachedOrAutoDepth(this.currentImage);
    }
  }

  toggleDepthEnabled(): void {
    this.setDepthEnabled(!this.depthSettings.enabled);
  }

  setDepthPlanePreview(active: boolean): void {
    this.depthPlaneHolding = active;
    if (active) {
      this.depthPlaneHoldFrames = Math.max(this.depthPlaneHoldFrames, 12);
    } else {
      this.depthPlaneHoldFrames = Math.min(this.depthPlaneHoldFrames, 10);
    }
  }

  pulseDepthPlanePreview(frames = 26): void {
    this.depthPlaneHoldFrames = Math.max(this.depthPlaneHoldFrames, frames);
  }

  getDepthAtWorld(wx: number, wy: number): number {
    const item = this.currentImage;
    if (!item?.depthMap || item.width <= 0 || item.height <= 0) return 0.5;
    const u = clamp(wx / item.width, 0, 1);
    const v = clamp(wy / item.height, 0, 1);
    return sampleDepthBilinear(item.depthMap, u, v);
  }

  getPrimaryHoleDepth(): number {
    return this.getDepthAtWorld(this.primaryHole.x, this.primaryHole.y);
  }

  hasCurrentDepthMap(): boolean {
    return Boolean(this.currentImage?.depthMap && this.currentImage?.depthTex);
  }

  isDepthEffectActive(): boolean {
    return Boolean(this.depthSettings.enabled && this.hasCurrentDepthMap());
  }

  nextImage(): void {
    if (this.images.length <= 1) return;
    this.selectImage(this.curImgIndex + 1, false);
  }

  prevImage(): void {
    if (this.images.length <= 1) return;
    this.selectImage(this.curImgIndex - 1, false);
  }

  toggleF8Foreground(): void {
    const item = this.currentImage;
    if (!item) return;
    this.touka = !this.touka;
    if (this.touka) {
      this.ensureChromaTex(item);
      if (!item.name.includes('[F8]')) {
        const dot = item.name.lastIndexOf('.');
        item.name = dot >= 0 ? `${item.name.slice(0, dot)}[F8]${item.name.slice(dot)}` : `${item.name}[F8]`;
      }
      this.showOsd(t('osd.f8On'));
    } else {
      item.name = stripF8(item.name);
      this.showOsd(t('osd.f8Off'));
    }
    this.updateDocumentTitle();
    this.notifyUi();
  }

  cycleBackground(): void {
    if (this.backgrounds.length === 0) return;
    this.curBgIndex = (this.curBgIndex + 1) % this.backgrounds.length;
    this.saveSessionState();
    this.showOsd(t('osd.bgSwitched', { name: this.backgrounds[this.curBgIndex].name }));
    this.notifyUi();
  }

  removeImage(idx: number): boolean {
    if (this.images.length <= 1) return false;
    if (idx < 0 || idx >= this.images.length) return false;
    const removed = this.images.splice(idx, 1)[0];
    if (removed?.depthTex) this.renderer.deleteDepthTexture(removed.depthTex);
    if (removed?.objectUrl) URL.revokeObjectURL(removed.objectUrl);
    if (removed?.storageId) void deleteUserImageAsset(removed.storageId);
    const nextIdx = Math.min(this.curImgIndex, this.images.length - 1);
    this.selectImage(nextIdx, false, true);
    this.showOsd(t('osd.imgRemoved', { name: removed.name }));
    return true;
  }

  private updateDocumentTitle(): void {
    const item = this.currentImage;
    if (!item) return;
    document.title = `Fart Studio · ${stripF8(item.name)}`;
  }

  /** Sync WebGL backing buffer & view rect to the exact visible stage container size. */
  resizeStage(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.viewportW = w;
    this.viewportH = h;
    this.renderer.resize(w, h);
    this.updateView(this.imgScale);
  }

  private getBaseView(): ViewRect {
    const item = this.currentImage;
    const rect = this.renderer.canvas.getBoundingClientRect();
    const portW = Math.max(1, rect.width > 1 ? rect.width : this.viewportW);
    const portH = Math.max(1, rect.height > 1 ? rect.height : this.viewportH);
    if (!item) {
      return { x: 0, y: 0, w: portW, h: portH };
    }

    let vx = 0;
    let vy = 0;
    let imgW = item.width;
    let imgH = item.height;

    if (imgW / imgH > portW / portH) {
      imgH = (imgW / portW) * portH;
      vy = -(imgH - item.height) / 2;
    } else {
      imgW = (imgH / portH) * portW;
      vx = -(imgW - item.width) / 2;
    }
    return { x: vx, y: vy, w: imgW, h: imgH };
  }

  /** Fits and centers the image cleanly inside the visible stage area using pure camera zoom & pan. */
  updateView(scale: number): void {
    const base = this.getBaseView();
    const item = this.currentImage;
    if (!item) {
      this.currentView = base;
      this.renderer.setView(this.currentView);
      return;
    }

    const anchorX = item.width / 2;
    const anchorY = item.height / 2;
    const vw = base.w / scale;
    const vh = base.h / scale;
    const vx = base.x / scale + (1.0 - 1 / scale) * anchorX - this.deltaX;
    const vy = base.y / scale + (1.0 - 1 / scale) * anchorY - this.deltaY;

    this.currentView = { x: vx, y: vy, w: vw, h: vh };
    this.renderer.setView(this.currentView);
  }

  /** Zooms smoothly while keeping the world point under (clientX, clientY) locked in place. */
  zoomAtClient(nextScale: number, clientX: number, clientY: number): void {
    const clamped = clamp(Number(nextScale.toFixed(2)), GM.IMAGE_SCALE_MIN, GM.IMAGE_SCALE_MAX);
    const item = this.currentImage;
    const rect = this.renderer.canvas.getBoundingClientRect();
    if (!item || rect.width <= 1 || rect.height <= 1) {
      this.imgScale = clamped;
      this.updateView(this.imgScale);
      return;
    }

    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    const worldX = this.currentView.x + nx * this.currentView.w;
    const worldY = this.currentView.y + ny * this.currentView.h;

    const base = this.getBaseView();
    const anchorX = item.width / 2;
    const anchorY = item.height / 2;
    const newW = base.w / clamped;
    const newH = base.h / clamped;
    const unpannedX = base.x / clamped + (1.0 - 1 / clamped) * anchorX;
    const unpannedY = base.y / clamped + (1.0 - 1 / clamped) * anchorY;

    this.imgScale = clamped;
    this.deltaX = unpannedX - (worldX - nx * newW);
    this.deltaY = unpannedY - (worldY - ny * newH);
    this.updateView(this.imgScale);
  }

  /** Zooms directly centered on the primary emitter hole (smoothly re-centering image at scale <= 1). */
  zoomAroundHole(nextScale: number): void {
    const clamped = clamp(Number(nextScale.toFixed(2)), GM.IMAGE_SCALE_MIN, GM.IMAGE_SCALE_MAX);
    const item = this.currentImage;
    if (!item) {
      this.imgScale = clamped;
      this.updateView(this.imgScale);
      this.notifyUi();
      return;
    }

    const base = this.getBaseView();
    const anchorX = item.width / 2;
    const anchorY = item.height / 2;
    const newW = base.w / clamped;
    const newH = base.h / clamped;
    const unpannedX = base.x / clamped + (1.0 - 1 / clamped) * anchorX;
    const unpannedY = base.y / clamped + (1.0 - 1 / clamped) * anchorY;

    const blend = clamp((clamped - 1.0) / 0.4, 0, 1);
    const targetDeltaX = unpannedX - (this.primaryHole.x - newW / 2);
    const targetDeltaY = unpannedY - (this.primaryHole.y - newH / 2);

    this.imgScale = clamped;
    this.deltaX = targetDeltaX * blend;
    this.deltaY = targetDeltaY * blend;
    this.updateView(this.imgScale);
    this.notifyUi();
  }

  setZoom(nextScale: number): void {
    this.zoomAroundHole(nextScale);
  }

  resetView(): void {
    this.imgScale = 1.0;
    this.deltaX = 0;
    this.deltaY = 0;
    this.bgOffsetX = 0;
    this.bgOffsetY = 0;
    this.updateView(1.0);
    this.showOsd(t('osd.viewCentered'));
    this.notifyUi();
  }

  // --- OSD ---
  showOsd(text: string): void {
    if (!this.ini.showOsd) return;
    this.osd = { text, dispTime: this.roomSpeed * 1.5 };
  }

  // --- Hole Setting ---
  toggleSetHole(): void {
    if (!this.nowSetting) {
      this.startPlaceHole(false);
    } else {
      this.cancelPlaceHole();
    }
  }

  startPlaceHole(extra = false): void {
    this.settingExtraHole = extra;
    this.nowSetting = true;
    this.setHoleAlarm = -1;
    this.previewMarkers();
    this.showOsd(extra ? t('osd.placeExtra') : t('osd.placePrimary'));
    this.notifyUi();
  }

  cancelPlaceHole(): void {
    this.nowSetting = false;
    this.settingExtraHole = false;
    this.setHoleAlarm = -1;
    this.notifyUi();
  }

  private saveCurrentHoles(): void {
    const item = this.currentImage;
    if (!item) return;
    const key = stripF8(item.name);
    const prevDepthOffset = this.holesMap.get(key)?.depthOffset;
    this.holesMap.set(key, {
      x: this.primaryHole.x,
      y: this.primaryHole.y,
      color: this.primaryHole.color
        ? { c1: [...this.primaryHole.color.c1] as RGB, c2: [...this.primaryHole.color.c2] as RGB }
        : undefined,
      ...(typeof prevDepthOffset === 'number' && Number.isFinite(prevDepthOffset)
        ? { depthOffset: prevDepthOffset }
        : {}),
      extras: this.extraHoles.map((p) => ({
        x: p.x,
        y: p.y,
        color: p.color
          ? { c1: [...p.color.c1] as RGB, c2: [...p.color.c2] as RGB }
          : undefined,
      })),
    });
    saveHolesLocal(this.holesMap);
  }

  getHoleColor(holeIndex: number): HoleColorOverride | undefined {
    if (holeIndex === 0) return this.primaryHole.color;
    return this.extraHoles[holeIndex - 1]?.color;
  }

  setHoleColor(holeIndex: number, c1: RGB, c2: RGB): void {
    const target = holeIndex === 0 ? this.primaryHole : this.extraHoles[holeIndex - 1];
    if (!target) return;
    target.color = { c1: [...c1] as RGB, c2: [...c2] as RGB };
    this.saveCurrentHoles();
    this.notifyUi();
  }

  clearHoleColor(holeIndex: number): void {
    const target = holeIndex === 0 ? this.primaryHole : this.extraHoles[holeIndex - 1];
    if (!target) return;
    delete target.color;
    this.saveCurrentHoles();
    this.notifyUi();
  }

  clearAllHoleColors(): void {
    delete this.primaryHole.color;
    for (const ex of this.extraHoles) delete ex.color;
    this.saveCurrentHoles();
    this.showOsd(t('osd.clearedHoleColors'));
    this.notifyUi();
  }

  hasAnyHoleCustomColor(): boolean {
    if (this.primaryHole.color) return true;
    return this.extraHoles.some((ex) => Boolean(ex.color));
  }

  previewHoleMarker(holeIndex: number): void {
    if (holeIndex === 0) {
      this.markers.push({
        x: this.primaryHole.x + this.bgOffsetX,
        y: this.primaryHole.y + this.bgOffsetY,
        frame: 0,
        isExtra: false,
      });
    } else {
      const ex = this.extraHoles[holeIndex - 1];
      if (ex) {
        this.markers.push({
          x: ex.x + this.bgOffsetX,
          y: ex.y + this.bgOffsetY,
          frame: 0,
          isExtra: true,
        });
      }
    }
  }

  clearExtraHoles(): void {
    this.extraHoles = [];
    this.saveCurrentHoles();
    this.showOsd(t('osd.clearedExtraHoles'));
    this.notifyUi();
  }

  previewMarkers(): void {
    this.markers.push({
      x: this.primaryHole.x + this.bgOffsetX,
      y: this.primaryHole.y + this.bgOffsetY,
      frame: 0,
      isExtra: false,
    });
    for (const ex of this.extraHoles) {
      this.markers.push({
        x: ex.x + this.bgOffsetX,
        y: ex.y + this.bgOffsetY,
        frame: 0,
        isExtra: true,
      });
    }
  }

  private placeHoleAt(wx: number, wy: number): void {
    const item = this.currentImage;
    if (!item) return;
    const key = stripF8(item.name);
    const localX = wx - this.bgOffsetX;
    const localY = wy - this.bgOffsetY;

    if ((this.xHeld || this.settingExtraHole) && this.extraHoles.length < GM.EXTRA_HIP_HOLE_MAX) {
      this.extraHoles.push({ x: localX, y: localY });
      this.markers.push({ x: wx, y: wy, frame: 0, isExtra: true });
      this.showOsd(t('osd.addedExtraHole', { cur: this.extraHoles.length, max: GM.EXTRA_HIP_HOLE_MAX }));
    } else {
      this.primaryHole = { x: localX, y: localY, color: this.primaryHole.color };
      this.nowSetting = false;
      this.settingExtraHole = false;
      this.markers.push({ x: wx, y: wy, frame: 0, isExtra: false });
      this.showOsd(t('osd.updatedPrimaryHole'));
    }

    this.saveCurrentHoles();
    this.updateView(this.imgScale);
    this.notifyUi();
  }

  // --- Mode / Pattern / Triggering ---
  cycleMode(delta = 1): void {
    this.currentMode = ((this.currentMode + delta) % GM.EMIT_MODE_MAX + GM.EMIT_MODE_MAX) % GM.EMIT_MODE_MAX;
    this.lastGasName = getPatternName(this.currentMode, this.currentPattern);
    this.saveSessionState();
    this.notifyUi();
  }

  stepPattern(delta: 1 | -1): void {
    let p = this.currentPattern + delta;
    let m = this.currentMode;
    if (p >= GM.GAS_PATTERN_MAX) {
      p = 0;
      m = (m + 1) % GM.EMIT_MODE_MAX;
    } else if (p < 0) {
      p = GM.GAS_PATTERN_MAX - 1;
      m = (m - 1 + GM.EMIT_MODE_MAX) % GM.EMIT_MODE_MAX;
    }
    this.currentMode = m;
    this.currentPattern = p;
    this.lastGasName = getPatternName(m, p);
    this.saveSessionState();
    this.notifyUi();
  }

  triggerPatternPress(pattern: number): void {
    this.audio.unlockAndPredecode();
    this.ps.emitterStream(this.hipEm, -1, 0);
    const nextPat = clamp(pattern, 0, GM.GAS_PATTERN_MAX - 1);
    const changed = nextPat !== this.currentPattern;
    this.currentPattern = nextPat;
    this.emitParticle[this.currentPattern] = true;
    this.releaseAfterEmit[this.currentPattern] = false;
    this.lastGasName = getPatternName(this.currentMode, this.currentPattern);
    if (changed) this.saveSessionState();
    this.notifyUi();
  }

  triggerPatternRelease(pattern: number): void {
    if (this.emitParticle[pattern]) {
      // Latch press until next 30Hz step consumes it
      this.releaseAfterEmit[pattern] = true;
      return;
    }
    if (this.fartingTime > 0) this.fartingTime = 1;
  }

  clearAllEffects(): void {
    if (this.fartingTime > 0) this.fartingTime = 1;
    this.ps.clearParticles();
    this.ps2.clearParticles();
    this.audio.stopAll();
    this.showOsd(t('osd.clearedAll'));
  }

  toggleReverseShot(): void {
    this.reverseShot = !this.reverseShot;
    this.saveSessionState();
    this.showOsd(this.reverseShot ? t('osd.dirReverse') : t('osd.dirForward'));
    this.notifyUi();
  }

  toggleBlendMode(): void {
    this.partBlend = !this.partBlend;
    for (const pt of this.pts.allPtList) {
      this.registry.blend(pt, this.partBlend);
    }
    this.saveSessionState();
    this.showOsd(this.partBlend ? t('osd.blendAdditive') : t('osd.blendNormal'));
    this.notifyUi();
  }

  // --- Color Selector ---
  applyCustomColors(c1: RGB, c2: RGB): void {
    this.gasColor1 = [...c1];
    this.gasColor2 = [...c2];
    this.useCustomColor = true;
    for (const pt of this.pts.allPtList) {
      setPtColor2(this.registry, pt, c1, c2);
    }
    this.saveSessionState();
    this.notifyUi();
  }

  resetColors(): void {
    this.gasColor1 = [...DEFAULT_COLOR_1];
    this.gasColor2 = [...DEFAULT_COLOR_2];
    this.useCustomColor = false;
    for (const pt of this.pts.allPtList) {
      setPtColor(this.registry, pt);
    }
    this.saveSessionState();
    this.showOsd(t('osd.resetColors'));
    this.notifyUi();
  }

  // --- SE & Voice ---
  getCurrentSeCategory(): SoundCategoryKey {
    return this.modpatSound[this.currentMode * 10 + this.currentPattern] ?? 'small';
  }

  getCurrentSeLabel(): string {
    return getSoundCategoryLabel(this.getCurrentSeCategory());
  }

  setSeSourceMode(mode: SeSourceMode): void {
    this.synthConfig.mode = mode;
    saveSynthConfigLocal(this.synthConfig);
    const label = mode === 'synth' ? t('osd.srcSynth') : mode === 'mixed' ? t('osd.srcMixed') : t('osd.srcFiles');
    this.showOsd(label);
    this.notifyUi();
  }

  cycleSeSourceMode(): void {
    const order: SeSourceMode[] = ['synth', 'files', 'mixed'];
    const idx = order.indexOf(this.synthConfig.mode);
    this.setSeSourceMode(order[(idx + 1) % order.length]);
  }

  saveSynthConfig(): void {
    saveSynthConfigLocal(this.synthConfig);
    this.notifyUi();
  }

  getActiveSynthParams(): SynthParams {
    if (this.synthConfig.followCategory) {
      return getEffectiveCategoryRecipe(this.synthConfig, this.getCurrentSeCategory());
    }
    return resolveSynthParams(this.synthConfig.globalParams);
  }

  updateActiveSynthParams(next: SynthParams): void {
    const resolved = resolveSynthParams(next);
    if (this.synthConfig.followCategory) {
      this.synthConfig.categoryOverrides[this.getCurrentSeCategory()] = resolved;
    } else {
      this.synthConfig.globalParams = resolved;
    }
    saveSynthConfigLocal(this.synthConfig);
    this.notifyUi();
  }

  resetActiveSynthParams(): void {
    if (this.synthConfig.followCategory) {
      const cat = this.getCurrentSeCategory();
      delete this.synthConfig.categoryOverrides[cat];
      const def = DEFAULT_CATEGORY_RECIPES[cat] ?? DEFAULT_CATEGORY_RECIPES.medium;
      this.synthConfig.globalParams = { ...this.synthConfig.globalParams, seed: this.synthConfig.globalParams.seed };
      this.showOsd(`Reset Synth [${this.getCurrentSeLabel()}]: ${def.preset}`);
    } else {
      this.synthConfig.globalParams = resolveSynthParams({
        preset: this.synthConfig.globalParams.preset,
        seed: this.synthConfig.globalParams.seed,
      });
      this.showOsd(`Reset Synth Preset`);
    }
    saveSynthConfigLocal(this.synthConfig);
    this.notifyUi();
  }

  private playFartSe(category: SoundCategoryKey, pitchRange: number): number {
    const mode = this.synthConfig.mode;
    const hasFiles = this.audio.getSeCount(category) > 0;

    if (mode === 'files') {
      return this.audio.playSe(category, pitchRange);
    }
    if (mode === 'mixed' && hasFiles && Math.random() < 0.5) {
      return this.audio.playSe(category, pitchRange);
    }

    const base = this.synthConfig.followCategory
      ? getEffectiveCategoryRecipe(this.synthConfig, category)
      : resolveSynthParams(this.synthConfig.globalParams);

    const seed = this.synthConfig.randomSeedEachTrigger ? randomSeed() : base.seed;
    let pitch = base.pitch;
    if (this.synthConfig.randomSeedEachTrigger && pitchRange > 0) {
      const [pMin, pMax] = SYNTH_RANGES.pitch;
      const jitter = (Math.random() * 2 - 1) * (pitchRange > 0.35 ? 2.0 : 1.5);
      pitch = clamp(Math.round((pitch + jitter) * 10) / 10, pMin, pMax);
    }

    const { handle, result } = this.audio.playSynth({ ...base, seed, pitch });
    this.lastSynthSeed = result.seed;
    return handle;
  }

  stepSeCategory(delta: 1 | -1): void {
    const cur = this.getCurrentSeCategory();
    const idx = SOUND_CATEGORIES.findIndex((c) => c.key === cur);
    const nextIdx = ((idx + delta) % SOUND_CATEGORIES.length + SOUND_CATEGORIES.length) % SOUND_CATEGORIES.length;
    this.modpatSound[this.currentMode * 10 + this.currentPattern] = SOUND_CATEGORIES[nextIdx].key;
    saveModPatSoundLocal(this.modpatSound);
    this.notifyUi();
  }

  stepVoiceCategory(delta: 1 | -1): void {
    const maxV = this.ini.voiceCount;
    let v = this.currentVoice + delta;
    if (v > maxV) v = 0;
    if (v < 0) v = maxV;
    this.currentVoice = v;
    this.saveSessionState();
    this.notifyUi();
  }

  playCurrentVoice(): void {
    if (this.currentVoice <= 0) return;
    if (this.audio.isPlaying(this.prevVoiceSound)) return;
    this.audio.unlockAndPredecode();
    this.prevVoiceSound = this.audio.playVoice(
      this.currentVoice - 1,
      this.ini.voicePitchRandom ? 0.05 : 0.0,
    );
  }

  // --- AutoFire & Slideshow ---
  toggleAutoFire(): void {
    this.audio.unlockAndPredecode();
    if (this.autoEmit) {
      this.alm0 = 0;
      this.alm1 = 0;
      this.autoEmit = false;
      this.showOsd(t('osd.autoStop'));
    } else {
      this.autoEmit = true;
      this.slideshowAlarm = -1;
      this.alm0 = 5;
      this.showOsd(t('osd.autoStart'));
    }
    this.notifyUi();
  }

  toggleAutoChangeImage(): void {
    this.autoChangeImage = !this.autoChangeImage;
    this.fartCount = this.ini.countToChangeImage;
    this.notifyUi();
  }

  toggleSlideshow(): void {
    if (this.autoEmit) return;
    if (this.slideshowAlarm >= 0) {
      this.slideshowAlarm = -1;
      this.showOsd(t('osd.slideStop'));
    } else {
      this.slideshowAlarm = Math.round(this.roomSpeed * this.ini.slideshowInterval);
      this.showOsd(t('osd.slideStart'));
    }
    this.notifyUi();
  }

  // --- Memory ---
  toggleMemoryRecord(confirmOverwrite?: () => boolean): void {
    if (this.memoryMode === 0) {
      const m = this.memoryMaps[this.memoryArea];
      if (m.size > 0 && confirmOverwrite && !confirmOverwrite()) return;
      m.clear();
      this.memoryMode = 1;
      this.playCount = 0;
      this.showOsd(t('osd.recStart'));
    } else {
      this.stopMemory();
    }
    this.notifyUi();
  }

  toggleMemoryPlay(): void {
    this.audio.unlockAndPredecode();
    if (this.memoryMode === 0) {
      this.memoryMode = 2;
      this.playCount = 0;
      this.showOsd(t('osd.playStart'));
    } else {
      this.stopMemory();
    }
    this.notifyUi();
  }

  stopMemory(): void {
    if (this.memSpaceDown) {
      this.memSpaceDown = false;
      this.triggerPatternRelease(this.currentPattern);
    }
    this.memoryMode = 0;
    this.showOsd(t('osd.recStop'));
    this.notifyUi();
  }

  stepMemoryArea(delta: 1 | -1): void {
    if (this.memoryMode === 1) return;
    this.memoryArea = ((this.memoryArea + delta) % GM.MEMORY_AREA_MAX + GM.MEMORY_AREA_MAX) % GM.MEMORY_AREA_MAX;
    this.notifyUi();
  }

  // --- Shaker ---
  setShakeMode(mode: 0 | 1 | 2 | 3 | 4): void {
    this.shakable = mode;
    if (this.shakable !== 0) {
      // Preview shake directly via shakeAlarm without mutating fartingTime (no unintended particle burst)
      this.shakePreviewing = true;
      this.shakeAlarm = Math.max(6, Math.round(this.roomSpeed * 0.35));
    } else {
      this.shakePreviewing = false;
      this.shakeAlarm = -1;
      this.depthShakeUvX = 0;
      this.depthShakeUvY = 0;
      this.depthShakePulse = 0;
      this.bgOffsetX = 0;
      this.bgOffsetY = 0;
      this.updateView(this.imgScale);
    }
    this.saveSessionState();
    this.showOsd(t('osd.shakeMode', { mode: getShakeModeName(this.shakable) }));
    this.notifyUi();
  }

  cycleShakeMode(): void {
    this.setShakeMode(((this.shakable + 1) % 5) as 0 | 1 | 2 | 3 | 4);
  }

  setSeCategory(cat: SoundCategoryKey): void {
    this.modpatSound[this.currentMode * 10 + this.currentPattern] = cat;
    saveModPatSoundLocal(this.modpatSound);
    this.notifyUi();
  }

  async resetAllSettings(clearUploadedAssets = false): Promise<void> {
    clearAllLocalSettings();

    this.ini = { ...DEFAULT_INI };
    this.modpatSound = [...DEFAULT_MODPAT_SOUND];
    this.synthConfig = createDefaultSynthConfig();
    this.depthSettings = createDefaultDepthSettings();
    this.holesMap.clear();
    this.extraHoles = [];

    this.currentMode = 0;
    this.currentPattern = 1;
    this.lastGasName = getPatternName(0, 1);
    this.gasNumScale = 2.0;
    this.gasSizeScale = 2.0;
    this.gasSpeedScale = 2.0;
    this.gasAmountScale = 1.0;
    this.reverseShot = false;
    this.partBlend = false;
    for (const pt of this.pts.allPtList) {
      this.registry.blend(pt, false);
    }
    this.gasColor1 = [...DEFAULT_COLOR_1];
    this.gasColor2 = [...DEFAULT_COLOR_2];
    this.useCustomColor = false;
    for (const pt of this.pts.allPtList) {
      setPtColor(this.registry, pt);
    }
    this.shakable = 0;
    this.autoEmit = false;
    this.autoChangeImage = false;
    this.slideshowAlarm = -1;
    this.selectionRule = 'Random';
    this.audio.setVolume(1.0);
    this.audio.setMuted(false);
    this.currentVoice = 0;
    this.playVoiceWithEffect = false;
    this.nowSetting = false;
    this.settingExtraHole = false;

    if (clearUploadedAssets) {
      await clearAllUserAssets();
      const keptImages: LoadedImageItem[] = [];
      for (const img of this.images) {
        if (img.storageId) {
          if (img.depthTex) this.renderer.deleteDepthTexture(img.depthTex);
          if (img.objectUrl) URL.revokeObjectURL(img.objectUrl);
        } else {
          keptImages.push(img);
        }
      }
      if (keptImages.length > 0) {
        this.images = keptImages;
      }
      this.backgrounds = this.backgrounds.filter((b) => !b.storageId);
      this.curBgIndex = 0;
      this.renderer.deleteTexture('mouse_image');
      this.victimStatus = 0;
      this.renderer.canvas.style.cursor = 'default';
      this.audio.clearAllLoadedSounds();
    }

    this.applyParticleLimits();
    this.clearAllEffects();
    if (this.images.length > 0) {
      this.selectImage(0, false, true);
    }
    this.saveAllStateNow();
    this.showOsd(clearUploadedAssets ? t('osd.resetFactory') : t('osd.resetParams'));
    this.notifyUi();
  }

  // --- Zoom ---
  triggerOneShotZoom(): void {
    this.audio.unlockAndPredecode();
    this.superZooming = this.imgScale > 1.35 ? -1 : 1;
  }

  // --- Custom Mouse Cursor (I / Ctrl+I) ---
  cycleMouseImage(ctrl: boolean): void {
    if (!this.hasCustomMouseImage()) {
      this.victimStatus = 0;
      this.renderer.canvas.style.cursor = 'default';
      this.showOsd(t('osd.needMouseUpload'));
      this.notifyUi();
      return;
    }
    if (ctrl) {
      this.victimStatus = -1;
      this.showOsd(t('osd.mousePinned'));
    } else {
      this.victimStatus = (this.victimStatus + 1) % 5;
      if (this.victimStatus === 0) {
        this.renderer.canvas.style.cursor = 'default';
        this.showOsd(t('osd.mouseOff'));
      } else {
        const modeNames = ['', t('osd.mouseMode1'), t('osd.mouseMode2'), t('osd.mouseMode3'), t('osd.mouseMode4')];
        this.showOsd(t('osd.mouseMode', { mode: modeNames[this.victimStatus] || t('common.on') }));
      }
    }
    this.saveSessionState();
    this.notifyUi();
  }

  // --- Scales ---
  adjustScale(which: 'num' | 'size' | 'speed' | 'amount', delta: number): void {
    if (which === 'num') this.gasNumScale = clamp(+(this.gasNumScale + delta).toFixed(3), GM.GAS_NUM_SCALE_MIN, GM.GAS_NUM_SCALE_MAX);
    if (which === 'size') this.gasSizeScale = clamp(+(this.gasSizeScale + delta).toFixed(3), GM.GAS_SIZE_SCALE_MIN, GM.GAS_SIZE_SCALE_MAX);
    if (which === 'speed') this.gasSpeedScale = clamp(+(this.gasSpeedScale + delta).toFixed(3), GM.GAS_SPEED_SCALE_MIN, GM.GAS_SPEED_SCALE_MAX);
    if (which === 'amount') this.gasAmountScale = clamp(+(this.gasAmountScale + delta).toFixed(3), GM.GAS_AMOUNT_SCALE_MIN, GM.GAS_AMOUNT_SCALE_MAX);
    this.saveSessionState();
    this.notifyUi();
  }

  setScale(which: 'num' | 'size' | 'speed' | 'amount', val: number): void {
    if (Number.isNaN(val)) return;
    if (which === 'num') this.gasNumScale = clamp(val, GM.GAS_NUM_SCALE_MIN, GM.GAS_NUM_SCALE_MAX);
    if (which === 'size') this.gasSizeScale = clamp(val, GM.GAS_SIZE_SCALE_MIN, GM.GAS_SIZE_SCALE_MAX);
    if (which === 'speed') this.gasSpeedScale = clamp(val, GM.GAS_SPEED_SCALE_MIN, GM.GAS_SPEED_SCALE_MAX);
    if (which === 'amount') this.gasAmountScale = clamp(val, GM.GAS_AMOUNT_SCALE_MIN, GM.GAS_AMOUNT_SCALE_MAX);
    this.saveSessionState();
    this.notifyUi();
  }

  applyParticleLimits(): void {
    this.ini.minBurstParticles = clamp(
      Math.round(this.ini.minBurstParticles ?? DEFAULT_INI.minBurstParticles),
      0,
      30,
    );
    this.ps.setMaxParticles(this.ini.maxParticles);
    this.ps2.setMaxParticles(Math.max(500, Math.round(this.ini.maxParticles * 0.5)));
  }

  /**
   * Computes effective render scale for all particles (parent, shade, cloud):
   * - When scaleByResolution is ON, normalizes against 1920x1080 so lower-res images
   *   (like 1024x768) don't turn solid yellow and 4K images don't become tiny.
   * - Multiplied by user's tunable globalParticleScale slider.
   */
  getEffectiveParticleScale(): number {
    let resFactor = 1.0;
    const item = this.currentImage;
    if (this.ini.scaleByResolution && item && item.width > 0 && item.height > 0) {
      resFactor = Math.sqrt((item.width * item.height) / (1920 * 1080));
      resFactor = clamp(resFactor, 0.25, 3.5);
    }
    return clamp(this.ini.globalParticleScale * resFactor, 0.1, 6.0);
  }

  saveConfig(): void {
    this.applyParticleLimits();
    saveIniLocal(this.ini);
    this.notifyUi();
  }

  importSavFile(text: string): void {
    const parsed = parseSavText(text);
    for (const [k, v] of parsed.entries()) {
      const prev = this.holesMap.get(k);
      if (typeof prev?.depthOffset === 'number' && Number.isFinite(prev.depthOffset)) {
        v.depthOffset = prev.depthOffset;
      }
      this.holesMap.set(k, v);
    }
    saveHolesLocal(this.holesMap);
    this.selectImage(this.curImgIndex, false);
    this.showOsd(`Imported ${parsed.size} hole records`);
  }

  exportSavText(): string {
    return serializeSavText(this.holesMap);
  }

  importIniFile(text: string): void {
    this.ini = parseIniText(text, this.ini);
    this.applyParticleLimits();
    saveIniLocal(this.ini);
    this.showOsd('Imported INI settings');
    this.notifyUi();
  }

  exportIniText(): string {
    return serializeIniText(this.ini);
  }

  takeScreenshot(): void {
    const a = document.createElement('a');
    a.download = `FartStudio_${Date.now()}.png`;
    a.href = this.renderer.canvas.toDataURL('image/png');
    a.click();
    this.showOsd(t('osd.screenshotSaved'));
  }

  // --- Input Event Handlers ---
  handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }

    if (e.key === 'Control') this.ctrlHeld = true;
    if (e.key === 'x' || e.key === 'X') this.xHeld = true;

    // Numpad +/- zoom held
    if (e.code === 'NumpadAdd') { this.numpadPlusHeld = true; e.preventDefault(); return; }
    if (e.code === 'NumpadSubtract') { this.numpadMinusHeld = true; e.preventDefault(); return; }

    if (e.repeat) return;

    // Shift -> cycle mode
    if (e.key === 'Shift') {
      this.cycleMode(1);
      return;
    }

    // Delete -> clear all
    if (e.key === 'Delete') {
      this.clearAllEffects();
      return;
    }

    // Digits 0..9 (main & numpad)
    let digit = -1;
    if (e.code.startsWith('Digit')) digit = parseInt(e.code.slice(5), 10);
    else if (e.code.startsWith('Numpad') && e.code.length === 7) digit = parseInt(e.code.slice(6), 10);

    if (digit >= 0 && digit <= 9) {
      if (e.ctrlKey && this.memoryMode === 0 && digit < GM.MEMORY_AREA_MAX) {
        this.memoryArea = digit;
        this.memoryMode = 2;
        this.showOsd(t('osd.playMemorySlot', { num: digit + 1 }));
        this.notifyUi();
        e.preventDefault();
        return;
      }
      if (!this.nowSetting) {
        this.triggerPatternPress(digit);
      }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!this.nowSetting) this.triggerPatternPress(this.currentPattern);
      return;
    }

    // Arrows
    if (e.key === 'ArrowUp') { e.preventDefault(); this.nextImage(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); this.prevImage(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); this.stepPattern(1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); this.stepPattern(-1); return; }

    // Function keys
    if (e.key === 'F8') { e.preventDefault(); this.toggleF8Foreground(); return; }
    if (e.key === 'F9') { e.preventDefault(); this.takeScreenshot(); return; }
    if (e.key === 'F12' && e.ctrlKey && this.ini.debug >= 2) {
      e.preventDefault();
      this.emitSoul = !this.emitSoul;
      if (this.emitSoul) {
        this.debugMessage = 'SOUL DRAIN!!';
        this.showOsd('SOUL DRAIN!!');
      }
      this.notifyUi();
      return;
    }

    // Backspace: reset pan (and Vacuum when debug >= 2)
    if (e.key === 'Backspace') {
      this.deltaX = 0;
      this.deltaY = 0;
      this.updateView(this.imgScale);
      if (this.ini.debug >= 2) {
        this.backspaceHeld = true;
        this.emitAir = true;
        this.debugMessage = 'VACUUM!!';
        this.audio.unlockAndPredecode();
        this.audio.playEmbedded('vacuum');
        this.notifyUi();
      }
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 's' && !e.ctrlKey) { this.toggleSetHole(); return; }
    if (k === 'a' && !e.ctrlKey) { this.toggleAutoFire(); return; }
    if (k === 'c' && !e.ctrlKey) { this.toggleSlideshow(); return; }
    if (k === 'h' && !e.ctrlKey) { this.sidebarVisible = !this.sidebarVisible; this.notifyUi(); return; }
    if (k === 'r' && !e.ctrlKey) { this.toggleReverseShot(); return; }
    if (k === 'b' && !e.ctrlKey) { this.toggleBlendMode(); return; }
    if (k === 'w' && !e.ctrlKey) { this.cycleShakeMode(); return; }
    if (k === 'z' && !e.ctrlKey) { this.triggerOneShotZoom(); return; }
    if (k === 't' && !e.ctrlKey) { this.cycleBackground(); return; }
    if (k === 'i') { this.cycleMouseImage(e.ctrlKey); return; }
    if (k === 'v') {
      if (e.ctrlKey) this.stepVoiceCategory(1);
      else this.playCurrentVoice();
      return;
    }
    if (k === 'm') {
      if (e.ctrlKey) this.stepMemoryArea(1);
      else this.toggleMemoryRecord();
      return;
    }
    if (k === 'p' && !e.ctrlKey) { this.toggleMemoryPlay(); return; }
  }

  handleKeyUp(e: KeyboardEvent): void {
    if (e.key === 'Control') this.ctrlHeld = false;
    if (e.key === 'x' || e.key === 'X') this.xHeld = false;
    if (e.code === 'NumpadAdd') this.numpadPlusHeld = false;
    if (e.code === 'NumpadSubtract') this.numpadMinusHeld = false;
    if (e.key === 'Backspace') {
      this.backspaceHeld = false;
      this.emitAir = false;
    }

    let digit = -1;
    if (e.code.startsWith('Digit')) digit = parseInt(e.code.slice(5), 10);
    else if (e.code.startsWith('Numpad') && e.code.length === 7) digit = parseInt(e.code.slice(6), 10);

    if (digit >= 0 && digit <= 9) {
      if (!this.nowSetting) this.triggerPatternRelease(digit);
      return;
    }
    if (e.code === 'Space' && !this.nowSetting) {
      this.triggerPatternRelease(this.currentPattern);
    }
  }

  handleCanvasMouseMove(e: MouseEvent): void {
    if (this.nowMoving && this.globalMouseAvailable) {
      const rect = this.renderer.canvas.getBoundingClientRect();
      const dxScreen = e.clientX - this.panStartClientX;
      const dyScreen = e.clientY - this.panStartClientY;
      this.deltaX = this.panFromX + (dxScreen / Math.max(1, rect.width)) * this.currentView.w;
      this.deltaY = this.panFromY + (dyScreen / Math.max(1, rect.height)) * this.currentView.h;
      this.updateView(this.imgScale);
    }
    const w = this.renderer.clientToWorld(e.clientX, e.clientY);
    this.mouseWorldX = w.x;
    this.mouseWorldY = w.y;
  }

  handleCanvasMouseDown(e: MouseEvent): void {
    this.audio.unlockAndPredecode();
    const w = this.renderer.clientToWorld(e.clientX, e.clientY);
    this.mouseWorldX = w.x;
    this.mouseWorldY = w.y;

    if (e.button === 1) {
      // Middle mouse drag pan (pure camera pan, 1:1 tracking at any zoom)
      e.preventDefault();
      if (this.globalMouseAvailable) {
        this.nowMoving = true;
        this.panStartClientX = e.clientX;
        this.panStartClientY = e.clientY;
        this.panFromX = this.deltaX;
        this.panFromY = this.deltaY;
      }
      return;
    }

    if (e.button === 0) {
      if (this.nowSetting) {
        this.placeHoleAt(w.x, w.y);
      } else if (this.globalMouseAvailable) {
        this.triggerPatternPress(this.currentPattern);
      }
    } else if (e.button === 2) {
      this.rightMouseHeld = true;
      if (!this.nowSetting && this.globalMouseAvailable) {
        this.triggerPatternPress(this.currentPattern);
      }
    }
  }

  handleCanvasMouseUp(e: MouseEvent): void {
    if (e.button === 1) {
      this.nowMoving = false;
    } else if (e.button === 0) {
      if (!this.nowSetting) this.triggerPatternRelease(this.currentPattern);
    } else if (e.button === 2) {
      this.rightMouseHeld = false;
    }
  }

  handleCanvasWheel(e: WheelEvent): void {
    if (!this.globalMouseAvailable) return;
    e.preventDefault();
    const up = e.deltaY < 0;
    if (e.ctrlKey) {
      const nextScale = clamp(
        +(this.imgScale * (up ? 1.15 : 1 / 1.15)).toFixed(2),
        GM.IMAGE_SCALE_MIN,
        GM.IMAGE_SCALE_MAX,
      );
      this.zoomAtClient(nextScale, e.clientX, e.clientY);
      const w = this.renderer.clientToWorld(e.clientX, e.clientY);
      this.mouseWorldX = w.x;
      this.mouseWorldY = w.y;
      this.notifyUi();
    } else if (this.images.length > 1) {
      if (up) this.nextImage();
      else this.prevImage();
    }
  }

  // --- Mobile Touch Gestures (1-finger emit/aim/place hole, 2-finger pinch zoom & pan) ---
  handleCanvasTouchStart(e: TouchEvent): void {
    if (!this.globalMouseAvailable) return;
    e.preventDefault();
    this.audio.unlockAndPredecode();

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const w = this.renderer.clientToWorld(t.clientX, t.clientY);
      this.mouseWorldX = w.x;
      this.mouseWorldY = w.y;

      if (this.nowSetting) {
        this.placeHoleAt(w.x, w.y);
      } else {
        this.touchActiveEmit = true;
        this.triggerPatternPress(this.currentPattern);
      }
    } else if (e.touches.length >= 2) {
      if (this.touchActiveEmit) {
        this.touchActiveEmit = false;
        this.triggerPatternRelease(this.currentPattern);
      }
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      this.pinchStartDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      this.pinchStartScale = this.imgScale;
      this.pinchPrevClientX = (t0.clientX + t1.clientX) / 2;
      this.pinchPrevClientY = (t0.clientY + t1.clientY) / 2;
      this.nowMoving = true;
    }
  }

  handleCanvasTouchMove(e: TouchEvent): void {
    if (!this.globalMouseAvailable) return;
    e.preventDefault();

    if (e.touches.length === 1 && !this.nowMoving) {
      const t = e.touches[0];
      const w = this.renderer.clientToWorld(t.clientX, t.clientY);
      this.mouseWorldX = w.x;
      this.mouseWorldY = w.y;
    } else if (e.touches.length >= 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midClientX = (t0.clientX + t1.clientX) / 2;
      const midClientY = (t0.clientY + t1.clientY) / 2;

      const rect = this.renderer.canvas.getBoundingClientRect();
      const dxScreen = midClientX - this.pinchPrevClientX;
      const dyScreen = midClientY - this.pinchPrevClientY;
      this.deltaX += (dxScreen / Math.max(1, rect.width)) * this.currentView.w;
      this.deltaY += (dyScreen / Math.max(1, rect.height)) * this.currentView.h;
      this.updateView(this.imgScale);

      if (this.pinchStartDist > 0) {
        const nextScale = this.pinchStartScale * (dist / this.pinchStartDist);
        this.zoomAtClient(nextScale, midClientX, midClientY);
      }

      this.pinchPrevClientX = midClientX;
      this.pinchPrevClientY = midClientY;
      this.notifyUi();
    }
  }

  handleCanvasTouchEnd(e: TouchEvent): void {
    if (e.touches.length < 2) {
      this.nowMoving = false;
      this.pinchStartDist = 0;
    }
    if (e.touches.length === 0 && this.touchActiveEmit) {
      this.touchActiveEmit = false;
      if (!this.nowSetting) this.triggerPatternRelease(this.currentPattern);
    }
  }

  // --- Fixed 30Hz Step Update ---
  step(): void {
    const rs = this.roomSpeed;

    // 1. Begin Step: AutoFire alarms + Vacuum reset
    this.vacuumActive = false;
    this.stepAutoFire();

    // 2. Alarms: SetHole delayed activation + Slideshow + Shake end
    if (this.setHoleAlarm > 0) {
      this.setHoleAlarm--;
      if (this.setHoleAlarm === 0) {
        this.setHoleAlarm = -1;
        this.nowSetting = true;
        this.extraHoles = [];
        this.showOsd(t('osd.placePrimary'));
        this.notifyUi();
      }
    }

    if (this.autoEmit) {
      this.slideshowAlarm = -1;
    } else if (this.slideshowAlarm >= 0) {
      this.slideshowAlarm--;
      if (this.slideshowAlarm < 0) {
        this.nextImage();
        this.slideshowAlarm = Math.round(rs * this.ini.slideshowInterval);
      }
    }

    // 3. Zoom keyboard / one-shot animation (centered on emitter hole)
    const QUICK_ZOOM_TARGET = 2.6;
    if (this.numpadPlusHeld) {
      this.zoomAroundHole(this.imgScale + (this.ctrlHeld ? 0.1 : 0.05));
    }
    if (this.numpadMinusHeld) {
      this.zoomAroundHole(this.imgScale - (this.ctrlHeld ? 0.1 : 0.05));
    }
    if (this.superZooming === 1) {
      const next = this.imgScale * 1.25;
      if (next >= QUICK_ZOOM_TARGET) {
        this.superZooming = 0;
        this.zoomAroundHole(QUICK_ZOOM_TARGET);
      } else {
        this.zoomAroundHole(next);
      }
    } else if (this.superZooming === -1) {
      const next = this.imgScale * 0.78;
      if (next <= 1.0) {
        this.superZooming = 0;
        this.zoomAroundHole(1.0);
      } else {
        this.zoomAroundHole(next);
      }
    }

    // 4. Vacuum attractor (Right Mouse Held)
    if (this.rightMouseHeld) {
      this.vacuumActive = true;
      this.ps.attractorForce(this.vacuumAttr, 3.0, 2000, PsForce.QUADRATIC, true);
      this.ps.attractorPosition(this.vacuumAttr, this.mouseWorldX, this.mouseWorldY);
    }

    // 5. Sound level sample (once per step for synchro/shaker/HUD)
    this.lastSoundLevel = this.audio.getSoundLevel(this.prevFartSound);

    // 6. Sound & Voice triggers
    const triggeredThisStep = this.emitParticle[this.currentPattern];
    if (triggeredThisStep) {
      this.prevFartSound = this.playFartSe(
        this.getCurrentSeCategory(),
        this.ini.fartPitchRandom ? 0.3 : 0.0,
      );
      if (this.playVoiceWithEffect && this.currentVoice > 0) {
        this.playCurrentVoice();
      }
    } else if (this.fartingTime > GM.BURST_THRESH && !this.ini.synchroMode) {
      // Avoid stacking overlapping long synth buffers when an active synth sound is already playing
      const synthBusy = this.synthConfig.mode === 'synth' && this.audio.isPlaying(this.prevFartSound);
      if (!synthBusy && Math.random() * 10 < 1.0) {
        this.prevFartSound = this.playFartSe(this.getCurrentSeCategory(), 0.5);
      }
    }

    // 7. Synchro sustain
    if (this.ini.synchroMode && this.fartingTime <= 0 && this.audio.isPlaying(this.prevFartSound)) {
      this.fartingTime = 2;
    }

    // 8. Shaker
    this.stepShaker();

    // 9. Update emitter regions with current bgOffsetX/Y
    const mainX = this.primaryHole.x + this.bgOffsetX;
    const mainY = this.primaryHole.y + this.bgOffsetY;
    this.ps.emitterRegion(this.hipEm, mainX - 1, mainX + 1, mainY - 1, mainY + 1, PsShape.RECTANGLE, PsDistr.LINEAR);
    for (let i = 0; i < GM.EXTRA_HIP_HOLE_MAX; i++) {
      const ex = this.extraHoles[i];
      if (ex) {
        const exX = ex.x + this.bgOffsetX;
        const exY = ex.y + this.bgOffsetY;
        this.ps.emitterRegion(this.hipEmEx[i], exX - 1, exX + 1, exY - 1, exY + 1, PsShape.RECTANGLE, PsDistr.LINEAR);
      }
    }

    // 10. Gas emission
    this.stepGasEmit(mainX, mainY);

    // 11. Extra particle generator (Debug >= 2)
    this.stepExtraParticles();

    // 12. Memory recording & playback
    this.stepMemory();

    // 13. Custom mouse image
    if (!this.globalMouseAvailable && this.victimStatus > 0) {
      this.victimStatus = 0;
      this.renderer.canvas.style.cursor = 'default';
    }
    if (this.victimStatus > 0) {
      this.victimPosX = this.mouseWorldX;
      this.victimPosY = this.mouseWorldY;
      this.renderer.canvas.style.cursor = 'none';
    } else if (this.victimStatus === 0) {
      this.renderer.canvas.style.cursor = this.nowSetting ? 'crosshair' : 'default';
    }

    // 14. Marker animations (32 frames -> auto-destroy)
    for (let i = this.markers.length - 1; i >= 0; i--) {
      this.markers[i].frame++;
      if (this.markers[i].frame >= 32) this.markers.splice(i, 1);
    }

    // 15. OSD decay & virtual depth-plane preview fade
    if (this.osd) {
      this.osd.dispTime--;
      if (this.osd.dispTime < 0) this.osd = null;
    }
    if (this.depthPlaneHolding || this.depthPlaneHoldFrames > 0) {
      if (!this.depthPlaneHolding && this.depthPlaneHoldFrames > 0) {
        this.depthPlaneHoldFrames--;
      }
      this.depthPlaneAlpha = Math.min(1, this.depthPlaneAlpha + 0.25);
    } else if (this.depthPlaneAlpha > 0) {
      this.depthPlaneAlpha = Math.max(0, this.depthPlaneAlpha - 0.09);
    }

    // 16. End Step: Vacuum off + fartingTime decrement
    if (!this.vacuumActive) {
      this.ps.attractorForce(this.vacuumAttr, 0, 0, PsForce.LINEAR, true);
    }
    if (this.fartingTime <= 0) {
      this.ps.emitterStream(this.hipEm, -1, 0);
    } else {
      this.fartingTime -= 1;
    }

    // 17. Update particle systems
    this.ps.update();
    if (this.ini.debug >= 2 || this.ps2.count > 0) {
      this.ps2.update();
    }
  }

  private stepGasEmit(hipx: number, hipy: number): void {
    const dx = this.mouseWorldX - hipx;
    const dy = this.mouseWorldY - hipy;
    let gasDir = (Math.atan2(-dy, dx) * 180) / Math.PI;
    if (gasDir < 0) gasDir += 360;
    if (this.reverseShot) gasDir = (gasDir + 180) % 360;
    const gs = Math.hypot(dx, dy) * this.gasSpeedScale * this.imgScale;

    let check = false;
    for (let i = 0; i < GM.GAS_PATTERN_MAX; i++) {
      if (this.emitParticle[i]) {
        check = true;
        break;
      }
    }

    const res = prepareModePattern(
      this.registry,
      this.pts,
      this.currentMode,
      this.currentPattern,
      gasDir,
      gs,
    );

    if (check) {
      this.fartingTime = res.baseTime * this.gasAmountScale;
    }

    if (this.fartingTime > 0) {
      this.lastGasName = res.gasName;
      this.debugMessage = res.gasName;

      // Pop in LIFO order matching ds_stack
      const hasDepth = this.isDepthEffectActive();
      const holeD = this.getPrimaryHoleDepth();
      const mouseD = this.getDepthAtWorld(this.mouseWorldX - this.bgOffsetX, this.mouseWorldY - this.bgOffsetY);
      const drift = this.depthSettings.depthDrift;
      const baseMainZ = clamp(holeD + this.depthSettings.depthOffset, 0.02, 0.98);
      const baseMainVz = hasDepth ? ((mouseD - holeD) * 0.015 + 0.0025) * drift : 0;
      const zSpread = hasDepth ? 0.018 + 0.045 * drift : 0.01;

      const minBurst = clamp(
        Math.round(this.ini.minBurstParticles ?? DEFAULT_INI.minBurstParticles),
        0,
        30,
      );

      // Compute audio-reactive multiplier without starving opening bursts, quiet sneaky sounds, or silent file pools
      let synchroMul = 1.0;
      if (this.ini.synchroMode) {
        const soundActive = this.audio.isPlaying(this.prevFartSound);
        if (check) {
          synchroMul = Math.max(this.lastSoundLevel, 0.75);
        } else if (soundActive) {
          synchroMul = Math.max(this.lastSoundLevel, minBurst > 0 ? 0.3 : 0.01);
        } else {
          synchroMul = 1.0;
        }
      }

      if (check) {
        this.emitCarry.length = 0;
      }

      const itemCount = res.items.length;
      const rates = new Array<number>(itemCount);
      let totalRate = 0;
      for (let i = 0; i < itemCount; i++) {
        const r = Math.max(0, res.items[i].baseNum * this.gasNumScale * synchroMul);
        rates[i] = r;
        totalRate += r;
      }

      // Sustained emission floor so low-rate patterns (e.g. 0-7/0-8/0-9/2-5/2-9/4-4/4-6) never go dry while held
      if (minBurst > 0 && itemCount > 0) {
        const minSustainedRate = Math.max(0.2, minBurst * 0.05);
        if (totalRate < minSustainedRate) {
          if (totalRate > 1e-6) {
            const scale = minSustainedRate / totalRate;
            for (let i = 0; i < itemCount; i++) rates[i] *= scale;
          } else {
            const each = minSustainedRate / itemCount;
            for (let i = 0; i < itemCount; i++) rates[i] = each;
          }
        }
      }

      // Convert per-frame rates into counts (deterministic fractional carry avoids zero-emission droughts)
      const counts = new Array<number>(itemCount).fill(0);
      let totalCount = 0;
      for (let i = 0; i < itemCount; i++) {
        const rate = rates[i];
        let c: number;
        if (rate >= 1) {
          c = Math.ceil(rate);
          this.emitCarry[i] = 0;
        } else if (minBurst > 0) {
          const acc = (this.emitCarry[i] ?? 0) + rate;
          c = Math.floor(acc);
          this.emitCarry[i] = acc - c;
        } else {
          c = rate > 0 ? -Math.ceil(1.0 / Math.max(rate, 0.0001)) : 0;
        }
        counts[i] = c;
        if (c > 0) totalCount += c;
      }

      // Guaranteed opening burst floor on every trigger (even quick taps or quiet sneaky presets)
      if (check && minBurst > 0 && itemCount > 0 && totalCount < minBurst) {
        let deficit = minBurst - totalCount;
        const order = res.items
          .map((it, idx) => ({ idx, weight: Math.max(0.001, it.baseNum) }))
          .sort((a, b) => b.weight - a.weight);

        for (const entry of order) {
          if (deficit <= 0) break;
          if (counts[entry.idx] <= 0) {
            counts[entry.idx] += 1;
            deficit -= 1;
          }
        }

        if (deficit > 0) {
          const totalWeight = order.reduce((acc, e) => acc + e.weight, 0);
          let assigned = 0;
          const extras = order.map((entry) => {
            const exact = (deficit * entry.weight) / totalWeight;
            const whole = Math.floor(exact);
            assigned += whole;
            return { idx: entry.idx, whole, frac: exact - whole };
          });
          for (const e of extras) {
            counts[e.idx] += e.whole;
          }
          let rem = deficit - assigned;
          extras.sort((a, b) => b.frac - a.frac);
          for (let k = 0; rem > 0 && k < extras.length; k++, rem--) {
            counts[extras[k].idx] += 1;
          }
        }
      }

      for (let idx = res.items.length - 1; idx >= 0; idx--) {
        const { ptId } = res.items[idx];
        const shotNum = counts[idx];
        const baseSizeIncr = this.pts.sizeIncrByPt.get(ptId) ?? 0.06;
        this.registry.size(ptId, 0.25, 0.25, baseSizeIncr * this.gasSizeScale, 0);
        if (shotNum === 0) continue;

        const colorable = this.allPtSet.has(ptId);

        // Primary hole burst with 3D depth & optional per-hole color override
        this.ps.spawnDepth = baseMainZ;
        this.ps.spawnVz = baseMainVz;
        this.ps.spawnZSpread = zSpread;
        if (colorable && this.primaryHole.color) {
          this.ps.spawnColor1 = this.primaryHole.color.c1;
          this.ps.spawnColor2 = this.primaryHole.color.c2;
        } else {
          this.ps.spawnColor1 = null;
          this.ps.spawnColor2 = null;
        }
        this.ps.emitterBurst(this.hipEm, ptId, shotNum);

        // Multi-hole bursts (each extra hole supports its own 3D depth & custom smoke color)
        for (let hi = 0; hi < this.extraHoles.length; hi++) {
          const ex = this.extraHoles[hi];
          const exX = ex.x + this.bgOffsetX;
          const exY = ex.y + this.bgOffsetY;
          let exDir = (Math.atan2(-(this.mouseWorldY - exY), this.mouseWorldX - exX) * 180) / Math.PI;
          if (exDir < 0) exDir += 360;
          if (this.reverseShot) exDir = (exDir + 180) % 360;
          if (res.exRange !== 0) {
            this.registry.direction(ptId, exDir - res.exRange, exDir + res.exRange, 0, 0);
          }
          const exD = this.getDepthAtWorld(ex.x, ex.y);
          this.ps.spawnDepth = clamp(exD + this.depthSettings.depthOffset, 0.02, 0.98);
          this.ps.spawnVz = hasDepth ? ((mouseD - exD) * 0.015 + 0.0025) * drift : 0;
          if (colorable && ex.color) {
            this.ps.spawnColor1 = ex.color.c1;
            this.ps.spawnColor2 = ex.color.c2;
          } else {
            this.ps.spawnColor1 = null;
            this.ps.spawnColor2 = null;
          }
          this.ps.emitterBurst(this.hipEmEx[hi], ptId, shotNum);
        }
      }
      this.ps.spawnColor1 = null;
      this.ps.spawnColor2 = null;

      const shouldCut = this.releaseAfterEmit[this.currentPattern];
      this.emitParticle.fill(false);
      this.releaseAfterEmit.fill(false);
      if (shouldCut && this.fartingTime > GM.BURST_THRESH) {
        this.fartingTime = 1;
      }
    } else {
      this.emitCarry.length = 0;
    }
  }

  private stepAutoFire(): void {
    const rs = this.roomSpeed;
    const intMin = this.ini.intervalMin * rs;
    const intMax = this.ini.intervalMax * rs;
    const emitMin = this.ini.emitTimeMin * rs;
    const emitMax = this.ini.emitTimeMax * rs;

    if (this.alm0 === 0 && this.autoEmit) {
      if (this.selectionRule === 'AllRandom') {
        this.currentPattern = Math.floor(Math.random() * GM.GAS_PATTERN_MAX);
        this.currentMode = Math.floor(Math.random() * GM.EMIT_MODE_MAX);
      } else if (this.selectionRule === 'Random') {
        this.currentPattern = Math.floor(Math.random() * GM.GAS_PATTERN_MAX);
      }
      if (this.autoChangeImage) this.fartCount -= 1;
      this.emitParticle[this.currentPattern] = true;
      this.alm1 = Math.random() * Math.max(0, emitMax - emitMin) + emitMin;
      this.notifyUi();
    }

    if (this.alm1 === 0) {
      if (this.ini.synchroMode && this.audio.isPlaying(this.prevFartSound)) {
        this.alm1 = 10;
      } else if (this.autoEmit) {
        this.fartingTime = 0;
        if (this.autoChangeImage && this.fartCount <= 0) {
          this.fartCount = this.ini.countToChangeImage;
          this.alm2 = intMin;
        } else {
          this.alm0 = Math.random() * Math.max(0, intMax - intMin) + intMin;
        }
      }
    }

    if (this.alm2 === 0 && this.autoEmit) {
      this.nextImage();
      this.alm0 = Math.random() * Math.max(0, intMax - intMin) + intMin;
    }

    if (this.alm0 >= -1) this.alm0 = Math.ceil(this.alm0 - 1);
    if (this.alm1 >= -1) this.alm1 = Math.ceil(this.alm1 - 1);
    if (this.alm2 >= -1) this.alm2 = Math.ceil(this.alm2 - 1);
  }

  private stepShaker(): void {
    const rs = this.roomSpeed;
    const item = this.currentImage;
    const useDepthShake = Boolean(
      this.depthSettings.enabled && this.depthSettings.depthShakeEnabled && item?.depthTex && this.renderer.isWebGL,
    );

    if (this.fartingTime > 0 && this.shakeAlarm === -1 && this.shakable !== 0) {
      this.shakePreviewing = false;
      this.shakeAlarm = Math.round(this.fartingTime + rs / 5);
    } else if (this.fartingTime <= 0 && !this.shakePreviewing && this.shakeAlarm > rs / 2 && this.shakable !== 0) {
      this.shakeAlarm = Math.round(rs / 4);
    }

    if (this.shakeAlarm > 0) {
      const lvl = this.shakePreviewing ? Math.max(this.lastSoundLevel, 0.72) : this.lastSoundLevel;
      const spd = this.ini.shakeSpeed;
      const pwr = this.ini.shake;
      let nvalue: number;
      let svalue: number;
      let svalue2: number;

      if (this.ini.shakeSynchro) {
        nvalue = Math.sin(this.shakeAlarm * (Math.PI / 2) * spd * lvl) * (1 + pwr / 100);
        svalue = Math.sin(Math.random() * this.shakeAlarm * (Math.PI / 2) * spd * lvl) * pwr * lvl;
        svalue2 = Math.sin(Math.random() * this.shakeAlarm * (Math.PI / 2) * spd * lvl) * pwr * lvl;
      } else {
        nvalue = Math.sin(this.shakeAlarm * (Math.PI / 2) * spd) * pwr;
        svalue = Math.sin(Math.random() * this.shakeAlarm * (Math.PI / 2) * spd) * pwr;
        svalue2 = Math.sin(Math.random() * this.shakeAlarm * (Math.PI / 2) * spd) * pwr;
      }

      if (useDepthShake && item) {
        // Depth-aware localized elastic shake: background remains rock-solid!
        const invW = 1 / Math.max(1, item.width);
        const invH = 1 / Math.max(1, item.height);
        const pulseScale = this.depthSettings.shakePulse;
        const ampNorm = this.ini.shakeSynchro
          ? clamp((pwr / 12) * lvl, 0, 2.5)
          : clamp(pwr / 15, 0, 2.5);
        const pulseWave = Math.sin(this.shakeAlarm * (Math.PI / 2) * Math.max(0.25, spd)) * ampNorm * pulseScale;

        this.bgOffsetX = 0;
        this.bgOffsetY = 0;
        if (this.shakable === 1) {
          this.depthShakeUvX = 0;
          this.depthShakeUvY = svalue * invH * 1.45;
          this.depthShakePulse = Math.abs(pulseWave) * 0.45;
        } else if (this.shakable === 2) {
          this.depthShakeUvX = svalue * invW * 1.45;
          this.depthShakeUvY = 0;
          this.depthShakePulse = Math.abs(pulseWave) * 0.45;
        } else if (this.shakable === 3) {
          // Pure localized radial elastic pressure-pulse bulge around the hole!
          this.depthShakeUvX = 0;
          this.depthShakeUvY = 0;
          this.depthShakePulse = pulseWave * 1.35;
        } else if (this.shakable === 4) {
          this.depthShakeUvX = svalue * invW * 1.35;
          this.depthShakeUvY = svalue2 * invH * 1.35;
          this.depthShakePulse = pulseWave * 0.85;
        }
      } else {
        // Classic rigid whole-image shake fallback when no depth map is present
        this.depthShakeUvX = 0;
        this.depthShakeUvY = 0;
        this.depthShakePulse = 0;
        if (this.shakable === 1) {
          this.bgOffsetX = 0;
          this.bgOffsetY = svalue;
        } else if (this.shakable === 2) {
          this.bgOffsetX = svalue;
          this.bgOffsetY = 0;
        } else if (this.shakable === 3) {
          const sz = this.imgScale * (1 + nvalue / 100);
          this.updateView(Math.max(0.1, sz));
        } else if (this.shakable === 4) {
          this.bgOffsetX = svalue;
          this.bgOffsetY = svalue2;
        }
      }

      this.shakeAlarm--;
      if (this.shakeAlarm === 0) {
        this.shakeAlarm = -1;
        this.shakePreviewing = false;
        this.depthShakeUvX = 0;
        this.depthShakeUvY = 0;
        this.depthShakePulse = 0;
        this.bgOffsetX = 0;
        this.bgOffsetY = 0;
        this.updateView(this.imgScale);
      }
    } else {
      this.depthShakeUvX = 0;
      this.depthShakeUvY = 0;
      this.depthShakePulse = 0;
      this.bgOffsetX = 0;
      this.bgOffsetY = 0;
    }
  }

  private stepMemory(): void {
    const maxFrames = Math.max(1, Math.round(this.ini.memoryTime * this.roomSpeed));
    if (this.memoryMode === 1) {
      if (this.fartingTime !== 0) {
        this.memoryMaps[this.memoryArea].set(
          this.playCount,
          this.currentMode * 100 + this.currentPattern,
        );
      }
      this.playCount++;
      if (this.playCount >= maxFrames) {
        this.playCount = 0;
        this.memoryMode = 0;
        this.notifyUi();
      }
    } else if (this.memoryMode === 2) {
      const m = this.memoryMaps[this.memoryArea];
      if (m.has(this.playCount)) {
        const fid = m.get(this.playCount)!;
        this.currentMode = Math.floor(fid / 100);
        this.currentPattern = fid % 100;
        this.triggerPatternPress(this.currentPattern);
        this.memSpaceDown = true;
      } else if (this.memSpaceDown) {
        this.memSpaceDown = false;
        this.triggerPatternRelease(this.currentPattern);
      }
      this.playCount++;
      if (this.playCount >= maxFrames) {
        this.playCount = 0;
        if (this.memSpaceDown) {
          this.memSpaceDown = false;
          this.triggerPatternRelease(this.currentPattern);
        }
      }
    }
  }

  private stepExtraParticles(): void {
    if (this.ini.debug < 2) return;
    const item = this.currentImage;
    if (!item) return;

    if (this.backspaceHeld) {
      if (Math.random() * 100 < this.gasSpeedScale + this.gasNumScale) {
        this.audio.playEmbedded('vacuum');
      }
    }

    const hw = item.width / 2;
    const hh = item.height / 2;
    this.ps2.emitterRegion(
      this.extraEm,
      this.mouseWorldX - hw,
      this.mouseWorldX + hw,
      this.mouseWorldY - hh,
      this.mouseWorldY + hh,
      PsShape.RECTANGLE,
      PsDistr.LINEAR,
    );

    const hx = this.primaryHole.x;
    const hy = this.primaryHole.y;
    this.ps2.attractorPosition(this.extraAt, hx, hy);
    if (this.emitSoul || this.emitAir) {
      this.ps2.attractorForce(
        this.extraAt,
        0.25 * this.gasSpeedScale,
        Math.max(item.width, item.height),
        PsForce.CONSTANT,
        true,
      );
    } else {
      this.ps2.attractorForce(this.extraAt, 0, 0, PsForce.CONSTANT, true);
    }

    this.ps2.destroyerRegion(this.extraDe, hx - 10, hx + 10, hy - 10, hy + 10, PsShape.RECTANGLE);
    const rSoul = 20 * this.gasSpeedScale;
    this.ps2.changerRegion(this.extraCh1, hx - rSoul, hx + rSoul, hy - rSoul, hy + rSoul, PsShape.RECTANGLE);
    this.ps2.changerRegion(this.extraCh2, hx - rSoul, hx + rSoul, hy - rSoul, hy + rSoul, PsShape.RECTANGLE);
    this.ps2.changerRegion(this.extraCh3, hx - rSoul, hx + rSoul, hy - rSoul, hy + rSoul, PsShape.RECTANGLE);
    const rAir = 10 * this.gasSpeedScale;
    this.ps2.changerRegion(this.extraCh4, hx - rAir, hx + rAir, hy - rAir, hy + rAir, PsShape.RECTANGLE);

    if (this.emitSoul) {
      this.ps2.emitterBurst(this.extraEm, this.ptSoulPink, -Math.max(1, Math.round(20 / this.gasNumScale)));
      this.ps2.emitterBurst(this.extraEm, this.ptSoulYellow, -Math.max(1, Math.round(50 / this.gasNumScale)));
      this.ps2.emitterBurst(this.extraEm, this.ptSoulBlue, -Math.max(1, Math.round(50 / this.gasNumScale)));
    }
    if (this.emitAir) {
      this.ps2.emitterBurst(this.extraEm, this.ptAir, -Math.max(1, Math.round(10 / this.gasNumScale)));
    }
  }

  // --- Frame Render ---
  render(): void {
    const r = this.renderer;
    r.beginFrame(this.currentView);

    const item = this.currentImage;
    const drawMainTex = (tex: TextureAsset) => {
      if (!item) return;
      const depthActive = Boolean(this.depthSettings.enabled && item.depthTex && r.isWebGL);
      const useDepthImg = Boolean(
        depthActive &&
          (this.depthSettings.showHeatmap ||
            this.depthPlaneAlpha > 0.005 ||
            (this.depthSettings.depthShakeEnabled &&
              (this.depthShakeUvX !== 0 || this.depthShakeUvY !== 0 || this.depthShakePulse !== 0))),
      );
      if (useDepthImg && item.depthTex) {
        const invW = 1 / Math.max(1, item.width);
        const invH = 1 / Math.max(1, item.height);
        const holeUvX = clamp(this.primaryHole.x * invW, 0, 1);
        const holeUvY = clamp(this.primaryHole.y * invH, 0, 1);
        const holeD = this.getPrimaryHoleDepth();
        const holes = [{ uvX: holeUvX, uvY: holeUvY, depth: holeD }];
        for (const ex of this.extraHoles) {
          if (holes.length >= 10) break;
          holes.push({
            uvX: clamp(ex.x * invW, 0, 1),
            uvY: clamp(ex.y * invH, 0, 1),
            depth: this.getDepthAtWorld(ex.x, ex.y),
          });
        }
        r.drawDepthImage(tex, this.bgOffsetX, this.bgOffsetY, {
          depthTex: item.depthTex,
          holeUvX,
          holeUvY,
          holeDepth: holeD,
          holes,
          shakeUvX: this.depthShakeUvX,
          shakeUvY: this.depthShakeUvY,
          pulse: this.depthShakePulse,
          focus: this.depthSettings.shakeFocus,
          heatmapAlpha: this.depthSettings.showHeatmap ? 0.58 : 0.0,
          planePreviewAlpha: this.depthPlaneAlpha,
          planeDepth: clamp(holeD + this.depthSettings.depthOffset, 0.02, 0.98),
        });
      } else {
        r.drawSprite(tex, this.bgOffsetX, this.bgOffsetY, 1, 1, 0, 1, 1, 1, 1, false);
      }
    };

    // 1. Background layer (when [F8] foreground mode is ON)
    if (this.touka && this.backgrounds.length > 0) {
      const bg = this.backgrounds[this.curBgIndex];
      r.drawSprite(bg.tex, 0, 0, 1, 1, 0, 1, 1, 1, 1, false);
    }

    // 2. Main image BEHIND particles when [F8] is OFF
    if (item && !this.touka) {
      drawMainTex(item.opaqueTex);
    }

    // 3. Particle systems (ps at depth -1, ps2 at depth -0.9) with 3D volumetric shading & depth occlusion
    const pScale = this.getEffectiveParticleScale();
    const pAlpha = clamp(this.ini.globalParticleAlpha, 0.2, 1.0);
    const depthPartOpts: DepthParticleRenderOptions | undefined =
      item && this.depthSettings.enabled
        ? {
            depthTex: item.depthTex,
            imgX: this.bgOffsetX,
            imgY: this.bgOffsetY,
            imgW: item.width,
            imgH: item.height,
            occlusionEnabled: this.depthSettings.occlusionEnabled && !this.touka,
            occlusionSoftness: this.depthSettings.occlusionSoftness,
            volumetricStrength: this.depthSettings.volumetricStrength,
            depthSizeStrength:
              item.depthTex && this.depthSettings.depthSizeEnabled
                ? this.depthSettings.depthSizeStrength
                : 0,
            refDepth: this.getPrimaryHoleDepth(),
          }
        : undefined;
    const clipParticles = Boolean(item && this.ini.clipParticlesToImage);
    if (clipParticles && item) {
      r.setWorldClipRect({
        x: this.bgOffsetX,
        y: this.bgOffsetY,
        w: item.width,
        h: item.height,
      });
    }
    if (this.ps2.count > 0) r.drawPartSystem(this.ps2, pScale, pAlpha, depthPartOpts);
    r.drawPartSystem(this.ps, pScale, pAlpha, depthPartOpts);
    if (clipParticles) {
      r.setWorldClipRect(null);
    }

    // 4. Main image IN FRONT OF particles when [F8] is ON
    if (item && this.touka) {
      const cTex = this.ensureChromaTex(item);
      drawMainTex(cTex);
    }

    // 5. Minimalist emitter crosshair markers (pulse on preview/place + steady while setting)
    const ringPrimary = r.getTexture('marker_primary');
    const ringExtra = r.getTexture('marker_extra');
    const markerBaseScale = Math.max(0.55, Math.min(2.2, (this.currentView.w / 900)));
    if (this.nowSetting) {
      if (ringPrimary) {
        r.drawSprite(
          ringPrimary,
          this.primaryHole.x + this.bgOffsetX,
          this.primaryHole.y + this.bgOffsetY,
          markerBaseScale,
          markerBaseScale,
          0,
          1,
          1,
          1,
          0.95,
          false,
        );
      }
      if (ringExtra) {
        for (const ex of this.extraHoles) {
          r.drawSprite(
            ringExtra,
            ex.x + this.bgOffsetX,
            ex.y + this.bgOffsetY,
            markerBaseScale * 0.85,
            markerBaseScale * 0.85,
            0,
            1,
            1,
            1,
            0.9,
            false,
          );
        }
      }
    }
    for (const m of this.markers) {
      const tex = m.isExtra ? ringExtra : ringPrimary;
      if (tex) {
        const t = m.frame / 32;
        const sc = markerBaseScale * (0.75 + t * 0.85);
        const alpha = Math.max(0, 1 - t);
        r.drawSprite(tex, m.x, m.y, sc, sc, 0, 1, 1, 1, alpha, false);
      }
    }

    // 6. Custom mouse image
    if (this.victimStatus !== 0) {
      const mTex = r.getTexture('mouse_image');
      if (mTex) {
        let mx = this.victimPosX;
        let my = this.victimPosY;
        if (this.ps.count > 0) {
          mx += Math.random() * 20 - 10;
          my += Math.random() * 20 - 10;
        }
        const st = this.victimStatus > 0 ? this.victimStatus : 1;
        const sx = ((st % 2) - 0.5) * 2; // +1, -1, +1, -1
        const sy = ((st < 3 ? 1 : 0) - 0.5) * 2; // +1, +1, -1, -1
        r.drawSprite(mTex, mx, my, sx, sy, 0, 1, 1, 1, 1, false);
      }
    }

    r.endFrame();
  }

  private notifyUi(): void {
    this.onUiDirty?.();
  }
}
