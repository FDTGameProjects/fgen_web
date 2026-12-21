import {
  clamp,
  GM,
  hexToRgb,
  rgbToHex,
  SOUND_CATEGORIES,
  type GpuPowerPreference,
  type RGB,
  type SoundCategoryKey,
} from '../engine/constants';
import {
  DEPTH_MODEL_ID,
  HF_HOST_MODELSCOPE,
  HF_HOST_OFFICIAL,
  probeWebGpuAdapter,
  type DepthStatus,
} from '../engine/depthService';
import {
  DEFAULT_CATEGORY_RECIPES,
  encodeWav,
  randomizeSynthParams,
  randomSeed,
  renderFartSynth,
  resolveSynthParams,
  SYNTH_FIELD_META,
  SYNTH_PRESET_KEYS,
  SYNTH_RANGES,
  type SynthNumericParamKey,
  type SynthParams,
  type SynthRenderResult,
} from '../engine/fartSynth';
import {
  getEffectiveCategoryRecipe,
  markWelcomeSeenLocal,
  stripF8,
  type SeSourceMode,
} from '../engine/storage';
import type { AutoSelectionRule, GameController } from '../game/gameController';
import {
  getLocale,
  getLocaleMeta,
  getModeShortTitle,
  getModeTitle,
  getPatternName,
  getShakeModeName,
  getSoundCategoryLabel,
  getSynthFieldLabel,
  getSynthFieldUnit,
  getSynthPresetName,
  LOCALES,
  setLocale,
  t,
  type LocaleCode,
} from '../i18n';

export class DialogManager {
  private root: HTMLElement;
  private ctrl: GameController;
  private onCloseCleanup: (() => void) | null = null;
  private activeFileInput: HTMLInputElement | null = null;

  constructor(root: HTMLElement, ctrl: GameController) {
    this.root = root;
    this.ctrl = ctrl;
  }

  close(): void {
    if (this.onCloseCleanup) {
      const fn = this.onCloseCleanup;
      this.onCloseCleanup = null;
      fn();
    }
    this.root.innerHTML = '';
    this.ctrl.globalMouseAvailable = true;
  }

  pickAndAddImages(onDone?: () => void): void {
    this.pickFiles('image/*', true, async (files) => {
      let selected = false;
      for (const file of files) {
        const ok = await this.ctrl.addCustomImageFile(file, !selected);
        if (ok) selected = true;
      }
      onDone?.();
    });
  }

  private openCard(title: string, bodyEl: HTMLElement, width = 480): void {
    this.close();
    this.ctrl.globalMouseAvailable = false;

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) this.close();
    });

    const card = document.createElement('div');
    card.className = 'modal-card';
    card.style.maxWidth = `${width}px`;

    const header = document.createElement('div');
    header.className = 'modal-header';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => this.close();
    header.append(h3, closeBtn);

    const body = document.createElement('div');
    body.className = 'modal-body';
    body.appendChild(bodyEl);

    card.append(header, body);
    backdrop.appendChild(card);
    this.root.appendChild(backdrop);
  }

  private makeRange(
    val: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    format: (v: number) => string = (v) => String(v),
  ): { box: HTMLDivElement; inp: HTMLInputElement; out: HTMLSpanElement } {
    const box = document.createElement('div');
    box.className = 'range-box';
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(val);
    const out = document.createElement('span');
    out.className = 'range-val';
    out.textContent = format(val);
    inp.oninput = () => {
      const v = Number(inp.value);
      out.textContent = format(v);
      onChange(v);
    };
    box.append(inp, out);
    return { box, inp, out };
  }

  private makeToggle(checked: boolean, onChange: (b: boolean) => void): HTMLInputElement {
    const inp = document.createElement('input');
    inp.type = 'checkbox';
    inp.checked = checked;
    inp.onchange = () => onChange(inp.checked);
    return inp;
  }

  private addSettingRow(parent: HTMLElement, label: string, rightEl: HTMLElement): void {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const span = document.createElement('span');
    span.textContent = label;
    row.append(span, rightEl);
    parent.appendChild(row);
  }

  // ==================== 1. Image Gallery Manager (F2) ====================
  openImageGallery(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const topActions = document.createElement('div');
    topActions.className = 'action-bar';

    const addImgBtn = document.createElement('button');
    addImgBtn.type = 'button';
    addImgBtn.className = 'btn-primary';
    addImgBtn.textContent = t('gallery.addImage');
    addImgBtn.onclick = () => this.pickAndAddImages(() => this.openImageGallery());

    const addBgBtn = document.createElement('button');
    addBgBtn.type = 'button';
    addBgBtn.className = 'btn-secondary';
    addBgBtn.textContent = t('gallery.addBg');
    addBgBtn.onclick = () =>
      this.pickFiles('image/*', true, async (files) => {
        for (const f of files) await c.addCustomBackgroundFile(f);
        this.openImageGallery();
      });

    const cycleBgBtn = document.createElement('button');
    cycleBgBtn.type = 'button';
    cycleBgBtn.className = 'btn-secondary';
    cycleBgBtn.textContent = t('gallery.cycleBg', { count: c.backgrounds.length });
    cycleBgBtn.disabled = c.backgrounds.length === 0;
    cycleBgBtn.onclick = () => {
      c.cycleBackground();
      this.openImageGallery();
    };

    const mouseImgBtn = document.createElement('button');
    mouseImgBtn.type = 'button';
    mouseImgBtn.className = 'btn-secondary' + (c.hasCustomMouseImage() && c.victimStatus !== 0 ? ' active-blue' : '');
    mouseImgBtn.textContent = c.hasCustomMouseImage() ? t('gallery.changeMouse') : t('gallery.uploadMouse');
    mouseImgBtn.onclick = () => this.pickAndSetMouseImage(() => this.openImageGallery());

    topActions.append(addImgBtn, addBgBtn, cycleBgBtn, mouseImgBtn);
    if (c.hasCustomMouseImage()) {
      const toggleMouseBtn = document.createElement('button');
      toggleMouseBtn.type = 'button';
      toggleMouseBtn.className = 'btn-secondary' + (c.victimStatus !== 0 ? ' active-blue' : '');
      toggleMouseBtn.textContent = c.victimStatus === 0 ? t('gallery.enableMouse') : t('gallery.cycleMouse');
      toggleMouseBtn.onclick = () => {
        c.cycleMouseImage(false);
        this.openImageGallery();
      };
      const clearMouseBtn = document.createElement('button');
      clearMouseBtn.type = 'button';
      clearMouseBtn.className = 'btn-secondary';
      clearMouseBtn.textContent = t('gallery.clearMouse');
      clearMouseBtn.onclick = () => {
        c.clearCustomMouseImage();
        this.openImageGallery();
      };
      topActions.append(toggleMouseBtn, clearMouseBtn);
    }
    wrap.appendChild(topActions);

    const grid = document.createElement('div');
    grid.className = 'gallery-grid';

    c.images.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'gallery-item' + (idx === c.curImgIndex ? ' active' : '');

      const thumb = document.createElement('img');
      thumb.src = item.source.src;
      thumb.alt = stripF8(item.name);
      thumb.className = 'gallery-thumb';

      const meta = document.createElement('div');
      meta.className = 'gallery-meta';
      const title = document.createElement('div');
      title.className = 'gallery-name';
      title.textContent = stripF8(item.name);
      const sub = document.createElement('div');
      sub.className = 'gallery-sub';
      sub.textContent = `${item.width}×${item.height}${item.depthMap ? t('gallery.depthReadySuffix') : ''}`;
      meta.append(title, sub);

      card.append(thumb, meta);
      card.onclick = () => {
        c.selectImage(idx, true);
        this.close();
      };

      if (c.images.length > 1) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'gallery-del';
        del.textContent = '×';
        del.title = t('gallery.removeTitle');
        del.onclick = (e) => {
          e.stopPropagation();
          c.removeImage(idx);
          this.openImageGallery();
        };
        card.appendChild(del);
      }

      grid.appendChild(card);
    });

    wrap.appendChild(grid);

    const hint = document.createElement('p');
    hint.className = 'muted-note';
    hint.textContent = t('gallery.hint');
    wrap.appendChild(hint);

    this.openCard(t('gallery.title', { count: c.images.length }), wrap, 620);
  }

  // ==================== 2. Pattern Picker (50 Styles, Tabbed) ====================
  openPatternPicker(): void {
    const c = this.ctrl;
    let activeTab: number = c.currentMode; // 0..4 or -1 for all
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const tabs = document.createElement('div');
    tabs.className = 'tab-row';
    const listWrap = document.createElement('div');
    listWrap.className = 'pattern-matrix';

    const renderGrid = () => {
      listWrap.innerHTML = '';
      const modes = activeTab === -1 ? [0, 1, 2, 3, 4] : [activeTab];
      for (const m of modes) {
        const sec = document.createElement('div');
        sec.className = 'pattern-mode-group';
        if (activeTab === -1) {
          const h = document.createElement('div');
          h.className = 'pattern-mode-title';
          h.textContent = getModeTitle(m);
          sec.appendChild(h);
        }
        const grid = document.createElement('div');
        grid.className = 'pattern-grid';
        for (let p = 0; p < GM.GAS_PATTERN_MAX; p++) {
          const pname = getPatternName(m, p);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pattern-cell' + (m === c.currentMode && p === c.currentPattern ? ' active' : '');
          btn.innerHTML = `<span class="pid">${m + 1}-${p}</span><span class="pname">${pname}</span>`;
          btn.onclick = () => {
            c.currentMode = m;
            c.currentPattern = p;
            c.lastGasName = pname;
            c.triggerPatternPress(p);
            setTimeout(() => c.triggerPatternRelease(p), 220);
            this.close();
          };
          grid.appendChild(btn);
        }
        sec.appendChild(grid);
        listWrap.appendChild(sec);
      }
    };

    const tabItems: { id: number; label: string }[] = [
      { id: 0, label: getModeShortTitle(0) },
      { id: 1, label: getModeShortTitle(1) },
      { id: 2, label: getModeShortTitle(2) },
      { id: 3, label: getModeShortTitle(3) },
      { id: 4, label: getModeShortTitle(4) },
      { id: -1, label: t('mode.all50') },
    ];

    const tabBtns: HTMLButtonElement[] = [];
    for (const item of tabItems) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab-btn' + (item.id === activeTab ? ' active' : '');
      b.textContent = item.label;
      b.onclick = () => {
        activeTab = item.id;
        for (const tb of tabBtns) tb.classList.remove('active');
        b.classList.add('active');
        renderGrid();
      };
      tabBtns.push(b);
      tabs.appendChild(b);
    }

    wrap.append(tabs, listWrap);
    renderGrid();

    const tip = document.createElement('p');
    tip.className = 'muted-note';
    tip.textContent = t('patternPicker.tip');
    wrap.appendChild(tip);

    this.openCard(t('patternPicker.title'), wrap, 640);
  }

  // ==================== 3. Emission & Smoke Size Controls ====================
  openEmitParamsDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const sec1 = document.createElement('div');
    sec1.className = 'section-mini-title';
    sec1.textContent = t('emit.secSize');
    wrap.appendChild(sec1);

    const effNote = document.createElement('div');
    effNote.className = 'muted-note';
    const updateEffNote = () => {
      const img = c.currentImage;
      const resTxt = img ? `${img.width}×${img.height}` : t('common.default');
      effNote.textContent = t('emit.effNote', {
        res: resTxt,
        scale: c.getEffectiveParticleScale().toFixed(2),
      });
    };
    updateEffNote();

    this.addSettingRow(
      wrap,
      t('emit.globalScale'),
      this.makeRange(
        c.ini.globalParticleScale,
        0.2,
        2.5,
        0.05,
        (v) => {
          c.ini.globalParticleScale = v;
          c.saveConfig();
          updateEffNote();
        },
        (v) => `${v.toFixed(2)}×`,
      ).box,
    );

    const sizeChips = document.createElement('div');
    sizeChips.className = 'quick-chip-row';
    for (const [label, val] of [
      [t('emit.chipFine'), 0.45],
      [t('emit.chipLight'), 0.7],
      [t('emit.chipStd'), 1.0],
      [t('emit.chipHeavy'), 1.4],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn' + (Math.abs(c.ini.globalParticleScale - val) < 0.02 ? ' active' : '');
      b.textContent = label;
      b.onclick = () => {
        c.ini.globalParticleScale = val;
        c.saveConfig();
        this.openEmitParamsDialog();
      };
      sizeChips.appendChild(b);
    }
    wrap.appendChild(sizeChips);

    this.addSettingRow(
      wrap,
      t('emit.scaleByRes'),
      this.makeToggle(c.ini.scaleByResolution, (b) => {
        c.ini.scaleByResolution = b;
        c.saveConfig();
        updateEffNote();
      }),
    );
    wrap.appendChild(effNote);

    this.addSettingRow(
      wrap,
      t('emit.alpha'),
      this.makeRange(
        c.ini.globalParticleAlpha,
        0.2,
        1.0,
        0.05,
        (v) => {
          c.ini.globalParticleAlpha = v;
          c.saveConfig();
        },
        (v) => `${Math.round(v * 100)}%`,
      ).box,
    );

    const hr = document.createElement('hr');
    hr.className = 'modal-sep';
    wrap.appendChild(hr);

    const sec2 = document.createElement('div');
    sec2.className = 'section-mini-title';
    sec2.textContent = t('emit.secForce');
    wrap.appendChild(sec2);

    this.addSettingRow(
      wrap,
      t('emit.numScale'),
      this.makeRange(c.gasNumScale, 0.2, 8.0, 0.1, (v) => c.setScale('num', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      t('emit.minBurst'),
      this.makeRange(
        c.ini.minBurstParticles,
        0,
        20,
        1,
        (v) => {
          c.ini.minBurstParticles = Math.round(v);
          c.saveConfig();
        },
        (v) => (v <= 0 ? getShakeModeName(0) : t('emit.minBurstVal', { count: Math.round(v) })),
      ).box,
    );
    this.addSettingRow(
      wrap,
      t('emit.sizeScale'),
      this.makeRange(c.gasSizeScale, 0.2, 8.0, 0.1, (v) => c.setScale('size', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      t('emit.speedScale'),
      this.makeRange(c.gasSpeedScale, 0.2, 8.0, 0.1, (v) => c.setScale('speed', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      t('emit.amountScale'),
      this.makeRange(c.gasAmountScale, 0.2, 6.0, 0.1, (v) => c.setScale('amount', v), (v) => `${v.toFixed(1)}×`).box,
    );

    this.addSettingRow(
      wrap,
      t('emit.reverse'),
      this.makeToggle(c.reverseShot, () => c.toggleReverseShot()),
    );
    this.addSettingRow(
      wrap,
      t('emit.blend'),
      this.makeToggle(c.partBlend, () => c.toggleBlendMode()),
    );

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'btn-secondary';
    colorBtn.textContent = t('emit.btnColor');
    colorBtn.onclick = () => this.openColorPicker();

    const perfBtn = document.createElement('button');
    perfBtn.type = 'button';
    perfBtn.className = 'btn-secondary';
    perfBtn.textContent = t('emit.btnPerf');
    perfBtn.onclick = () => this.openSettingsDialog();

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = t('emit.btnReset');
    resetBtn.onclick = () => {
      c.setScale('num', 2.0);
      c.setScale('size', 2.0);
      c.setScale('speed', 2.0);
      c.setScale('amount', 1.0);
      c.ini.globalParticleScale = 1.0;
      c.ini.globalParticleAlpha = 1.0;
      c.ini.scaleByResolution = true;
      c.ini.minBurstParticles = 5;
      c.saveConfig();
      this.openEmitParamsDialog();
    };

    actions.append(colorBtn, perfBtn, resetBtn);
    wrap.appendChild(actions);

    this.openCard(t('emit.title'), wrap, 490);
  }

  // ==================== 4. Color Picker (Global & Per-Emitter) ====================
  openColorPicker(initialTarget: 'global' | number = 'global'): void {
    const c = this.ctrl;
    const totalHoles = 1 + c.extraHoles.length;
    const showMulti = totalHoles > 1 || c.hasAnyHoleCustomColor();
    let target: 'global' | number =
      typeof initialTarget === 'number' && initialTarget < totalHoles ? initialTarget : 'global';

    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const swatches: { name: string; c1: RGB; c2: RGB }[] = [
      { name: t('color.swatch.classicYellow'), c1: [220, 188, 48], c2: [225, 228, 155] },
      { name: t('color.swatch.yellowGreen'), c1: [185, 190, 50], c2: [120, 150, 55] },
      { name: t('color.swatch.brown'), c1: [122, 76, 36], c2: [180, 134, 84] },
      { name: t('color.swatch.toxicGreen'), c1: [95, 210, 95], c2: [185, 240, 150] },
      { name: t('color.swatch.steamWhite'), c1: [235, 240, 245], c2: [190, 200, 215] },
      { name: t('color.swatch.pastelPink'), c1: [244, 143, 177], c2: [252, 228, 236] },
    ];

    const getTargetColors = (): { c1: RGB; c2: RGB; isCustom: boolean } => {
      if (target === 'global') {
        return { c1: c.gasColor1, c2: c.gasColor2, isCustom: c.useCustomColor };
      }
      const ov = c.getHoleColor(target);
      if (ov) return { c1: ov.c1, c2: ov.c2, isCustom: true };
      return { c1: c.gasColor1, c2: c.gasColor2, isCustom: false };
    };

    const tabBtns: { id: 'global' | number; btn: HTMLButtonElement; dot: HTMLSpanElement }[] = [];
    if (showMulti) {
      const targetTitle = document.createElement('div');
      targetTitle.className = 'section-mini-title';
      targetTitle.textContent = t('color.targetTitle');
      wrap.appendChild(targetTitle);

      const tabBar = document.createElement('div');
      tabBar.className = 'quick-chip-row';

      const makeTargetChip = (id: 'global' | number, label: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'quick-chip-btn color-target-chip';
        const dot = document.createElement('span');
        dot.className = 'color-swatch';
        const txt = document.createElement('span');
        txt.textContent = label;
        b.append(dot, txt);
        b.onclick = () => {
          target = id;
          if (typeof id === 'number') c.previewHoleMarker(id);
          syncPickerUi();
        };
        tabBtns.push({ id, btn: b, dot });
        tabBar.appendChild(b);
      };

      makeTargetChip('global', t('color.targetGlobal'));
      makeTargetChip(0, t('color.targetPrimary'));
      for (let i = 1; i < totalHoles; i++) {
        makeTargetChip(i, t('color.targetExtra', { num: i + 1 }));
      }
      wrap.appendChild(tabBar);
    }

    const statusNote = document.createElement('div');
    statusNote.className = 'muted-note';
    wrap.appendChild(statusNote);

    const inp1 = document.createElement('input');
    inp1.type = 'color';
    this.addSettingRow(wrap, t('color.c1'), inp1);

    const inp2 = document.createElement('input');
    inp2.type = 'color';
    this.addSettingRow(wrap, t('color.c2'), inp2);

    const applyCurrentInputs = () => {
      const c1 = hexToRgb(inp1.value);
      const c2 = hexToRgb(inp2.value);
      if (target === 'global') {
        c.applyCustomColors(c1, c2);
      } else {
        c.setHoleColor(target, c1, c2);
      }
      syncPickerUi();
    };
    inp1.oninput = applyCurrentInputs;
    inp2.oninput = applyCurrentInputs;

    const presets = document.createElement('div');
    presets.className = 'quick-chip-row';
    for (const sw of swatches) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn';
      b.textContent = sw.name;
      b.onclick = () => {
        inp1.value = rgbToHex(sw.c1);
        inp2.value = rgbToHex(sw.c2);
        applyCurrentInputs();
      };
      presets.appendChild(b);
    }
    wrap.appendChild(presets);

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.onclick = () => {
      if (target === 'global') {
        c.resetColors();
      } else {
        c.clearHoleColor(target);
      }
      syncPickerUi();
    };

    const clearAllHolesBtn = document.createElement('button');
    clearAllHolesBtn.type = 'button';
    clearAllHolesBtn.className = 'btn-secondary';
    clearAllHolesBtn.textContent = t('color.clearAllHoles');
    clearAllHolesBtn.onclick = () => {
      c.clearAllHoleColors();
      syncPickerUi();
    };

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-primary';
    okBtn.textContent = t('common.done');
    okBtn.onclick = () => {
      this.close();
    };

    actions.append(resetBtn);
    if (showMulti) actions.append(clearAllHolesBtn);
    actions.append(okBtn);
    wrap.appendChild(actions);

    const syncPickerUi = () => {
      const cur = getTargetColors();
      inp1.value = rgbToHex(cur.c1);
      inp2.value = rgbToHex(cur.c2);

      if (target === 'global') {
        statusNote.textContent = cur.isCustom ? t('color.noteGlobalCustom') : t('color.noteGlobalDefault');
        resetBtn.textContent = t('color.resetGlobal');
        resetBtn.disabled = !c.useCustomColor;
      } else {
        const holeLabel =
          target === 0 ? t('color.targetPrimary') : t('color.targetExtra', { num: target + 1 });
        statusNote.textContent = cur.isCustom
          ? t('color.noteHoleCustom', { label: holeLabel })
          : t('color.noteHoleFollow', { label: holeLabel });
        resetBtn.textContent = t('color.resetHole');
        resetBtn.disabled = !cur.isCustom;
      }

      clearAllHolesBtn.disabled = !c.hasAnyHoleCustomColor();

      for (const item of tabBtns) {
        item.btn.classList.toggle('active', item.id === target);
        if (item.id === 'global') {
          item.dot.style.background = `linear-gradient(135deg, ${rgbToHex(c.gasColor1)}, ${rgbToHex(c.gasColor2)})`;
        } else {
          const ov = c.getHoleColor(item.id);
          const dc1 = ov ? ov.c1 : c.gasColor1;
          const dc2 = ov ? ov.c2 : c.gasColor2;
          item.dot.style.background = `linear-gradient(135deg, ${rgbToHex(dc1)}, ${rgbToHex(dc2)})`;
          item.btn.classList.toggle('has-custom', Boolean(ov));
        }
      }
    };

    syncPickerUi();
    this.openCard(t('color.title'), wrap, showMulti ? 450 : 380);
  }

  // ==================== 5. Performance & Global Settings (F4) ====================
  openSettingsDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const perfTitle = document.createElement('div');
    perfTitle.className = 'section-mini-title';
    perfTitle.textContent = t('settings.secPerf');
    wrap.appendChild(perfTitle);

    this.addSettingRow(
      wrap,
      t('settings.maxParticles'),
      this.makeRange(
        c.ini.maxParticles,
        500,
        30000,
        500,
        (v) => {
          c.ini.maxParticles = Math.round(v);
          c.saveConfig();
        },
        (v) => String(Math.round(v)),
      ).box,
    );

    const maxPresets = document.createElement('div');
    maxPresets.className = 'quick-chip-row';
    for (const [label, val] of [
      [t('settings.presetEco'), 2000],
      [t('settings.presetRec'), 4000],
      [t('settings.presetLush'), 8000],
      [t('settings.presetUltra'), 15000],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn' + (c.ini.maxParticles === val ? ' active' : '');
      b.textContent = label;
      b.onclick = () => {
        c.ini.maxParticles = val;
        c.saveConfig();
        this.openSettingsDialog();
      };
      maxPresets.appendChild(b);
    }
    wrap.appendChild(maxPresets);

    this.addSettingRow(
      wrap,
      t('settings.minBurst'),
      this.makeRange(
        c.ini.minBurstParticles,
        0,
        20,
        1,
        (v) => {
          c.ini.minBurstParticles = Math.round(v);
          c.saveConfig();
        },
        (v) => (v <= 0 ? getShakeModeName(0) : t('emit.minBurstVal', { count: Math.round(v) })),
      ).box,
    );

    this.addSettingRow(
      wrap,
      t('settings.globalScale'),
      this.makeRange(
        c.ini.globalParticleScale,
        0.2,
        2.5,
        0.05,
        (v) => {
          c.ini.globalParticleScale = v;
          c.saveConfig();
        },
        (v) => `${v.toFixed(2)}×`,
      ).box,
    );

    this.addSettingRow(
      wrap,
      t('settings.scaleByRes'),
      this.makeToggle(c.ini.scaleByResolution, (b) => {
        c.ini.scaleByResolution = b;
        c.saveConfig();
      }),
    );

    this.addSettingRow(
      wrap,
      t('settings.globalAlpha'),
      this.makeRange(
        c.ini.globalParticleAlpha,
        0.2,
        1.0,
        0.05,
        (v) => {
          c.ini.globalParticleAlpha = v;
          c.saveConfig();
        },
        (v) => `${Math.round(v * 100)}%`,
      ).box,
    );

    const sepGpu = document.createElement('hr');
    sepGpu.className = 'modal-sep';
    wrap.appendChild(sepGpu);

    const gpuTitle = document.createElement('div');
    gpuTitle.className = 'section-mini-title';
    gpuTitle.textContent = t('settings.secGpu');
    wrap.appendChild(gpuTitle);

    const gpuSel = document.createElement('select');
    for (const [label, val] of [
      [t('settings.gpuDefault'), 'default'],
      [t('settings.gpuHigh'), 'high-performance'],
      [t('settings.gpuLow'), 'low-power'],
    ] as const) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      if (c.ini.gpuPreference === val) o.selected = true;
      gpuSel.appendChild(o);
    }

    const gpuInfoNote = document.createElement('div');
    gpuInfoNote.className = 'muted-note';
    const reloadGpuBtn = document.createElement('button');
    reloadGpuBtn.type = 'button';
    reloadGpuBtn.className = 'btn-secondary';
    reloadGpuBtn.textContent = t('settings.gpuReload');
    reloadGpuBtn.onclick = () => window.location.reload();

    const refreshGpuInfo = () => {
      const needReload = c.ini.gpuPreference !== c.renderer.requestedPowerPreference;
      reloadGpuBtn.style.display = needReload ? '' : 'none';
      const glName = c.renderer.gpuRendererInfo;
      gpuInfoNote.textContent = t('settings.gpuStatusProbing', { gl: glName });
      void probeWebGpuAdapter(c.ini.gpuPreference).then((wgpuName) => {
        gpuInfoNote.textContent = t('settings.gpuStatusReady', { gl: glName, wgpu: wgpuName });
      });
    };

    gpuSel.onchange = () => {
      c.ini.gpuPreference = gpuSel.value as GpuPowerPreference;
      c.saveConfig();
      refreshGpuInfo();
    };
    this.addSettingRow(wrap, t('settings.gpuPref'), gpuSel);
    wrap.appendChild(gpuInfoNote);
    wrap.appendChild(reloadGpuBtn);
    refreshGpuInfo();

    const gpuTip = document.createElement('p');
    gpuTip.className = 'muted-note';
    gpuTip.textContent = t('settings.gpuTip');
    wrap.appendChild(gpuTip);

    const sep = document.createElement('hr');
    sep.className = 'modal-sep';
    wrap.appendChild(sep);

    const shakeTitle = document.createElement('div');
    shakeTitle.className = 'section-mini-title';
    shakeTitle.textContent = t('settings.secShake');
    wrap.appendChild(shakeTitle);

    const shakeSel = document.createElement('select');
    for (let idx = 0; idx < 5; idx++) {
      const o = document.createElement('option');
      o.value = String(idx);
      o.textContent = getShakeModeName(idx);
      if (c.shakable === idx) o.selected = true;
      shakeSel.appendChild(o);
    }
    shakeSel.onchange = () => c.setShakeMode(Number(shakeSel.value) as 0 | 1 | 2 | 3 | 4);
    this.addSettingRow(wrap, t('settings.shakeMode'), shakeSel);

    this.addSettingRow(
      wrap,
      t('settings.shakePower'),
      this.makeRange(c.ini.shake, 0, 50, 1, (v) => {
        c.ini.shake = v;
        c.saveConfig();
      }).box,
    );
    this.addSettingRow(
      wrap,
      t('settings.shakeSpeed'),
      this.makeRange(
        c.ini.shakeSpeed,
        0.1,
        1.99,
        0.05,
        (v) => {
          c.ini.shakeSpeed = v;
          c.saveConfig();
        },
        (v) => v.toFixed(2),
      ).box,
    );
    this.addSettingRow(
      wrap,
      t('settings.shakeSynchro'),
      this.makeToggle(c.ini.shakeSynchro, (b) => {
        c.ini.shakeSynchro = b;
        c.saveConfig();
      }),
    );
    this.addSettingRow(
      wrap,
      t('settings.partSynchro'),
      this.makeToggle(c.ini.synchroMode, (b) => {
        c.ini.synchroMode = b;
        c.saveConfig();
      }),
    );

    const sep2 = document.createElement('hr');
    sep2.className = 'modal-sep';
    wrap.appendChild(sep2);

    const langSel = document.createElement('select');
    const curLoc = getLocale();
    for (const loc of LOCALES) {
      const o = document.createElement('option');
      o.value = loc.code;
      o.textContent = loc.nativeName;
      if (loc.code === curLoc) o.selected = true;
      langSel.appendChild(o);
    }
    langSel.onchange = () => {
      const next = langSel.value as LocaleCode;
      setLocale(next);
      c.showOsd(t('osd.langSwitched', { lang: getLocaleMeta(next).nativeName }));
      this.openSettingsDialog();
    };
    this.addSettingRow(wrap, t('common.language'), langSel);

    this.addSettingRow(
      wrap,
      t('settings.clipParticles'),
      this.makeToggle(c.ini.clipParticlesToImage, (b) => {
        c.ini.clipParticlesToImage = b;
        c.saveConfig();
      }),
    );
    this.addSettingRow(
      wrap,
      t('settings.f8Chroma'),
      this.makeToggle(c.touka, () => c.toggleF8Foreground()),
    );
    this.addSettingRow(
      wrap,
      t('settings.showOsd'),
      this.makeToggle(c.ini.showOsd, (b) => {
        c.ini.showOsd = b;
        c.saveConfig();
      }),
    );

    const btnRow = document.createElement('div');
    btnRow.className = 'modal-actions';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn-secondary';
    saveBtn.textContent = t('settings.saveAll');
    saveBtn.onclick = () => c.saveAllStateNow();
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = t('settings.resetAll');
    resetBtn.onclick = () => this.openResetDialog();
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn-primary';
    doneBtn.textContent = t('common.done');
    doneBtn.onclick = () => this.close();
    btnRow.append(saveBtn, resetBtn, doneBtn);
    wrap.appendChild(btnRow);

    this.openCard(t('settings.title'), wrap, 500);
  }

  // ==================== 5b. Dedicated Shake Settings Dialog ====================
  openShakeDialog(): void {
    const c = this.ctrl;
    const ds = c.depthSettings;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const modeTitle = document.createElement('div');
    modeTitle.className = 'section-mini-title';
    modeTitle.textContent = t('shakeDlg.secMode');
    wrap.appendChild(modeTitle);

    const modeChips = document.createElement('div');
    modeChips.className = 'quick-chip-row';
    for (let idx = 0; idx < 5; idx++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-chip-btn' + (c.shakable === idx ? ' active' : '');
      btn.textContent = getShakeModeName(idx);
      btn.onclick = () => {
        c.setShakeMode(idx as 0 | 1 | 2 | 3 | 4);
        this.openShakeDialog();
      };
      modeChips.appendChild(btn);
    }
    wrap.appendChild(modeChips);

    this.addSettingRow(
      wrap,
      t('settings.shakePower'),
      this.makeRange(c.ini.shake, 0, 50, 1, (v) => {
        c.ini.shake = v;
        c.saveConfig();
      }).box,
    );
    this.addSettingRow(
      wrap,
      t('settings.shakeSpeed'),
      this.makeRange(
        c.ini.shakeSpeed,
        0.1,
        1.99,
        0.05,
        (v) => {
          c.ini.shakeSpeed = v;
          c.saveConfig();
        },
        (v) => v.toFixed(2),
      ).box,
    );
    this.addSettingRow(
      wrap,
      t('settings.shakeSynchro'),
      this.makeToggle(c.ini.shakeSynchro, (b) => {
        c.ini.shakeSynchro = b;
        c.saveConfig();
      }),
    );

    const sep = document.createElement('hr');
    sep.className = 'modal-sep';
    wrap.appendChild(sep);

    const localTitle = document.createElement('div');
    localTitle.className = 'section-mini-title';
    const localState = !ds.enabled
      ? t('shakeDlg.stateMasterOff')
      : c.hasCurrentDepthMap()
        ? t('shakeDlg.stateReady')
        : t('shakeDlg.stateNeedDepth');
    localTitle.textContent = t('shakeDlg.secLocal', { state: localState });
    wrap.appendChild(localTitle);

    this.addSettingRow(
      wrap,
      t('shakeDlg.enableLocal'),
      this.makeToggle(ds.depthShakeEnabled, (b) => {
        ds.depthShakeEnabled = b;
        c.saveDepthSettings();
      }),
    );
    this.addSettingRow(
      wrap,
      t('shakeDlg.focus'),
      this.makeRange(
        ds.shakeFocus,
        0,
        1,
        0.02,
        (v) => {
          ds.shakeFocus = v;
          c.saveDepthSettings();
        },
        (v) => `${Math.round(v * 100)}%`,
      ).box,
    );
    this.addSettingRow(
      wrap,
      t('shakeDlg.pulse'),
      this.makeRange(
        ds.shakePulse,
        0,
        2,
        0.05,
        (v) => {
          ds.shakePulse = v;
          c.saveDepthSettings();
        },
        (v) => `${v.toFixed(2)}×`,
      ).box,
    );

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    if (!c.hasCurrentDepthMap()) {
      const depthBtn = document.createElement('button');
      depthBtn.type = 'button';
      depthBtn.className = 'btn-secondary';
      depthBtn.textContent = t('shakeDlg.goDepth');
      depthBtn.onclick = () => this.openDepthStudio();
      actions.appendChild(depthBtn);
    }
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = t('shakeDlg.reset');
    resetBtn.onclick = () => {
      c.ini.shake = 10;
      c.ini.shakeSpeed = 1.0;
      c.ini.shakeSynchro = true;
      ds.depthShakeEnabled = true;
      ds.shakeFocus = 0.68;
      ds.shakePulse = 1.0;
      c.saveConfig();
      c.saveDepthSettings();
      this.openShakeDialog();
    };
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn-primary';
    doneBtn.textContent = t('common.done');
    doneBtn.onclick = () => this.close();
    actions.append(resetBtn, doneBtn);
    wrap.appendChild(actions);

    this.openCard(t('shakeDlg.title'), wrap, 470);
  }

  // ==================== 6. Audio Source & File Manager ====================
  openAudioManager(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const modeTitle = document.createElement('div');
    modeTitle.className = 'section-mini-title';
    modeTitle.textContent = t('audioDlg.secSource');
    wrap.appendChild(modeTitle);
    wrap.appendChild(this.buildSeSourceSwitcher(() => this.openAudioManager()));

    const openSynthBtn = document.createElement('button');
    openSynthBtn.type = 'button';
    openSynthBtn.className = 'btn-primary';
    openSynthBtn.textContent = t('audioDlg.openSynth');
    openSynthBtn.onclick = () => this.openSynthStudio();
    wrap.appendChild(openSynthBtn);

    const catRow = document.createElement('div');
    catRow.className = 'setting-row';
    const catLbl = document.createElement('span');
    catLbl.textContent = t('audioDlg.bindCategory');
    const catSel = document.createElement('select');
    const curKey = c.getCurrentSeCategory();
    for (const cat of SOUND_CATEGORIES) {
      const o = document.createElement('option');
      o.value = cat.key;
      o.textContent = t('audioDlg.catFileCount', {
        label: getSoundCategoryLabel(cat.key),
        count: c.audio.getSeCount(cat.key),
      });
      if (cat.key === curKey) o.selected = true;
      catSel.appendChild(o);
    }
    catSel.onchange = () => {
      c.setSeCategory(catSel.value as SoundCategoryKey);
      this.openAudioManager();
    };
    catRow.append(catLbl, catSel);
    wrap.appendChild(catRow);

    this.addSettingRow(
      wrap,
      t('audioDlg.pitchRandom'),
      this.makeToggle(c.ini.fartPitchRandom, (b) => {
        c.ini.fartPitchRandom = b;
        c.saveConfig();
      }),
    );

    const files = c.audio.getSeNames(curKey);
    if (files.length > 0) {
      const listEl = document.createElement('div');
      listEl.className = 'file-pill-list';
      for (const name of files.slice(0, 12)) {
        const pill = document.createElement('span');
        pill.className = 'file-pill';
        pill.textContent = name;
        listEl.appendChild(pill);
      }
      if (files.length > 12) {
        const more = document.createElement('span');
        more.className = 'file-pill';
        more.textContent = t('common.moreCount', { count: files.length - 12 });
        listEl.appendChild(more);
      }
      wrap.appendChild(listEl);
    }

    const uploadSeBtn = document.createElement('button');
    uploadSeBtn.type = 'button';
    uploadSeBtn.className = 'btn-secondary';
    uploadSeBtn.textContent = t('audioDlg.uploadSe', { label: c.getCurrentSeLabel() });
    uploadSeBtn.onclick = () =>
      this.pickFiles('audio/*', true, async (picked) => {
        for (const f of picked) {
          c.addCustomSeFile(curKey, f.name, await f.arrayBuffer());
        }
        c.showOsd(t('osd.addedSeFiles', { count: picked.length }));
        this.openAudioManager();
      });
    wrap.appendChild(uploadSeBtn);

    const sep = document.createElement('hr');
    sep.className = 'modal-sep';
    wrap.appendChild(sep);

    const voiceTitle = document.createElement('div');
    voiceTitle.className = 'section-mini-title';
    voiceTitle.textContent = t('audioDlg.secVoice');
    wrap.appendChild(voiceTitle);

    const voiceSel = document.createElement('select');
    const offOpt = document.createElement('option');
    offOpt.value = '0';
    offOpt.textContent = t('audioDlg.voiceOff');
    if (c.currentVoice === 0) offOpt.selected = true;
    voiceSel.appendChild(offOpt);
    for (let i = 1; i <= c.ini.voiceCount; i++) {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = t('audioDlg.voiceSlot', {
        num: i,
        count: c.audio.getVoiceCount(i - 1),
      });
      if (c.currentVoice === i) o.selected = true;
      voiceSel.appendChild(o);
    }
    voiceSel.onchange = () => {
      c.setCurrentVoice(Number(voiceSel.value));
      this.openAudioManager();
    };
    this.addSettingRow(wrap, t('audioDlg.activeVoice'), voiceSel);

    this.addSettingRow(
      wrap,
      t('audioDlg.voiceWithEffect'),
      this.makeToggle(c.playVoiceWithEffect, (b) => {
        c.setPlayVoiceWithEffect(b);
      }),
    );

    const voiceBtns = document.createElement('div');
    voiceBtns.className = 'modal-actions';
    const slot = Math.max(1, c.currentVoice);
    const upVoice = document.createElement('button');
    upVoice.type = 'button';
    upVoice.className = 'btn-secondary';
    upVoice.textContent = t('audioDlg.uploadVoice', { num: slot });
    upVoice.onclick = () =>
      this.pickFiles('audio/*', true, async (picked) => {
        for (const f of picked) {
          c.addCustomVoiceFile(slot - 1, f.name, await f.arrayBuffer());
        }
        if (c.currentVoice === 0) c.setCurrentVoice(1);
        c.showOsd(t('osd.addedVoiceFiles', { count: picked.length }));
        this.openAudioManager();
      });
    const testVoice = document.createElement('button');
    testVoice.type = 'button';
    testVoice.className = 'btn-secondary';
    testVoice.textContent = t('audioDlg.testVoice');
    testVoice.disabled = c.currentVoice === 0;
    testVoice.onclick = () => c.playCurrentVoice();
    voiceBtns.append(upVoice, testVoice);
    wrap.appendChild(voiceBtns);

    this.openCard(t('audioDlg.title'), wrap, 470);
  }

  private buildSeSourceSwitcher(onSwitch?: (mode: SeSourceMode) => void): HTMLElement {
    const c = this.ctrl;
    const bar = document.createElement('div');
    bar.className = 'segmented-bar';
    const items: { mode: SeSourceMode; label: string }[] = [
      { mode: 'synth', label: t('audioDlg.segSynth') },
      { mode: 'files', label: t('audioDlg.segFiles') },
      { mode: 'mixed', label: t('audioDlg.segMixed') },
    ];
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn' + (c.synthConfig.mode === item.mode ? ' active' : '');
      btn.textContent = item.label;
      btn.onclick = () => {
        c.setSeSourceMode(item.mode);
        for (const el of Array.from(bar.children)) {
          el.classList.toggle('active', el === btn);
        }
        onSwitch?.(item.mode);
      };
      bar.appendChild(btn);
    }
    return bar;
  }

  // ==================== 7. PFFT! Synth Studio (F3) ====================
  openSynthStudio(initialCategory?: SoundCategoryKey): void {
    const c = this.ctrl;
    let editCategory: SoundCategoryKey = initialCategory ?? c.getCurrentSeCategory();
    const wrap = document.createElement('div');
    wrap.className = 'form-stack synth-studio';

    wrap.appendChild(this.buildSeSourceSwitcher());

    const scopeBar = document.createElement('div');
    scopeBar.className = 'synth-scope-bar';

    const scopeSeg = document.createElement('div');
    scopeSeg.className = 'segmented-bar compact';
    const catModeBtn = document.createElement('button');
    catModeBtn.type = 'button';
    catModeBtn.className = 'seg-btn' + (c.synthConfig.followCategory ? ' active' : '');
    catModeBtn.textContent = t('synthDlg.scopeCategory');
    const globalModeBtn = document.createElement('button');
    globalModeBtn.type = 'button';
    globalModeBtn.className = 'seg-btn' + (!c.synthConfig.followCategory ? ' active' : '');
    globalModeBtn.textContent = t('synthDlg.scopeGlobal');
    scopeSeg.append(catModeBtn, globalModeBtn);

    const catSelect = document.createElement('select');
    catSelect.className = 'synth-cat-select';
    for (const cat of SOUND_CATEGORIES) {
      const opt = document.createElement('option');
      opt.value = cat.key;
      opt.textContent = t('synthDlg.catPrefix', { label: getSoundCategoryLabel(cat.key) });
      if (cat.key === editCategory) opt.selected = true;
      catSelect.appendChild(opt);
    }
    catSelect.style.display = c.synthConfig.followCategory ? '' : 'none';

    const randSeedLbl = document.createElement('label');
    randSeedLbl.className = 'synth-check';
    const randSeedChk = document.createElement('input');
    randSeedChk.type = 'checkbox';
    randSeedChk.checked = c.synthConfig.randomSeedEachTrigger;
    randSeedChk.onchange = () => {
      c.synthConfig.randomSeedEachTrigger = randSeedChk.checked;
      c.saveSynthConfig();
    };
    randSeedLbl.append(randSeedChk, document.createTextNode(t('synthDlg.randomEach')));

    scopeBar.append(scopeSeg, catSelect, randSeedLbl);
    wrap.appendChild(scopeBar);

    const readParams = (): SynthParams =>
      c.synthConfig.followCategory
        ? getEffectiveCategoryRecipe(c.synthConfig, editCategory)
        : resolveSynthParams(c.synthConfig.globalParams);

    const writeParams = (next: SynthParams): void => {
      const resolved = resolveSynthParams(next);
      if (c.synthConfig.followCategory) {
        c.synthConfig.categoryOverrides[editCategory] = resolved;
      } else {
        c.synthConfig.globalParams = resolved;
      }
      c.saveSynthConfig();
    };

    let params: SynthParams = readParams();
    let rendered: SynthRenderResult = renderFartSynth(params);
    let previewHandle = -1;
    let previewStartTime = 0;
    let previewOffset = 0;
    let playheadRaf = 0;
    let renderTimer: number | null = null;
    let pendingRender = false;

    const scopeBox = document.createElement('div');
    scopeBox.className = 'synth-scope';
    const waveCanvas = document.createElement('canvas');
    waveCanvas.className = 'synth-wave-canvas';
    waveCanvas.title = t('synthDlg.waveTitle');
    const timerEl = document.createElement('span');
    timerEl.className = 'synth-timer';
    const playheadEl = document.createElement('div');
    playheadEl.className = 'synth-playhead hidden';
    scopeBox.append(waveCanvas, timerEl, playheadEl);
    wrap.appendChild(scopeBox);

    const transport = document.createElement('div');
    transport.className = 'synth-transport';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn-primary';
    playBtn.textContent = t('synthDlg.play');

    const rollBtn = document.createElement('button');
    rollBtn.type = 'button';
    rollBtn.className = 'btn-secondary';
    rollBtn.textContent = t('synthDlg.randomSynth');
    rollBtn.title = t('synthDlg.randomSynthTitle');

    const rollSeedBtn = document.createElement('button');
    rollSeedBtn.type = 'button';
    rollSeedBtn.className = 'btn-secondary';
    rollSeedBtn.textContent = t('synthDlg.rollSeed');
    rollSeedBtn.title = t('synthDlg.rollSeedTitle');

    const seedWrap = document.createElement('div');
    seedWrap.className = 'synth-seed-wrap';
    const seedLbl = document.createElement('span');
    seedLbl.textContent = t('synthDlg.seed');
    const seedInput = document.createElement('input');
    seedInput.type = 'text';
    seedInput.className = 'synth-seed-input';
    seedInput.inputMode = 'numeric';
    seedInput.maxLength = 10;
    seedInput.value = String(params.seed);
    seedWrap.append(seedLbl, seedInput);

    const exportWavBtn = document.createElement('button');
    exportWavBtn.type = 'button';
    exportWavBtn.className = 'btn-secondary';
    exportWavBtn.textContent = t('synthDlg.exportWav');

    const saveToSeBtn = document.createElement('button');
    saveToSeBtn.type = 'button';
    saveToSeBtn.className = 'btn-secondary';
    saveToSeBtn.textContent = t('synthDlg.saveToPool');

    const manageFilesBtn = document.createElement('button');
    manageFilesBtn.type = 'button';
    manageFilesBtn.className = 'btn-secondary';
    manageFilesBtn.textContent = t('synthDlg.manageFiles');
    manageFilesBtn.onclick = () => this.openAudioManager();

    transport.append(playBtn, rollBtn, rollSeedBtn, seedWrap, exportWavBtn, saveToSeBtn, manageFilesBtn);
    wrap.appendChild(transport);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'synth-preset-grid';
    const presetButtons = new Map<string, HTMLButtonElement>();
    for (const key of SYNTH_PRESET_KEYS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'synth-preset-btn';
      btn.textContent = getSynthPresetName(key);
      btn.onclick = () => {
        params = resolveSynthParams({ preset: key, seed: params.seed });
        writeParams(params);
        syncUi(true);
      };
      presetGrid.appendChild(btn);
      presetButtons.set(key, btn);
    }
    wrap.appendChild(presetGrid);

    const sliderControls = new Map<
      SynthNumericParamKey,
      { input: HTMLInputElement; valEl: HTMLSpanElement; cell: HTMLDivElement }
    >();
    const coreFieldKeys: SynthNumericParamKey[] = [
      'force',
      'volume',
      'duration',
      'pitch',
      'air',
      'wet',
      'flutter',
    ];
    const spaceFieldKeys: SynthNumericParamKey[] = ['reverb', 'room', 'damp'];
    const fieldKeys: SynthNumericParamKey[] = [...coreFieldKeys, ...spaceFieldKeys];

    const createSliderCell = (key: SynthNumericParamKey): HTMLDivElement => {
      const meta = SYNTH_FIELD_META[key];
      const [min, max] = SYNTH_RANGES[key];
      const cell = document.createElement('div');
      cell.className = 'synth-slider-cell';
      const head = document.createElement('div');
      head.className = 'synth-slider-head';
      const lbl = document.createElement('span');
      lbl.textContent = getSynthFieldLabel(key);
      const valEl = document.createElement('span');
      valEl.className = 'range-val';
      head.append(lbl, valEl);

      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(meta.step);
      inp.oninput = () => {
        stopPreview();
        params = resolveSynthParams({ ...params, [key]: inp.valueAsNumber });
        updateSliderText(key);
        if (key === 'reverb') updateReverbState();
        pendingRender = true;
        if (renderTimer !== null) window.clearTimeout(renderTimer);
        const delayMs = params.duration > 2.5 ? 120 : 50;
        renderTimer = window.setTimeout(() => {
          renderTimer = null;
          pendingRender = false;
          writeParams(params);
          rerenderWave();
        }, delayMs);
      };
      inp.onchange = () => {
        if (renderTimer !== null) {
          window.clearTimeout(renderTimer);
          renderTimer = null;
        }
        pendingRender = false;
        writeParams(params);
        rerenderWave();
      };

      cell.append(head, inp);
      sliderControls.set(key, { input: inp, valEl, cell });
      return cell;
    };

    const sliderGrid = document.createElement('div');
    sliderGrid.className = 'synth-slider-grid';
    for (const key of coreFieldKeys) {
      sliderGrid.appendChild(createSliderCell(key));
    }
    wrap.appendChild(sliderGrid);

    const spaceBox = document.createElement('div');
    spaceBox.className = 'synth-space-box';
    const spaceHead = document.createElement('div');
    spaceHead.className = 'synth-space-head';
    const spaceTitle = document.createElement('span');
    spaceTitle.className = 'section-mini-title';
    spaceTitle.textContent = t('synthDlg.secReverb');
    const spaceHint = document.createElement('span');
    spaceHint.className = 'muted-note';
    spaceHint.textContent = t('synthDlg.reverbHint');
    spaceHead.append(spaceTitle, spaceHint);

    const spaceGrid = document.createElement('div');
    spaceGrid.className = 'synth-space-grid';
    for (const key of spaceFieldKeys) {
      spaceGrid.appendChild(createSliderCell(key));
    }
    spaceBox.append(spaceHead, spaceGrid);
    wrap.appendChild(spaceBox);

    const footer = document.createElement('div');
    footer.className = 'synth-footer';
    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'btn-secondary';
    muteBtn.textContent = c.audio.isMuted() ? t('menu.audio.unmute') : t('menu.audio.mute');
    muteBtn.onclick = () => {
      c.setMuted(!c.audio.isMuted());
      muteBtn.textContent = c.audio.isMuted() ? t('menu.audio.unmute') : t('menu.audio.mute');
    };
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = t('synthDlg.resetRecipe');
    resetBtn.onclick = () => {
      stopPreview();
      if (c.synthConfig.followCategory) {
        delete c.synthConfig.categoryOverrides[editCategory];
        c.saveSynthConfig();
        const def = DEFAULT_CATEGORY_RECIPES[editCategory] ?? DEFAULT_CATEGORY_RECIPES.medium;
        params = resolveSynthParams({ ...def, seed: params.seed });
      } else {
        params = resolveSynthParams({ preset: params.preset, seed: params.seed });
        writeParams(params);
      }
      syncUi(false);
    };
    footer.append(muteBtn, resetBtn);
    wrap.appendChild(footer);

    const formatVal = (key: SynthNumericParamKey, v: number): string => {
      const unit = getSynthFieldUnit(key);
      if (key === 'duration') return `${v.toFixed(2)} ${unit}`;
      if (key === 'pitch') return `${v > 0 ? '+' : ''}${v} ${unit}`;
      return `${Math.round(v)} ${unit}`;
    };

    const updateSliderText = (key: SynthNumericParamKey): void => {
      const ctrlEl = sliderControls.get(key);
      if (!ctrlEl) return;
      ctrlEl.input.value = String(params[key]);
      ctrlEl.valEl.textContent = formatVal(key, params[key]);
    };

    const updateReverbState = (): void => {
      const isDry = params.reverb <= 0;
      sliderControls.get('room')?.cell.classList.toggle('is-dry', isDry);
      sliderControls.get('damp')?.cell.classList.toggle('is-dry', isDry);
    };

    const setPlayhead = (sec: number, active: boolean): void => {
      timerEl.textContent = `${sec.toFixed(2)} / ${params.duration.toFixed(2)} s`;
      playheadEl.classList.toggle('hidden', !active);
      if (active) {
        const w = waveCanvas.clientWidth || 400;
        const frac = clamp(sec / Math.max(0.01, params.duration), 0, 1);
        playheadEl.style.left = `${10 + frac * (w - 20)}px`;
      }
    };

    const drawWave = (): void => {
      const w = waveCanvas.clientWidth || 560;
      const h = waveCanvas.clientHeight || 100;
      const dpr = window.devicePixelRatio || 1;
      waveCanvas.width = Math.round(w * dpr);
      waveCanvas.height = Math.round(h * dpr);
      const ctx = waveCanvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#12151e';
      ctx.fillRect(0, 0, w, h);

      const x0 = 10;
      const innerW = w - 20;
      const mid = h / 2;
      const ticks = 6;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= ticks * 2; i++) {
        const x = x0 + (i * innerW) / (ticks * 2);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      const data = rendered.samples;
      const cols = Math.max(1, Math.ceil(innerW / 3));
      ctx.fillStyle = '#60a5fa';
      for (let i = 0; i < cols; i++) {
        const start = Math.floor((i * data.length) / cols);
        const end = Math.max(start + 1, Math.floor(((i + 1) * data.length) / cols));
        let peak = 0;
        let sum = 0;
        for (let k = start; k < end; k++) {
          const v = data[k];
          const av = Math.abs(v);
          if (av > peak) peak = av;
          sum += v * v;
        }
        const level = 0.58 * peak + 0.95 * Math.sqrt(sum / (end - start));
        const amp = (mid - 14) * Math.min(1, (level / 0.59) ** 0.68);
        ctx.fillRect(x0 + (i * innerW) / cols, mid - amp, 2, Math.max(1, amp * 2));
      }

      ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.font = '10px Consolas, monospace';
      for (let i = 0; i <= ticks; i++) {
        ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
        ctx.fillText(`${+(params.duration * (i / ticks)).toFixed(2)}s`, x0 + (innerW * i) / ticks, h - 4);
      }
    };

    const rerenderWave = (): void => {
      rendered = renderFartSynth(params);
      setPlayhead(0, false);
      drawWave();
    };

    const stopPreview = (): void => {
      cancelAnimationFrame(playheadRaf);
      playheadRaf = 0;
      if (previewHandle > 0) {
        const h = previewHandle;
        previewHandle = -1;
        c.audio.stopHandle(h);
      }
      playBtn.textContent = t('synthDlg.play');
      setPlayhead(0, false);
    };

    const flushPendingRender = (): void => {
      if (renderTimer !== null) {
        window.clearTimeout(renderTimer);
        renderTimer = null;
      }
      if (pendingRender) {
        pendingRender = false;
        writeParams(params);
        rerenderWave();
      }
    };

    const startPreview = (offsetSec = 0): void => {
      stopPreview();
      flushPendingRender();
      c.audio.unlockAndPredecode();
      previewOffset = clamp(offsetSec, 0, Math.max(0, params.duration - 0.02));
      const { handle, startTime } = c.audio.playSamplesPreview(
        rendered.samples,
        rendered.sampleRate,
        previewOffset,
        () => {
          if (previewHandle === handle) {
            previewHandle = -1;
            cancelAnimationFrame(playheadRaf);
            playBtn.textContent = t('synthDlg.play');
            setPlayhead(0, false);
          }
        },
      );
      previewHandle = handle;
      previewStartTime = startTime;
      playBtn.textContent = t('synthDlg.stop');
      const tick = () => {
        if (previewHandle !== handle) return;
        const elapsed = Math.min(
          params.duration,
          c.audio.getCurrentTime() - previewStartTime + previewOffset,
        );
        setPlayhead(elapsed, true);
        playheadRaf = requestAnimationFrame(tick);
      };
      tick();
    };

    const syncUi = (autoPlay: boolean): void => {
      if (renderTimer !== null) {
        window.clearTimeout(renderTimer);
        renderTimer = null;
      }
      pendingRender = false;
      stopPreview();
      seedInput.value = String(params.seed);
      for (const k of fieldKeys) updateSliderText(k);
      updateReverbState();
      for (const [k, btn] of presetButtons.entries()) {
        btn.classList.toggle('active', k === params.preset);
      }
      rerenderWave();
      if (autoPlay) startPreview(0);
    };

    catModeBtn.onclick = () => {
      c.synthConfig.followCategory = true;
      c.saveSynthConfig();
      catModeBtn.classList.add('active');
      globalModeBtn.classList.remove('active');
      catSelect.style.display = '';
      params = readParams();
      syncUi(false);
    };
    globalModeBtn.onclick = () => {
      c.synthConfig.followCategory = false;
      c.saveSynthConfig();
      globalModeBtn.classList.add('active');
      catModeBtn.classList.remove('active');
      catSelect.style.display = 'none';
      params = readParams();
      syncUi(false);
    };
    catSelect.onchange = () => {
      editCategory = catSelect.value as SoundCategoryKey;
      params = readParams();
      syncUi(false);
    };
    playBtn.onclick = () => {
      if (previewHandle > 0) stopPreview();
      else startPreview(0);
    };
    rollBtn.onclick = () => {
      params = randomizeSynthParams(params.seed);
      writeParams(params);
      syncUi(true);
    };
    rollSeedBtn.onclick = () => {
      let nextSeed = randomSeed();
      if (nextSeed === params.seed) nextSeed = (nextSeed + 1) >>> 0;
      params = resolveSynthParams({ ...params, seed: nextSeed });
      writeParams(params);
      syncUi(true);
    };
    const applySeed = (preview: boolean) => {
      const txt = seedInput.value.trim();
      if (!/^\d{1,10}$/.test(txt) || Number(txt) > 0xffffffff) {
        seedInput.value = String(params.seed);
        c.showOsd(t('osd.seedInvalid'));
        return;
      }
      params = resolveSynthParams({ ...params, seed: Number(txt) });
      writeParams(params);
      syncUi(preview);
    };
    seedInput.onchange = () => applySeed(false);
    seedInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        applySeed(true);
        seedInput.blur();
      }
    };
    waveCanvas.onclick = (e) => {
      const rect = waveCanvas.getBoundingClientRect();
      const frac = clamp((e.clientX - rect.left - 10) / Math.max(1, rect.width - 20), 0, 0.98);
      startPreview(frac * params.duration);
    };
    exportWavBtn.onclick = () => {
      flushPendingRender();
      const wav = encodeWav(rendered);
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      const a = document.createElement('a');
      a.download = `pfft-${params.preset}-${params.seed}.wav`;
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      c.showOsd(t('osd.exportedWav', { name: a.download }));
    };
    saveToSeBtn.onclick = () => {
      flushPendingRender();
      const wav = encodeWav(rendered);
      const targetCat = c.synthConfig.followCategory ? editCategory : c.getCurrentSeCategory();
      const fname = `pfft_${params.preset}_${params.seed}.wav`;
      c.addCustomSeFile(targetCat, fname, wav.buffer);
      c.showOsd(t('osd.savedToSePool', { label: getSoundCategoryLabel(targetCat) }));
    };

    this.openCard(t('synthDlg.title'), wrap, 640);
    this.onCloseCleanup = () => {
      flushPendingRender();
      stopPreview();
    };
    requestAnimationFrame(() => syncUi(false));
  }

  // ==================== 8. Depth Anything V2 3D & Localized Shake (D) ====================
  openDepthStudio(): void {
    const c = this.ctrl;
    const ds = c.depthSettings;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack depth-studio';

    const masterToggle = this.makeToggle(ds.enabled, (b) => {
      c.setDepthEnabled(b);
      updateStatus(c.depthService.status);
    });
    this.addSettingRow(wrap, t('depthDlg.masterSwitch'), masterToggle);

    const statusBox = document.createElement('div');
    statusBox.className = 'depth-status-box';
    const statusLine = document.createElement('div');
    statusLine.className = 'depth-status-line';
    const statusText = document.createElement('span');
    statusText.className = 'depth-status-text';
    const holeBadge = document.createElement('span');
    holeBadge.className = 'file-pill';
    statusLine.append(statusText, holeBadge);

    const progTrack = document.createElement('div');
    progTrack.className = 'depth-prog-track';
    const progFill = document.createElement('div');
    progFill.className = 'depth-prog-fill';
    progTrack.appendChild(progFill);
    statusBox.append(statusLine, progTrack);
    wrap.appendChild(statusBox);

    const actionRow = document.createElement('div');
    actionRow.className = 'action-bar';

    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'btn-primary';

    const heatBtn = document.createElement('button');
    heatBtn.type = 'button';
    heatBtn.className = 'btn-secondary' + (ds.showHeatmap ? ' active-blue' : '');
    heatBtn.textContent = ds.showHeatmap ? t('depthDlg.hideHeatmap') : t('depthDlg.showHeatmap');
    heatBtn.onclick = () => {
      ds.showHeatmap = !ds.showHeatmap;
      c.saveDepthSettings();
      heatBtn.textContent = ds.showHeatmap ? t('depthDlg.hideHeatmap') : t('depthDlg.showHeatmap');
      heatBtn.classList.toggle('active-blue', ds.showHeatmap);
    };

    const impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'btn-secondary';
    impBtn.textContent = t('depthDlg.importPng');
    impBtn.onclick = () =>
      this.pickFiles('image/*', false, async (files) => {
        if (files[0]) {
          await c.importDepthPngForCurrentImage(files[0]);
          updateStatus(c.depthService.status);
        }
      });

    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'btn-secondary';
    expBtn.textContent = t('depthDlg.exportPng');
    expBtn.onclick = () => c.exportCurrentDepthPng();

    actionRow.append(runBtn, heatBtn, impBtn, expBtn);
    wrap.appendChild(actionRow);

    const modelRow = document.createElement('div');
    modelRow.className = 'synth-scope-bar';

    const hostSel = document.createElement('select');
    hostSel.className = 'synth-cat-select';
    for (const [label, url] of [
      [t('depthDlg.hostModelScope'), HF_HOST_MODELSCOPE],
      [t('depthDlg.hostHuggingFace'), HF_HOST_OFFICIAL],
    ] as const) {
      const o = document.createElement('option');
      o.value = url;
      o.textContent = label;
      if (ds.remoteHost === url) o.selected = true;
      hostSel.appendChild(o);
    }
    hostSel.onchange = () => {
      ds.remoteHost = hostSel.value;
      c.saveDepthSettings();
    };

    const dtypeSel = document.createElement('select');
    dtypeSel.className = 'synth-cat-select';
    for (const [label, val] of [
      [t('depthDlg.dtypeQ8'), 'q8'],
      [t('depthDlg.dtypeFp16'), 'fp16'],
    ] as const) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      if (ds.dtype === val) o.selected = true;
      dtypeSel.appendChild(o);
    }
    dtypeSel.onchange = () => {
      ds.dtype = dtypeSel.value as 'q8' | 'fp16';
      c.saveDepthSettings();
    };

    const autoLbl = document.createElement('label');
    autoLbl.className = 'synth-check';
    const autoChk = document.createElement('input');
    autoChk.type = 'checkbox';
    autoChk.checked = ds.autoEstimate;
    autoChk.onchange = () => {
      ds.autoEstimate = autoChk.checked;
      ds.autoEstimateManualOff = !autoChk.checked;
      c.saveDepthSettings();
      if (ds.autoEstimate && !c.hasCurrentDepthMap() && !c.depthBusy) {
        void c.estimateCurrentImageDepth(false);
      }
    };
    autoLbl.append(autoChk, document.createTextNode(t('depthDlg.autoEstimate')));

    const gpuSelDepth = document.createElement('select');
    gpuSelDepth.className = 'synth-cat-select';
    for (const [label, val] of [
      [t('depthDlg.gpuDefault'), 'default'],
      [t('depthDlg.gpuHigh'), 'high-performance'],
      [t('depthDlg.gpuLow'), 'low-power'],
    ] as const) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = label;
      if (c.ini.gpuPreference === val) o.selected = true;
      gpuSelDepth.appendChild(o);
    }
    gpuSelDepth.onchange = () => {
      c.ini.gpuPreference = gpuSelDepth.value as GpuPowerPreference;
      c.saveConfig();
      refreshDepthGpuHint();
    };

    const webgpuLbl = document.createElement('label');
    webgpuLbl.className = 'synth-check';
    const webgpuChk = document.createElement('input');
    webgpuChk.type = 'checkbox';
    webgpuChk.checked = ds.preferWebGPU;
    webgpuChk.onchange = () => {
      ds.preferWebGPU = webgpuChk.checked;
      c.saveDepthSettings();
      refreshDepthGpuHint();
    };
    webgpuLbl.append(webgpuChk, document.createTextNode(t('depthDlg.webgpuAccel')));

    modelRow.append(hostSel, dtypeSel, gpuSelDepth, webgpuLbl, autoLbl);
    wrap.appendChild(modelRow);

    const depthGpuHint = document.createElement('div');
    depthGpuHint.className = 'muted-note';
    const refreshDepthGpuHint = () => {
      if (!ds.preferWebGPU) {
        depthGpuHint.textContent = t('depthDlg.deviceCpu');
        return;
      }
      depthGpuHint.textContent = t('depthDlg.deviceProbing');
      void probeWebGpuAdapter(c.ini.gpuPreference).then((name) => {
        depthGpuHint.textContent = t('depthDlg.deviceWebGpu', { name });
      });
    };
    refreshDepthGpuHint();
    wrap.appendChild(depthGpuHint);

    const presetRow = document.createElement('div');
    presetRow.className = 'quick-chip-row';
    const depthPresets: { label: string; apply: () => void }[] = [
      {
        label: t('depthDlg.presetBack'),
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.78;
          ds.shakePulse = 1.25;
          ds.occlusionEnabled = true;
          c.setCurrentDepthOffset(-0.05);
          ds.occlusionSoftness = 0.04;
          ds.volumetricStrength = 0.65;
          ds.depthDrift = 0.45;
          ds.depthSizeEnabled = true;
          ds.depthSizeStrength = 0.75;
        },
      },
      {
        label: t('depthDlg.presetBody'),
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.65;
          ds.shakePulse = 1.0;
          ds.occlusionEnabled = true;
          c.setCurrentDepthOffset(-0.01);
          ds.occlusionSoftness = 0.05;
          ds.volumetricStrength = 0.6;
          ds.depthDrift = 0.5;
          ds.depthSizeEnabled = true;
          ds.depthSizeStrength = 0.85;
        },
      },
      {
        label: t('depthDlg.presetDrift'),
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.48;
          ds.shakePulse = 0.85;
          ds.occlusionEnabled = true;
          c.setCurrentDepthOffset(0.03);
          ds.occlusionSoftness = 0.06;
          ds.volumetricStrength = 0.75;
          ds.depthDrift = 0.9;
          ds.depthSizeEnabled = true;
          ds.depthSizeStrength = 1.35;
        },
      },
    ];
    for (const p of depthPresets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn';
      b.textContent = p.label;
      b.onclick = () => {
        p.apply();
        c.saveDepthSettings();
        this.openDepthStudio();
      };
      presetRow.appendChild(b);
    }
    wrap.appendChild(presetRow);

    const sep1 = document.createElement('hr');
    sep1.className = 'modal-sep';
    wrap.appendChild(sep1);

    const shakeTitle = document.createElement('div');
    shakeTitle.className = 'section-mini-title';
    shakeTitle.textContent = t('depthDlg.secShake');
    wrap.appendChild(shakeTitle);

    this.addSettingRow(
      wrap,
      t('depthDlg.enableShake'),
      this.makeToggle(ds.depthShakeEnabled, (b) => {
        ds.depthShakeEnabled = b;
        c.saveDepthSettings();
      }),
    );

    const shakeModeSel = document.createElement('select');
    for (let idx = 0; idx < 5; idx++) {
      const name = getShakeModeName(idx);
      const o = document.createElement('option');
      o.value = String(idx);
      o.textContent = idx === 3 ? t('shake.recommended', { name }) : name;
      if (c.shakable === idx) o.selected = true;
      shakeModeSel.appendChild(o);
    }
    shakeModeSel.onchange = () => c.setShakeMode(Number(shakeModeSel.value) as 0 | 1 | 2 | 3 | 4);
    this.addSettingRow(wrap, t('depthDlg.shakeMode'), shakeModeSel);

    this.addSettingRow(
      wrap,
      t('depthDlg.shakeFocus'),
      this.makeRange(ds.shakeFocus, 0, 1, 0.02, (v) => {
        ds.shakeFocus = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    this.addSettingRow(
      wrap,
      t('depthDlg.shakePulse'),
      this.makeRange(ds.shakePulse, 0, 2, 0.05, (v) => {
        ds.shakePulse = v;
        c.saveDepthSettings();
      }, (v) => `${v.toFixed(2)}×`).box,
    );

    const sep2 = document.createElement('hr');
    sep2.className = 'modal-sep';
    wrap.appendChild(sep2);

    const occTitle = document.createElement('div');
    occTitle.className = 'section-mini-title';
    occTitle.textContent = t('depthDlg.secOcc');
    wrap.appendChild(occTitle);

    this.addSettingRow(
      wrap,
      t('depthDlg.enableOcc'),
      this.makeToggle(ds.occlusionEnabled, (b) => {
        ds.occlusionEnabled = b;
        c.saveDepthSettings();
      }),
    );

    const depthOffsetRange = this.makeRange(
      ds.depthOffset,
      -0.25,
      0.25,
      0.01,
      (v) => {
        c.pulseDepthPlanePreview(26);
        c.setCurrentDepthOffset(v);
      },
      (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`,
    );
    const setModalPeek = (peeking: boolean) => {
      c.setDepthPlanePreview(peeking);
      const backdrop = this.root.querySelector('.modal-backdrop');
      backdrop?.classList.toggle('depth-peek', peeking);
    };
    const stopModalPeek = () => setModalPeek(false);
    depthOffsetRange.inp.addEventListener('pointerdown', () => {
      setModalPeek(true);
      window.addEventListener('pointerup', stopModalPeek, { once: true });
      window.addEventListener('pointercancel', stopModalPeek, { once: true });
    });
    depthOffsetRange.inp.addEventListener('change', stopModalPeek);
    depthOffsetRange.inp.addEventListener('blur', stopModalPeek);
    this.addSettingRow(wrap, t('depthDlg.offset'), depthOffsetRange.box);

    this.addSettingRow(
      wrap,
      t('depthDlg.softness'),
      this.makeRange(ds.occlusionSoftness, 0.01, 0.15, 0.005, (v) => {
        ds.occlusionSoftness = v;
        c.saveDepthSettings();
      }, (v) => v.toFixed(3)).box,
    );

    this.addSettingRow(
      wrap,
      t('depthDlg.volumetric'),
      this.makeRange(ds.volumetricStrength, 0, 1, 0.05, (v) => {
        ds.volumetricStrength = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    this.addSettingRow(
      wrap,
      t('depthDlg.depthSizeEnable'),
      this.makeToggle(ds.depthSizeEnabled, (b) => {
        ds.depthSizeEnabled = b;
        c.saveDepthSettings();
      }),
    );

    this.addSettingRow(
      wrap,
      t('depthDlg.depthSizeStrength'),
      this.makeRange(ds.depthSizeStrength, 0, 2, 0.05, (v) => {
        ds.depthSizeStrength = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    this.addSettingRow(
      wrap,
      t('depthDlg.drift'),
      this.makeRange(ds.depthDrift, 0, 1, 0.05, (v) => {
        ds.depthDrift = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    const foot = document.createElement('p');
    foot.className = 'muted-note';
    foot.textContent = t('depthDlg.foot', { model: DEPTH_MODEL_ID });
    wrap.appendChild(foot);

    const updateStatus = (st: DepthStatus) => {
      const hasMap = c.hasCurrentDepthMap();
      const item = c.currentImage;
      const holeD = c.getPrimaryHoleDepth();
      if (c.depthBusy) {
        statusText.textContent = st.message || t('depthDlg.statusRunning');
        progFill.style.width = `${Math.max(8, st.progress)}%`;
        progTrack.classList.remove('hidden');
        runBtn.disabled = true;
        runBtn.textContent = t('depthDlg.btnRunning');
      } else if (hasMap && item?.depthMap) {
        const gpuTag = item.depthMap.gpuName ? ` · ${item.depthMap.gpuName}` : '';
        const tag =
          item.depthMap.backend === 'cache'
            ? t('depthDlg.tagCache')
            : item.depthMap.backend === 'imported'
              ? t('depthDlg.tagImported')
              : `${item.depthMap.backend.toUpperCase()}${gpuTag} · ${Math.round(item.depthMap.elapsedMs)}ms`;
        statusText.textContent = t('depthDlg.statusReady', {
          w: item.depthMap.width,
          h: item.depthMap.height,
          tag,
        });
        progFill.style.width = '100%';
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = t('depthDlg.btnRecompute');
      } else if (st.state === 'error') {
        statusText.textContent = t('depthDlg.statusError', { msg: st.message });
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = t('depthDlg.btnRetry');
      } else {
        statusText.textContent = t('depthDlg.statusIdle');
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = t('depthDlg.btnStart');
      }
      holeBadge.textContent = hasMap
        ? ds.enabled
          ? t('depthDlg.badgeDepth', { val: holeD.toFixed(2) })
          : t('depthDlg.badgePaused', { val: holeD.toFixed(2) })
        : t('depthDlg.badgeNone');
      masterToggle.checked = ds.enabled;
      expBtn.disabled = !hasMap;
      heatBtn.disabled = !hasMap || !ds.enabled;
    };

    runBtn.onclick = () => {
      const force = c.hasCurrentDepthMap();
      void c.estimateCurrentImageDepth(force).then(() => {
        autoChk.checked = ds.autoEstimate;
        updateStatus(c.depthService.status);
      });
      autoChk.checked = ds.autoEstimate;
      updateStatus(c.depthService.status);
    };

    c.onDepthStatus = (st) => updateStatus(st);
    updateStatus(c.depthService.status);

    this.openCard(t('depthDlg.title'), wrap, 600);
    this.onCloseCleanup = () => {
      c.onDepthStatus = null;
      c.setDepthPlanePreview(false);
    };
  }

  // ==================== 9. Auto Fire & Slideshow Settings ====================
  openAutoFireMenu(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const topBar = document.createElement('div');
    topBar.className = 'action-bar';
    const toggleAuto = document.createElement('button');
    toggleAuto.type = 'button';
    toggleAuto.className = c.autoEmit ? 'btn-danger' : 'btn-primary';
    toggleAuto.textContent = c.autoEmit ? t('menu.auto.stop') : t('menu.auto.start');
    toggleAuto.onclick = () => {
      c.toggleAutoFire();
      this.openAutoFireMenu();
    };
    const toggleSlide = document.createElement('button');
    toggleSlide.type = 'button';
    toggleSlide.className = c.slideshowAlarm >= 0 ? 'btn-danger' : 'btn-secondary';
    toggleSlide.textContent = c.slideshowAlarm >= 0 ? t('menu.auto.slideStop') : t('menu.auto.slideStart');
    toggleSlide.onclick = () => {
      c.toggleSlideshow();
      this.openAutoFireMenu();
    };
    topBar.append(toggleAuto, toggleSlide);
    wrap.appendChild(topBar);

    const presets: { name: string; imin: number; imax: number; emin: number; emax: number }[] = [
      { name: t('autoDlg.presetFast'), imin: 0.1, imax: 0.4, emin: 0.02, emax: 0.1 },
      { name: t('autoDlg.presetLong'), imin: 0.3, imax: 0.6, emin: 1.5, emax: 4.0 },
      { name: t('autoDlg.presetOccasional'), imin: 1.5, imax: 3.0, emin: 0.2, emax: 0.4 },
      { name: t('autoDlg.presetSlow'), imin: 2.0, imax: 5.0, emin: 3.0, emax: 5.0 },
    ];

    const pGrid = document.createElement('div');
    pGrid.className = 'quick-chip-row';
    for (const p of presets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn';
      b.textContent = p.name;
      b.onclick = () => {
        c.ini.intervalMin = p.imin;
        c.ini.intervalMax = p.imax;
        c.ini.emitTimeMin = p.emin;
        c.ini.emitTimeMax = p.emax;
        c.saveConfig();
        this.openAutoFireMenu();
      };
      pGrid.appendChild(b);
    }
    wrap.appendChild(pGrid);

    const makeNumRow = (label: string, val: number, min: number, max: number, step: number, onSet: (v: number) => void) => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.className = 'num-small';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(val);
      inp.onchange = () => {
        const v = clamp(Number(inp.value) || min, min, max);
        inp.value = String(v);
        onSet(v);
        c.saveConfig();
      };
      this.addSettingRow(wrap, label, inp);
    };

    makeNumRow(t('autoDlg.intervalMin'), c.ini.intervalMin, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.intervalMin = Math.min(v, c.ini.intervalMax);
    });
    makeNumRow(t('autoDlg.intervalMax'), c.ini.intervalMax, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.intervalMax = Math.max(v, c.ini.intervalMin);
    });
    makeNumRow(t('autoDlg.emitMin'), c.ini.emitTimeMin, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.emitTimeMin = Math.min(v, c.ini.emitTimeMax);
    });
    makeNumRow(t('autoDlg.emitMax'), c.ini.emitTimeMax, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.emitTimeMax = Math.max(v, c.ini.emitTimeMin);
    });

    this.addSettingRow(
      wrap,
      t('autoDlg.autoChangeImg'),
      this.makeToggle(c.autoChangeImage, () => c.toggleAutoChangeImage()),
    );
    makeNumRow(t('autoDlg.countToChange'), c.ini.countToChangeImage, 1, 100, 1, (v) => {
      c.ini.countToChangeImage = Math.round(v);
      c.fartCount = c.ini.countToChangeImage;
    });
    makeNumRow(t('autoDlg.slideInterval'), c.ini.slideshowInterval, 1, 600, 1, (v) => {
      c.ini.slideshowInterval = v;
    });

    const sel = document.createElement('select');
    for (const r of ['Random', 'AllRandom', 'Single'] as AutoSelectionRule[]) {
      const opt = document.createElement('option');
      opt.value = r;
      opt.textContent =
        r === 'Random'
          ? t('autoDlg.ruleRandom')
          : r === 'AllRandom'
            ? t('autoDlg.ruleAllRandom')
            : t('autoDlg.ruleSingle');
      if (c.selectionRule === r) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      c.setSelectionRule(sel.value as AutoSelectionRule);
    };
    this.addSettingRow(wrap, t('autoDlg.rule'), sel);

    this.openCard(t('autoDlg.title'), wrap, 460);
  }

  // ==================== 10. Action Recorder (Memory 1-5) ====================
  openRecorderDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const slotSel = document.createElement('select');
    for (let i = 0; i < GM.MEMORY_AREA_MAX; i++) {
      const o = document.createElement('option');
      o.value = String(i);
      const count = c.memoryMaps[i].size;
      o.textContent =
        count > 0 ? t('recDlg.slotOccupied', { num: i + 1 }) : t('recDlg.slotEmpty', { num: i + 1 });
      if (i === c.memoryArea) o.selected = true;
      slotSel.appendChild(o);
    }
    slotSel.onchange = () => {
      c.memoryArea = Number(slotSel.value);
      this.openRecorderDialog();
    };
    this.addSettingRow(wrap, t('recDlg.slot'), slotSel);

    const durInp = document.createElement('input');
    durInp.type = 'number';
    durInp.className = 'num-small';
    durInp.min = '1';
    durInp.max = '120';
    durInp.value = String(c.ini.memoryTime);
    durInp.onchange = () => {
      c.ini.memoryTime = clamp(Number(durInp.value) || 20, 1, 120);
      c.saveConfig();
    };
    this.addSettingRow(wrap, t('recDlg.maxDur'), durInp);

    const actions = document.createElement('div');
    actions.className = 'action-bar';

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.className = c.memoryMode === 1 ? 'btn-danger' : 'btn-primary';
    recBtn.textContent = c.memoryMode === 1 ? t('recDlg.stopRec') : t('recDlg.startRec');
    recBtn.onclick = () => {
      c.toggleMemoryRecord(() =>
        window.confirm(t('recDlg.confirmOverwrite', { num: c.memoryArea + 1 })),
      );
      this.close();
    };

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = c.memoryMode === 2 ? 'btn-danger' : 'btn-secondary';
    playBtn.textContent = c.memoryMode === 2 ? t('recDlg.stopPlay') : t('recDlg.startPlay');
    playBtn.onclick = () => {
      c.toggleMemoryPlay();
      this.close();
    };

    actions.append(recBtn, playBtn);
    wrap.appendChild(actions);

    const tip = document.createElement('p');
    tip.className = 'muted-note';
    tip.textContent = t('recDlg.tip');
    wrap.appendChild(tip);

    this.openCard(t('recDlg.title'), wrap, 400);
  }

  // ==================== 11. Mobile All-in-One Menu Sheet ====================
  openMobileMenuSheet(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const grid = document.createElement('div');
    grid.className = 'mobile-menu-grid';

    const depthSub = c.isDepthEffectActive()
      ? t('common.enabled')
      : c.hasCurrentDepthMap()
        ? t('mobile.dock.depthOff')
        : t('mobile.dock.depthIdle');

    const items: { label: string; sub?: string; active?: boolean; onClick: () => void }[] = [
      { label: t('mobileMenu.gallery'), sub: `${c.curImgIndex + 1}/${c.images.length}`, onClick: () => this.openImageGallery() },
      { label: t('mobileMenu.addImg'), sub: t('mobileMenu.addImgSub'), onClick: () => { this.pickAndAddImages(); this.close(); } },
      { label: t('mobileMenu.setPrimary'), sub: t('mobileMenu.setPrimarySub'), active: c.nowSetting && !c.settingExtraHole, onClick: () => { this.close(); c.startPlaceHole(false); } },
      { label: t('mobileMenu.addExtra'), sub: t('mobileMenu.addExtraSub', { count: c.extraHoles.length }), active: c.nowSetting && c.settingExtraHole, onClick: () => { this.close(); c.startPlaceHole(true); } },
      { label: t('mobileMenu.pattern'), sub: c.lastGasName, onClick: () => this.openPatternPicker() },
      { label: t('mobileMenu.color'), sub: t('mobileMenu.colorSub'), onClick: () => this.openColorPicker() },
      { label: t('mobileMenu.params'), sub: t('mobileMenu.paramsSub', { scale: c.getEffectiveParticleScale().toFixed(2) }), onClick: () => this.openEmitParamsDialog() },
      { label: t('mobileMenu.shake'), sub: getShakeModeName(c.shakable), active: c.shakable > 0, onClick: () => this.openShakeDialog() },
      { label: t('mobileMenu.depth'), sub: depthSub, active: c.isDepthEffectActive(), onClick: () => this.openDepthStudio() },
      {
        label: t('mobileMenu.synth'),
        sub:
          c.synthConfig.mode === 'synth'
            ? t('mobileMenu.synthSubSynth')
            : c.synthConfig.mode === 'mixed'
              ? t('mobileMenu.synthSubMixed')
              : t('mobileMenu.synthSubFiles'),
        onClick: () => this.openSynthStudio(),
      },
      { label: t('mobileMenu.audioFiles'), sub: t('mobileMenu.audioFilesSub'), onClick: () => this.openAudioManager() },
      { label: t('mobileMenu.auto'), sub: c.autoEmit ? t('mobileMenu.autoRunning') : t('common.disabled'), active: c.autoEmit, onClick: () => this.openAutoFireMenu() },
      { label: t('mobileMenu.f8'), sub: c.touka ? t('common.enabled') : getShakeModeName(0), active: c.touka, onClick: () => { c.toggleF8Foreground(); this.openMobileMenuSheet(); } },
      { label: t('mobileMenu.shot'), sub: 'PNG', onClick: () => { c.takeScreenshot(); this.close(); } },
      { label: t('mobileMenu.clear'), sub: t('mobileMenu.clearSub'), onClick: () => { c.clearAllEffects(); this.close(); } },
      { label: t('mobileMenu.mute'), sub: c.audio.isMuted() ? t('tb.soundMuted') : t('mobileMenu.muteNormal'), active: c.audio.isMuted(), onClick: () => { c.setMuted(!c.audio.isMuted()); this.openMobileMenuSheet(); } },
      { label: t('mobileMenu.settings'), sub: t('mobileMenu.settingsSub', { max: c.ini.maxParticles }), onClick: () => this.openSettingsDialog() },
      { label: t('mobileMenu.recorder'), sub: t('mobileMenu.recorderSub', { num: c.memoryArea + 1 }), onClick: () => this.openRecorderDialog() },
      { label: t('mobileMenu.language'), sub: getLocaleMeta().nativeName, onClick: () => this.openLanguageDialog() },
      { label: t('mobileMenu.saveAll'), sub: t('mobileMenu.saveAllSub'), onClick: () => { c.saveAllStateNow(); this.close(); } },
      { label: t('mobileMenu.resetAll'), sub: t('mobileMenu.resetAllSub'), onClick: () => this.openResetDialog() },
      { label: t('mobileMenu.help'), sub: t('mobileMenu.helpSub'), onClick: () => this.openHelpDialog() },
      { label: t('mobileMenu.about'), sub: `v${__APP_VERSION__}`, onClick: () => this.openAboutDialog() },
    ];

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mobile-menu-tile' + (item.active ? ' active' : '');
      btn.innerHTML = `<span class="tile-main">${item.label}</span>${item.sub ? `<span class="tile-sub">${item.sub}</span>` : ''}`;
      btn.onclick = item.onClick;
      grid.appendChild(btn);
    }

    wrap.appendChild(grid);

    const footerRow = document.createElement('div');
    footerRow.className = 'modal-actions';
    const pureBtn = document.createElement('button');
    pureBtn.type = 'button';
    pureBtn.className = 'btn-secondary';
    pureBtn.textContent = t('mobileMenu.pureFullscreen');
    pureBtn.onclick = () => {
      c.sidebarVisible = false;
      c.onUiDirty?.();
      this.close();
    };
    const centerBtn = document.createElement('button');
    centerBtn.type = 'button';
    centerBtn.className = 'btn-secondary';
    centerBtn.textContent = t('mobileMenu.centerView');
    centerBtn.onclick = () => {
      c.resetView();
      this.close();
    };
    footerRow.append(centerBtn, pureBtn);
    wrap.appendChild(footerRow);

    this.openCard(t('mobileMenu.title'), wrap, 520);
  }

  // ==================== 11b. Reset All Parameters / Factory Reset ====================
  openResetDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const note = document.createElement('p');
    note.className = 'muted-note';
    note.textContent = t('resetDlg.note');
    wrap.appendChild(note);

    const resetParamsBtn = document.createElement('button');
    resetParamsBtn.type = 'button';
    resetParamsBtn.className = 'btn-primary';
    resetParamsBtn.textContent = t('resetDlg.paramsOnly');
    resetParamsBtn.onclick = async () => {
      await c.resetAllSettings(false);
      this.close();
    };

    const factoryBtn = document.createElement('button');
    factoryBtn.type = 'button';
    factoryBtn.className = 'btn-danger';
    factoryBtn.textContent = t('resetDlg.factory');
    factoryBtn.onclick = async () => {
      if (window.confirm(t('resetDlg.confirmFactory'))) {
        await c.resetAllSettings(true);
        this.close();
      }
    };

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary';
    cancelBtn.textContent = t('common.cancel');
    cancelBtn.onclick = () => this.close();
    actions.appendChild(cancelBtn);

    wrap.append(resetParamsBtn, factoryBtn, actions);
    this.openCard(t('resetDlg.title'), wrap, 440);
  }

  // ==================== 12. Plain Help Guide (F1) ====================
  private buildHelpContent(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'help-content';
    wrap.innerHTML = `
      <h4>${t('helpDlg.secTouch')}</h4>
      <table class="help-table">
        <tr><td>${t('helpDlg.t1k')}</td><td>${t('helpDlg.t1v')}</td></tr>
        <tr><td>${t('helpDlg.t2k')}</td><td>${t('helpDlg.t2v')}</td></tr>
        <tr><td>${t('helpDlg.t3k')}</td><td>${t('helpDlg.t3v')}</td></tr>
        <tr><td>${t('helpDlg.t4k')}</td><td>${t('helpDlg.t4v')}</td></tr>
        <tr><td>${t('helpDlg.t5k')}</td><td>${t('helpDlg.t5v')}</td></tr>
      </table>
      <h4>${t('helpDlg.secDesktop')}</h4>
      <table class="help-table">
        <tr><td>${t('helpDlg.d1k')}</td><td>${t('helpDlg.d1v')}</td></tr>
        <tr><td>${t('helpDlg.d2k')}</td><td>${t('helpDlg.d2v')}</td></tr>
        <tr><td>${t('helpDlg.d3k')}</td><td>${t('helpDlg.d3v')}</td></tr>
        <tr><td>${t('helpDlg.d4k')}</td><td>${t('helpDlg.d4v')}</td></tr>
        <tr><td>${t('helpDlg.d5k')}</td><td>${t('helpDlg.d5v')}</td></tr>
        <tr><td>${t('helpDlg.d6k')}</td><td>${t('helpDlg.d6v')}</td></tr>
        <tr><td>${t('helpDlg.d7k')}</td><td>${t('helpDlg.d7v')}</td></tr>
        <tr><td>${t('helpDlg.d8k')}</td><td>${t('helpDlg.d8v')}</td></tr>
      </table>
    `;
    return wrap;
  }

  openHelpDialog(): void {
    this.openCard(t('helpDlg.title'), this.buildHelpContent(), 580);
  }

  // ==================== 12b. First-Visit Welcome Screen ====================
  openWelcomeDialog(): void {
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const subtitle = document.createElement('p');
    subtitle.className = 'muted-note';
    subtitle.textContent = t('welcomeDlg.subtitle');
    wrap.appendChild(subtitle);

    // Step 1: Language selection
    const langTitle = document.createElement('div');
    langTitle.className = 'section-mini-title';
    langTitle.textContent = t('welcomeDlg.secLang');
    wrap.appendChild(langTitle);

    const cur = getLocale();
    const langGrid = document.createElement('div');
    langGrid.className = 'welcome-lang-grid';
    for (const loc of LOCALES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lang-card welcome-lang-btn' + (loc.code === cur ? ' active' : '');
      btn.innerHTML = `<span class="lang-card-native">${loc.nativeName}</span><span class="lang-card-code">${loc.shortLabel}</span>`;
      btn.onclick = () => {
        if (getLocale() === loc.code) return;
        // Re-render welcome dialog in the chosen language without dismissing first-visit flag yet
        this.onCloseCleanup = null;
        setLocale(loc.code);
        this.openWelcomeDialog();
      };
      langGrid.appendChild(btn);
    }
    wrap.appendChild(langGrid);

    // Step 2: Quick Help Guide
    const helpTitle = document.createElement('div');
    helpTitle.className = 'section-mini-title';
    helpTitle.textContent = t('welcomeDlg.secHelp');
    wrap.appendChild(helpTitle);

    const helpBox = document.createElement('div');
    helpBox.className = 'welcome-help-box';
    helpBox.appendChild(this.buildHelpContent());
    wrap.appendChild(helpBox);

    // Footer
    const footer = document.createElement('div');
    footer.className = 'welcome-footer';
    const hint = document.createElement('span');
    hint.className = 'muted-note';
    hint.textContent = t('welcomeDlg.hint');

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn-primary';
    startBtn.textContent = t('welcomeDlg.start');
    startBtn.onclick = () => this.close();

    footer.append(hint, startBtn);
    wrap.appendChild(footer);

    this.openCard(t('welcomeDlg.title'), wrap, 580);
    // Mark seen no matter how the user dismisses it (button, X, backdrop click, or Escape)
    this.onCloseCleanup = () => {
      markWelcomeSeenLocal();
    };
  }

  pickAndSetMouseImage(onDone?: () => void): void {
    this.pickFiles('image/*', false, async (files) => {
      if (files[0]) {
        await this.ctrl.addCustomMouseImageFile(files[0]);
      }
      onDone?.();
    });
  }

  // ==================== 13. About Dialog ====================
  openAboutDialog(): void {
    const wrap = document.createElement('div');
    wrap.className = 'help-content';
    const verStr = `v${__APP_VERSION__} (${__GIT_HASH__})`;
    wrap.innerHTML = `
      <table class="help-table">
        <tr><td>${t('aboutDlg.project')}</td><td>${t('app.title')}</td></tr>
        <tr><td>${t('aboutDlg.version')}</td><td><code>${verStr}</code></td></tr>
        <tr><td>${t('aboutDlg.author')}</td><td>k1ng</td></tr>
        <tr><td>${t('aboutDlg.origAuthor')}</td><td>bad ozsn</td></tr>
      </table>
      <p class="muted-note" style="margin-top: 10px;">
        ${t('aboutDlg.desc')}
      </p>
    `;
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    actions.style.marginTop = '12px';

    const issueLink = document.createElement('a');
    issueLink.className = 'btn-secondary';
    issueLink.href = 'https://github.com/FDTGameProjects/fgen_web/issues';
    issueLink.target = '_blank';
    issueLink.rel = 'noopener noreferrer';
    issueLink.textContent = t('aboutDlg.reportIssue');

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-primary';
    okBtn.textContent = t('common.close');
    okBtn.onclick = () => this.close();
    actions.append(issueLink, okBtn);
    wrap.appendChild(actions);

    this.openCard(t('aboutDlg.title'), wrap, 390);
  }

  // ==================== 14. Language Picker Dialog ====================
  openLanguageDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const cur = getLocale();
    const grid = document.createElement('div');
    grid.className = 'lang-picker-grid';

    for (const loc of LOCALES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lang-card' + (loc.code === cur ? ' active' : '');
      btn.innerHTML = `<span class="lang-card-native">${loc.nativeName}</span><span class="lang-card-code">${loc.shortLabel} · ${loc.htmlLang}</span>`;
      btn.onclick = () => {
        setLocale(loc.code);
        c.showOsd(t('osd.langSwitched', { lang: loc.nativeName }));
        this.openLanguageDialog();
      };
      grid.appendChild(btn);
    }
    wrap.appendChild(grid);

    const note = document.createElement('p');
    note.className = 'muted-note';
    note.textContent = t('langDlg.note');
    wrap.appendChild(note);

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-primary';
    closeBtn.textContent = t('common.close');
    closeBtn.onclick = () => this.close();
    actions.appendChild(closeBtn);
    wrap.appendChild(actions);

    this.openCard(t('langDlg.title'), wrap, 400);
  }

  private pickFiles(
    accept: string,
    multiple: boolean,
    onFiles: (files: File[]) => void | Promise<void>,
  ): void {
    if (this.activeFileInput) {
      this.activeFileInput.remove();
      this.activeFileInput = null;
    }

    const inp = document.createElement('input');
    inp.type = 'file';
    if (accept) inp.accept = accept;
    inp.multiple = multiple;
    // Keep attached to DOM (offscreen, not display:none) and strongly referenced so iOS Safari,
    // mobile WebViews, and desktop browsers never GC the element while the OS picker is open.
    inp.style.position = 'fixed';
    inp.style.left = '-9999px';
    inp.style.top = '-9999px';
    inp.style.width = '1px';
    inp.style.height = '1px';
    inp.style.opacity = '0';
    inp.style.pointerEvents = 'none';
    inp.setAttribute('aria-hidden', 'true');
    inp.tabIndex = -1;

    let handled = false;
    const cleanup = () => {
      if (this.activeFileInput === inp) {
        this.activeFileInput = null;
      }
      inp.remove();
    };

    inp.addEventListener('change', () => {
      if (handled) return;
      handled = true;
      const files = inp.files ? Array.from(inp.files) : [];
      cleanup();
      if (files.length > 0) {
        void Promise.resolve(onFiles(files)).catch((err) => {
          console.error('[FartStudio] File picker callback failed:', err);
        });
      }
    });

    inp.addEventListener('cancel', () => {
      if (handled) return;
      handled = true;
      cleanup();
    });

    document.body.appendChild(inp);
    this.activeFileInput = inp;
    inp.click();
  }
}
