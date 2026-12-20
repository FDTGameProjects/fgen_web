import {
  PsChange,
  PsDeflect,
  PsDistr,
  PsForce,
  PsShape,
  PtShape,
  type RGB,
} from './constants';

/**
 * 2D/3D particle simulation engine:
 *   - Particle spawning, emitters (burst/stream), and distribution sampling
 *   - 7-stage step update (age/sub-particles, motion/gravity/attractors, deflectors,
 *     changers, destroyers, size/color/alpha interpolation, streaming emitters)
 *   - Triangle-wave wiggle modulation and configurable draw order
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Triangle wave in [-1, +1] for given integer phase & period (16, 20, or 24). */
export function gmTriWave(phase: number, period: number): number {
  const m = ((phase % period) + period) % period;
  const q = period / 4;
  let t = m / q;
  if (t > 2.0) t = 4.0 - t;
  return t - 1.0;
}

/** Distribution sampling across linear, Gaussian, and inverse-Gaussian curves. */
export function sampleDistr(minVal: number, maxVal: number, distr: PsDistr): number {
  if (maxVal <= minVal) return minVal;
  let u: number;
  if (distr === PsDistr.GAUSSIAN) {
    // Rejection-sampled Gaussian centered at 0.5 (exp(-x^2) bell curve)
    let x = 0.5;
    for (let tries = 0; tries < 32; tries++) {
      x = Math.random();
      const d = (x - 0.5) * 2.5;
      if (Math.random() < Math.exp(-d * d)) break;
    }
    u = x;
  } else if (distr === PsDistr.INVGAUSSIAN) {
    let x = 0;
    for (let tries = 0; tries < 32; tries++) {
      x = Math.random();
      const d = (x - 0.5) * 2.5;
      if (Math.random() >= Math.exp(-d * d)) break;
    }
    u = x;
  } else {
    u = Math.random();
  }
  return minVal + (maxVal - minVal) * u;
}

function hsvToRgb(h255: number, s255: number, v255: number): RGB {
  const h = (((h255 % 256) + 256) % 256) / 256 * 6;
  const s = Math.max(0, Math.min(255, s255)) / 255;
  const v = Math.max(0, Math.min(255, v255)) / 255;
  const i = Math.floor(h);
  const f = h - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0, g = 0, b = 0;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    case 5: r = v; g = p; b = q; break;
  }
  return [r * 255, g * 255, b * 255];
}

export interface PartType {
  id: number;
  shape: PtShape;
  spriteKey: string | null; // if non-null, overrides shape (e.g. 'spr_part_heart')
  spriteSubCount: number;
  spriteAnimate: boolean;
  spriteStretch: boolean;
  spriteRandom: boolean;

  sizeMin: number;
  sizeMax: number;
  sizeIncr: number;
  sizeWiggle: number;

  xscale: number;
  yscale: number;

  angMin: number;
  angMax: number;
  angIncr: number;
  angWiggle: number;
  angRelative: boolean;

  speedMin: number;
  speedMax: number;
  speedIncr: number;
  speedWiggle: number;

  dirMin: number;
  dirMax: number;
  dirIncr: number;
  dirWiggle: number;

  gravAmount: number;
  gravDir: number;

  lifeMin: number;
  lifeMax: number;

  // Color evaluation mode:
  // 0=color1, 1=color2, 2=color3, 3=rgb_range, 4=hsv_range, 5=mix
  colorMode: 0 | 1 | 2 | 3 | 4 | 5;
  c1: RGB;
  c2: RGB;
  c3: RGB;
  rMin: number; rMax: number;
  gMin: number; gMax: number;
  bMin: number; bMax: number;

  a1: number;
  a2: number;
  a3: number;

  additive: boolean;

  stepNumber: number;
  stepType: number; // -1 if none
  deathNumber: number;
  deathType: number; // -1 if none
}

export interface Particle {
  alive: boolean;
  typeId: number;
  age: number;
  life: number;
  x: number;
  y: number;
  xprev: number;
  yprev: number;
  z: number;
  vz: number;
  speed: number;
  dir: number;
  ang: number;
  r: number;
  g: number;
  b: number;
  customC1?: RGB;
  customC2?: RGB;
  alpha: number;
  size: number;
  startSub: number;
  seed: number;
}

export interface PartEmitter {
  active: boolean;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  shape: PsShape;
  distr: PsDistr;
  streamType: number;
  streamCount: number;
}

export interface PartAttractor {
  active: boolean;
  x: number;
  y: number;
  force: number;
  dist: number;
  kind: PsForce;
  additive: boolean;
}

export interface PartDestroyer {
  active: boolean;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  shape: PsShape;
}

export interface PartDeflector {
  active: boolean;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  kind: PsDeflect;
  friction: number;
}

export interface PartChanger {
  active: boolean;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  shape: PsShape;
  type1: number;
  type2: number;
  kind: PsChange;
}

export class PartTypeRegistry {
  private types: (PartType | null)[] = [];

  create(): number {
    const id = this.types.length;
    this.types.push(this.makeDefault(id));
    return id;
  }

  private makeDefault(id: number): PartType {
    return {
      id,
      shape: PtShape.PIXEL,
      spriteKey: null,
      spriteSubCount: 1,
      spriteAnimate: true,
      spriteStretch: false,
      spriteRandom: false,
      sizeMin: 1,
      sizeMax: 1,
      sizeIncr: 0,
      sizeWiggle: 0,
      xscale: 1,
      yscale: 1,
      angMin: 0,
      angMax: 0,
      angIncr: 0,
      angWiggle: 0,
      angRelative: false,
      speedMin: 0,
      speedMax: 0,
      speedIncr: 0,
      speedWiggle: 0,
      dirMin: 0,
      dirMax: 0,
      dirIncr: 0,
      dirWiggle: 0,
      gravAmount: 0,
      gravDir: 270,
      lifeMin: 100,
      lifeMax: 100,
      colorMode: 0,
      c1: [255, 255, 255],
      c2: [255, 255, 255],
      c3: [255, 255, 255],
      rMin: 255, rMax: 255,
      gMin: 255, gMax: 255,
      bMin: 255, bMax: 255,
      a1: 1,
      a2: 1,
      a3: 1,
      additive: false,
      stepNumber: 0,
      stepType: -1,
      deathNumber: 0,
      deathType: -1,
    };
  }

  get(id: number): PartType | null {
    if (id < 0 || id >= this.types.length) return null;
    return this.types[id];
  }

  clearAll(): void {
    this.types = [];
  }

  shape(id: number, shape: PtShape): void {
    const t = this.get(id);
    if (!t) return;
    t.shape = shape;
    t.spriteKey = null;
    t.spriteSubCount = 1;
  }

  sprite(
    id: number,
    spriteKey: string,
    subCount: number,
    animate: boolean,
    stretch: boolean,
    randomFrame: boolean,
  ): void {
    const t = this.get(id);
    if (!t) return;
    t.spriteKey = spriteKey;
    t.spriteSubCount = Math.max(1, subCount);
    t.spriteAnimate = animate;
    t.spriteStretch = stretch;
    t.spriteRandom = randomFrame;
  }

  size(id: number, min: number, max: number, incr: number, wiggle: number): void {
    const t = this.get(id);
    if (!t) return;
    t.sizeMin = min;
    t.sizeMax = max;
    t.sizeIncr = incr;
    t.sizeWiggle = wiggle;
  }

  scale(id: number, xscale: number, yscale: number): void {
    const t = this.get(id);
    if (!t) return;
    t.xscale = xscale;
    t.yscale = yscale;
  }

  orientation(
    id: number,
    min: number,
    max: number,
    incr: number,
    wiggle: number,
    relative: boolean,
  ): void {
    const t = this.get(id);
    if (!t) return;
    t.angMin = min;
    t.angMax = max;
    t.angIncr = incr;
    t.angWiggle = wiggle;
    t.angRelative = relative;
  }

  speed(id: number, min: number, max: number, incr: number, wiggle: number): void {
    const t = this.get(id);
    if (!t) return;
    t.speedMin = min;
    t.speedMax = max;
    t.speedIncr = incr;
    t.speedWiggle = wiggle;
  }

  direction(id: number, min: number, max: number, incr: number, wiggle: number): void {
    const t = this.get(id);
    if (!t) return;
    t.dirMin = min;
    t.dirMax = max;
    t.dirIncr = incr;
    t.dirWiggle = wiggle;
  }

  gravity(id: number, amount: number, dir: number): void {
    const t = this.get(id);
    if (!t) return;
    t.gravAmount = amount;
    t.gravDir = dir;
  }

  life(id: number, min: number, max: number): void {
    const t = this.get(id);
    if (!t) return;
    t.lifeMin = min;
    t.lifeMax = max;
  }

  color1(id: number, c1: RGB): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 0;
    t.c1 = [...c1];
  }

  color2(id: number, c1: RGB, c2: RGB): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 1;
    t.c1 = [...c1];
    t.c2 = [...c2];
  }

  color3(id: number, c1: RGB, c2: RGB, c3: RGB): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 2;
    t.c1 = [...c1];
    t.c2 = [...c2];
    t.c3 = [...c3];
  }

  colorRgb(id: number, rMin: number, rMax: number, gMin: number, gMax: number, bMin: number, bMax: number): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 3;
    t.rMin = rMin; t.rMax = rMax;
    t.gMin = gMin; t.gMax = gMax;
    t.bMin = bMin; t.bMax = bMax;
  }

  colorHsv(id: number, hMin: number, hMax: number, sMin: number, sMax: number, vMin: number, vMax: number): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 4;
    t.rMin = hMin; t.rMax = hMax;
    t.gMin = sMin; t.gMax = sMax;
    t.bMin = vMin; t.bMax = vMax;
  }

  colorMix(id: number, c1: RGB, c2: RGB): void {
    const t = this.get(id);
    if (!t) return;
    t.colorMode = 5;
    t.c1 = [...c1];
    t.c2 = [...c2];
  }

  alpha1(id: number, a1: number): void {
    const t = this.get(id);
    if (!t) return;
    t.a1 = a1;
    t.a2 = a1;
    t.a3 = a1;
  }

  alpha2(id: number, a1: number, a2: number): void {
    const t = this.get(id);
    if (!t) return;
    t.a1 = a1;
    t.a2 = (a1 + a2) * 0.5;
    t.a3 = a2;
  }

  alpha3(id: number, a1: number, a2: number, a3: number): void {
    const t = this.get(id);
    if (!t) return;
    t.a1 = a1;
    t.a2 = a2;
    t.a3 = a3;
  }

  blend(id: number, additive: boolean): void {
    const t = this.get(id);
    if (!t) return;
    t.additive = additive;
  }

  step(id: number, num: number, stepType: number): void {
    const t = this.get(id);
    if (!t) return;
    t.stepNumber = num;
    t.stepType = stepType;
  }

  death(id: number, num: number, deathType: number): void {
    const t = this.get(id);
    if (!t) return;
    t.deathNumber = num;
    t.deathType = deathType;
  }
}

export class PartSystem {
  readonly registry: PartTypeRegistry;
  depth = 0;
  x = 0;
  y = 0;
  drawOrder = true; // true = old-to-new, false = new-to-old
  maxParticles = 4000;

  // 3D depth & per-emitter color spawn parameters
  spawnDepth = 0.5;
  spawnVz = 0;
  spawnZSpread = 0.025;
  spawnColor1: RGB | null = null;
  spawnColor2: RGB | null = null;

  particles: Particle[] = [];
  private evictCursor = 0;
  private emitters: PartEmitter[] = [];
  private attractors: PartAttractor[] = [];
  private destroyers: PartDestroyer[] = [];
  private deflectors: PartDeflector[] = [];
  private changers: PartChanger[] = [];

  constructor(registry: PartTypeRegistry, depth = 0, drawOrder = false) {
    this.registry = registry;
    this.depth = depth;
    this.drawOrder = drawOrder;
  }

  get count(): number {
    return this.particles.length;
  }

  setMaxParticles(limit: number): void {
    this.maxParticles = Math.max(200, Math.min(30000, Math.round(limit)));
    if (this.particles.length > this.maxParticles) {
      // Keep the newest particles when shrinking limit
      this.particles.splice(0, this.particles.length - this.maxParticles);
      this.evictCursor = 0;
    }
  }

  clearParticles(): void {
    this.particles.length = 0;
    this.evictCursor = 0;
  }

  // --- Emitters ---
  createEmitter(): number {
    const id = this.emitters.length;
    this.emitters.push({
      active: true,
      xmin: 0, xmax: 0, ymin: 0, ymax: 0,
      shape: PsShape.RECTANGLE,
      distr: PsDistr.LINEAR,
      streamType: -1,
      streamCount: 0,
    });
    return id;
  }

  emitterRegion(
    emId: number,
    xmin: number, xmax: number,
    ymin: number, ymax: number,
    shape: PsShape,
    distr: PsDistr,
  ): void {
    const em = this.emitters[emId];
    if (!em || !em.active) return;
    em.xmin = xmin; em.xmax = xmax;
    em.ymin = ymin; em.ymax = ymax;
    em.shape = shape;
    em.distr = distr;
  }

  emitterStream(emId: number, typeId: number, count: number): void {
    const em = this.emitters[emId];
    if (!em || !em.active) return;
    em.streamType = typeId;
    em.streamCount = count;
  }

  emitterBurst(emId: number, typeId: number, rawCount: number): number {
    const em = this.emitters[emId];
    if (!em || !em.active) return 0;
    let count = Math.trunc(rawCount);
    if (count === 0) return 0;
    if (count < 0) {
      if (Math.floor(Math.random() * (-count)) !== 0) return 0;
      count = 1;
    }
    for (let i = 0; i < count; i++) {
      let u = 0, v = 0;
      let accepted = false;
      for (let tries = 0; tries < 32; tries++) {
        u = sampleDistr(0, 1, em.distr);
        v = sampleDistr(0, 1, em.distr);
        if (em.distr === PsDistr.INVGAUSSIAN && em.shape !== PsShape.LINE) {
          if (Math.random() >= 0.5) v = sampleDistr(0, 1, PsDistr.LINEAR);
          else u = sampleDistr(0, 1, PsDistr.LINEAR);
        }
        if (em.shape === PsShape.ELLIPSE) {
          const du = u - 0.5, dv = v - 0.5;
          if (du * du + dv * dv > 0.25) continue;
        } else if (em.shape === PsShape.DIAMOND) {
          if (Math.abs(u - 0.5) + Math.abs(v - 0.5) > 0.5) continue;
        }
        accepted = true;
        break;
      }
      if (!accepted) { u = 0.5; v = 0.5; }
      const px = em.xmin + (em.xmax - em.xmin) * u;
      const py = em.shape === PsShape.LINE
        ? em.ymin + (em.ymax - em.ymin) * u
        : em.ymin + (em.ymax - em.ymin) * v;
      this.spawnOne(typeId, px, py);
    }
    return count;
  }

  // --- Attractors ---
  createAttractor(): number {
    const id = this.attractors.length;
    this.attractors.push({
      active: true, x: 0, y: 0, force: 0, dist: 0, kind: PsForce.CONSTANT, additive: true,
    });
    return id;
  }

  attractorPosition(id: number, x: number, y: number): void {
    const a = this.attractors[id];
    if (a && a.active) { a.x = x; a.y = y; }
  }

  attractorForce(id: number, force: number, dist: number, kind: PsForce, additive: boolean): void {
    const a = this.attractors[id];
    if (a && a.active) { a.force = force; a.dist = dist; a.kind = kind; a.additive = additive; }
  }

  // --- Destroyers ---
  createDestroyer(): number {
    const id = this.destroyers.length;
    this.destroyers.push({
      active: true, xmin: 0, xmax: 0, ymin: 0, ymax: 0, shape: PsShape.RECTANGLE,
    });
    return id;
  }

  destroyerRegion(id: number, xmin: number, xmax: number, ymin: number, ymax: number, shape: PsShape): void {
    const d = this.destroyers[id];
    if (d && d.active) { d.xmin = xmin; d.xmax = xmax; d.ymin = ymin; d.ymax = ymax; d.shape = shape; }
  }

  // --- Deflectors ---
  createDeflector(): number {
    const id = this.deflectors.length;
    this.deflectors.push({
      active: true, xmin: 0, xmax: 0, ymin: 0, ymax: 0, kind: PsDeflect.VERTICAL, friction: 0,
    });
    return id;
  }

  deflectorRegion(id: number, xmin: number, xmax: number, ymin: number, ymax: number): void {
    const d = this.deflectors[id];
    if (d && d.active) { d.xmin = xmin; d.xmax = xmax; d.ymin = ymin; d.ymax = ymax; }
  }

  deflectorKind(id: number, kind: PsDeflect): void {
    const d = this.deflectors[id];
    if (d && d.active) d.kind = kind;
  }

  deflectorFriction(id: number, friction: number): void {
    const d = this.deflectors[id];
    if (d && d.active) d.friction = friction;
  }

  // --- Changers ---
  createChanger(): number {
    const id = this.changers.length;
    this.changers.push({
      active: true, xmin: 0, xmax: 0, ymin: 0, ymax: 0, shape: PsShape.RECTANGLE,
      type1: -1, type2: -1, kind: PsChange.ALL,
    });
    return id;
  }

  changerRegion(id: number, xmin: number, xmax: number, ymin: number, ymax: number, shape: PsShape): void {
    const c = this.changers[id];
    if (c && c.active) { c.xmin = xmin; c.xmax = xmax; c.ymin = ymin; c.ymax = ymax; c.shape = shape; }
  }

  changerTypes(id: number, type1: number, type2: number): void {
    const c = this.changers[id];
    if (c && c.active) { c.type1 = type1; c.type2 = type2; }
  }

  changerKind(id: number, kind: PsChange): void {
    const c = this.changers[id];
    if (c && c.active) c.kind = kind;
  }

  // --- Particle creation ---
  createParticles(
    x: number,
    y: number,
    typeId: number,
    count: number,
    isSubParticle = false,
    inheritZ?: number,
    inheritVz?: number,
    inheritC1?: RGB,
    inheritC2?: RGB,
  ): void {
    for (let i = 0; i < count; i++) {
      this.spawnOne(typeId, x, y, isSubParticle, inheritZ, inheritVz, inheritC1, inheritC2);
    }
  }

  private buildParticle(
    typeId: number,
    x: number,
    y: number,
    inheritZ?: number,
    inheritVz?: number,
    inheritC1?: RGB,
    inheritC2?: RGB,
  ): Particle | null {
    const t = this.registry.get(typeId);
    if (!t) return null;
    const baseZ = inheritZ !== undefined ? inheritZ : this.spawnDepth;
    const spread = inheritZ !== undefined ? this.spawnZSpread * 0.35 : this.spawnZSpread;
    const z = Math.max(0.01, Math.min(0.99, baseZ + (Math.random() - 0.5) * spread));
    const vz =
      inheritVz !== undefined
        ? inheritVz * 0.72 + (Math.random() - 0.5) * 0.0012
        : this.spawnVz + (Math.random() - 0.5) * Math.max(0.0015, Math.abs(this.spawnVz) * 0.7);
    let customC1: RGB | undefined;
    let customC2: RGB | undefined;
    if (inheritC1 && inheritC2) {
      customC1 = inheritC1;
      customC2 = inheritC2;
    } else if (this.spawnColor1 && this.spawnColor2) {
      const jit = (c: RGB): RGB => {
        const f = 0.92 + Math.random() * 0.16;
        return [
          Math.max(0, Math.min(255, c[0] * f)),
          Math.max(0, Math.min(255, c[1] * f)),
          Math.max(0, Math.min(255, c[2] * f)),
        ];
      };
      customC1 = jit(this.spawnColor1);
      customC2 = jit(this.spawnColor2);
    }
    const p: Particle = {
      alive: true,
      typeId,
      age: 0,
      life: Math.round(sampleDistr(t.lifeMin, t.lifeMax, PsDistr.LINEAR)),
      x,
      y,
      xprev: x,
      yprev: y,
      z,
      vz,
      speed: sampleDistr(t.speedMin, t.speedMax, PsDistr.LINEAR),
      dir: sampleDistr(t.dirMin, t.dirMax, PsDistr.LINEAR),
      ang: sampleDistr(t.angMin, t.angMax, PsDistr.LINEAR),
      r: 255,
      g: 255,
      b: 255,
      customC1,
      customC2,
      alpha: t.a1,
      size: sampleDistr(t.sizeMin, t.sizeMax, PsDistr.LINEAR),
      startSub: t.spriteRandom ? Math.floor(Math.random() * 10000) : 0,
      seed: Math.floor(Math.random() * 100000),
    };
    this.evalColor(p, t);
    return p;
  }

  private spawnOne(
    typeId: number,
    x: number,
    y: number,
    isSubParticle = false,
    inheritZ?: number,
    inheritVz?: number,
    inheritC1?: RGB,
    inheritC2?: RGB,
  ): void {
    const len = this.particles.length;
    const cap = this.maxParticles;

    // Soft-throttle runaway step/death sub-particles once above 75% capacity so primary bursts stay lush
    if (isSubParticle && len >= cap * 0.75) {
      const keepProb = Math.max(0, (cap - len) / Math.max(1, cap * 0.25));
      if (Math.random() >= keepProb) return;
    }

    const p = this.buildParticle(typeId, x, y, inheritZ, inheritVz, inheritC1, inheritC2);
    if (!p) return;

    if (len < cap) {
      this.particles.push(p);
    } else if (!isSubParticle && cap > 0) {
      // Recycle oldest slots for primary bursts so new farts are never blocked by lingering clouds
      const idx = this.evictCursor % cap;
      this.particles[idx] = p;
      this.evictCursor = (idx + 1) % cap;
    }
  }

  /** Evaluate particle RGB color across lifetime. */
  private evalColor(p: Particle, t: PartType): void {
    if (p.customC1 && p.customC2) {
      if (p.age < 1 || p.life < 1) {
        p.r = p.customC1[0];
        p.g = p.customC1[1];
        p.b = p.customC1[2];
      } else {
        const u = Math.min(1, p.age / p.life);
        p.r = p.customC1[0] + (p.customC2[0] - p.customC1[0]) * u;
        p.g = p.customC1[1] + (p.customC2[1] - p.customC1[1]) * u;
        p.b = p.customC1[2] + (p.customC2[2] - p.customC1[2]) * u;
      }
      return;
    }
    if (p.age < 1 || p.life < 1) {
      switch (t.colorMode) {
        case 0:
        case 1:
        case 2:
          p.r = t.c1[0]; p.g = t.c1[1]; p.b = t.c1[2];
          break;
        case 3:
          p.r = sampleDistr(t.rMin, t.rMax, PsDistr.LINEAR);
          p.g = sampleDistr(t.gMin, t.gMax, PsDistr.LINEAR);
          p.b = sampleDistr(t.bMin, t.bMax, PsDistr.LINEAR);
          break;
        case 4: {
          const h = sampleDistr(t.rMin, t.rMax, PsDistr.LINEAR);
          const s = sampleDistr(t.gMin, t.gMax, PsDistr.LINEAR);
          const v = sampleDistr(t.bMin, t.bMax, PsDistr.LINEAR);
          [p.r, p.g, p.b] = hsvToRgb(h, s, v);
          break;
        }
        case 5: {
          const u = Math.random();
          p.r = t.c1[0] + (t.c2[0] - t.c1[0]) * u;
          p.g = t.c1[1] + (t.c2[1] - t.c1[1]) * u;
          p.b = t.c1[2] + (t.c2[2] - t.c1[2]) * u;
          break;
        }
      }
    } else if (t.colorMode === 1) {
      const u = Math.min(1, p.age / p.life);
      p.r = t.c1[0] + (t.c2[0] - t.c1[0]) * u;
      p.g = t.c1[1] + (t.c2[1] - t.c1[1]) * u;
      p.b = t.c1[2] + (t.c2[2] - t.c1[2]) * u;
    } else if (t.colorMode === 2) {
      let u2 = (p.age * 2) / p.life;
      if (u2 > 2) u2 = 2;
      if (u2 < 1) {
        p.r = t.c1[0] + (t.c2[0] - t.c1[0]) * u2;
        p.g = t.c1[1] + (t.c2[1] - t.c1[1]) * u2;
        p.b = t.c1[2] + (t.c2[2] - t.c1[2]) * u2;
      } else {
        const w = u2 - 1;
        p.r = t.c2[0] + (t.c3[0] - t.c2[0]) * w;
        p.g = t.c2[1] + (t.c3[1] - t.c2[1]) * w;
        p.b = t.c2[2] + (t.c3[2] - t.c2[2]) * w;
      }
    }
  }

  /** 7-stage particle step update. */
  update(): void {
    // 1. Age, death particles, step particles, compact
    const initialCount = this.particles.length;
    for (let i = 0; i < initialCount; i++) {
      const p = this.particles[i];
      const t = this.registry.get(p.typeId);
      if (!t) { p.alive = false; continue; }
      p.age += 1;
      if (p.age >= p.life) {
        p.alive = false;
        let dn = t.deathNumber;
        if (dn < 0 && Math.floor(Math.random() * (-dn)) === 0) dn = 1;
        if (dn > 0 && t.deathType >= 0) {
          this.createParticles(p.x, p.y, t.deathType, dn, true, p.z, p.vz, p.customC1, p.customC2);
        }
      }
      if (p.alive) {
        let sn = t.stepNumber;
        if (sn < 0 && Math.floor(Math.random() * (-sn)) === 0) sn = 1;
        if (sn > 0 && t.stepType >= 0) {
          this.createParticles(p.x, p.y, t.stepType, sn, true, p.z, p.vz, p.customC1, p.customC2);
        }
      }
    }
    this.compact();

    // 2. Motion, gravity, attractors, dir/speed wiggle
    let hasActiveAttractor = false;
    for (let ai = 0; ai < this.attractors.length; ai++) {
      const a = this.attractors[ai];
      if (a.active && a.force !== 0 && a.dist !== 0) {
        hasActiveAttractor = true;
        break;
      }
    }
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const t = this.registry.get(p.typeId);
      if (!t) continue;
      p.xprev = p.x;
      p.yprev = p.y;

      p.speed += t.speedIncr;
      if (p.speed < 0) p.speed = 0;
      p.dir += t.dirIncr;
      p.ang += t.angIncr;

      let extraDx = 0;
      let extraDy = 0;
      if (t.gravAmount !== 0 || hasActiveAttractor) {
        const dr = p.dir * DEG2RAD;
        let vx = Math.cos(dr) * p.speed;
        let vy = -Math.sin(dr) * p.speed;
        if (t.gravAmount !== 0) {
          const gr = t.gravDir * DEG2RAD;
          vx += Math.cos(gr) * t.gravAmount;
          vy += -Math.sin(gr) * t.gravAmount;
        }
        if (hasActiveAttractor) {
          for (let ai = 0; ai < this.attractors.length; ai++) {
            const a = this.attractors[ai];
            if (!a.active || a.force === 0 || a.dist === 0) continue;
            const dx = a.x - p.x;
            const dy = a.y - p.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 0 && dist <= a.dist) {
              let fx = (a.force * dx) / dist;
              let fy = (a.force * dy) / dist;
              if (a.kind === PsForce.LINEAR) {
                const f = (a.dist - dist) / a.dist;
                fx *= f; fy *= f;
              } else if (a.kind === PsForce.QUADRATIC) {
                const f = (a.dist - dist) / a.dist;
                const f2 = f * f;
                fx *= f2; fy *= f2;
              }
              if (a.additive) {
                vx += fx; vy += fy;
              } else {
                extraDx += fx; extraDy += fy;
              }
            }
          }
        }
        p.speed = Math.hypot(vx, vy);
        if (p.speed > 0) {
          let newDir = Math.atan2(-vy, vx) * RAD2DEG;
          if (newDir < 0) newDir += 360;
          p.dir = newDir;
        }
      }

      // Triangle-wave wiggle: dir period=24 (seed*3), speed period=20 (seed*4)
      const effDir = t.dirWiggle !== 0
        ? p.dir + gmTriWave(p.age + p.seed * 3, 24) * t.dirWiggle
        : p.dir;
      const effSpeed = t.speedWiggle !== 0
        ? p.speed + gmTriWave(p.age + p.seed * 4, 20) * t.speedWiggle
        : p.speed;
      const rad = effDir * DEG2RAD;
      p.x += Math.cos(rad) * effSpeed + extraDx;
      p.y += -Math.sin(rad) * effSpeed + extraDy;
      if (p.vz !== 0) {
        p.z = Math.max(0.01, Math.min(0.99, p.z + p.vz));
        p.vz *= 0.975;
      }
    }

    // 3. Deflectors
    for (let di = 0; di < this.deflectors.length; di++) {
      const d = this.deflectors[di];
      if (!d.active || d.xmin >= d.xmax || d.ymin >= d.ymax) continue;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        if (p.x >= d.xmin && p.x <= d.xmax && p.y >= d.ymin && p.y <= d.ymax) {
          if (d.kind === PsDeflect.HORIZONTAL) {
            p.dir = 180 - p.dir;
            if (p.dir < 0) p.dir += 360;
            p.x = p.xprev - (p.x - p.xprev);
          } else {
            p.dir = 360 - p.dir;
            p.y = p.yprev - (p.y - p.yprev);
          }
          p.speed = Math.max(0, p.speed - d.friction);
        }
      }
    }

    // 4. Changers
    for (let ci = 0; ci < this.changers.length; ci++) {
      const c = this.changers[ci];
      if (!c.active || c.xmin >= c.xmax || c.ymin >= c.ymax) continue;
      const cx = (c.xmin + c.xmax) * 0.5;
      const cy = (c.ymin + c.ymax) * 0.5;
      const rx = (c.xmax - c.xmin) * 0.5;
      const ry = (c.ymax - c.ymin) * 0.5;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        if (p.typeId !== c.type1) continue;
        if (p.x < c.xmin || p.x > c.xmax || p.y < c.ymin || p.y > c.ymax) continue;
        const nx = (p.x - cx) / rx;
        const ny = (p.y - cy) / ry;
        if (c.shape === PsShape.ELLIPSE && nx * nx + ny * ny > 1) continue;
        if (c.shape === PsShape.DIAMOND && Math.abs(nx) + Math.abs(ny) > 1) continue;
        const np = this.buildParticle(c.type2, p.x, p.y);
        if (!np) continue;
        p.typeId = np.typeId;
        if (c.kind === PsChange.ALL) {
          Object.assign(p, np);
        } else if (c.kind === PsChange.SHAPE) {
          p.r = np.r; p.g = np.g; p.b = np.b;
          p.alpha = np.alpha;
          p.size = np.size;
          p.startSub = np.startSub;
          p.ang = np.ang;
        } else {
          p.speed = np.speed;
          p.dir = np.dir;
        }
      }
    }

    // 5. Destroyers
    if (this.destroyers.length > 0) {
      let anyKilled = false;
      for (let di = 0; di < this.destroyers.length; di++) {
        const d = this.destroyers[di];
        if (!d.active || d.xmin >= d.xmax || d.ymin >= d.ymax) continue;
        const cx = (d.xmin + d.xmax) * 0.5;
        const cy = (d.ymin + d.ymax) * 0.5;
        const rx = (d.xmax - d.xmin) * 0.5;
        const ry = (d.ymax - d.ymin) * 0.5;
        for (let i = 0; i < this.particles.length; i++) {
          const p = this.particles[i];
          if (!p.alive) continue;
          if (p.x < d.xmin || p.x > d.xmax || p.y < d.ymin || p.y > d.ymax) continue;
          const nx = (p.x - cx) / rx;
          const ny = (p.y - cy) / ry;
          let inside = true;
          if (d.shape === PsShape.ELLIPSE) inside = nx * nx + ny * ny <= 1;
          else if (d.shape === PsShape.DIAMOND) inside = Math.abs(nx) + Math.abs(ny) <= 1;
          if (inside) {
            p.alive = false;
            anyKilled = true;
          }
        }
      }
      if (anyKilled) this.compact();
    }

    // 6. Size, Color, 3-stop Alpha interpolation
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const t = this.registry.get(p.typeId);
      if (!t) continue;
      p.size += t.sizeIncr;
      if (p.size < 0) p.size = 0;
      this.evalColor(p, t);
      const t2 = p.life < 1 ? 1.0 : Math.min(2.0, (p.age * 2) / p.life);
      if (t2 >= 1.0) {
        p.alpha = (t2 - 1.0) * t.a3 + (2.0 - t2) * t.a2;
      } else {
        p.alpha = t2 * t.a2 + (1.0 - t2) * t.a1;
      }
    }

    // 7. Streaming emitters
    for (let ei = 0; ei < this.emitters.length; ei++) {
      const em = this.emitters[ei];
      if (em.active && em.streamCount !== 0 && em.streamType >= 0) {
        this.emitterBurst(ei, em.streamType, em.streamCount);
      }
    }
  }

  private compact(): void {
    let w = 0;
    for (let r = 0; r < this.particles.length; r++) {
      if (this.particles[r].alive) {
        if (w !== r) this.particles[w] = this.particles[r];
        w++;
      }
    }
    this.particles.length = w;
    if (this.evictCursor >= w) this.evictCursor = 0;
  }
}
