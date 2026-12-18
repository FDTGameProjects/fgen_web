import { rgbToHex, SHAKE_MODE_NAMES } from '../engine/constants';
import { stripF8 } from '../engine/storage';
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

  // Dropdown state
  private openMenuId: string | null = null;
  private menuButtons = new Map<string, HTMLButtonElement>();
  private dropdownEl!: HTMLDivElement;
  private restorePill!: HTMLButtonElement;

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
  private tbSourceBtn!: HTMLButtonElement;
  private tbMuteBtn!: HTMLButtonElement;
  private tbAutoBtn!: HTMLButtonElement;
  private tbZoomFocusBtn!: HTMLButtonElement;

  // Mobile header & dock dynamic refs
  private mImgLabel!: HTMLButtonElement;
  private mHoleBtn!: HTMLButtonElement;
  private mZoomBtn!: HTMLButtonElement;
  private mDepthOffsetBar!: HTMLDivElement;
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

  closeMenus(): void {
    if (!this.openMenuId) return;
    this.openMenuId = null;
    this.dropdownEl.classList.add('hidden');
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
        label: '文件',
        items: () => [
          { label: '图片相册与管理...', shortcut: 'F2', onClick: () => d.openImageGallery() },
          { label: '添加本地图片...', onClick: () => d.pickAndAddImages() },
          { label: '上传自定义鼠标图像...', onClick: () => d.pickAndSetMouseImage() },
          {
            label: c.hasCustomMouseImage()
              ? `切换鼠标图像模式 (${c.victimStatus === 0 ? '关闭' : '已开启'})`
              : '切换鼠标图像模式（需先上传）',
            shortcut: 'I',
            disabled: !c.hasCustomMouseImage(),
            onClick: () => c.cycleMouseImage(false),
          },
          {
            label: '清除自定义鼠标图像',
            disabled: !c.hasCustomMouseImage(),
            onClick: () => c.clearCustomMouseImage(),
          },
          { label: '保存当前截图 (PNG)', shortcut: 'F9', onClick: () => c.takeScreenshot() },
          { type: 'sep' },
          { label: '保存当前全部参数', shortcut: 'Ctrl+S', onClick: () => c.saveAllStateNow() },
          { label: '重置所有参数为默认...', onClick: () => d.openResetDialog() },
          { type: 'sep' },
          {
            label: `切换底层背景图（${c.backgrounds.length > 0 ? `已上传 ${c.backgrounds.length} 张` : '需先上传'}）`,
            shortcut: 'T',
            disabled: c.backgrounds.length === 0,
            onClick: () => c.cycleBackground(),
          },
          { label: '清空屏幕烟雾与声音', shortcut: 'Del', onClick: () => c.clearAllEffects() },
        ],
      },
      {
        id: 'effect',
        label: '发射',
        items: () => [
          { label: '选择喷气样式 (共 50 种)...', onClick: () => d.openPatternPicker() },
          { label: '设置主发射点', shortcut: 'S', checked: c.nowSetting && !c.settingExtraHole, onClick: () => c.startPlaceHole(false) },
          { label: '添加辅助发射点（多口同喷）', checked: c.nowSetting && c.settingExtraHole, onClick: () => c.startPlaceHole(true) },
          { label: '显示当前发射点位置', onClick: () => c.previewMarkers() },
          {
            label: `清除辅助发射点 (${c.extraHoles.length})`,
            disabled: c.extraHoles.length === 0,
            onClick: () => c.clearExtraHoles(),
          },
          { type: 'sep' },
          { label: '自定义烟雾颜色...', onClick: () => d.openColorPicker() },
          { label: '调整喷射参数 (数量/大小/速度)...', onClick: () => d.openEmitParamsDialog() },
          { label: '反向喷射', shortcut: 'R', checked: c.reverseShot, onClick: () => c.toggleReverseShot() },
          { label: '发光叠加模式', shortcut: 'B', checked: c.partBlend, onClick: () => c.toggleBlendMode() },
        ],
      },
      {
        id: 'audio',
        label: '声音',
        items: () => [
          { label: '屁声合成器调音台...', shortcut: 'F3', onClick: () => d.openSynthStudio() },
          { type: 'sep' },
          { label: '音源：实时动态合成 (推荐)', checked: c.synthConfig.mode === 'synth', onClick: () => c.setSeSourceMode('synth') },
          { label: '音源：音频文件 (WAV)', checked: c.synthConfig.mode === 'files', onClick: () => c.setSeSourceMode('files') },
          { label: '音源：合成与文件混播', checked: c.synthConfig.mode === 'mixed', onClick: () => c.setSeSourceMode('mixed') },
          { type: 'sep' },
          { label: '管理音效与配音文件...', onClick: () => d.openAudioManager() },
          { label: '试听当前配音', shortcut: 'V', disabled: c.currentVoice === 0, onClick: () => c.playCurrentVoice() },
          {
            label: c.audio.isMuted() ? '取消静音' : '静音',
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
        label: '画面与3D',
        items: () => [
          { label: 'AI 深度分析与 3D 遮挡...', shortcut: 'D', onClick: () => d.openDepthStudio() },
          { type: 'sep' },
          { label: '画面抖动：关闭', checked: c.shakable === 0, onClick: () => c.setShakeMode(0) },
          { label: '画面抖动：垂直抖动', checked: c.shakable === 1, onClick: () => c.setShakeMode(1) },
          { label: '画面抖动：水平抖动', checked: c.shakable === 2, onClick: () => c.setShakeMode(2) },
          { label: '画面抖动：弹跳缩放', checked: c.shakable === 3, onClick: () => c.setShakeMode(3) },
          { label: '画面抖动：随机震颤', checked: c.shakable === 4, onClick: () => c.setShakeMode(4) },
          { label: '抖动详细设置（强度/频率/局部）...', onClick: () => d.openShakeDialog() },
          { type: 'sep' },
          { label: '放大画面', shortcut: 'Ctrl+滚轮', onClick: () => c.setZoom(c.imgScale + 0.3) },
          { label: '缩小画面', onClick: () => c.setZoom(c.imgScale - 0.3) },
          { label: '画面恢复居中 (100%)', shortcut: 'Backspace', onClick: () => c.resetView() },
          { type: 'sep' },
          { label: '纯色抠图（人物置于烟雾前）', shortcut: 'F8', checked: c.touka, onClick: () => c.toggleF8Foreground() },
          {
            label: '显示深度热力图',
            checked: c.depthSettings.showHeatmap,
            disabled: !c.hasCurrentDepthMap(),
            onClick: () => {
              c.depthSettings.showHeatmap = !c.depthSettings.showHeatmap;
              c.saveDepthSettings();
            },
          },
          { type: 'sep' },
          { label: '性能、粒子上限与烟雾大小...', shortcut: 'F4', onClick: () => d.openSettingsDialog() },
          {
            label: '隐藏顶部栏（纯净模式）',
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
        label: '自动',
        items: () => [
          { label: c.autoEmit ? '停止自动放屁' : '开始自动放屁', shortcut: 'A', checked: c.autoEmit, onClick: () => c.toggleAutoFire() },
          { label: '自动放屁频率与规则设置...', onClick: () => d.openAutoFireMenu() },
          { label: c.slideshowAlarm >= 0 ? '停止自动轮播换图' : '开始自动轮播换图', shortcut: 'C', checked: c.slideshowAlarm >= 0, onClick: () => c.toggleSlideshow() },
          { type: 'sep' },
          { label: '动作录制与回放...', onClick: () => d.openRecorderDialog() },
        ],
      },
      {
        id: 'help',
        label: '帮助',
        items: () => [
          { label: '新手引导与快捷键说明', shortcut: 'F1', onClick: () => d.openHelpDialog() },
          { type: 'sep' },
          { label: '关于 Fart Studio...', onClick: () => d.openAboutDialog() },
        ],
      },
    ];
  }

  private openMenu(id: string, anchorBtn: HTMLButtonElement): void {
    const group = this.getMenuGroups().find((g) => g.id === id);
    if (!group) return;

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

    // Prevent canvas mouse events while interacting with chrome
    for (const el of [this.topbarEl, this.mobileDockEl, this.holeBannerEl]) {
      el.addEventListener('mouseenter', () => { this.ctrl.globalMouseAvailable = false; });
      el.addEventListener('mouseleave', () => { this.ctrl.globalMouseAvailable = true; });
    }

    // ==================== 1. Desktop Windows Menu Bar ====================
    const menuBar = document.createElement('div');
    menuBar.className = 'win-menubar desktop-only';

    const brand = document.createElement('span');
    brand.className = 'win-brand';
    brand.textContent = 'Fart Studio';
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

    const hideUiBtn = document.createElement('button');
    hideUiBtn.type = 'button';
    hideUiBtn.className = 'win-menu-right-btn';
    hideUiBtn.textContent = '纯净模式 (H)';
    hideUiBtn.title = '隐藏顶部和底部栏，按 H 恢复';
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

    window.addEventListener('mousedown', (e) => {
      if (!this.openMenuId) return;
      const target = e.target as Node;
      if (!this.dropdownEl.contains(target) && !menuBar.contains(target)) {
        this.closeMenus();
      }
    });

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

    const makeSep = (): HTMLSpanElement => {
      const s = document.createElement('span');
      s.className = 'tb-sep';
      return s;
    };

    // Group 1: Images
    const prevImgBtn = makeTbBtn('◀', '上一张图片 (↓)', () => this.ctrl.prevImage(), 'icon-only');
    this.tbImgLabel = makeTbBtn('图片 1/1', '打开图片相册 (F2)', () => this.dialogs.openImageGallery(), 'tb-wide');
    const nextImgBtn = makeTbBtn('▶', '下一张图片 (↑)', () => this.ctrl.nextImage(), 'icon-only');
    const addImgBtn = makeTbBtn('+ 加图', '导入本地图片', () => this.dialogs.pickAndAddImages());

    // Group 2: Emitter point
    this.tbHoleBtn = makeTbBtn('发射点', '点击后在画面上选发射口位置 (S)', () => this.ctrl.toggleSetHole());

    // Group 3: Pattern, Color, Emit Params
    this.tbPatternBtn = makeTbBtn('样式 ▾', '选择喷气样式（共 50 种）', () => this.dialogs.openPatternPicker(), 'tb-wide');
    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'tb-btn';
    colorBtn.title = '自定义气体颜色';
    this.tbColorSwatch = document.createElement('span');
    this.tbColorSwatch.className = 'color-swatch';
    colorBtn.append(this.tbColorSwatch, document.createTextNode('颜色'));
    colorBtn.onclick = () => {
      this.closeMenus();
      this.dialogs.openColorPicker();
    };
    const paramBtn = makeTbBtn('参数', '调整喷射数量、大小、速度与总体烟雾大小', () => this.dialogs.openEmitParamsDialog());

    // Group 4: Shake & 3D Depth
    this.tbShakeBtn = makeTbBtn('抖动: 关闭', '点击切换画面抖动方式 (W)', () => this.ctrl.cycleShakeMode());
    const shakeCfgBtn = makeTbBtn('⚙', '抖动详细设置（强度/频率/局部弹性）', () => this.dialogs.openShakeDialog(), 'icon-only');
    this.tbDepthBtn = makeTbBtn('3D深度', 'AI 深度分析、局部弹性抖动与遮挡 (D)', () => this.dialogs.openDepthStudio());

    const applyDepthOffset = (val: number) => {
      const clamped = Math.max(-0.25, Math.min(0.25, Math.round(val * 100) / 100));
      this.ctrl.depthSettings.depthOffset = clamped;
      this.ctrl.saveDepthSettings();
    };

    this.tbDepthOffsetWrap = document.createElement('div');
    this.tbDepthOffsetWrap.className = 'tb-slider-wrap';
    this.tbDepthOffsetWrap.title = '烟雾前后深度偏移（负=更靠后易被遮挡 / 正=更靠前，点数值归零）';
    const tbDepthOffLbl = document.createElement('span');
    tbDepthOffLbl.className = 'tb-slider-lbl';
    tbDepthOffLbl.textContent = '偏移';
    this.tbDepthOffsetInput = document.createElement('input');
    this.tbDepthOffsetInput.type = 'range';
    this.tbDepthOffsetInput.className = 'tb-slider-input';
    this.tbDepthOffsetInput.min = '-0.25';
    this.tbDepthOffsetInput.max = '0.25';
    this.tbDepthOffsetInput.step = '0.01';
    this.tbDepthOffsetInput.oninput = () => applyDepthOffset(this.tbDepthOffsetInput.valueAsNumber);
    this.tbDepthOffsetVal = document.createElement('button');
    this.tbDepthOffsetVal.type = 'button';
    this.tbDepthOffsetVal.className = 'tb-slider-val';
    this.tbDepthOffsetVal.title = '点击重置深度偏移为 0.00';
    this.tbDepthOffsetVal.onclick = () => applyDepthOffset(0);
    this.tbDepthOffsetWrap.append(tbDepthOffLbl, this.tbDepthOffsetInput, this.tbDepthOffsetVal);

    // Group 5: Audio
    this.tbSourceBtn = makeTbBtn('音源: 合成', '切换动态合成 / 音频文件 / 混播', () => this.ctrl.cycleSeSourceMode());
    const synthBtn = makeTbBtn('合成器', '打开屁声合成器调音台 (F3)', () => this.dialogs.openSynthStudio());
    this.tbMuteBtn = makeTbBtn('音量', '静音开关', () => this.ctrl.setMuted(!this.ctrl.audio.isMuted()));

    // Group 6: Auto, Quick Zoom (Emitter-Centered) & Utility
    this.tbAutoBtn = makeTbBtn('自动', '开启/停止自动放屁 (A)', () => this.ctrl.toggleAutoFire());
    const zoomInBtn = makeTbBtn('放大+', '以发射源为中心放大 (+50%)', () => this.ctrl.zoomAroundHole(this.ctrl.imgScale + 0.5));
    const zoomOutBtn = makeTbBtn('缩小-', '以发射源为中心缩小 (-50%)', () => this.ctrl.zoomAroundHole(this.ctrl.imgScale - 0.5));
    this.tbZoomFocusBtn = makeTbBtn('特写', '一键以发射源为中心快速放大 / 还原 (Z)', () => this.ctrl.triggerOneShotZoom());
    const centerBtn = makeTbBtn('居中', '恢复默认缩放与居中显示 (Backspace)', () => this.ctrl.resetView());
    const clearBtn = makeTbBtn('清屏', '清除画面烟雾并停止声音 (Del)', () => this.ctrl.clearAllEffects());
    const shotBtn = makeTbBtn('截图', '保存当前画面为 PNG (F9)', () => this.ctrl.takeScreenshot());

    toolbar.append(
      prevImgBtn,
      this.tbImgLabel,
      nextImgBtn,
      addImgBtn,
      makeSep(),
      this.tbHoleBtn,
      makeSep(),
      this.tbPatternBtn,
      colorBtn,
      paramBtn,
      makeSep(),
      this.tbShakeBtn,
      shakeCfgBtn,
      this.tbDepthBtn,
      this.tbDepthOffsetWrap,
      makeSep(),
      this.tbSourceBtn,
      synthBtn,
      this.tbMuteBtn,
      makeSep(),
      this.tbAutoBtn,
      zoomInBtn,
      zoomOutBtn,
      this.tbZoomFocusBtn,
      centerBtn,
      clearBtn,
      shotBtn,
    );
    this.topbarEl.appendChild(toolbar);

    // ==================== 3. Mobile Compact Top Bar ====================
    const mBar = document.createElement('div');
    mBar.className = 'mobile-topbar mobile-only';

    const mPrev = makeTbBtn('◀', '上一张', () => this.ctrl.prevImage(), 'm-btn icon-only');
    this.mImgLabel = makeTbBtn('1/1', '选择图片', () => this.dialogs.openImageGallery(), 'm-btn m-img-btn');
    const mNext = makeTbBtn('▶', '下一张', () => this.ctrl.nextImage(), 'm-btn icon-only');
    const mAdd = makeTbBtn('+图', '添加图片', () => this.dialogs.pickAndAddImages(), 'm-btn');
    this.mHoleBtn = makeTbBtn('选点', '设置发射点位置', () => this.ctrl.toggleSetHole(), 'm-btn');
    this.mZoomBtn = makeTbBtn('特写', '以发射源为中心快速放大/还原', () => this.ctrl.triggerOneShotZoom(), 'm-btn');
    const mMenu = makeTbBtn('菜单', '全部功能', () => this.dialogs.openMobileMenuSheet(), 'm-btn');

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

    const dPattern = makeDockBtn('样式', () => this.dialogs.openPatternPicker());
    this.dockPatternSub = dPattern.sub;

    const dShake = makeDockBtn('抖动', () => this.ctrl.cycleShakeMode());
    this.dockShakeBtn = dShake.btn;
    this.dockShakeSub = dShake.sub;

    const dAudio = makeDockBtn('声音', () => this.dialogs.openSynthStudio());
    this.dockAudioSub = dAudio.sub;

    const dDepth = makeDockBtn('3D深度', () => this.dialogs.openDepthStudio());
    this.dockDepthBtn = dDepth.btn;
    this.dockDepthSub = dDepth.sub;

    const dParams = makeDockBtn('调节', () => this.dialogs.openEmitParamsDialog());
    dParams.sub.textContent = '参数/大小';

    this.mobileDockEl.append(dPattern.btn, dShake.btn, dAudio.btn, dDepth.btn, dParams.btn);

    // Compact mobile depth-offset strip right above the bottom dock (shown when 3D depth is ready)
    this.mDepthOffsetBar = document.createElement('div');
    this.mDepthOffsetBar.className = 'mobile-depth-bar hidden';
    this.mDepthOffsetBar.addEventListener('mouseenter', () => { this.ctrl.globalMouseAvailable = false; });
    this.mDepthOffsetBar.addEventListener('mouseleave', () => { this.ctrl.globalMouseAvailable = true; });
    const mOffLbl = document.createElement('span');
    mOffLbl.className = 'tb-slider-lbl';
    mOffLbl.textContent = '深度偏移';
    this.mDepthOffsetInput = document.createElement('input');
    this.mDepthOffsetInput.type = 'range';
    this.mDepthOffsetInput.className = 'm-depth-slider';
    this.mDepthOffsetInput.min = '-0.25';
    this.mDepthOffsetInput.max = '0.25';
    this.mDepthOffsetInput.step = '0.01';
    this.mDepthOffsetInput.oninput = () => applyDepthOffset(this.mDepthOffsetInput.valueAsNumber);
    this.mDepthOffsetVal = document.createElement('button');
    this.mDepthOffsetVal.type = 'button';
    this.mDepthOffsetVal.className = 'tb-slider-val';
    this.mDepthOffsetVal.title = '点击归零';
    this.mDepthOffsetVal.onclick = () => applyDepthOffset(0);
    this.mDepthOffsetBar.append(mOffLbl, this.mDepthOffsetInput, this.mDepthOffsetVal);
    this.mobileDockEl.parentElement?.insertBefore(this.mDepthOffsetBar, this.mobileDockEl);

    // ==================== 5. Hole Placement Helper Banner ====================
    this.bannerTextEl = document.createElement('span');
    this.bannerTextEl.className = 'hole-banner-text';

    this.bannerPrimaryBtn = document.createElement('button');
    this.bannerPrimaryBtn.type = 'button';
    this.bannerPrimaryBtn.className = 'banner-btn';
    this.bannerPrimaryBtn.textContent = '主发射点';
    this.bannerPrimaryBtn.onclick = () => this.ctrl.startPlaceHole(false);

    this.bannerExtraBtn = document.createElement('button');
    this.bannerExtraBtn.type = 'button';
    this.bannerExtraBtn.className = 'banner-btn';
    this.bannerExtraBtn.textContent = '+ 辅助点';
    this.bannerExtraBtn.onclick = () => this.ctrl.startPlaceHole(true);

    this.bannerClearExtraBtn = document.createElement('button');
    this.bannerClearExtraBtn.type = 'button';
    this.bannerClearExtraBtn.className = 'banner-btn';
    this.bannerClearExtraBtn.textContent = '清除副点';
    this.bannerClearExtraBtn.onclick = () => this.ctrl.clearExtraHoles();

    const bannerDoneBtn = document.createElement('button');
    bannerDoneBtn.type = 'button';
    bannerDoneBtn.className = 'banner-btn primary';
    bannerDoneBtn.textContent = '完成';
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
    this.restorePill.textContent = '显示工具栏 (H)';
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
    this.restorePill.classList.toggle('hidden', !uiHidden);

    // Image selector labels
    const img = c.currentImage;
    const total = c.images.length;
    const idx = total > 0 ? c.curImgIndex + 1 : 0;
    const shortName = img ? stripF8(img.name) : '无图片';
    this.tbImgLabel.textContent = total > 0 ? `${idx}/${total} ${shortName}` : '无图片';
    this.mImgLabel.textContent = total > 0 ? `${idx}/${total}` : '无图';

    // Hole placement state
    this.tbHoleBtn.classList.toggle('active', c.nowSetting);
    this.tbHoleBtn.textContent = c.nowSetting ? '选点中...' : `发射点(${1 + c.extraHoles.length})`;
    this.mHoleBtn.classList.toggle('active', c.nowSetting);
    this.mHoleBtn.textContent = c.nowSetting ? '选点中' : '选点';

    this.holeBannerEl.classList.toggle('hidden', !c.nowSetting);
    if (c.nowSetting) {
      this.bannerTextEl.textContent = c.settingExtraHole
        ? '点击画面添加辅助发射点'
        : '点击画面设置主发射点';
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
    const shakeName = SHAKE_MODE_NAMES[c.shakable];
    this.tbShakeBtn.textContent = `抖动: ${shakeName}`;
    this.tbShakeBtn.classList.toggle('active', c.shakable > 0);
    this.dockShakeBtn.classList.toggle('active', c.shakable > 0);
    this.dockShakeSub.textContent = shakeName;

    // 3D Depth & Quick Depth Offset Slider
    const hasDepth = c.hasCurrentDepthMap();
    const offVal = c.depthSettings.depthOffset;
    const offText = `${offVal > 0 ? '+' : ''}${offVal.toFixed(2)}`;
    this.tbDepthBtn.textContent = c.depthBusy ? '深度计算中...' : hasDepth ? '3D深度: 开' : '3D深度';
    this.tbDepthBtn.classList.toggle('active', hasDepth || c.depthBusy);
    this.tbDepthOffsetWrap.classList.toggle('is-inactive', !hasDepth);
    if (document.activeElement !== this.tbDepthOffsetInput) {
      this.tbDepthOffsetInput.value = String(offVal);
    }
    this.tbDepthOffsetVal.textContent = offText;

    this.dockDepthBtn.classList.toggle('active', hasDepth || c.depthBusy);
    this.dockDepthSub.textContent = c.depthBusy ? '计算中' : hasDepth ? `偏 ${offText}` : '未分析';
    this.mDepthOffsetBar.classList.toggle('hidden', uiHidden || !hasDepth);
    if (document.activeElement !== this.mDepthOffsetInput) {
      this.mDepthOffsetInput.value = String(offVal);
    }
    this.mDepthOffsetVal.textContent = offText;

    // Audio Source & Mute
    const srcShort = c.synthConfig.mode === 'synth' ? '合成' : c.synthConfig.mode === 'mixed' ? '混播' : '文件';
    this.tbSourceBtn.textContent = `音源: ${srcShort}`;
    this.tbMuteBtn.textContent = c.audio.isMuted() ? '已静音' : '声音开';
    this.tbMuteBtn.classList.toggle('warn', c.audio.isMuted());
    this.dockAudioSub.textContent = c.audio.isMuted() ? '静音' : srcShort;

    // Auto fire & Quick emitter-centered zoom
    this.tbAutoBtn.textContent = c.autoEmit ? '自动: 开' : '自动';
    this.tbAutoBtn.classList.toggle('active', c.autoEmit);

    const isZoomed = c.imgScale > 1.35;
    this.tbZoomFocusBtn.textContent = isZoomed ? '还原' : '特写';
    this.tbZoomFocusBtn.classList.toggle('active', isZoomed);
    this.mZoomBtn.textContent = isZoomed ? '还原' : '特写';
    this.mZoomBtn.classList.toggle('active', isZoomed);
  }
}
