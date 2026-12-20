import './style.css';
import { hasSeenWelcomeLocal } from './engine/storage';
import { GameController } from './game/gameController';
import { applyDocumentLocale, getLocaleMeta, onLocaleChange, t } from './i18n';
import { DialogManager } from './ui/dialogs';
import { OsdAndHud } from './ui/osd';
import { TopBarUI } from './ui/topbar';

async function bootstrap(): Promise<void> {
  const stageWrap = document.getElementById('stage-wrap') as HTMLElement;
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const topbarEl = document.getElementById('topbar') as HTMLElement;
  const mobileDockEl = document.getElementById('mobile-dock') as HTMLElement;
  const holeBannerEl = document.getElementById('hole-banner') as HTMLElement;
  const osdLayer = document.getElementById('osd-layer') as HTMLElement;
  const statusBar = document.getElementById('statusbar') as HTMLElement;
  const modalRoot = document.getElementById('modal-root') as HTMLElement;
  const dropOverlay = document.getElementById('drop-overlay') as HTMLElement;

  applyDocumentLocale();
  const ctrl = new GameController(canvas);
  const dialogs = new DialogManager(modalRoot, ctrl);
  const topbar = new TopBarUI(topbarEl, mobileDockEl, holeBannerEl, ctrl, dialogs);
  const hud = new OsdAndHud(osdLayer, statusBar, ctrl, () => dialogs.openSettingsDialog());

  ctrl.onUiDirty = () => topbar.sync();
  onLocaleChange((code) => {
    ctrl.refreshLocalizedState();
    topbar.rebuild();
    hud.refreshLocale();
    ctrl.showOsd(t('osd.langSwitched', { lang: getLocaleMeta(code).nativeName }));
  });

  const syncStageSize = () => {
    const rect = stageWrap.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) {
      ctrl.resizeStage(rect.width, rect.height);
    }
  };

  // Observe exact stage box size so desktop & mobile (address bar, orientation, pure mode) always stay centered
  const ro = new ResizeObserver(() => syncStageSize());
  ro.observe(stageWrap);
  window.addEventListener('resize', syncStageSize);
  window.visualViewport?.addEventListener('resize', syncStageSize);
  syncStageSize();

  // Boot assets & saved state
  await ctrl.init();
  syncStageSize();
  topbar.sync();

  if (!hasSeenWelcomeLocal()) {
    dialogs.openWelcomeDialog();
  }

  // Keyboard bindings
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      topbar.closeMenus();
      dialogs.openHelpDialog();
      return;
    }
    if (e.key === 'F2') {
      e.preventDefault();
      topbar.closeMenus();
      dialogs.openImageGallery();
      return;
    }
    if (e.key === 'F3') {
      e.preventDefault();
      topbar.closeMenus();
      dialogs.openSynthStudio();
      return;
    }
    if (e.key === 'F4') {
      e.preventDefault();
      topbar.closeMenus();
      dialogs.openSettingsDialog();
      return;
    }
    if (
      (e.key === 'd' || e.key === 'D') &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)
    ) {
      e.preventDefault();
      topbar.closeMenus();
      dialogs.openDepthStudio();
      return;
    }
    if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      ctrl.saveAllStateNow();
      return;
    }
    if (e.key === 'Escape') {
      topbar.closeMenus();
      if (ctrl.nowSetting) ctrl.cancelPlaceHole();
      dialogs.close();
      return;
    }
    ctrl.handleKeyDown(e);
  });
  window.addEventListener('keyup', (e) => ctrl.handleKeyUp(e));

  // Canvas mouse & wheel events
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousemove', (e) => ctrl.handleCanvasMouseMove(e));
  canvas.addEventListener('mousedown', (e) => {
    topbar.closeMenus();
    ctrl.handleCanvasMouseDown(e);
  });
  window.addEventListener('mouseup', (e) => ctrl.handleCanvasMouseUp(e));
  canvas.addEventListener('wheel', (e) => ctrl.handleCanvasWheel(e), { passive: false });

  // Canvas touch gestures (1-finger emit/aim/place hole, 2-finger pinch zoom & drag pan)
  canvas.addEventListener('touchstart', (e) => {
    topbar.closeMenus();
    ctrl.handleCanvasTouchStart(e);
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => ctrl.handleCanvasTouchMove(e), { passive: false });
  canvas.addEventListener('touchend', (e) => ctrl.handleCanvasTouchEnd(e));
  canvas.addEventListener('touchcancel', (e) => ctrl.handleCanvasTouchEnd(e));

  // Drag & Drop images or audio files
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add('hidden');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add('hidden');
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    let selectedImg = false;
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      const isImage =
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|jfif|pjpeg|pjp|bmp|webp|gif|avif|svg|ico|heic|heif)$/.test(lower);
      const isAudio =
        file.type.startsWith('audio/') || /\.(wav|mp3|ogg|m4a|flac|aac|webm)$/.test(lower);

      if (isImage) {
        const ok = await ctrl.addCustomImageFile(file, !selectedImg);
        if (ok) selectedImg = true;
      } else if (isAudio) {
        try {
          const buf = await file.arrayBuffer();
          if (ctrl.currentVoice > 0) {
            ctrl.addCustomVoiceFile(ctrl.currentVoice - 1, file.name, buf);
            ctrl.showOsd(t('osd.droppedVoice', { name: file.name }));
          } else {
            const cat = ctrl.getCurrentSeCategory();
            ctrl.addCustomSeFile(cat, file.name, buf);
            ctrl.showOsd(t('osd.droppedSe', { name: file.name }));
          }
        } catch (err) {
          console.error('[FartStudio] Failed to import dropped audio:', err);
        }
      }
    }
    topbar.sync();
  });

  // Clipboard Paste (Ctrl+V) for images
  window.addEventListener('paste', async (e) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement
    ) {
      return;
    }
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;

    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length === 0) return;

    e.preventDefault();
    let selectedImg = false;
    for (const raw of imageFiles) {
      const ext = (raw.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      const named =
        raw.name && raw.name !== 'image.png'
          ? raw
          : new File([raw], `pasted_${Date.now()}.${ext}`, { type: raw.type || 'image/png' });
      const ok = await ctrl.addCustomImageFile(named, !selectedImg);
      if (ok) selectedImg = true;
    }
    topbar.sync();
  });

  // Fixed-timestep logic loop + smooth render loop
  let lastTs = performance.now();
  let accumulator = 0;
  let uiSyncCounter = 0;

  const frame = (now: number) => {
    const dtMs = Math.min(100, Math.max(0, now - lastTs));
    lastTs = now;
    if (dtMs > 0) {
      ctrl.lastFps = ctrl.lastFps * 0.9 + (1000 / dtMs) * 0.1;
    }

    const stepMs = 1000 / Math.max(10, ctrl.roomSpeed);
    accumulator += dtMs;
    let steps = 0;
    while (accumulator >= stepMs && steps < 4) {
      ctrl.step();
      accumulator -= stepMs;
      steps++;
    }
    if (steps === 4) accumulator = 0;

    ctrl.render();
    hud.update();

    uiSyncCounter++;
    if (uiSyncCounter % 6 === 0 && (ctrl.memoryMode !== 0 || ctrl.slideshowAlarm >= 0)) {
      topbar.sync();
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

void bootstrap();
