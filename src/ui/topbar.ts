import { rgbToHex } from '../engine/constants';
import { stripF8 } from '../engine/storage';
import {
  getLocale,
  getLocaleMeta,
  getShakeModeName,
  LOCALES,
  setLocale,
  t,
  type LocaleCode,
} from '../i18n';
import type { GameController } from '../game/gameController';
import type { DialogManager } from './dialogs';

interface MenuItemSpec {
  type?: 'item' | 'sep';
  label?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

interface MenuGroupSpec {
  id: string;
  label: string;
  items: () => MenuItemSpec[];
}

export class TopBarUI {
  private topbarEl: HTMLElement;
  private mobileDockEl: HTMLElement;
  private holeBannerEl: HTMLElement;
  private ctrl: GameController;
  private dialogs: DialogManager;
  private listenersBound = false;

  // Dropdown state
  private openMenuId: string | null = null;
  private menuButtons = new Map<string, HTMLButtonElement>();
  private menuBarEl: HTMLDivElement | null = null;
  private dropdownEl: HTMLDivElement | null = null;
  private restorePill: HTMLButtonElement | null = null;

  // Quick toolbar dynamic refs (Desktop)
  private tbImgLabel!: HTMLButtonElement;
  private tbHoleBtn!: HTMLButtonElement;
  private tbPatternBtn!: HTMLButtonElement;
  private tbColorSwatch!: HTMLSpanElement;
  private tbShakeBtn!: HTMLButtonElement;
  private tbDepthBtn!: HTMLButtonElement;
  private tbDepthOffsetWrap!: HTMLDivElement;
  private tbDepthOffsetInput!: HTMLInputElement;
  private tbDepthOffsetVal!: HTMLButtonElement;
  private draggingDepthOffset = false;
  private tbSourceBtn!: HTMLButtonElement;
  private tbMuteBtn!: HTMLButtonElement;
  private tbAutoBtn!: HTMLButtonElement;
  private tbZoomFocusBtn!: HTMLButtonElement;

  // Mobile header & dock dynamic refs
  private mImgLabel!: HTMLButtonElement;
  private mHoleBtn!: HTMLButtonElement;
  private mZoomBtn!: HTMLButtonElement;
  private mDepthOffsetBar: HTMLDivElement | null = null;
  private mDepthOffsetInput!: HTMLInputElement;
  private mDepthOffsetVal!: HTMLButtonElement;
  private dockPatternSub!: HTMLSpanElement;
  private dockShakeBtn!: HTMLButtonElement;
  private dockShakeSub!: HTMLSpanElement;
  private dockAudioSub!: HTMLSpanElement;
  private dockDepthBtn!: HTMLButtonElement;
  private dockDepthSub!: HTMLSpanElement;

  // Hole placement banner refs
  private bannerTextEl!: HTMLSpanElement;
  private bannerPrimaryBtn!: HTMLButtonElement;
  private bannerExtraBtn!: HTMLButtonElement;
  private bannerClearExtraBtn!: HTMLButtonElement;

  constructor(
    topbarEl: HTMLElement,
    mobileDockEl: HTMLElement,
    holeBannerEl: HTMLElement,
    ctrl: GameController,
    dialogs: DialogManager,
  ) {
    this.topbarEl = topbarEl;
    this.mobileDockEl = mobileDockEl;
    this.holeBannerEl = holeBannerEl;
    this.ctrl = ctrl;
    this.dialogs = dialogs;
    this.build();
  }

  rebuild(): void {
    this.closeMenus();
    this.build();
  }

  closeMenus(): void {
    if (!this.openMenuId) return;
    this.openMenuId = null;
    this.dropdownEl?.classList.add('hidden');
    for (const btn of this.menuButtons.values()) {
      btn.classList.remove('open');
    }
  }

  private getMenuGroups(): MenuGroupSpec[] {
    const c = this.ctrl;
    const d = this.dialogs;
    return [
      {
        id: 'file',
        label: t('menu.file'),
        items: () => [
          { label: t('menu.file.gallery'), shortcut: 'F2', onClick: () => d.openImageGallery() },
          { label: t('menu.file.addImage'), onClick: () => d.pickAndAddImages() },
          { label: t('menu.file.uploadMouse'), onClick: () => d.pickAndSetMouseImage() },
          {
            label: c.hasCustomMouseImage()
              ? t('menu.file.toggleMouseReady', { state: c.victimStatus === 0 ? t('common.disabled') : t('common.enabled') })
              : t('menu.file.toggleMouseNeedUpload'),
            shortcut: 'I',
            disabled: !c.hasCustomMouseImage(),
            onClick: () => c.cycleMouseImage(false),
          },
          {
            label: t('menu.file.clearMouse'),
            disabled: !c.hasCustomMouseImage(),
            onClick: () => c.clearCustomMouseImage(),
          },
          { label: t('menu.file.screenshot'), shortcut: 'F9', onClick: () => c.takeScreenshot() },
          { type: 'sep' },
          { label: t('menu.file.saveAll'), shortcut: 'Ctrl+S', onClick: () => c.saveAllStateNow() },
          { label: t('menu.file.resetAll'), onClick: () => d.openResetDialog() },
          { type: 'sep' },
          {
            label: t('menu.file.cycleBg', {
              status:
                c.backgrounds.length > 0
                  ? t('menu.file.bgUploaded', { count: c.backgrounds.length })
                  : t('menu.file.bgNeedUpload'),
            }),
            shortcut: 'T',
            disabled: c.backgrounds.length === 0,
            onClick: () => c.cycleBackground(),
          },
          { label: t('menu.file.clearAll'), shortcut: 'Del', onClick: () => c.clearAllEffects() },
        ],
      },
      {
        id: 'effect',
        label: t('menu.effect'),
        items: () => [
          { label: t('menu.effect.patterns'), onClick: () => d.openPatternPicker() },
          { label: t('menu.effect.setPrimaryHole'), shortcut: 'S', checked: c.nowSetting && !c.settingExtraHole, onClick: () => c.startPlaceHole(false) },
          { label: t('menu.effect.addExtraHole'), checked: c.nowSetting && c.settingExtraHole, onClick: () => c.startPlaceHole(true) },
          { label: t('menu.effect.showHoles'), onClick: () => c.previewMarkers() },
          {
            label: t('menu.effect.clearExtraHoles', { count: c.extraHoles.length }),
            disabled: c.extraHoles.length === 0,
            onClick: () => c.clearExtraHoles(),
          },
          { type: 'sep' },
          { label: t('menu.effect.colors'), onClick: () => d.openColorPicker() },
          { label: t('menu.effect.params'), onClick: () => d.openEmitParamsDialog() },
          { label: t('menu.effect.reverse'), shortcut: 'R', checked: c.reverseShot, onClick: () => c.toggleReverseShot() },
          { label: t('menu.effect.blend'), shortcut: 'B', checked: c.partBlend, onClick: () => c.toggleBlendMode() },
        ],
      },
      {
        id: 'audio',
        label: t('menu.audio'),
        items: () => [
          { label: t('menu.audio.synth'), shortcut: 'F3', onClick: () => d.openSynthStudio() },
          { type: 'sep' },
          { label: t('menu.audio.srcSynth'), checked: c.synthConfig.mode === 'synth', onClick: () => c.setSeSourceMode('synth') },
          { label: t('menu.audio.srcFiles'), checked: c.synthConfig.mode === 'files', onClick: () => c.setSeSourceMode('files') },
          { label: t('menu.audio.srcMixed'), checked: c.synthConfig.mode === 'mixed', onClick: () => c.setSeSourceMode('mixed') },
          { type: 'sep' },
          { label: t('menu.audio.manager'), onClick: () => d.openAudioManager() },
          { label: t('menu.audio.testVoice'), shortcut: 'V', disabled: c.currentVoice === 0, onClick: () => c.playCurrentVoice() },
          {
            label: c.audio.isMuted() ? t('menu.audio.unmute') : t('menu.audio.mute'),
            checked: c.audio.isMuted(),
            onClick: () => {
              c.setMuted(!c.audio.isMuted());
              this.sync();
            },
          },
        ],
      },
      {
        id: 'view',
        label: t('menu.view'),
        items: () => [
          {
            label: t('menu.view.depthMaster'),
            checked: c.depthSettings.enabled,
            onClick: () => c.toggleDepthEnabled(),
          },
          { label: t('menu.view.depthStudio'), shortcut: 'D', onClick: () => d.openDepthStudio() },
          { type: 'sep' },
          { label: t('menu.view.shakeItem', { mode: getShakeModeName(0) }), checked: c.shakable === 0, onClick: () => c.setShakeMode(0) },
          { label: t('menu.view.shakeItem', { mode: getShakeModeName(1) }), checked: c.shakable === 1, onClick: () => c.setShakeMode(1) },
          { label: t('menu.view.shakeItem', { mode: getShakeModeName(2) }), checked: c.shakable === 2, onClick: () => c.setShakeMode(2) },
          { label: t('menu.view.shakeItem', { mode: getShakeModeName(3) }), checked: c.shakable === 3, onClick: () => c.setShakeMode(3) },
          { label: t('menu.view.shakeItem', { mode: getShakeModeName(4) }), checked: c.shakable === 4, onClick: () => c.setShakeMode(4) },
          { label: t('menu.view.shakeSettings'), onClick: () => d.openShakeDialog() },
          { type: 'sep' },
          { label: t('menu.view.zoomIn'), shortcut: t('shortcut.ctrlWheel'), onClick: () => c.setZoom(c.imgScale + 0.3) },
          { label: t('menu.view.zoomOut'), onClick: () => c.setZoom(c.imgScale - 0.3) },
          { label: t('menu.view.resetView'), shortcut: 'Backspace', onClick: () => c.resetView() },
          { type: 'sep' },
          {
            label: t('menu.view.clipParticles'),
            checked: c.ini.clipParticlesToImage,
            onClick: () => {
              c.ini.clipParticlesToImage = !c.ini.clipParticlesToImage;
              c.saveConfig();
            },
          },
          { label: t('menu.view.f8Chroma'), shortcut: 'F8', checked: c.touka, onClick: () => c.toggleF8Foreground() },
          {
            label: t('menu.view.heatmap'),
            checked: c.depthSettings.showHeatmap,
            disabled: !c.isDepthEffectActive(),
            onClick: () => {
              c.depthSettings.showHeatmap = !c.depthSettings.showHeatmap;
              c.saveDepthSettings();
            },
          },
          { type: 'sep' },
          { label: t('menu.view.settings'), shortcut: 'F4', onClick: () => d.openSettingsDialog() },
          {
            label: t('menu.view.hideBar'),
            shortcut: 'H',
            onClick: () => {
              c.sidebarVisible = false;
              this.sync();
            },
          },
        ],
      },
      {
        id: 'auto',
        label: t('menu.auto'),
        items: () => [
          { label: c.autoEmit ? t('menu.auto.stop') : t('menu.auto.start'), shortcut: 'A', checked: c.autoEmit, onClick: () => c.toggleAutoFire() },
          { label: t('menu.auto.settings'), onClick: () => d.openAutoFireMenu() },
          { label: c.slideshowAlarm >= 0 ? t('menu.auto.slideStop') : t('menu.auto.slideStart'), shortcut: 'C', checked: c.slideshowAlarm >= 0, onClick: () => c.toggleSlideshow() },
          { type: 'sep' },
          { label: t('menu.auto.recorder'), onClick: () => d.openRecorderDialog() },
        ],
      },
      {
        id: 'help',
        label: t('menu.help'),
        items: () => [
          { label: t('menu.help.guide'), shortcut: 'F1', onClick: () => d.openHelpDialog() },
          { label: t('menu.help.language', { lang: getLocaleMeta().nativeName }), onClick: () => d.openLanguageDialog() },
          { type: 'sep' },
          { label: t('menu.help.about'), onClick: () => d.openAboutDialog() },
        ],
      },
    ];
  }

  private openMenu(id: string, anchorBtn: HTMLButtonElement): void {
    const group = this.getMenuGroups().find((g) => g.id === id);
    if (!group || !this.dropdownEl) return;

    this.openMenuId = id;
    for (const [gid, btn] of this.menuButtons.entries()) {
      btn.classList.toggle('open', gid === id);
    }

    this.dropdownEl.innerHTML = '';
    for (const item of group.items()) {
      if (item.type === 'sep') {
        const hr = document.createElement('div');
        hr.className = 'win-menu-sep';
        this.dropdownEl.appendChild(hr);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'win-menu-item';
      if (item.disabled) btn.disabled = true;

      const check = document.createElement('span');
      check.className = 'win-menu-check';
      check.textContent = item.checked ? '✓' : '';

      const lbl = document.createElement('span');
      lbl.className = 'win-menu-label';
      lbl.textContent = item.label ?? '';

      const sc = document.createElement('span');
      sc.className = 'win-menu-shortcut';
      sc.textContent = item.shortcut ?? '';

      btn.append(check, lbl, sc);
      btn.onclick = (e) => {
        e.stopPropagation();
        this.closeMenus();
        item.onClick?.();
        this.sync();
      };
      this.dropdownEl.appendChild(btn);
    }

    const rect = anchorBtn.getBoundingClientRect();
    this.dropdownEl.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - 250))}px`;
    this.dropdownEl.style.top = `${rect.bottom}px`;
    this.dropdownEl.classList.remove('hidden');
  }

  private build(): void {
    this.topbarEl.innerHTML = '';
    this.mobileDockEl.innerHTML = '';
    this.holeBannerEl.innerHTML = '';
    this.menuButtons.clear();
    this.dropdownEl?.remove();
    this.restorePill?.remove();
    this.mDepthOffsetBar?.remove();

    if (!this.listenersBound) {
      this.listenersBound = true;
      for (const el of [this.topbarEl, this.mobileDockEl, this.holeBannerEl]) {
        el.addEventListener('mouseenter', () => { this.ctrl.globalMouseAvailable = false; });
        el.addEventListener('mouseleave', () => { this.ctrl.globalMouseAvailable = true; });
      }
      window.addEventListener('mousedown', (e) => {
        if (!this.openMenuId) return;
        const target = e.target as Node;
        if (!this.dropdownEl?.contains(target) && !this.menuBarEl?.contains(target)) {
          this.closeMenus();
        }
      });
    }

    // ==================== 1. Desktop Windows Menu Bar ====================
    const menuBar = document.createElement('div');
    menuBar.className = 'win-menubar desktop-only';
    this.menuBarEl = menuBar;

    const brand = document.createElement('span');
    brand.className = 'win-brand';
    brand.textContent = t('app.brand');
    menuBar.appendChild(brand);

    const groups = this.getMenuGroups();
    for (const g of groups) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'win-menu-trigger';
      btn.textContent = g.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.openMenuId === g.id) this.closeMenus();
        else this.openMenu(g.id, btn);
      });
      btn.addEventListener('mouseenter', () => {
        if (this.openMenuId && this.openMenuId !== g.id) {
          this.openMenu(g.id, btn);
        }
      });
      this.menuButtons.set(g.id, btn);
      menuBar.appendChild(btn);
    }

    const menuSpacer = document.createElement('div');
    menuSpacer.className = 'win-spacer';
    menuBar.appendChild(menuSpacer);

    // Compact quick language switcher right in the desktop menu bar
    const langSel = document.createElement('select');
    langSel.className = 'win-lang-select';
    langSel.title = t('common.language');
    const curLoc = getLocale();
    for (const loc of LOCALES) {
      const opt = document.createElement('option');
      opt.value = loc.code;
      opt.textContent = `🌐 ${loc.nativeName}`;
      if (loc.code === curLoc) opt.selected = true;
      langSel.appendChild(opt);
    }
    langSel.onchange = () => {
      this.closeMenus();
      setLocale(langSel.value as LocaleCode);
    };
    menuBar.appendChild(langSel);

    const hideUiBtn = document.createElement('button');
    hideUiBtn.type = 'button';
    hideUiBtn.className = 'win-menu-right-btn';
    hideUiBtn.textContent = t('menu.pureMode');
    hideUiBtn.title = t('menu.pureModeTitle');
    hideUiBtn.onclick = () => {
      this.ctrl.sidebarVisible = false;
      this.closeMenus();
      this.sync();
    };
    menuBar.appendChild(hideUiBtn);

    this.topbarEl.appendChild(menuBar);

    // Dropdown portal
    this.dropdownEl = document.createElement('div');
    this.dropdownEl.className = 'win-dropdown hidden';
    this.dropdownEl.addEventListener('mouseenter', () => { this.ctrl.globalMouseAvailable = false; });
    this.dropdownEl.addEventListener('mouseleave', () => { this.ctrl.globalMouseAvailable = true; });
    document.getElementById('app')?.appendChild(this.dropdownEl);

    // ==================== 2. Desktop Quick Toolbar ====================
    const toolbar = document.createElement('div');
    toolbar.className = 'win-toolbar desktop-only';

    const makeTbBtn = (text: string, title: string, onClick: () => void, cls = ''): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tb-btn ${cls}`.trim();
      b.textContent = text;
      b.title = title;
      b.onclick = () => {
        this.ctrl.audio.unlockAndPredecode();
        this.closeMenus();
        onClick();
        this.sync();
      };
      return b;
    };

    // Group 1: Images
    const prevImgBtn = makeTbBtn('◀', t('tb.prevImgTitle'), () => this.ctrl.prevImage(), 'icon-only');
    this.tbImgLabel = makeTbBtn('1/1', t('tb.imgGalleryTitle'), () => this.dialogs.openImageGallery(), 'tb-wide');
    const nextImgBtn = makeTbBtn('▶', t('tb.nextImgTitle'), () => this.ctrl.nextImage(), 'icon-only');
    const addImgBtn = makeTbBtn(t('tb.addImg'), t('tb.addImgTitle'), () => this.dialogs.pickAndAddImages());

    // Group 2: Emitter point, Pattern, Color, Emit Params
    this.tbHoleBtn = makeTbBtn(t('tb.hole', { count: 1 }), t('tb.holeTitle'), () => this.ctrl.toggleSetHole());
    this.tbPatternBtn = makeTbBtn('▾', t('tb.patternTitle'), () => this.dialogs.openPatternPicker(), 'tb-wide');
    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'tb-btn';
    colorBtn.title = t('tb.colorTitle');
    this.tbColorSwatch = document.createElement('span');
    this.tbColorSwatch.className = 'color-swatch';
    colorBtn.append(this.tbColorSwatch, document.createTextNode(t('tb.color')));
    colorBtn.onclick = () => {
      this.closeMenus();
      this.dialogs.openColorPicker();
    };
    const paramBtn = makeTbBtn(t('tb.params'), t('tb.paramsTitle'), () => this.dialogs.openEmitParamsDialog());

    // Group 3: Shake & 3D Depth
    this.tbShakeBtn = makeTbBtn(t('tb.shake', { mode: getShakeModeName(0) }), t('tb.shakeTitle'), () => this.ctrl.cycleShakeMode());
    const shakeCfgBtn = makeTbBtn('⚙', t('tb.shakeCfgTitle'), () => this.dialogs.openShakeDialog(), 'icon-only');
    this.tbDepthBtn = makeTbBtn(t('tb.depthIdle'), t('tb.depthTitle'), () => {
      if (this.ctrl.hasCurrentDepthMap()) {
        this.ctrl.toggleDepthEnabled();
      } else {
        this.dialogs.openDepthStudio();
      }
    });
    const depthCfgBtn = makeTbBtn('⚙', t('tb.depthCfgTitle'), () => this.dialogs.openDepthStudio(), 'icon-only');

    const applyDepthOffset = (val: number) => {
      this.ctrl.pulseDepthPlanePreview(26);
      this.ctrl.setCurrentDepthOffset(val);
    };
    const bindDepthPreviewEvents = (inp: HTMLInputElement) => {
      const stop = () => {
        this.draggingDepthOffset = false;
        this.ctrl.setDepthPlanePreview(false);
      };
      inp.addEventListener('pointerdown', () => {
        this.draggingDepthOffset = true;
        this.ctrl.setDepthPlanePreview(true);
        window.addEventListener('pointerup', stop, { once: true });
        window.addEventListener('pointercancel', stop, { once: true });
      });
      inp.addEventListener('change', stop);
      inp.addEventListener('blur', stop);
    };

    this.tbDepthOffsetWrap = document.createElement('div');
    this.tbDepthOffsetWrap.className = 'tb-slider-wrap';
    this.tbDepthOffsetWrap.title = t('tb.depthOffsetTitle');
    const tbDepthOffLbl = document.createElement('span');
    tbDepthOffLbl.className = 'tb-slider-lbl';
    tbDepthOffLbl.textContent = t('tb.depthOffset');
    this.tbDepthOffsetInput = document.createElement('input');
    this.tbDepthOffsetInput.type = 'range';
    this.tbDepthOffsetInput.className = 'tb-slider-input';
    this.tbDepthOffsetInput.min = '-0.25';
    this.tbDepthOffsetInput.max = '0.25';
    this.tbDepthOffsetInput.step = '0.01';
    this.tbDepthOffsetInput.oninput = () => applyDepthOffset(this.tbDepthOffsetInput.valueAsNumber);
    bindDepthPreviewEvents(this.tbDepthOffsetInput);
    this.tbDepthOffsetVal = document.createElement('button');
    this.tbDepthOffsetVal.type = 'button';
    this.tbDepthOffsetVal.className = 'tb-slider-val';
    this.tbDepthOffsetVal.title = t('tb.depthOffsetResetTitle');
    this.tbDepthOffsetVal.onclick = () => applyDepthOffset(0);
    this.tbDepthOffsetWrap.append(tbDepthOffLbl, this.tbDepthOffsetInput, this.tbDepthOffsetVal);

    // Group 5: Audio
    this.tbSourceBtn = makeTbBtn(t('tb.source', { src: t('tb.srcSynthShort') }), t('tb.sourceTitle'), () => this.ctrl.cycleSeSourceMode());
    const synthBtn = makeTbBtn(t('tb.synth'), t('tb.synthTitle'), () => this.dialogs.openSynthStudio());
    this.tbMuteBtn = makeTbBtn(t('tb.soundOn'), t('tb.muteTitle'), () => this.ctrl.setMuted(!this.ctrl.audio.isMuted()));

    // Group 6: Auto, Quick Zoom (Emitter-Centered) & Utility
    this.tbAutoBtn = makeTbBtn(t('tb.autoIdle'), t('tb.autoTitle'), () => this.ctrl.toggleAutoFire());
    const zoomInBtn = makeTbBtn(t('tb.zoomIn'), t('tb.zoomInTitle'), () => this.ctrl.zoomAroundHole(this.ctrl.imgScale + 0.5));
    const zoomOutBtn = makeTbBtn(t('tb.zoomOut'), t('tb.zoomOutTitle'), () => this.ctrl.zoomAroundHole(this.ctrl.imgScale - 0.5));
    this.tbZoomFocusBtn = makeTbBtn(t('tb.zoomFocus'), t('tb.zoomFocusTitle'), () => this.ctrl.triggerOneShotZoom());
    const centerBtn = makeTbBtn(t('tb.center'), t('tb.centerTitle'), () => this.ctrl.resetView());
    const clearBtn = makeTbBtn(t('tb.clear'), t('tb.clearTitle'), () => this.ctrl.clearAllEffects());
    const shotBtn = makeTbBtn(t('tb.shot'), t('tb.shotTitle'), () => this.ctrl.takeScreenshot());

    const makeGroup = (...els: HTMLElement[]): HTMLDivElement => {
      const g = document.createElement('div');
      g.className = 'tb-group';
      g.append(...els);
      return g;
    };

    toolbar.append(
      makeGroup(prevImgBtn, this.tbImgLabel, nextImgBtn, addImgBtn),
      makeGroup(this.tbHoleBtn, this.tbPatternBtn, colorBtn, paramBtn),
      makeGroup(this.tbShakeBtn, shakeCfgBtn),
      makeGroup(this.tbDepthBtn, depthCfgBtn, this.tbDepthOffsetWrap),
      makeGroup(this.tbSourceBtn, synthBtn, this.tbMuteBtn),
      makeGroup(this.tbAutoBtn, zoomInBtn, zoomOutBtn, this.tbZoomFocusBtn, centerBtn, clearBtn, shotBtn),
    );
    this.topbarEl.appendChild(toolbar);

    // ==================== 3. Mobile Compact Top Bar ====================
    const mBar = document.createElement('div');
    mBar.className = 'mobile-topbar mobile-only';

    const mPrev = makeTbBtn('◀', t('mobile.prevTitle'), () => this.ctrl.prevImage(), 'm-btn icon-only');
    this.mImgLabel = makeTbBtn('1/1', t('tb.imgGalleryTitle'), () => this.dialogs.openImageGallery(), 'm-btn m-img-btn');
    const mNext = makeTbBtn('▶', t('mobile.nextTitle'), () => this.ctrl.nextImage(), 'm-btn icon-only');
    const mAdd = makeTbBtn(t('mobile.addImg'), t('mobile.addImgTitle'), () => this.dialogs.pickAndAddImages(), 'm-btn');
    this.mHoleBtn = makeTbBtn(t('mobile.hole'), t('mobile.holeTitle'), () => this.ctrl.toggleSetHole(), 'm-btn');
    this.mZoomBtn = makeTbBtn(t('tb.zoomFocus'), t('mobile.zoomTitle'), () => this.ctrl.triggerOneShotZoom(), 'm-btn');
    const mMenu = makeTbBtn(t('mobile.menu'), t('mobile.menuTitle'), () => this.dialogs.openMobileMenuSheet(), 'm-btn');

    const mLeft = document.createElement('div');
    mLeft.className = 'm-group';
    mLeft.append(mPrev, this.mImgLabel, mNext);

    const mRight = document.createElement('div');
    mRight.className = 'm-group';
    mRight.append(mAdd, this.mHoleBtn, this.mZoomBtn, mMenu);

    mBar.append(mLeft, mRight);
    this.topbarEl.appendChild(mBar);

    // ==================== 4. Mobile Bottom Thumb Dock ====================
    const makeDockBtn = (
      title: string,
      onClick: () => void,
    ): { btn: HTMLButtonElement; sub: HTMLSpanElement } => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dock-btn';
      const main = document.createElement('span');
      main.className = 'dock-main';
      main.textContent = title;
      const sub = document.createElement('span');
      sub.className = 'dock-sub';
      btn.append(main, sub);
      btn.onclick = () => {
        this.ctrl.audio.unlockAndPredecode();
        onClick();
        this.sync();
      };
      return { btn, sub };
    };

    const dPattern = makeDockBtn(t('mobile.dock.pattern'), () => this.dialogs.openPatternPicker());
    this.dockPatternSub = dPattern.sub;

    const dShake = makeDockBtn(t('mobile.dock.shake'), () => this.ctrl.cycleShakeMode());
    this.dockShakeBtn = dShake.btn;
    this.dockShakeSub = dShake.sub;

    const dAudio = makeDockBtn(t('mobile.dock.audio'), () => this.dialogs.openSynthStudio());
    this.dockAudioSub = dAudio.sub;

    const dDepth = makeDockBtn(t('mobile.dock.depth'), () => this.dialogs.openDepthStudio());
    this.dockDepthBtn = dDepth.btn;
    this.dockDepthSub = dDepth.sub;

    const dParams = makeDockBtn(t('mobile.dock.params'), () => this.dialogs.openEmitParamsDialog());
    dParams.sub.textContent = t('mobile.dock.paramsSub');

    this.mobileDockEl.append(dPattern.btn, dShake.btn, dAudio.btn, dDepth.btn, dParams.btn);

    // Compact mobile depth-offset strip right above the bottom dock
    this.mDepthOffsetBar = document.createElement('div');
    this.mDepthOffsetBar.className = 'mobile-depth-bar hidden';
    this.mDepthOffsetBar.addEventListener('mouseenter', () => { this.ctrl.globalMouseAvailable = false; });
    this.mDepthOffsetBar.addEventListener('mouseleave', () => { this.ctrl.globalMouseAvailable = true; });
    const mOffLbl = document.createElement('span');
    mOffLbl.className = 'tb-slider-lbl';
    mOffLbl.textContent = t('mobile.depthBarLabel');
    this.mDepthOffsetInput = document.createElement('input');
    this.mDepthOffsetInput.type = 'range';
    this.mDepthOffsetInput.className = 'm-depth-slider';
    this.mDepthOffsetInput.min = '-0.25';
    this.mDepthOffsetInput.max = '0.25';
    this.mDepthOffsetInput.step = '0.01';
    this.mDepthOffsetInput.oninput = () => applyDepthOffset(this.mDepthOffsetInput.valueAsNumber);
    bindDepthPreviewEvents(this.mDepthOffsetInput);
    this.mDepthOffsetVal = document.createElement('button');
    this.mDepthOffsetVal.type = 'button';
    this.mDepthOffsetVal.className = 'tb-slider-val';
    this.mDepthOffsetVal.title = t('mobile.depthBarResetTitle');
    this.mDepthOffsetVal.onclick = () => applyDepthOffset(0);
    this.mDepthOffsetBar.append(mOffLbl, this.mDepthOffsetInput, this.mDepthOffsetVal);
    this.mobileDockEl.parentElement?.insertBefore(this.mDepthOffsetBar, this.mobileDockEl);

    // ==================== 5. Hole Placement Helper Banner ====================
    this.bannerTextEl = document.createElement('span');
    this.bannerTextEl.className = 'hole-banner-text';

    this.bannerPrimaryBtn = document.createElement('button');
    this.bannerPrimaryBtn.type = 'button';
    this.bannerPrimaryBtn.className = 'banner-btn';
    this.bannerPrimaryBtn.textContent = t('banner.primaryBtn');
    this.bannerPrimaryBtn.onclick = () => this.ctrl.startPlaceHole(false);

    this.bannerExtraBtn = document.createElement('button');
    this.bannerExtraBtn.type = 'button';
    this.bannerExtraBtn.className = 'banner-btn';
    this.bannerExtraBtn.textContent = t('banner.extraBtn');
    this.bannerExtraBtn.onclick = () => this.ctrl.startPlaceHole(true);

    this.bannerClearExtraBtn = document.createElement('button');
    this.bannerClearExtraBtn.type = 'button';
    this.bannerClearExtraBtn.className = 'banner-btn';
    this.bannerClearExtraBtn.textContent = t('banner.clearExtraBtn');
    this.bannerClearExtraBtn.onclick = () => this.ctrl.clearExtraHoles();

    const bannerDoneBtn = document.createElement('button');
    bannerDoneBtn.type = 'button';
    bannerDoneBtn.className = 'banner-btn primary';
    bannerDoneBtn.textContent = t('common.done');
    bannerDoneBtn.onclick = () => this.ctrl.cancelPlaceHole();

    this.holeBannerEl.append(
      this.bannerTextEl,
      this.bannerPrimaryBtn,
      this.bannerExtraBtn,
      this.bannerClearExtraBtn,
      bannerDoneBtn,
    );

    // ==================== 6. Floating Restore Button (when UI hidden) ====================
    this.restorePill = document.createElement('button');
    this.restorePill.type = 'button';
    this.restorePill.className = 'restore-pill hidden';
    this.restorePill.textContent = t('menu.restoreUi');
    this.restorePill.onclick = () => {
      this.ctrl.sidebarVisible = true;
      this.sync();
    };
    document.getElementById('app')?.appendChild(this.restorePill);

    this.sync();
  }

  sync(): void {
    const c = this.ctrl;
    const uiHidden = !c.sidebarVisible;

    this.topbarEl.classList.toggle('hidden', uiHidden);
    this.mobileDockEl.classList.toggle('hidden', uiHidden);
    document.getElementById('statusbar')?.classList.toggle('hidden', uiHidden);
    this.restorePill?.classList.toggle('hidden', !uiHidden);

    // Image selector labels
    const img = c.currentImage;
    const total = c.images.length;
    const idx = total > 0 ? c.curImgIndex + 1 : 0;
    const shortName = img ? stripF8(img.name) : t('tb.noImage');
    this.tbImgLabel.textContent = total > 0 ? `${idx}/${total} ${shortName}` : t('tb.noImage');
    this.mImgLabel.textContent = total > 0 ? `${idx}/${total}` : t('mobile.noImg');

    // Hole placement state
    this.tbHoleBtn.classList.toggle('active', c.nowSetting);
    this.tbHoleBtn.textContent = c.nowSetting ? t('tb.holeSetting') : t('tb.hole', { count: 1 + c.extraHoles.length });
    this.mHoleBtn.classList.toggle('active', c.nowSetting);
    this.mHoleBtn.textContent = c.nowSetting ? t('mobile.holeSetting') : t('mobile.hole');

    this.holeBannerEl.classList.toggle('hidden', !c.nowSetting);
    if (c.nowSetting) {
      this.bannerTextEl.textContent = c.settingExtraHole ? t('banner.extraHint') : t('banner.primaryHint');
      this.bannerPrimaryBtn.classList.toggle('active', !c.settingExtraHole);
      this.bannerExtraBtn.classList.toggle('active', c.settingExtraHole);
      this.bannerClearExtraBtn.classList.toggle('hidden', c.extraHoles.length === 0);
    }

    // Pattern & Color
    const pName = c.lastGasName;
    this.tbPatternBtn.textContent = `${c.currentMode + 1}-${c.currentPattern} ${pName} ▾`;
    this.dockPatternSub.textContent = pName;
    this.tbColorSwatch.style.background = `linear-gradient(135deg, ${rgbToHex(c.gasColor1)}, ${rgbToHex(c.gasColor2)})`;

    // Shake
    const shakeName = getShakeModeName(c.shakable);
    this.tbShakeBtn.textContent = t('tb.shake', { mode: shakeName });
    this.tbShakeBtn.classList.toggle('active', c.shakable > 0);
    this.dockShakeBtn.classList.toggle('active', c.shakable > 0);
    this.dockShakeSub.textContent = shakeName;

    // 3D Depth & Quick Depth Offset Slider
    const depthOn = c.depthSettings.enabled;
    const hasDepth = c.hasCurrentDepthMap();
    const depthActive = c.isDepthEffectActive();
    const offVal = c.depthSettings.depthOffset;
    const offText = `${offVal > 0 ? '+' : ''}${offVal.toFixed(2)}`;
    this.tbDepthBtn.textContent = c.depthBusy
      ? t('tb.depthBusy')
      : !depthOn
        ? t('tb.depthOff')
        : hasDepth
          ? t('tb.depthOn')
          : t('tb.depthIdle');
    this.tbDepthBtn.classList.toggle('active', depthActive || c.depthBusy);
    this.tbDepthOffsetWrap.classList.toggle('is-inactive', !depthActive);
    if (!this.draggingDepthOffset) {
      this.tbDepthOffsetInput.value = String(offVal);
    }
    this.tbDepthOffsetVal.textContent = offText;

    this.dockDepthBtn.classList.toggle('active', depthActive || c.depthBusy);
    this.dockDepthSub.textContent = c.depthBusy
      ? t('mobile.dock.depthBusy')
      : !depthOn
        ? t('mobile.dock.depthOff')
        : hasDepth
          ? t('mobile.dock.depthOffset', { val: offText })
          : t('mobile.dock.depthIdle');
    this.mDepthOffsetBar?.classList.toggle('hidden', uiHidden || !depthActive);
    if (!this.draggingDepthOffset) {
      this.mDepthOffsetInput.value = String(offVal);
    }
    this.mDepthOffsetVal.textContent = offText;

    // Audio Source & Mute
    const srcShort =
      c.synthConfig.mode === 'synth'
        ? t('tb.srcSynthShort')
        : c.synthConfig.mode === 'mixed'
          ? t('tb.srcMixedShort')
          : t('tb.srcFilesShort');
    this.tbSourceBtn.textContent = t('tb.source', { src: srcShort });
    this.tbMuteBtn.textContent = c.audio.isMuted() ? t('tb.soundMuted') : t('tb.soundOn');
    this.tbMuteBtn.classList.toggle('warn', c.audio.isMuted());
    this.dockAudioSub.textContent = c.audio.isMuted() ? t('mobile.dock.audioMuted') : srcShort;

    // Auto fire & Quick emitter-centered zoom
    this.tbAutoBtn.textContent = c.autoEmit ? t('tb.autoOn') : t('tb.autoIdle');
    this.tbAutoBtn.classList.toggle('active', c.autoEmit);

    const isZoomed = c.imgScale > 1.35;
    this.tbZoomFocusBtn.textContent = isZoomed ? t('tb.zoomReset') : t('tb.zoomFocus');
    this.tbZoomFocusBtn.classList.toggle('active', isZoomed);
    this.mZoomBtn.textContent = isZoomed ? t('tb.zoomReset') : t('tb.zoomFocus');
    this.mZoomBtn.classList.toggle('active', isZoomed);
  }
}
