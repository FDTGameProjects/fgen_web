import { stripF8 } from '../engine/storage';
import { getShakeModeName, t } from '../i18n';
import type { GameController } from '../game/gameController';

export class OsdAndHud {
  private osdLayer: HTMLElement;
  private statusBar: HTMLElement;
  private ctrl: GameController;
  private osdEl: HTMLDivElement;

  // Persistent statusbar elements (zero per-frame DOM recreation)
  private imageEl: HTMLSpanElement;
  private zoomBtn: HTMLButtonElement;
  private holeEl: HTMLSpanElement;
  private partBtn: HTMLButtonElement;
  private meterWrap: HTMLSpanElement;
  private meterBarEl: HTMLElement;
  private flagsEl: HTMLSpanElement;
  private fpsEl: HTMLSpanElement;

  constructor(
    osdLayer: HTMLElement,
    statusBar: HTMLElement,
    ctrl: GameController,
    onOpenSettings?: () => void,
  ) {
    this.osdLayer = osdLayer;
    this.statusBar = statusBar;
    this.ctrl = ctrl;

    this.osdEl = document.createElement('div');
    this.osdEl.className = 'osd-toast hidden';
    this.osdLayer.appendChild(this.osdEl);

    this.statusBar.innerHTML = '';

    const left = document.createElement('div');
    left.className = 'sb-group';

    this.imageEl = document.createElement('span');
    this.imageEl.className = 'sb-item';

    this.zoomBtn = document.createElement('button');
    this.zoomBtn.type = 'button';
    this.zoomBtn.className = 'sb-btn';
    this.zoomBtn.onclick = () => this.ctrl.resetView();

    this.holeEl = document.createElement('span');
    this.holeEl.className = 'sb-item';

    left.append(this.imageEl, this.zoomBtn, this.holeEl);

    const right = document.createElement('div');
    right.className = 'sb-group';

    this.meterWrap = document.createElement('span');
    this.meterWrap.className = 'sb-meter';
    this.meterBarEl = document.createElement('i');
    this.meterWrap.appendChild(this.meterBarEl);

    this.partBtn = document.createElement('button');
    this.partBtn.type = 'button';
    this.partBtn.className = 'sb-btn';
    if (onOpenSettings) {
      this.partBtn.onclick = () => onOpenSettings();
    }

    this.flagsEl = document.createElement('span');
    this.flagsEl.className = 'sb-item sb-accent';

    this.fpsEl = document.createElement('span');
    this.fpsEl.className = 'sb-item sb-muted';

    right.append(this.meterWrap, this.partBtn, this.flagsEl, this.fpsEl);

    this.statusBar.append(left, right);
    this.refreshLocale();
  }

  refreshLocale(): void {
    this.zoomBtn.title = t('hud.zoomTitle');
    this.meterWrap.title = t('hud.volumeMeterTitle');
    this.partBtn.title = t('hud.particlesTitle');
  }

  update(): void {
    const c = this.ctrl;

    // 1. Clean minimalist toast OSD
    if (c.osd && c.ini.showOsd) {
      const alpha = Math.max(0, Math.min(1, c.osd.dispTime / c.roomSpeed));
      this.osdEl.classList.remove('hidden');
      this.setText(this.osdEl, c.osd.text);
      this.osdEl.style.opacity = alpha.toFixed(3);
    } else {
      this.osdEl.classList.add('hidden');
    }

    // 2. Desktop Windows-style bottom status bar
    const img = c.currentImage;
    const totalP = c.ps.count + c.ps2.count;
    const effScale = c.getEffectiveParticleScale();
    const lvlPct = Math.min(100, Math.round(c.lastSoundLevel * 100));

    const flags: string[] = [];
    if (c.isDepthEffectActive()) flags.push(t('hud.flagDepth'));
    if (c.shakable > 0) flags.push(getShakeModeName(c.shakable));
    if (c.touka) flags.push(t('hud.flagChroma'));
    if (c.reverseShot) flags.push(t('hud.flagReverse'));
    if (c.partBlend) flags.push(t('hud.flagBlend'));

    this.setText(
      this.imageEl,
      img ? `${stripF8(img.name)} (${img.width}×${img.height})` : t('hud.noImage'),
    );
    this.setText(this.zoomBtn, t('hud.zoom', { pct: Math.round(c.imgScale * 100) }));
    this.setText(this.holeEl, t('hud.holes', { count: 1 + c.extraHoles.length }));
    this.setText(
      this.partBtn,
      t('hud.particles', { cur: totalP, max: c.ini.maxParticles, scale: effScale.toFixed(2) }),
    );
    this.meterBarEl.style.width = `${lvlPct}%`;
    this.setText(this.flagsEl, flags.join(' · '));
    this.setText(this.fpsEl, `${Math.round(c.lastFps)} fps`);
  }

  private setText(el: HTMLElement, text: string): void {
    if (el.textContent !== text) el.textContent = text;
  }
}
