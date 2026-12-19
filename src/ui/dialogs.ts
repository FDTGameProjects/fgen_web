import {
  clamp,
  GM,
  hexToRgb,
  MODE_TITLES,
  rgbToHex,
  SHAKE_MODE_NAMES,
  SOUND_CATEGORIES,
  type RGB,
  type SoundCategoryKey,
} from '../engine/constants';
import {
  DEPTH_MODEL_ID,
  HF_HOST_MODELSCOPE,
  HF_HOST_OFFICIAL,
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
  SYNTH_PRESETS,
  SYNTH_RANGES,
  type SynthNumericParamKey,
  type SynthParams,
  type SynthRenderResult,
} from '../engine/fartSynth';
import {
  getEffectiveCategoryRecipe,
  stripF8,
  type SeSourceMode,
} from '../engine/storage';
import type { AutoSelectionRule, GameController } from '../game/gameController';
import { PATTERN_NAMES } from '../game/particlePresets';

export class DialogManager {
  private root: HTMLElement;
  private ctrl: GameController;
  private onCloseCleanup: (() => void) | null = null;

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
      for (let i = 0; i < files.length; i++) {
        await this.ctrl.addCustomImageFile(files[i], i === 0);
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
    addImgBtn.textContent = '+ 添加本地图片';
    addImgBtn.onclick = () => this.pickAndAddImages(() => this.openImageGallery());

    const addBgBtn = document.createElement('button');
    addBgBtn.type = 'button';
    addBgBtn.className = 'btn-secondary';
    addBgBtn.textContent = '+ 添加抠图背景';
    addBgBtn.onclick = () =>
      this.pickFiles('image/*', true, async (files) => {
        for (const f of files) await c.addCustomBackgroundFile(f);
        this.openImageGallery();
      });

    const cycleBgBtn = document.createElement('button');
    cycleBgBtn.type = 'button';
    cycleBgBtn.className = 'btn-secondary';
    cycleBgBtn.textContent = `切换背景 (${c.backgrounds.length})`;
    cycleBgBtn.disabled = c.backgrounds.length === 0;
    cycleBgBtn.onclick = () => {
      c.cycleBackground();
      this.openImageGallery();
    };

    const mouseImgBtn = document.createElement('button');
    mouseImgBtn.type = 'button';
    mouseImgBtn.className = 'btn-secondary' + (c.hasCustomMouseImage() && c.victimStatus !== 0 ? ' active-blue' : '');
    mouseImgBtn.textContent = c.hasCustomMouseImage() ? '更换鼠标图像' : '+ 上传鼠标图像';
    mouseImgBtn.onclick = () => this.pickAndSetMouseImage(() => this.openImageGallery());

    topActions.append(addImgBtn, addBgBtn, cycleBgBtn, mouseImgBtn);
    if (c.hasCustomMouseImage()) {
      const toggleMouseBtn = document.createElement('button');
      toggleMouseBtn.type = 'button';
      toggleMouseBtn.className = 'btn-secondary' + (c.victimStatus !== 0 ? ' active-blue' : '');
      toggleMouseBtn.textContent = c.victimStatus === 0 ? '开启鼠标图像' : '切换鼠标大小/关闭';
      toggleMouseBtn.onclick = () => {
        c.cycleMouseImage(false);
        this.openImageGallery();
      };
      const clearMouseBtn = document.createElement('button');
      clearMouseBtn.type = 'button';
      clearMouseBtn.className = 'btn-secondary';
      clearMouseBtn.textContent = '清除鼠标图像';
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
      sub.textContent = `${item.width}×${item.height}${item.depthMap ? ' · 3D已就绪' : ''}`;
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
        del.title = '从列表移除此图片';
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
    hint.textContent = '提示：电脑端可直接将本地图片拖进窗口；手机端点击「添加本地图片」即可从相册选取。';
    wrap.appendChild(hint);

    this.openCard(`图片相册 (${c.images.length} 张)`, wrap, 620);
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
          h.textContent = MODE_TITLES[m];
          sec.appendChild(h);
        }
        const grid = document.createElement('div');
        grid.className = 'pattern-grid';
        for (let p = 0; p < GM.GAS_PATTERN_MAX; p++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pattern-cell' + (m === c.currentMode && p === c.currentPattern ? ' active' : '');
          btn.innerHTML = `<span class="pid">${m + 1}-${p}</span><span class="pname">${PATTERN_NAMES[m][p]}</span>`;
          btn.onclick = () => {
            c.currentMode = m;
            c.currentPattern = p;
            c.lastGasName = PATTERN_NAMES[m][p];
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
      { id: 0, label: '单发喷射' },
      { id: 1, label: '强力扩散' },
      { id: 2, label: '狂风龙卷' },
      { id: 3, label: '持续释放' },
      { id: 4, label: '趣味特效' },
      { id: -1, label: '全部 50 种' },
    ];

    const tabBtns: HTMLButtonElement[] = [];
    for (const t of tabItems) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab-btn' + (t.id === activeTab ? ' active' : '');
      b.textContent = t.label;
      b.onclick = () => {
        activeTab = t.id;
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
    tip.textContent = '点击任意样式立即切换并试喷一次（键盘可用数字 0-9 或 ← → 快速切换）。';
    wrap.appendChild(tip);

    this.openCard('选择喷气样式', wrap, 640);
  }

  // ==================== 3. Emission & Smoke Size Controls ====================
  openEmitParamsDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const sec1 = document.createElement('div');
    sec1.className = 'section-mini-title';
    sec1.textContent = '烟雾外观大小';
    wrap.appendChild(sec1);

    const effNote = document.createElement('div');
    effNote.className = 'muted-note';
    const updateEffNote = () => {
      const img = c.currentImage;
      const resTxt = img ? `${img.width}×${img.height}` : '默认';
      effNote.textContent = `当前图片 (${resTxt}) 实际烟雾倍率：${c.getEffectiveParticleScale().toFixed(2)}×`;
    };
    updateEffNote();

    this.addSettingRow(
      wrap,
      '烟雾总体大小',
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
      ['细腻 0.45×', 0.45],
      ['清爽 0.70×', 0.7],
      ['标准 1.00×', 1.0],
      ['浓重 1.40×', 1.4],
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
      '按图片分辨率自动适配大小',
      this.makeToggle(c.ini.scaleByResolution, (b) => {
        c.ini.scaleByResolution = b;
        c.saveConfig();
        updateEffNote();
      }),
    );
    wrap.appendChild(effNote);

    this.addSettingRow(
      wrap,
      '烟雾不透明度',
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
    sec2.textContent = '喷射力度与数量';
    wrap.appendChild(sec2);

    this.addSettingRow(
      wrap,
      '单次颗粒数量',
      this.makeRange(c.gasNumScale, 0.2, 8.0, 0.1, (v) => c.setScale('num', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      '单次保底粒子下限',
      this.makeRange(
        c.ini.minBurstParticles,
        0,
        20,
        1,
        (v) => {
          c.ini.minBurstParticles = Math.round(v);
          c.saveConfig();
        },
        (v) => (v <= 0 ? '关闭' : `至少 ${Math.round(v)} 个`),
      ).box,
    );
    this.addSettingRow(
      wrap,
      '扩散膨胀幅度',
      this.makeRange(c.gasSizeScale, 0.2, 8.0, 0.1, (v) => c.setScale('size', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      '喷射飞行速度',
      this.makeRange(c.gasSpeedScale, 0.2, 8.0, 0.1, (v) => c.setScale('speed', v), (v) => `${v.toFixed(1)}×`).box,
    );
    this.addSettingRow(
      wrap,
      '持续喷气时长',
      this.makeRange(c.gasAmountScale, 0.2, 6.0, 0.1, (v) => c.setScale('amount', v), (v) => `${v.toFixed(1)}×`).box,
    );

    this.addSettingRow(
      wrap,
      '反向喷射（背离指针方向）',
      this.makeToggle(c.reverseShot, () => c.toggleReverseShot()),
    );
    this.addSettingRow(
      wrap,
      '发光叠加混合',
      this.makeToggle(c.partBlend, () => c.toggleBlendMode()),
    );

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'btn-secondary';
    colorBtn.textContent = '调整烟雾颜色...';
    colorBtn.onclick = () => this.openColorPicker();

    const perfBtn = document.createElement('button');
    perfBtn.type = 'button';
    perfBtn.className = 'btn-secondary';
    perfBtn.textContent = '性能上限与更多设置...';
    perfBtn.onclick = () => this.openSettingsDialog();

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '重置喷射参数';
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

    this.openCard('喷射参数与烟雾大小', wrap, 490);
  }

  // ==================== 4. Color Picker ====================
  openColorPicker(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const inp1 = document.createElement('input');
    inp1.type = 'color';
    inp1.value = rgbToHex(c.gasColor1);
    this.addSettingRow(wrap, '初始颜色', inp1);

    const inp2 = document.createElement('input');
    inp2.type = 'color';
    inp2.value = rgbToHex(c.gasColor2);
    this.addSettingRow(wrap, '消散颜色', inp2);

    const presets = document.createElement('div');
    presets.className = 'quick-chip-row';
    const swatches: { name: string; c1: RGB; c2: RGB }[] = [
      { name: '经典淡黄', c1: [220, 188, 48], c2: [225, 228, 155] },
      { name: '浓郁黄绿', c1: [185, 190, 50], c2: [120, 150, 55] },
      { name: '浓郁棕色', c1: [122, 76, 36], c2: [180, 134, 84] },
      { name: '毒气翠绿', c1: [95, 210, 95], c2: [185, 240, 150] },
      { name: '白烟蒸汽', c1: [235, 240, 245], c2: [190, 200, 215] },
      { name: '粉彩雾气', c1: [244, 143, 177], c2: [252, 228, 236] },
    ];
    for (const sw of swatches) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-chip-btn';
      b.textContent = sw.name;
      b.onclick = () => {
        inp1.value = rgbToHex(sw.c1);
        inp2.value = rgbToHex(sw.c2);
        c.applyCustomColors(sw.c1, sw.c2);
      };
      presets.appendChild(b);
    }
    wrap.appendChild(presets);

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '恢复默认随机色';
    resetBtn.onclick = () => {
      c.resetColors();
      this.close();
    };
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-primary';
    okBtn.textContent = '应用配色';
    okBtn.onclick = () => {
      c.applyCustomColors(hexToRgb(inp1.value), hexToRgb(inp2.value));
      this.close();
    };
    actions.append(resetBtn, okBtn);
    wrap.appendChild(actions);

    this.openCard('自定义烟雾颜色', wrap, 380);
  }

  // ==================== 5. Performance & Global Settings (F4) ====================
  openSettingsDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const perfTitle = document.createElement('div');
    perfTitle.className = 'section-mini-title';
    perfTitle.textContent = '性能防卡顿与烟雾大小';
    wrap.appendChild(perfTitle);

    this.addSettingRow(
      wrap,
      '最大同时粒子数上限',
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
      ['省电 2000', 2000],
      ['推荐 4000', 4000],
      ['浓郁 8000', 8000],
      ['高配 15000', 15000],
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
      '单次喷射保底粒子下限',
      this.makeRange(
        c.ini.minBurstParticles,
        0,
        20,
        1,
        (v) => {
          c.ini.minBurstParticles = Math.round(v);
          c.saveConfig();
        },
        (v) => (v <= 0 ? '关闭' : `至少 ${Math.round(v)} 个`),
      ).box,
    );

    this.addSettingRow(
      wrap,
      '烟雾总体大小倍率',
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
      '按图片分辨率自动适配烟雾大小',
      this.makeToggle(c.ini.scaleByResolution, (b) => {
        c.ini.scaleByResolution = b;
        c.saveConfig();
      }),
    );

    this.addSettingRow(
      wrap,
      '烟雾总体不透明度',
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

    const sep = document.createElement('hr');
    sep.className = 'modal-sep';
    wrap.appendChild(sep);

    const shakeTitle = document.createElement('div');
    shakeTitle.className = 'section-mini-title';
    shakeTitle.textContent = '抖动与画面联动';
    wrap.appendChild(shakeTitle);

    const shakeSel = document.createElement('select');
    SHAKE_MODE_NAMES.forEach((name, idx) => {
      const o = document.createElement('option');
      o.value = String(idx);
      o.textContent = name;
      if (c.shakable === idx) o.selected = true;
      shakeSel.appendChild(o);
    });
    shakeSel.onchange = () => c.setShakeMode(Number(shakeSel.value) as 0 | 1 | 2 | 3 | 4);
    this.addSettingRow(wrap, '当前画面抖动模式', shakeSel);

    this.addSettingRow(
      wrap,
      '抖动强度',
      this.makeRange(c.ini.shake, 0, 50, 1, (v) => {
        c.ini.shake = v;
        c.saveConfig();
      }).box,
    );
    this.addSettingRow(
      wrap,
      '抖动频率',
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
      '抖动跟随声音响度',
      this.makeToggle(c.ini.shakeSynchro, (b) => {
        c.ini.shakeSynchro = b;
        c.saveConfig();
      }),
    );
    this.addSettingRow(
      wrap,
      '粒子浓淡跟随声音响度',
      this.makeToggle(c.ini.synchroMode, (b) => {
        c.ini.synchroMode = b;
        c.saveConfig();
      }),
    );

    const sep2 = document.createElement('hr');
    sep2.className = 'modal-sep';
    wrap.appendChild(sep2);

    this.addSettingRow(
      wrap,
      '纯色抠图（让烟雾从人物背后冒出）',
      this.makeToggle(c.touka, () => c.toggleF8Foreground()),
    );
    this.addSettingRow(
      wrap,
      '显示屏幕上方操作提示',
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
    saveBtn.textContent = '保存全部参数';
    saveBtn.onclick = () => c.saveAllStateNow();
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '重置全部默认...';
    resetBtn.onclick = () => this.openResetDialog();
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn-primary';
    doneBtn.textContent = '完成';
    doneBtn.onclick = () => this.close();
    btnRow.append(saveBtn, resetBtn, doneBtn);
    wrap.appendChild(btnRow);

    this.openCard('画面与性能设置', wrap, 500);
  }

  // ==================== 5b. Dedicated Shake Settings Dialog ====================
  openShakeDialog(): void {
    const c = this.ctrl;
    const ds = c.depthSettings;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const modeTitle = document.createElement('div');
    modeTitle.className = 'section-mini-title';
    modeTitle.textContent = '抖动模式';
    wrap.appendChild(modeTitle);

    const modeChips = document.createElement('div');
    modeChips.className = 'quick-chip-row';
    SHAKE_MODE_NAMES.forEach((name, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-chip-btn' + (c.shakable === idx ? ' active' : '');
      btn.textContent = name;
      btn.onclick = () => {
        c.setShakeMode(idx as 0 | 1 | 2 | 3 | 4);
        this.openShakeDialog();
      };
      modeChips.appendChild(btn);
    });
    wrap.appendChild(modeChips);

    this.addSettingRow(
      wrap,
      '抖动强度',
      this.makeRange(c.ini.shake, 0, 50, 1, (v) => {
        c.ini.shake = v;
        c.saveConfig();
      }).box,
    );
    this.addSettingRow(
      wrap,
      '抖动频率',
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
      '抖动跟随声音响度',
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
    localTitle.textContent = `3D 局部弹性抖动（${c.hasCurrentDepthMap() ? '当前图已就绪' : '需先分析 3D 深度'}）`;
    wrap.appendChild(localTitle);

    this.addSettingRow(
      wrap,
      '启用局部抖动（仅人物局部抖动，背景不动）',
      this.makeToggle(ds.depthShakeEnabled, (b) => {
        ds.depthShakeEnabled = b;
        c.saveDepthSettings();
      }),
    );
    this.addSettingRow(
      wrap,
      '抖动集中范围（小=整个人物 / 大=仅发射口）',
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
      '冲击脉冲膨胀力度',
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
      depthBtn.textContent = '去开启 3D 深度...';
      depthBtn.onclick = () => this.openDepthStudio();
      actions.appendChild(depthBtn);
    }
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '重置抖动参数';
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
    doneBtn.textContent = '完成';
    doneBtn.onclick = () => this.close();
    actions.append(resetBtn, doneBtn);
    wrap.appendChild(actions);

    this.openCard('抖动设置', wrap, 470);
  }

  // ==================== 6. Audio Source & File Manager ====================
  openAudioManager(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const modeTitle = document.createElement('div');
    modeTitle.className = 'section-mini-title';
    modeTitle.textContent = '选择发声方式';
    wrap.appendChild(modeTitle);
    wrap.appendChild(this.buildSeSourceSwitcher(() => this.openAudioManager()));

    const openSynthBtn = document.createElement('button');
    openSynthBtn.type = 'button';
    openSynthBtn.className = 'btn-primary';
    openSynthBtn.textContent = '打开屁声合成器调音台 (F3)';
    openSynthBtn.onclick = () => this.openSynthStudio();
    wrap.appendChild(openSynthBtn);

    const catRow = document.createElement('div');
    catRow.className = 'setting-row';
    const catLbl = document.createElement('span');
    catLbl.textContent = '当前样式绑定的音效分类';
    const catSel = document.createElement('select');
    const curKey = c.getCurrentSeCategory();
    for (const cat of SOUND_CATEGORIES) {
      const o = document.createElement('option');
      o.value = cat.key;
      o.textContent = `${cat.label} (${c.audio.getSeCount(cat.key)} 个文件)`;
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
      '每次发射轻微随机音调',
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
        more.textContent = `+${files.length - 12} 更多`;
        listEl.appendChild(more);
      }
      wrap.appendChild(listEl);
    }

    const uploadSeBtn = document.createElement('button');
    uploadSeBtn.type = 'button';
    uploadSeBtn.className = 'btn-secondary';
    uploadSeBtn.textContent = `向「${c.getCurrentSeLabel()}」添加本地音频 (WAV/MP3/OGG)`;
    uploadSeBtn.onclick = () =>
      this.pickFiles('audio/*', true, async (picked) => {
        for (const f of picked) {
          c.addCustomSeFile(curKey, f.name, await f.arrayBuffer());
        }
        c.showOsd(`已添加并保存 ${picked.length} 个音效文件`);
        this.openAudioManager();
      });
    wrap.appendChild(uploadSeBtn);

    const sep = document.createElement('hr');
    sep.className = 'modal-sep';
    wrap.appendChild(sep);

    const voiceTitle = document.createElement('div');
    voiceTitle.className = 'section-mini-title';
    voiceTitle.textContent = '附加人声配音（可选）';
    wrap.appendChild(voiceTitle);

    const voiceSel = document.createElement('select');
    const offOpt = document.createElement('option');
    offOpt.value = '0';
    offOpt.textContent = '关闭配音';
    if (c.currentVoice === 0) offOpt.selected = true;
    voiceSel.appendChild(offOpt);
    for (let i = 1; i <= c.ini.voiceCount; i++) {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = `配音组 ${i} (${c.audio.getVoiceCount(i - 1)} 个文件)`;
      if (c.currentVoice === i) o.selected = true;
      voiceSel.appendChild(o);
    }
    voiceSel.onchange = () => {
      c.setCurrentVoice(Number(voiceSel.value));
      this.openAudioManager();
    };
    this.addSettingRow(wrap, '当前启用配音组', voiceSel);

    this.addSettingRow(
      wrap,
      '喷气时自动附带播放配音',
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
    upVoice.textContent = `上传配音至组 ${slot}`;
    upVoice.onclick = () =>
      this.pickFiles('audio/*', true, async (picked) => {
        for (const f of picked) {
          c.addCustomVoiceFile(slot - 1, f.name, await f.arrayBuffer());
        }
        if (c.currentVoice === 0) c.setCurrentVoice(1);
        c.showOsd(`已添加并保存 ${picked.length} 个配音文件`);
        this.openAudioManager();
      });
    const testVoice = document.createElement('button');
    testVoice.type = 'button';
    testVoice.className = 'btn-secondary';
    testVoice.textContent = '试听配音';
    testVoice.disabled = c.currentVoice === 0;
    testVoice.onclick = () => c.playCurrentVoice();
    voiceBtns.append(upVoice, testVoice);
    wrap.appendChild(voiceBtns);

    this.openCard('音效与配音管理', wrap, 470);
  }

  private buildSeSourceSwitcher(onSwitch?: (mode: SeSourceMode) => void): HTMLElement {
    const c = this.ctrl;
    const bar = document.createElement('div');
    bar.className = 'segmented-bar';
    const items: { mode: SeSourceMode; label: string }[] = [
      { mode: 'synth', label: '实时动态合成' },
      { mode: 'files', label: '音频文件' },
      { mode: 'mixed', label: '合成+文件混播' },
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
    catModeBtn.textContent = '按分类调音';
    const globalModeBtn = document.createElement('button');
    globalModeBtn.type = 'button';
    globalModeBtn.className = 'seg-btn' + (!c.synthConfig.followCategory ? ' active' : '');
    globalModeBtn.textContent = '全局统一音色';
    scopeSeg.append(catModeBtn, globalModeBtn);

    const catSelect = document.createElement('select');
    catSelect.className = 'synth-cat-select';
    for (const cat of SOUND_CATEGORIES) {
      const opt = document.createElement('option');
      opt.value = cat.key;
      opt.textContent = `分类: ${cat.label}`;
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
    randSeedLbl.append(randSeedChk, document.createTextNode('每次发射随机变化'));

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
    let renderRaf = 0;

    const scopeBox = document.createElement('div');
    scopeBox.className = 'synth-scope';
    const waveCanvas = document.createElement('canvas');
    waveCanvas.className = 'synth-wave-canvas';
    waveCanvas.title = '点击波形任意位置从该处试听';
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
    playBtn.textContent = '▶ 试听';

    const rollBtn = document.createElement('button');
    rollBtn.type = 'button';
    rollBtn.className = 'btn-secondary';
    rollBtn.textContent = '随机合成';
    rollBtn.title = '随机切换预设、声音参数（含混响）和种子并试听';

    const rollSeedBtn = document.createElement('button');
    rollSeedBtn.type = 'button';
    rollSeedBtn.className = 'btn-secondary';
    rollSeedBtn.textContent = '换种子';
    rollSeedBtn.title = '保留当前参数，仅随机更换种子并试听';

    const seedWrap = document.createElement('div');
    seedWrap.className = 'synth-seed-wrap';
    const seedLbl = document.createElement('span');
    seedLbl.textContent = '种子';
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
    exportWavBtn.textContent = '导出 WAV';

    const saveToSeBtn = document.createElement('button');
    saveToSeBtn.type = 'button';
    saveToSeBtn.className = 'btn-secondary';
    saveToSeBtn.textContent = '存入文件池';

    const manageFilesBtn = document.createElement('button');
    manageFilesBtn.type = 'button';
    manageFilesBtn.className = 'btn-secondary';
    manageFilesBtn.textContent = '管理音频文件';
    manageFilesBtn.onclick = () => this.openAudioManager();

    transport.append(playBtn, rollBtn, rollSeedBtn, seedWrap, exportWavBtn, saveToSeBtn, manageFilesBtn);
    wrap.appendChild(transport);

    const presetGrid = document.createElement('div');
    presetGrid.className = 'synth-preset-grid';
    const presetButtons = new Map<string, HTMLButtonElement>();
    for (const key of SYNTH_PRESET_KEYS) {
      const p = SYNTH_PRESETS[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'synth-preset-btn';
      btn.textContent = p.name;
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
      lbl.textContent = meta.label;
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
        writeParams(params);
        updateSliderText(key);
        if (key === 'reverb') updateReverbState();
        if (!renderRaf) {
          renderRaf = requestAnimationFrame(() => {
            renderRaf = 0;
            rerenderWave();
          });
        }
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
    spaceTitle.textContent = '房间混响';
    const spaceHint = document.createElement('span');
    spaceHint.className = 'muted-note';
    spaceHint.textContent = '模拟普通房间自然反射，混响归零为纯干声';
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
    muteBtn.textContent = c.audio.isMuted() ? '取消静音' : '静音';
    muteBtn.onclick = () => {
      c.setMuted(!c.audio.isMuted());
      muteBtn.textContent = c.audio.isMuted() ? '取消静音' : '静音';
    };
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-secondary';
    resetBtn.textContent = '重置当前配方';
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
      const unit = SYNTH_FIELD_META[key].unit;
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
      playBtn.textContent = '▶ 试听';
      setPlayhead(0, false);
    };

    const startPreview = (offsetSec = 0): void => {
      stopPreview();
      if (renderRaf) {
        cancelAnimationFrame(renderRaf);
        renderRaf = 0;
        rerenderWave();
      }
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
            playBtn.textContent = '▶ 试听';
            setPlayhead(0, false);
          }
        },
      );
      previewHandle = handle;
      previewStartTime = startTime;
      playBtn.textContent = '■ 停止';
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
        c.showOsd('种子需为正整数');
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
      if (renderRaf) {
        cancelAnimationFrame(renderRaf);
        renderRaf = 0;
        rerenderWave();
      }
      const wav = encodeWav(rendered);
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      const a = document.createElement('a');
      a.download = `pfft-${params.preset}-${params.seed}.wav`;
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      c.showOsd(`已导出 ${a.download}`);
    };
    saveToSeBtn.onclick = () => {
      if (renderRaf) {
        cancelAnimationFrame(renderRaf);
        renderRaf = 0;
        rerenderWave();
      }
      const wav = encodeWav(rendered);
      const targetCat = c.synthConfig.followCategory ? editCategory : c.getCurrentSeCategory();
      const fname = `pfft_${params.preset}_${params.seed}.wav`;
      c.addCustomSeFile(targetCat, fname, wav.buffer);
      const label = SOUND_CATEGORIES.find((x) => x.key === targetCat)?.label ?? targetCat;
      c.showOsd(`已存入并保存至「${label}」文件池`);
    };

    this.openCard('屁声合成器调音台', wrap, 640);
    this.onCloseCleanup = () => {
      cancelAnimationFrame(renderRaf);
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
    heatBtn.textContent = ds.showHeatmap ? '隐藏深度预览图' : '查看深度预览图';
    heatBtn.onclick = () => {
      ds.showHeatmap = !ds.showHeatmap;
      c.saveDepthSettings();
      heatBtn.textContent = ds.showHeatmap ? '隐藏深度预览图' : '查看深度预览图';
      heatBtn.classList.toggle('active-blue', ds.showHeatmap);
    };

    const impBtn = document.createElement('button');
    impBtn.type = 'button';
    impBtn.className = 'btn-secondary';
    impBtn.textContent = '导入深度图';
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
    expBtn.textContent = '导出深度图';
    expBtn.onclick = () => c.exportCurrentDepthPng();

    actionRow.append(runBtn, heatBtn, impBtn, expBtn);
    wrap.appendChild(actionRow);

    const modelRow = document.createElement('div');
    modelRow.className = 'synth-scope-bar';

    const hostSel = document.createElement('select');
    hostSel.className = 'synth-cat-select';
    for (const [label, url] of [
      ['下载源: ModelScope 国内高速 (推荐)', HF_HOST_MODELSCOPE],
      ['下载源: Hugging Face 官方', HF_HOST_OFFICIAL],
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
      ['轻量模型 q8 (~27MB)', 'q8'],
      ['高精度 fp16 (~49MB)', 'fp16'],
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
      c.saveDepthSettings();
      if (ds.autoEstimate && !c.hasCurrentDepthMap() && !c.depthBusy) {
        void c.estimateCurrentImageDepth(false);
      }
    };
    autoLbl.append(autoChk, document.createTextNode('换图时自动分析'));

    modelRow.append(hostSel, dtypeSel, autoLbl);
    wrap.appendChild(modelRow);

    const presetRow = document.createElement('div');
    presetRow.className = 'quick-chip-row';
    const depthPresets: { label: string; apply: () => void }[] = [
      {
        label: '后方绕身遮挡',
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.78;
          ds.shakePulse = 1.25;
          ds.occlusionEnabled = true;
          ds.depthOffset = -0.05;
          ds.occlusionSoftness = 0.04;
          ds.volumetricStrength = 0.65;
          ds.depthDrift = 0.45;
        },
      },
      {
        label: '贴身立体扩散',
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.65;
          ds.shakePulse = 1.0;
          ds.occlusionEnabled = true;
          ds.depthOffset = -0.01;
          ds.occlusionSoftness = 0.05;
          ds.volumetricStrength = 0.6;
          ds.depthDrift = 0.5;
        },
      },
      {
        label: '空间纵深飘散',
        apply: () => {
          ds.depthShakeEnabled = true;
          ds.shakeFocus = 0.48;
          ds.shakePulse = 0.85;
          ds.occlusionEnabled = true;
          ds.depthOffset = 0.03;
          ds.occlusionSoftness = 0.06;
          ds.volumetricStrength = 0.75;
          ds.depthDrift = 0.9;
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
    shakeTitle.textContent = '局部弹性抖动（仅人物局部抖动，背景不动）';
    wrap.appendChild(shakeTitle);

    this.addSettingRow(
      wrap,
      '启用局部抖动（替代全图晃动）',
      this.makeToggle(ds.depthShakeEnabled, (b) => {
        ds.depthShakeEnabled = b;
        c.saveDepthSettings();
      }),
    );

    const shakeModeSel = document.createElement('select');
    SHAKE_MODE_NAMES.forEach((name, idx) => {
      const o = document.createElement('option');
      o.value = String(idx);
      o.textContent = idx === 3 ? `${name}（推荐）` : name;
      if (c.shakable === idx) o.selected = true;
      shakeModeSel.appendChild(o);
    });
    shakeModeSel.onchange = () => c.setShakeMode(Number(shakeModeSel.value) as 0 | 1 | 2 | 3 | 4);
    this.addSettingRow(wrap, '抖动方式', shakeModeSel);

    this.addSettingRow(
      wrap,
      '抖动集中范围（小=仅发射口 / 大=整个人物）',
      this.makeRange(ds.shakeFocus, 0, 1, 0.02, (v) => {
        ds.shakeFocus = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    this.addSettingRow(
      wrap,
      '局部弹性鼓动幅度',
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
    occTitle.textContent = '3D 立体烟雾与遮挡检测';
    wrap.appendChild(occTitle);

    this.addSettingRow(
      wrap,
      '前景自动遮挡（烟雾绕过更近的肢体/物体）',
      this.makeToggle(ds.occlusionEnabled, (b) => {
        ds.occlusionEnabled = b;
        c.saveDepthSettings();
      }),
    );

    this.addSettingRow(
      wrap,
      '烟雾前后深度偏移（负=偏后 / 正=偏前）',
      this.makeRange(ds.depthOffset, -0.25, 0.25, 0.01, (v) => {
        ds.depthOffset = v;
        c.saveDepthSettings();
      }, (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`).box,
    );

    this.addSettingRow(
      wrap,
      '遮挡边缘柔和度',
      this.makeRange(ds.occlusionSoftness, 0.01, 0.15, 0.005, (v) => {
        ds.occlusionSoftness = v;
        c.saveDepthSettings();
      }, (v) => v.toFixed(3)).box,
    );

    this.addSettingRow(
      wrap,
      '烟雾 3D 光影立体感',
      this.makeRange(ds.volumetricStrength, 0, 1, 0.05, (v) => {
        ds.volumetricStrength = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    this.addSettingRow(
      wrap,
      '前后景深飘散效果',
      this.makeRange(ds.depthDrift, 0, 1, 0.05, (v) => {
        ds.depthDrift = v;
        c.saveDepthSettings();
      }, (v) => `${Math.round(v * 100)}%`).box,
    );

    const foot = document.createElement('p');
    foot.className = 'muted-note';
    foot.textContent = `使用 ${DEPTH_MODEL_ID} 在浏览器本地计算，结果会自动缓存在本机。`;
    wrap.appendChild(foot);

    const updateStatus = (st: DepthStatus) => {
      const hasMap = c.hasCurrentDepthMap();
      const item = c.currentImage;
      const holeD = c.getPrimaryHoleDepth();
      if (c.depthBusy) {
        statusText.textContent = st.message || '正在分析图片深度...';
        progFill.style.width = `${Math.max(8, st.progress)}%`;
        progTrack.classList.remove('hidden');
        runBtn.disabled = true;
        runBtn.textContent = '正在分析...';
      } else if (hasMap && item?.depthMap) {
        const tag =
          item.depthMap.backend === 'cache'
            ? '本机缓存'
            : item.depthMap.backend === 'imported'
              ? '手动导入'
              : `${item.depthMap.backend.toUpperCase()} · ${Math.round(item.depthMap.elapsedMs)}ms`;
        statusText.textContent = `当前图片深度已就绪 (${item.depthMap.width}×${item.depthMap.height} · ${tag})`;
        progFill.style.width = '100%';
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = '重新分析深度';
      } else if (st.state === 'error') {
        statusText.textContent = `分析失败：${st.message}（可尝试切换上方下载源）`;
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = '重试分析';
      } else {
        statusText.textContent = '尚未分析当前图片深度（首次运行将下载约 27MB 模型）';
        progTrack.classList.add('hidden');
        runBtn.disabled = false;
        runBtn.textContent = '开始分析当前图片';
      }
      holeBadge.textContent = hasMap ? `发射点深度 ${holeD.toFixed(2)}` : '未分析';
      expBtn.disabled = !hasMap;
      heatBtn.disabled = !hasMap;
    };

    runBtn.onclick = () => {
      const force = c.hasCurrentDepthMap();
      void c.estimateCurrentImageDepth(force).then(() => updateStatus(c.depthService.status));
      updateStatus(c.depthService.status);
    };

    c.onDepthStatus = (st) => updateStatus(st);
    updateStatus(c.depthService.status);

    this.openCard('AI 深度分析与 3D 遮挡', wrap, 600);
    this.onCloseCleanup = () => {
      c.onDepthStatus = null;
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
    toggleAuto.textContent = c.autoEmit ? '停止自动放屁' : '开始自动放屁';
    toggleAuto.onclick = () => {
      c.toggleAutoFire();
      this.openAutoFireMenu();
    };
    const toggleSlide = document.createElement('button');
    toggleSlide.type = 'button';
    toggleSlide.className = c.slideshowAlarm >= 0 ? 'btn-danger' : 'btn-secondary';
    toggleSlide.textContent = c.slideshowAlarm >= 0 ? '停止自动轮播换图' : '开始自动轮播换图';
    toggleSlide.onclick = () => {
      c.toggleSlideshow();
      this.openAutoFireMenu();
    };
    topBar.append(toggleAuto, toggleSlide);
    wrap.appendChild(topBar);

    const presets: { name: string; imin: number; imax: number; emin: number; emax: number }[] = [
      { name: '高频短喷', imin: 0.1, imax: 0.4, emin: 0.02, emax: 0.1 },
      { name: '连绵长喷', imin: 0.3, imax: 0.6, emin: 1.5, emax: 4.0 },
      { name: '偶尔短喷', imin: 1.5, imax: 3.0, emin: 0.2, emax: 0.4 },
      { name: '慢节奏长喷', imin: 2.0, imax: 5.0, emin: 3.0, emax: 5.0 },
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

    makeNumRow('最短间隔时间 (秒)', c.ini.intervalMin, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.intervalMin = Math.min(v, c.ini.intervalMax);
    });
    makeNumRow('最长间隔时间 (秒)', c.ini.intervalMax, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.intervalMax = Math.max(v, c.ini.intervalMin);
    });
    makeNumRow('最短喷射时长 (秒)', c.ini.emitTimeMin, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.emitTimeMin = Math.min(v, c.ini.emitTimeMax);
    });
    makeNumRow('最长喷射时长 (秒)', c.ini.emitTimeMax, GM.TIME_MIN, GM.TIME_MAX, 0.1, (v) => {
      c.ini.emitTimeMax = Math.max(v, c.ini.emitTimeMin);
    });

    this.addSettingRow(
      wrap,
      '自动放屁时顺便自动换图',
      this.makeToggle(c.autoChangeImage, () => c.toggleAutoChangeImage()),
    );
    makeNumRow('喷几次后自动换下一张图', c.ini.countToChangeImage, 1, 100, 1, (v) => {
      c.ini.countToChangeImage = Math.round(v);
      c.fartCount = c.ini.countToChangeImage;
    });
    makeNumRow('单纯轮播换图间隔 (秒)', c.ini.slideshowInterval, 1, 600, 1, (v) => {
      c.ini.slideshowInterval = v;
    });

    const sel = document.createElement('select');
    for (const r of ['Random', 'AllRandom', 'Single'] as AutoSelectionRule[]) {
      const opt = document.createElement('option');
      opt.value = r;
      opt.textContent = r === 'Random' ? '当前大类随机' : r === 'AllRandom' ? '全 50 种随机' : '仅使用当前样式';
      if (c.selectionRule === r) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.onchange = () => {
      c.setSelectionRule(sel.value as AutoSelectionRule);
    };
    this.addSettingRow(wrap, '自动选样式规则', sel);

    this.openCard('自动播放与轮播设置', wrap, 460);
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
      o.textContent = `存档位 ${i + 1}${count > 0 ? ' (已有录制)' : ' (空)'}`;
      if (i === c.memoryArea) o.selected = true;
      slotSel.appendChild(o);
    }
    slotSel.onchange = () => {
      c.memoryArea = Number(slotSel.value);
      this.openRecorderDialog();
    };
    this.addSettingRow(wrap, '选择录制槽位', slotSel);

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
    this.addSettingRow(wrap, '单次最长录制时长 (秒)', durInp);

    const actions = document.createElement('div');
    actions.className = 'action-bar';

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.className = c.memoryMode === 1 ? 'btn-danger' : 'btn-primary';
    recBtn.textContent = c.memoryMode === 1 ? '停止录制' : '开始录制';
    recBtn.onclick = () => {
      c.toggleMemoryRecord(() => window.confirm(`存档位 ${c.memoryArea + 1} 已有录制内容，是否覆盖？`));
      this.close();
    };

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = c.memoryMode === 2 ? 'btn-danger' : 'btn-secondary';
    playBtn.textContent = c.memoryMode === 2 ? '停止回放' : '循环回放';
    playBtn.onclick = () => {
      c.toggleMemoryPlay();
      this.close();
    };

    actions.append(recBtn, playBtn);
    wrap.appendChild(actions);

    const tip = document.createElement('p');
    tip.className = 'muted-note';
    tip.textContent = '点击「开始录制」后会关闭弹窗，接下来你在画面上的每次喷射都会被记录下来，完成后可循环回放。';
    wrap.appendChild(tip);

    this.openCard('动作录制与回放', wrap, 400);
  }

  // ==================== 11. Mobile All-in-One Menu Sheet ====================
  openMobileMenuSheet(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const grid = document.createElement('div');
    grid.className = 'mobile-menu-grid';

    const items: { label: string; sub?: string; active?: boolean; onClick: () => void }[] = [
      { label: '图片相册', sub: `${c.curImgIndex + 1}/${c.images.length}`, onClick: () => this.openImageGallery() },
      { label: '添加图片', sub: '本地相册', onClick: () => { this.close(); this.pickAndAddImages(); } },
      { label: '设置主发射点', sub: '单点定位', active: c.nowSetting && !c.settingExtraHole, onClick: () => { this.close(); c.startPlaceHole(false); } },
      { label: '添加辅助发射点', sub: `已有 ${c.extraHoles.length} 个`, active: c.nowSetting && c.settingExtraHole, onClick: () => { this.close(); c.startPlaceHole(true); } },
      { label: '喷气样式', sub: c.lastGasName, onClick: () => this.openPatternPicker() },
      { label: '烟雾颜色', sub: '双色渐变', onClick: () => this.openColorPicker() },
      { label: '参数与大小', sub: `雾 ${c.getEffectiveParticleScale().toFixed(2)}×`, onClick: () => this.openEmitParamsDialog() },
      { label: '抖动设置', sub: SHAKE_MODE_NAMES[c.shakable], active: c.shakable > 0, onClick: () => this.openShakeDialog() },
      { label: '3D 深度分析', sub: c.hasCurrentDepthMap() ? '已开启' : '未分析', active: c.hasCurrentDepthMap(), onClick: () => this.openDepthStudio() },
      { label: '屁声合成器', sub: c.synthConfig.mode === 'synth' ? '动态合成' : c.synthConfig.mode === 'mixed' ? '混播' : '文件', onClick: () => this.openSynthStudio() },
      { label: '音频文件管理', sub: '音效/配音', onClick: () => this.openAudioManager() },
      { label: '自动播放', sub: c.autoEmit ? '运行中' : '已关闭', active: c.autoEmit, onClick: () => this.openAutoFireMenu() },
      { label: '纯色抠图前置', sub: c.touka ? '已开启' : '关闭', active: c.touka, onClick: () => { c.toggleF8Foreground(); this.openMobileMenuSheet(); } },
      { label: '保存截图', sub: 'PNG', onClick: () => { c.takeScreenshot(); this.close(); } },
      { label: '清空屏幕', sub: '清除烟雾', onClick: () => { c.clearAllEffects(); this.close(); } },
      { label: '静音开关', sub: c.audio.isMuted() ? '已静音' : '正常', active: c.audio.isMuted(), onClick: () => { c.setMuted(!c.audio.isMuted()); this.openMobileMenuSheet(); } },
      { label: '画面与性能', sub: `上限 ${c.ini.maxParticles}`, onClick: () => this.openSettingsDialog() },
      { label: '动作录制', sub: `槽位 ${c.memoryArea + 1}`, onClick: () => this.openRecorderDialog() },
      { label: '保存全部参数', sub: '含图/音效', onClick: () => { c.saveAllStateNow(); this.close(); } },
      { label: '重置全部默认', sub: '参数/素材', onClick: () => this.openResetDialog() },
      { label: '使用说明', sub: '手势与技巧', onClick: () => this.openHelpDialog() },
      { label: '关于', sub: `v${__APP_VERSION__}`, onClick: () => this.openAboutDialog() },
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
    pureBtn.textContent = '进入纯净全屏模式';
    pureBtn.onclick = () => {
      c.sidebarVisible = false;
      c.onUiDirty?.();
      this.close();
    };
    const centerBtn = document.createElement('button');
    centerBtn.type = 'button';
    centerBtn.className = 'btn-secondary';
    centerBtn.textContent = '画面恢复居中';
    centerBtn.onclick = () => {
      c.resetView();
      this.close();
    };
    footerRow.append(centerBtn, pureBtn);
    wrap.appendChild(footerRow);

    this.openCard('全部功能', wrap, 520);
  }

  // ==================== 11b. Reset All Parameters / Factory Reset ====================
  openResetDialog(): void {
    const c = this.ctrl;
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';

    const note = document.createElement('p');
    note.className = 'muted-note';
    note.textContent =
      '当前所有参数（喷气样式、喷射参数、颜色、抖动、合成器配方、3D深度设置、发射点位置）以及你上传的图片、背景、鼠标图像、自定义音效都会自动保存在本机浏览器中。';
    wrap.appendChild(note);

    const resetParamsBtn = document.createElement('button');
    resetParamsBtn.type = 'button';
    resetParamsBtn.className = 'btn-primary';
    resetParamsBtn.textContent = '仅重置所有参数为默认（保留已上传的图片和音效）';
    resetParamsBtn.onclick = async () => {
      await c.resetAllSettings(false);
      this.close();
    };

    const factoryBtn = document.createElement('button');
    factoryBtn.type = 'button';
    factoryBtn.className = 'btn-danger';
    factoryBtn.textContent = '彻底恢复出厂默认（重置参数 + 清空全部上传素材）';
    factoryBtn.onclick = async () => {
      if (window.confirm('确定要清空所有自己上传的图片、背景、鼠标图和音效并恢复出厂默认吗？此操作无法撤销。')) {
        await c.resetAllSettings(true);
        this.close();
      }
    };

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary';
    cancelBtn.textContent = '取消';
    cancelBtn.onclick = () => this.close();
    actions.appendChild(cancelBtn);

    wrap.append(resetParamsBtn, factoryBtn, actions);
    this.openCard('重置所有参数为默认', wrap, 440);
  }

  // ==================== 12. Plain Help Guide (F1) ====================
  openHelpDialog(): void {
    const wrap = document.createElement('div');
    wrap.className = 'help-content';
    wrap.innerHTML = `
      <h4>手机触屏手势</h4>
      <table class="help-table">
        <tr><td>单指点按 / 按住拖动</td><td>向手指位置喷射，按住移动可实时改变喷射方向</td></tr>
        <tr><td>双指捏合 / 拖动</td><td>自由缩放与平移画面；点顶部「居中」一键复原</td></tr>
        <tr><td>顶部「◀ 1/4 ▶」与「+图」</td><td>切换图片、打开图片相册或从手机导入新图片</td></tr>
        <tr><td>顶部「选点」</td><td>点击后在图片上轻触即可定位主发射点或添加多个辅助发射点</td></tr>
        <tr><td>底部快捷栏</td><td>一键切换样式、开启抖动、调音、开启 3D 深度遮挡或调参数</td></tr>
      </table>
      <h4>电脑键鼠快捷键</h4>
      <table class="help-table">
        <tr><td>左键点击画布 / <code>Space</code> / <code>0–9</code></td><td>朝鼠标方向发射（按住右键同时吸引周围烟雾）</td></tr>
        <tr><td>滚轮 / <code>↑</code> <code>↓</code></td><td>切换上一张 / 下一张图片（支持直接拖入本地图片）</td></tr>
        <tr><td><code>Ctrl + 滚轮</code> / <code>Z</code> / <code>Backspace</code></td><td>缩放画面 / 快速特写放大 / 恢复 100% 居中</td></tr>
        <tr><td>中键拖拽</td><td>平移画面</td></tr>
        <tr><td><code>←</code> <code>→</code> / <code>Shift</code></td><td>切换喷气样式 / 切换大类</td></tr>
        <tr><td><code>S</code> / <code>W</code> / <code>A</code> / <code>C</code></td><td>设置发射点 / 切换抖动 / 自动放屁 / 轮播换图</td></tr>
        <tr><td><code>R</code> / <code>B</code> / <code>Del</code> / <code>H</code></td><td>反向喷射 / 发光模式 / 清空屏幕 / 纯净模式</td></tr>
        <tr><td><code>F2</code> / <code>F3</code> / <code>F4</code> / <code>D</code> / <code>F9</code></td><td>图片相册 / 屁声合成器 / 性能设置 / AI 3D 深度 / 截图</td></tr>
      </table>
    `;
    this.openCard('操作指南', wrap, 580);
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
        <tr><td>项目名称</td><td>Fart Studio · 气体特效工坊</td></tr>
        <tr><td>版本号</td><td><code>${verStr}</code></td></tr>
        <tr><td>作者</td><td>k1ng</td></tr>
        <tr><td>原游戏作者</td><td>bad ozsn</td></tr>
      </table>
      <p class="muted-note" style="margin-top: 10px;">
        基于 WebGL2、Web Audio API 与 Depth Anything V2 重构的现代跨端互动特效工具，支持桌面与移动触屏操作。
      </p>
    `;
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    actions.style.marginTop = '12px';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-primary';
    okBtn.textContent = '关闭';
    okBtn.onclick = () => this.close();
    actions.appendChild(okBtn);
    wrap.appendChild(actions);

    this.openCard('关于', wrap, 390);
  }

  private pickFiles(accept: string, multiple: boolean, onFiles: (files: FileList) => void | Promise<void>): void {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.multiple = multiple;
    inp.onchange = () => {
      if (inp.files && inp.files.length > 0) void onFiles(inp.files);
    };
    inp.click();
  }
}
