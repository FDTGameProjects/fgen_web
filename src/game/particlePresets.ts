import { bgrIntToRgb, clamp, GM, PtShape, rgb, type RGB } from '../engine/constants';
import type { PartTypeRegistry } from '../engine/particleEngine';
import { getPatternName } from '../i18n';

/** Configure two-color particle gradient. */
export function setPtColor2(reg: PartTypeRegistry, pt: number, col1: RGB, col2: RGB): void {
  const jitter = (c: RGB): RGB => [
    clamp(c[0] * (Math.random() * 0.2 + 0.9), 0, 255),
    clamp(c[1] * (Math.random() * 0.2 + 0.9), 0, 255),
    clamp(c[2] * (Math.random() * 0.2 + 0.9), 0, 255),
  ];
  reg.color2(pt, jitter(col1), jitter(col2));
}

/** Reset particle type to default smoke color ramp. */
export function setPtColor(reg: PartTypeRegistry, pt: number): void {
  const rand = Math.floor(Math.random() * 5);
  switch (rand) {
    case 0:
      reg.color3(pt, rgb(220, 188, 48), rgb(225, 208, 84), rgb(225, 228, 155));
      break;
    case 1:
      setPtColor2(reg, pt, rgb(202, 198, 85), rgb(178, 174, 70));
      break;
    case 2:
      setPtColor2(reg, pt, rgb(230, 223, 141), rgb(178, 174, 70));
      break;
    case 3:
      reg.color3(pt, rgb(230, 223, 141), rgb(202, 198, 85), rgb(178, 174, 70));
      break;
    default:
      reg.color3(pt, rgb(200, 168, 48), rgb(215, 178, 54), rgb(215, 188, 55));
      break;
  }
}

/** Shot particle preset (primary). */
function createShotPt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.SMOKE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.orientation(pt, 0, 0, 5, 10, true);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.9, 0.3);
  reg.step(pt, 1, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.SMOKE);
  reg.size(shade, 0.5, 0.75, -0.02, 0);
  reg.life(shade, 10, 15);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.3, 0.1);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 2, 0.1, 0);
  reg.life(leave, 10, 20);
  reg.gravity(leave, 0.5, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.7, 0.4);
  return pt;
}

/** Shot particle preset (secondary). */
function createShot2Pt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.SMOKE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.3, 0.03);
  reg.step(pt, 1, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.SMOKE);
  reg.size(shade, 0.5, 0.75, -0.02, 0);
  reg.life(shade, 6, 9);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.1, 0.01);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 2, 0.1, 0);
  reg.life(leave, 6, 12);
  reg.gravity(leave, 0.2, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.2, 0.01);
  return pt;
}

/** Mist particle preset (primary). */
function createMistPt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.EXPLOSION);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha3(pt, 0.7, 0.1, 0.06);
  reg.step(pt, -5, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.FLARE);
  reg.size(shade, size / 2, (size / 2) * 1.5, sizeIncr, 0);
  reg.life(shade, 20, 30);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.3, 0.1);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 2, 0.1, 0);
  reg.life(leave, 80, 160);
  reg.gravity(leave, 0.1, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.5, 0.2);
  return pt;
}

/** Mist particle preset (secondary). */
function createMist2Pt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.EXPLOSION);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha3(pt, 0.25, 0.05, 0.01);
  reg.step(pt, -5, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.FLARE);
  reg.size(shade, size / 2, (size / 2) * 1.3, sizeIncr, 0);
  reg.life(shade, 10, 13);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.1, 0.01);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 1.5, 0.1, 0);
  reg.life(leave, 40, 60);
  reg.gravity(leave, 0.05, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.2, 0.02);
  return pt;
}

/** Burst particle preset (primary). */
function createBurstPt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number, dirIncr: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.FLARE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.orientation(pt, 0, 0, 8, 10, true);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed * 0.5, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, dirIncr, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.6, 0.3);
  reg.step(pt, 1, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.SPHERE);
  reg.size(shade, 0.4, 0.6, -0.01, 0);
  reg.life(shade, 5, 7.5);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.3, 0.1);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 2, 0.1, 0);
  reg.life(leave, 5, 10);
  reg.gravity(leave, 0.2, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.7, 0.4);
  return pt;
}

/** Burst particle preset (secondary). */
function createBurst2Pt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number, dirIncr: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();
  allPtList.push(pt, shade, leave);

  reg.shape(pt, PtShape.EXPLOSION);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed * 0.5, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, dirIncr, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.2, 0.03);
  reg.step(pt, 1, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.SPHERE);
  reg.size(shade, 0.32, 0.6, -0.01, 0);
  reg.life(shade, 5, 7.5);
  setPtColor(reg, shade);
  reg.alpha2(shade, 0.1, 0.01);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 1.5, 0.1, 0);
  reg.life(leave, 2, 6);
  reg.gravity(leave, 0.2, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.2, 0.04);
  return pt;
}

/** Weak uncolored puff preset (not added to allPtList). */
function createGaslackPt(
  reg: PartTypeRegistry,
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const shade = reg.create();
  const leave = reg.create();

  reg.shape(pt, PtShape.EXPLOSION);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.2, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  reg.alpha2(pt, 0.5, 0.3);
  reg.step(pt, 1, shade);
  reg.death(pt, 1, leave);

  reg.shape(shade, PtShape.SMOKE);
  reg.size(shade, 0.5, 0.75, -0.02, 0);
  reg.life(shade, 10, 15);
  reg.alpha2(shade, 0.2, 0.05);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.CLOUD);
  reg.size(leave, s, s * 2, 0.1, 0);
  reg.life(leave, 10, 20);
  reg.gravity(leave, 0.25, 90);
  reg.alpha2(leave, 0.4, 0.1);
  return pt;
}

/** Rolling cloud particle preset. */
function createRollingPt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const leave = reg.create();
  allPtList.push(pt, leave);

  reg.shape(pt, PtShape.EXPLOSION);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.orientation(pt, 0, 0, 16, 10, true);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.7, 0.5);
  reg.death(pt, 1, leave);

  const s = size + sizeIncr * life;
  reg.shape(leave, PtShape.EXPLOSION);
  reg.size(leave, s, s * 2, sizeIncr, 0);
  reg.life(leave, life / 2, life / 2);
  reg.gravity(leave, 0.1, 90);
  setPtColor(reg, leave);
  reg.alpha2(leave, 0.5, 0.01);
  return pt;
}

/** Dense smog particle preset. */
function createSmogPt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  allPtList.push(pt);

  reg.shape(pt, PtShape.SMOKE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha3(pt, 0.05, 0.4, 0.1);
  return pt;
}

/** Fire particle preset. */
function createFirePt(reg: PartTypeRegistry): number {
  const pt = reg.create();
  reg.shape(pt, PtShape.LINE);
  reg.size(pt, 0.2, 0.6, 0.04, 0);
  reg.scale(pt, 0.65, 2.5);
  reg.color3(pt, bgrIntToRgb(16749459), bgrIntToRgb(33023), bgrIntToRgb(255));
  reg.alpha3(pt, 0.04, 0.06, 0.07);
  reg.speed(pt, 4, 7, -0.02, 0);
  reg.direction(pt, -20, 10, 0, 9);
  reg.gravity(pt, 0.08, 90);
  reg.orientation(pt, 0, 0, 10, 20, true);
  reg.blend(pt, true);
  reg.life(pt, 60, 80);
  return pt;
}

/** Simple plume particle preset. */
function createSimplePt(
  reg: PartTypeRegistry,
  allPtList: number[],
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  const p2 = reg.create();
  const p3 = reg.create();
  allPtList.push(pt, p2, p3);

  reg.shape(pt, PtShape.SMOKE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.orientation(pt, 0, 0, 12, 10, true);
  reg.life(pt, life, life);
  reg.speed(pt, speed, speed * 2, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  setPtColor(reg, pt);
  reg.alpha2(pt, 0.9, 0.3);
  reg.step(pt, -10, p2);

  reg.shape(p2, PtShape.SMOKE);
  reg.size(p2, size, size * 1.5, sizeIncr * 1.5, 0);
  reg.orientation(p2, 0, 0, 15, 10, true);
  reg.life(p2, life, life * 1.5);
  reg.speed(p2, speed / 2, speed, fric, 0);
  setPtColor(reg, p2);
  reg.alpha2(p2, 0.9, 0.7);
  reg.step(p2, -10, p3);

  reg.shape(p3, PtShape.SMOKE);
  reg.size(p3, size, size * 2, sizeIncr * 3, 0);
  reg.orientation(p3, 0, 0, 17, 10, true);
  reg.life(p3, life, life * 2);
  reg.speed(p3, speed / 3, speed / 2, fric, 0);
  reg.gravity(p3, 0.5, 90);
  setPtColor(reg, p3);
  reg.alpha2(p3, 0.95, 0.8);
  return pt;
}

/** Heart effect particle preset. */
export function createHeartPt(
  reg: PartTypeRegistry,
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
): number {
  const pt = reg.create();
  reg.sprite(pt, 'spr_part_heart', 10, true, true, false);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  reg.alpha2(pt, 0.9, 0.3);
  return pt;
}

/** Soul effect particle preset. */
export function createSoulPt(
  reg: PartTypeRegistry,
  size: number, sizeIncr: number, life: number,
  speed: number, fric: number, dir: number, range: number,
  color: RGB,
): number {
  const pt = reg.create();
  const shade = reg.create();

  reg.shape(pt, PtShape.FLARE);
  reg.size(pt, size, size, sizeIncr, 0);
  reg.life(pt, life, life * 1.2);
  reg.speed(pt, speed, speed * 1.5, fric, 0);
  reg.direction(pt, -range / 2 + dir, range / 2 + dir, 0, 0);
  reg.color1(pt, color);
  reg.alpha2(pt, 0.9, 0.3);
  reg.blend(pt, true);
  reg.step(pt, 1, shade);

  reg.shape(shade, PtShape.FLARE);
  reg.size(shade, 0.5, 0.5, -0.05, 0);
  reg.life(shade, 5, 5);
  reg.color1(shade, color);
  reg.alpha2(shade, 0.3, 0.1);
  reg.blend(shade, true);
  return pt;
}

export interface GasPartTypes {
  allPtList: number[];
  sizeIncrByPt: Map<number, number>;
  pt_machinegun: number;
  pt_shotgun: number;
  pt_ryfle: number;
  pt_weak_shot: number;
  pt_gaslack: number;
  pt_mist: number;
  pt_storm: number;
  pt_atmosphere: number;
  pt_explode: number;
  pt_weak_mist: number;
  pt_weak_atmosphere: number;
  pt_rolling_fast: number;
  pt_rolling: number;
  pt_smog_huge: number;
  pt_smog: number;
  pt_burst1: number;
  pt_burst2: number;
  pt_weak_burst: number;
  pt_laserburst: number;
  pt_starburst1: number;
  pt_starburst2: number;
  pt_fire: number;
  pt_simple: number;
}

export function buildAllGasPartTypes(reg: PartTypeRegistry, roomSpeed: number): GasPartTypes {
  const allPtList: number[] = [];
  const sizeIncrByPt = new Map<number, number>();
  const track = (pt: number, sizeIncr: number) => {
    sizeIncrByPt.set(pt, sizeIncr);
    return pt;
  };

  const pt_machinegun = track(createShotPt(reg, allPtList, 0.1, 0.06, 1.7 * roomSpeed, 15, -0.2, 10, 360), 0.06);
  const pt_shotgun = track(createShotPt(reg, allPtList, 0.1, 0.06, roomSpeed, 15, -0.2, 2, 360), 0.06);
  const pt_ryfle = track(createShotPt(reg, allPtList, 0.1, 0.06, 2.7 * roomSpeed, 20, -0.2, 0, 5), 0.06);
  const pt_weak_shot = track(createShot2Pt(reg, allPtList, 0.1, 0.06, 1.4 * roomSpeed, 15, -0.2, 2, 360), 0.06);
  const pt_gaslack = track(createGaslackPt(reg, 0.1, 0.02, 1.4 * roomSpeed, 10, -0.1, 0, 5), 0.02);

  const pt_mist = track(createMistPt(reg, allPtList, 0.1, 0.1, 2 * roomSpeed, 10, -0.1, 0, 30), 0.1);
  const pt_storm = track(createMistPt(reg, allPtList, 0.1, 0.15, 3.3 * roomSpeed, 1, -0.2, 0, 30), 0.15);
  const pt_atmosphere = track(createMistPt(reg, allPtList, 0.1, 0.25, 4.7 * roomSpeed, 1, -0.2, 0, 30), 0.25);
  const pt_explode = track(createMist2Pt(reg, allPtList, 0.1, 0.5, 1.3 * roomSpeed, 1, -0.2, 0, 30), 0.5);
  const pt_weak_mist = track(createMist2Pt(reg, allPtList, 0.1, 0.15, 2.4 * roomSpeed, 1, -0.2, 0, 30), 0.15);
  const pt_weak_atmosphere = track(createMist2Pt(reg, allPtList, 0.1, 0.25, 4 * roomSpeed, 1, -0.2, 0, 180), 0.25);

  const pt_rolling_fast = track(createRollingPt(reg, allPtList, 0.1, 0.6, 0.3 * roomSpeed, 1, -0.1, 0, 30), 0.6);
  const pt_rolling = track(createRollingPt(reg, allPtList, 0.1, 0.1, 1 * roomSpeed, 1, -0.2, 0, 30), 0.1);
  const pt_smog_huge = track(createSmogPt(reg, allPtList, 0.1, 0.15, 5 * roomSpeed, 1, -0.2, 0, 30), 0.1);
  const pt_smog = track(createSmogPt(reg, allPtList, 0.1, 0.2, 3 * roomSpeed, 1, -0.2, 0, 30), 0.2);

  const pt_burst1 = track(createBurstPt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 6, -0.25, 0, 3 * roomSpeed, 0), 0.05);
  reg.gravity(pt_burst1, 0.2, 0);
  const pt_burst2 = track(createBurstPt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 6, -0.15, 0, 360, 0), 0.05);
  const pt_weak_burst = track(createBurst2Pt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 4, -0.05, 0, 80, 0), 0.05);
  const pt_laserburst = track(createBurstPt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 10, -0.05, 0, 5, 0), 0.05);
  const pt_starburst1 = track(createBurstPt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 10, -0.05, 30, 30, 0.3), 0.05);
  const pt_starburst2 = track(createBurstPt(reg, allPtList, 0.1, 0.05, 3 * roomSpeed, 10, -0.05, 30, 30, -0.3), 0.05);
  const pt_fire = track(createFirePt(reg), 0.04);
  const pt_simple = track(createSimplePt(reg, allPtList, 0.1, 0.1, 0.4 * roomSpeed, 1, -0.1, 0, 360), 0.3);

  return {
    allPtList,
    sizeIncrByPt,
    pt_machinegun,
    pt_shotgun,
    pt_ryfle,
    pt_weak_shot,
    pt_gaslack,
    pt_mist,
    pt_storm,
    pt_atmosphere,
    pt_explode,
    pt_weak_mist,
    pt_weak_atmosphere,
    pt_rolling_fast,
    pt_rolling,
    pt_smog_huge,
    pt_smog,
    pt_burst1,
    pt_burst2,
    pt_weak_burst,
    pt_laserburst,
    pt_starburst1,
    pt_starburst2,
    pt_fire,
    pt_simple,
  };
}

export interface PatternEmitResult {
  gasName: string;
  items: { ptId: number; baseNum: number }[];
  exRange: number;
  baseTime: number;
}

export const PATTERN_NAMES: string[][] = [
  ['轻喷', '单发', '连发', '淡雾', '标准雾', '浓雾', '广角雾', '弥漫烟雾', '重度毒雾', '末日毒雾'],
  ['暴风', '散弹喷射', '机枪连喷', '地狱连射', '冲击爆破', '小爆弹', '地狱浓雾', '星闪迷雾', '狂风暴雨', '巨型喷发'],
  ['致命毒气', '台风', '龙卷风', '超级龙卷', '超巨台风', '高压直射', '强风阵雨', '笼罩全屏', '巨型轰炸', '超级冲击'],
  ['微风轻吹', '缓缓呼气', '短促闷响', '激光聚焦', '持久闷放', '海量倾泻', '大片毒云', '定点爆破', '强力爆破', '终极爆破'],
  ['没气了？', '没力气？', '狙击直线', '无限连喷', '无声闷放', '反向巨喷', '持续气柱', '神之吐息', '火焰喷射', '烈焰冲击'],
];

/**
 * Prepare particle emitter parameters for the selected mode and pattern.
 * Configures direction/speed on the selected particle types and returns burst stack items.
 */
export function prepareModePattern(
  reg: PartTypeRegistry,
  pts: GasPartTypes,
  mode: number,
  pattern: number,
  gasDir: number,
  gs: number,
): PatternEmitResult {
  const items: { ptId: number; baseNum: number }[] = [];
  let exRange = 0;
  let baseTime = 1;
  const gasName = getPatternName(mode, pattern);

  const setDir = (pt: number, halfRange: number, dirIncr = 0) => {
    reg.direction(pt, gasDir - halfRange, gasDir + halfRange, dirIncr, 0);
  };
  const setSpd = (pt: number, minDiv: number, maxDiv: number, fric: number) => {
    reg.speed(pt, gs / minDiv, gs / maxDiv, fric, 0);
  };
  const push = (ptId: number, baseNum: number) => {
    items.push({ ptId, baseNum });
  };

  switch (mode) {
    case 0: // SHOT
      switch (pattern) {
        case 0:
          exRange = 30; setDir(pts.pt_weak_shot, 30); setSpd(pts.pt_weak_shot, 160, 100, -0.2);
          push(pts.pt_weak_shot, 1); baseTime = 1; break;
        case 1:
          exRange = 5; setDir(pts.pt_machinegun, 5); setSpd(pts.pt_machinegun, 240, 100, -0.2);
          push(pts.pt_machinegun, 1); baseTime = 1; break;
        case 2:
          exRange = 50;
          setDir(pts.pt_weak_shot, 30); setSpd(pts.pt_weak_shot, 130, 80, -0.2);
          setDir(pts.pt_weak_burst, 60); setSpd(pts.pt_weak_burst, 160, 100, -0.2);
          push(pts.pt_weak_shot, 2); push(pts.pt_weak_burst, 2); baseTime = 5; break;
        case 3:
          exRange = 30; setDir(pts.pt_weak_mist, 30); setSpd(pts.pt_weak_mist, 200, 100, -0.2);
          push(pts.pt_weak_mist, 1); baseTime = 1; break;
        case 4:
          setDir(pts.pt_mist, 5); setSpd(pts.pt_mist, 220, 100, -0.2);
          push(pts.pt_mist, 1); baseTime = 1; break;
        case 5:
          exRange = 5; setDir(pts.pt_storm, 5); setSpd(pts.pt_storm, 240, 100, -0.2);
          push(pts.pt_storm, 1); baseTime = 1; break;
        case 6:
          exRange = 45; setDir(pts.pt_mist, 45); setSpd(pts.pt_mist, 120, 70, -0.1);
          push(pts.pt_mist, 3); baseTime = 3; break;
        case 7:
          exRange = 180; setDir(pts.pt_smog, 180); setSpd(pts.pt_smog, 220, 120, -0.05);
          push(pts.pt_smog, 0.1); baseTime = 30; break;
        case 8:
          exRange = 180; setDir(pts.pt_smog_huge, 180); setSpd(pts.pt_smog_huge, 220, 120, -0.05);
          push(pts.pt_smog_huge, 0.1); baseTime = 30; break;
        case 9:
          exRange = 180;
          setDir(pts.pt_smog, 180); setSpd(pts.pt_smog, 160, 90, -0.05);
          setDir(pts.pt_smog_huge, 180); setSpd(pts.pt_smog_huge, 220, 100, -0.05);
          push(pts.pt_smog, 0.05); push(pts.pt_smog_huge, 0.05); baseTime = 60; break;
      }
      break;

    case 1: // MIST
      switch (pattern) {
        case 0:
          exRange = 175; setDir(pts.pt_storm, 175); setSpd(pts.pt_storm, 240, 100, -0.2);
          push(pts.pt_storm, 0.3); baseTime = 30; break;
        case 1:
          setSpd(pts.pt_shotgun, 250, 50, -0.2);
          push(pts.pt_shotgun, 30); baseTime = 3; break;
        case 2:
          exRange = 170; setDir(pts.pt_machinegun, 170); setSpd(pts.pt_machinegun, 220, 50, -0.2);
          push(pts.pt_machinegun, 2); baseTime = GM.ETERNAL; break;
        case 3:
          exRange = 50;
          setDir(pts.pt_machinegun, 175); setSpd(pts.pt_machinegun, 220, 50, -0.2);
          setDir(pts.pt_ryfle, 50); setSpd(pts.pt_ryfle, 160, 70, -0.2);
          push(pts.pt_machinegun, 20); push(pts.pt_ryfle, 10); baseTime = 1; break;
        case 4:
          push(pts.pt_explode, 1); push(pts.pt_atmosphere, 0.1); baseTime = 5; break;
        case 5:
          exRange = 180; setDir(pts.pt_weak_atmosphere, 180);
          push(pts.pt_weak_atmosphere, 1); baseTime = 1; break;
        case 6:
          exRange = 25; setDir(pts.pt_mist, 25); setSpd(pts.pt_mist, 200, 100, -0.1);
          push(pts.pt_storm, 1); push(pts.pt_mist, 1); push(pts.pt_atmosphere, 1); baseTime = 1; break;
        case 7:
          exRange = 145; setDir(pts.pt_weak_mist, 145); setSpd(pts.pt_weak_mist, 220, 100, -0.1);
          push(pts.pt_weak_mist, 2); baseTime = 15; break;
        case 8:
          exRange = 175; setDir(pts.pt_mist, 175); setSpd(pts.pt_mist, 160, 80, -0.1);
          push(pts.pt_mist, 1); baseTime = 20; break;
        case 9:
          exRange = 165; setDir(pts.pt_storm, 165); setSpd(pts.pt_storm, 240, 100, -0.2);
          push(pts.pt_storm, 5); baseTime = 1; break;
      }
      break;

    case 2: // TORNADO / STORM
      switch (pattern) {
        case 0:
          exRange = 175;
          setDir(pts.pt_weak_mist, 175); setSpd(pts.pt_weak_mist, 160, 100, -0.1);
          setDir(pts.pt_weak_shot, 175); setSpd(pts.pt_weak_shot, 160, 70, -0.1);
          push(pts.pt_weak_mist, 1); push(pts.pt_weak_shot, 15); baseTime = 20; break;
        case 1:
          exRange = 180; setDir(pts.pt_rolling, 180); setSpd(pts.pt_rolling, 120, 80, -0.2);
          push(pts.pt_rolling, 0.2); push(pts.pt_explode, 1); baseTime = 40; break;
        case 2:
          exRange = 180; setDir(pts.pt_rolling, 180); setSpd(pts.pt_rolling, 220, 80, -0.1);
          push(pts.pt_rolling, 5); push(pts.pt_explode, 1); baseTime = 1; break;
        case 3:
          exRange = 180;
          setDir(pts.pt_rolling, 180); setSpd(pts.pt_rolling, 160, 80, -0.1);
          setDir(pts.pt_smog_huge, 180); setSpd(pts.pt_smog_huge, 120, 60, -0.05);
          push(pts.pt_atmosphere, 0.5); push(pts.pt_explode, 1); push(pts.pt_rolling, 7); push(pts.pt_smog_huge, 5);
          baseTime = 1; break;
        case 4:
          exRange = 45; setDir(pts.pt_rolling_fast, 45); setSpd(pts.pt_rolling_fast, 140, 80, -0.1);
          push(pts.pt_rolling_fast, 0.3); push(pts.pt_explode, 1); baseTime = 60; break;
        case 5:
          exRange = 180; setDir(pts.pt_rolling_fast, 180); setSpd(pts.pt_rolling_fast, 120, 80, -0.2);
          push(pts.pt_rolling_fast, 0.2); baseTime = GM.ETERNAL; break;
        case 6:
          exRange = 180; setDir(pts.pt_rolling_fast, 180); setSpd(pts.pt_rolling_fast, 220, 80, -0.2);
          push(pts.pt_rolling_fast, 3); push(pts.pt_explode, 1); baseTime = 3; break;
        case 7:
          exRange = 180; reg.direction(pts.pt_mist, 0, 360, 0, 0); setSpd(pts.pt_mist, 200, 100, -0.1);
          push(pts.pt_mist, 8); push(pts.pt_atmosphere, 1); baseTime = 1; break;
        case 8:
          exRange = 160; setDir(pts.pt_ryfle, 160); setSpd(pts.pt_ryfle, 160, 70, -0.2);
          push(pts.pt_ryfle, 20); baseTime = 3; break;
        case 9:
          exRange = 115; setDir(pts.pt_weak_mist, 115); setSpd(pts.pt_weak_mist, 180, 100, -0.2);
          push(pts.pt_weak_mist, 0.3); push(pts.pt_weak_atmosphere, 0.05); baseTime = GM.ETERNAL; break;
      }
      break;

    case 3: // BURST
      switch (pattern) {
        case 0:
          exRange = 45; setDir(pts.pt_weak_shot, 45); setSpd(pts.pt_weak_shot, 240, 100, -0.4);
          push(pts.pt_weak_shot, 0.5); baseTime = 15; break;
        case 1:
          exRange = 30; setDir(pts.pt_weak_burst, 30); setSpd(pts.pt_weak_burst, 200, 100, -0.1);
          push(pts.pt_weak_burst, 1); baseTime = 60; break;
        case 2:
          exRange = 30; setDir(pts.pt_weak_burst, 30); setSpd(pts.pt_weak_burst, 200, 70, -0.2);
          push(pts.pt_weak_burst, 1); baseTime = 30; break;
        case 3:
          exRange = 5; setDir(pts.pt_laserburst, 5); setSpd(pts.pt_laserburst, 200, 100, -0.05);
          push(pts.pt_laserburst, 1); baseTime = GM.ETERNAL; break;
        case 4:
          exRange = 35;
          setDir(pts.pt_starburst1, 52.5, 0.3); setSpd(pts.pt_starburst1, 200, 100, -0.05);
          setDir(pts.pt_starburst2, 24.5, -0.3); setSpd(pts.pt_starburst2, 200, 100, -0.05);
          push(pts.pt_starburst1, 1); push(pts.pt_starburst2, 1); baseTime = GM.ETERNAL; break;
        case 5:
          exRange = 70; setDir(pts.pt_burst1, 70); setSpd(pts.pt_burst1, 150, 80, -0.1);
          push(pts.pt_burst1, 2); baseTime = 100; break;
        case 6:
          exRange = 50;
          setDir(pts.pt_weak_burst, 40); setSpd(pts.pt_weak_burst, 240, 100, -0.1);
          setDir(pts.pt_laserburst, 5); setSpd(pts.pt_laserburst, 200, 100, -0.05);
          setDir(pts.pt_starburst2, 20, -0.3); setSpd(pts.pt_starburst2, 200, 100, -0.05);
          push(pts.pt_weak_burst, 1); push(pts.pt_laserburst, 1); push(pts.pt_starburst2, 1); baseTime = 90; break;
        case 7:
          exRange = 45; setDir(pts.pt_weak_mist, 45); setSpd(pts.pt_weak_mist, 220, 100, -0.1);
          push(pts.pt_weak_mist, 1); baseTime = 45; break;
        case 8:
          exRange = 80; setDir(pts.pt_weak_mist, 80); setSpd(pts.pt_weak_mist, 180, 100, -0.2);
          push(pts.pt_weak_mist, 1); baseTime = 45; break;
        case 9:
          exRange = 110; setDir(pts.pt_mist, 110); setSpd(pts.pt_mist, 180, 100, -0.2);
          push(pts.pt_mist, 1); baseTime = 45; break;
      }
      break;

    case 4: // EXPERIMENT
      switch (pattern) {
        case 0:
          exRange = 15; setDir(pts.pt_gaslack, 15); setSpd(pts.pt_gaslack, 240, 100, -0.2);
          push(pts.pt_gaslack, 1); baseTime = 1; break;
        case 1:
          exRange = 165; setDir(pts.pt_gaslack, 165); setSpd(pts.pt_gaslack, 240, 100, -0.2);
          push(pts.pt_gaslack, 2); baseTime = 2; break;
        case 2:
          exRange = 5; setDir(pts.pt_ryfle, 5); setSpd(pts.pt_ryfle, 140, 60, -0.2);
          push(pts.pt_ryfle, 1); baseTime = 85; break;
        case 3:
          exRange = 60; setDir(pts.pt_weak_shot, 30); setSpd(pts.pt_weak_shot, 180, 80, -0.2);
          push(pts.pt_weak_shot, 1); baseTime = GM.ETERNAL; break;
        case 4:
          exRange = 5; setDir(pts.pt_weak_mist, 5); setSpd(pts.pt_weak_mist, 160, 90, -0.2);
          push(pts.pt_weak_mist, 0.2); baseTime = 120; break;
        case 5:
          exRange = 60;
          setDir(pts.pt_weak_shot, 60); setSpd(pts.pt_weak_shot, 220, 100, -0.2);
          setDir(pts.pt_ryfle, 60); setSpd(pts.pt_ryfle, 150, 80, -0.2);
          push(pts.pt_weak_shot, 0.5); push(pts.pt_ryfle, 0.5); baseTime = 80; break;
        case 6:
          exRange = 5; setDir(pts.pt_ryfle, 5); setSpd(pts.pt_ryfle, 100, 60, -0.2);
          push(pts.pt_ryfle, 0.3); baseTime = 120; break;
        case 7:
          exRange = 45;
          setDir(pts.pt_weak_shot, 22.5); setSpd(pts.pt_weak_shot, 150, 100, -0.1);
          setDir(pts.pt_weak_mist, 45); setSpd(pts.pt_weak_mist, 220, 100, -0.1);
          push(pts.pt_weak_shot, 1); push(pts.pt_weak_mist, 1); baseTime = 45; break;
        case 8:
          exRange = 45; setDir(pts.pt_fire, 45); setSpd(pts.pt_fire, 160, 100, -0.02);
          push(pts.pt_fire, 2.5); baseTime = 200; break;
        case 9:
          exRange = 25; setDir(pts.pt_fire, 25); setSpd(pts.pt_fire, 130, 70, -0.02);
          push(pts.pt_fire, 2.8); baseTime = 200; break;
      }
      break;
  }

  return { gasName, items, exRange, baseTime };
}
