import { t } from '../i18n';
import type { GpuPowerPreference } from './constants';
import type {
  DepthWorkerError,
  DepthWorkerProgress,
  DepthWorkerRequest,
  DepthWorkerResult,
} from '../workers/depthWorker';

export const DEPTH_MODEL_ID = 'onnx-community/depth-anything-v2-small';
export const HF_HOST_OFFICIAL = 'https://huggingface.co';
export const HF_HOST_MODELSCOPE = 'https://www.modelscope.cn/models';
export const HF_HOST_MIRROR = HF_HOST_MODELSCOPE;

export interface DepthMapData {
  data: Uint8Array; // normalized 0..255 (255 = closest foreground, 0 = farthest background)
  width: number;
  height: number;
  backend: 'webgpu' | 'wasm' | 'cache' | 'imported';
  gpuName?: string;
  elapsedMs: number;
}

/** Probes the browser's WebGPU adapter name for a given powerPreference (used for GPU diagnostics in UI). */
export async function probeWebGpuAdapter(pref: GpuPowerPreference = 'default'): Promise<string> {
  try {
    const gpu = (navigator as unknown as {
      gpu?: {
        requestAdapter: (opts?: { powerPreference?: string }) => Promise<{
          info?: { description?: string; device?: string; vendor?: string; architecture?: string };
        } | null>;
      };
    }).gpu;
    if (!gpu) return t('gpu.noWebGpu');
    const adapter = await gpu.requestAdapter(pref === 'default' ? undefined : { powerPreference: pref });
    if (!adapter) return t('gpu.noAdapter');
    const info = adapter.info;
    if (info?.description) return info.description;
    const parts = [info?.vendor, info?.architecture, info?.device].filter(Boolean);
    return parts.length > 0 ? parts.join(' ') : t('gpu.ready');
  } catch {
    return t('gpu.probeFail');
  }
}

export interface DepthStatus {
  state: 'idle' | 'loading' | 'inferring' | 'ready' | 'error';
  message: string;
  progress: number; // 0..100
  backend?: string;
  elapsedMs?: number;
}

const DB_NAME = 'fgen_web_depth_db_v1';
const STORE_NAME = 'depth_maps';

function openDepthDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  const db = await openDepthDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const val = req.result as { data: Uint8Array; width: number; height: number } | undefined;
        resolve(val && val.data instanceof Uint8Array ? val : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, value: { data: Uint8Array; width: number; height: number }): Promise<void> {
  const db = await openDepthDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Bilinearly samples a DepthMapData at normalized UV coordinates in [0, 1] -> [0, 1]. */
export function sampleDepthBilinear(map: DepthMapData, u: number, v: number): number {
  const cu = Math.max(0, Math.min(1, u));
  const cv = Math.max(0, Math.min(1, v));
  const fx = cu * (map.width - 1);
  const fy = cv * (map.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(map.width - 1, x0 + 1);
  const y1 = Math.min(map.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const d = map.data;
  const w = map.width;
  const v00 = d[y0 * w + x0];
  const v10 = d[y0 * w + x1];
  const v01 = d[y1 * w + x0];
  const v11 = d[y1 * w + x1];
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return (top + (bot - top) * ty) / 255;
}

/** Exports a DepthMapData as a grayscale PNG Blob URL for download. */
export function depthMapToPngDataUrl(map: DepthMapData): string {
  const c = document.createElement('canvas');
  c.width = map.width;
  c.height = map.height;
  const ctx = c.getContext('2d')!;
  const imgData = ctx.createImageData(map.width, map.height);
  const dst = imgData.data;
  for (let i = 0; i < map.data.length; i++) {
    const v = map.data[i];
    const o = i * 4;
    dst[o] = v;
    dst[o + 1] = v;
    dst[o + 2] = v;
    dst[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return c.toDataURL('image/png');
}

/** Separable O(N) sliding-window box filter on a single-channel Float32Array. */
function boxFilter2D(
  src: Float32Array,
  tmp: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  r: number,
): void {
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let cnt = 0;
    const endInit = Math.min(r, w - 1);
    for (let x = 0; x <= endInit; x++) {
      sum += src[row + x];
      cnt++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / cnt;
      const addX = x + r + 1;
      const remX = x - r;
      if (addX < w) {
        sum += src[row + addX];
        cnt++;
      }
      if (remX >= 0) {
        sum -= src[row + remX];
        cnt--;
      }
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    let cnt = 0;
    const endInit = Math.min(r, h - 1);
    for (let y = 0; y <= endInit; y++) {
      sum += tmp[y * w + x];
      cnt++;
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / cnt;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < h) {
        sum += tmp[addY * w + x];
        cnt++;
      }
      if (remY >= 0) {
        sum -= tmp[remY * w + x];
        cnt--;
      }
    }
  }
}

/**
 * Fast Color Guided Filter (He & Sun 2015) upsampling:
 * Snaps Depth Anything V2's coarse ~518px ViT depth edges onto the crisp, anti-aliased
 * full-resolution RGB edges of the source image in ~15-30ms, eliminating diagonal staircases.
 */
export function refineDepthWithGuidedFilter(
  rawMap: DepthMapData,
  guideImg: HTMLImageElement,
  maxOutEdge = 1440,
): DepthMapData {
  const natW = guideImg.naturalWidth;
  const natH = guideImg.naturalHeight;
  if (natW < 32 || natH < 32 || rawMap.width < 8 || rawMap.height < 8) {
    return rawMap;
  }

  const outScale = Math.min(1, maxOutEdge / Math.max(natW, natH));
  const outW = Math.max(32, Math.round(natW * outScale));
  const outH = Math.max(32, Math.round(natH * outScale));

  const subMaxEdge = 360;
  const subScale = Math.min(1, subMaxEdge / Math.max(outW, outH));
  const sw = Math.max(16, Math.round(outW * subScale));
  const sh = Math.max(16, Math.round(outH * subScale));

  try {
    // 1. Extract subsampled RGB guide
    const subCanvas = document.createElement('canvas');
    subCanvas.width = sw;
    subCanvas.height = sh;
    const subCtx = subCanvas.getContext('2d', { willReadFrequently: true });
    if (!subCtx) return rawMap;
    subCtx.drawImage(guideImg, 0, 0, sw, sh);
    const subRgba = subCtx.getImageData(0, 0, sw, sh).data;

    const n = sw * sh;
    const R = new Float32Array(n);
    const G = new Float32Array(n);
    const B = new Float32Array(n);
    const P = new Float32Array(n);
    const inv255 = 1 / 255;

    for (let i = 0; i < n; i++) {
      const o = i * 4;
      R[i] = subRgba[o] * inv255;
      G[i] = subRgba[o + 1] * inv255;
      B[i] = subRgba[o + 2] * inv255;
    }

    // Bilinearly resample coarse depth onto subsampled grid
    const rw = rawMap.width;
    const rh = rawMap.height;
    const rawData = rawMap.data;
    const rxScale = (rw - 1) / Math.max(1, sw - 1);
    const ryScale = (rh - 1) / Math.max(1, sh - 1);
    for (let y = 0; y < sh; y++) {
      const fy = y * ryScale;
      const y0 = fy | 0;
      const y1 = Math.min(rh - 1, y0 + 1);
      const ty = fy - y0;
      const r0 = y0 * rw;
      const r1 = y1 * rw;
      const dstRow = y * sw;
      for (let x = 0; x < sw; x++) {
        const fx = x * rxScale;
        const x0 = fx | 0;
        const x1 = Math.min(rw - 1, x0 + 1);
        const tx = fx - x0;
        const top = rawData[r0 + x0] + (rawData[r0 + x1] - rawData[r0 + x0]) * tx;
        const bot = rawData[r1 + x0] + (rawData[r1 + x1] - rawData[r1 + x0]) * tx;
        P[dstRow + x] = (top + (bot - top) * ty) * inv255;
      }
    }

    // 2. Solve local 3x3 RGB color linear model: P ≈ a_r*R + a_g*G + a_b*B + b
    const radius = Math.max(4, Math.round(Math.max(sw, sh) * 0.018));
    const eps = 0.0025;
    const tmp = new Float32Array(n);
    const work = new Float32Array(n);

    const mr = new Float32Array(n);
    const mg = new Float32Array(n);
    const mb = new Float32Array(n);
    const mp = new Float32Array(n);
    boxFilter2D(R, tmp, mr, sw, sh, radius);
    boxFilter2D(G, tmp, mg, sw, sh, radius);
    boxFilter2D(B, tmp, mb, sw, sh, radius);
    boxFilter2D(P, tmp, mp, sw, sh, radius);

    const vrr = new Float32Array(n);
    const vrg = new Float32Array(n);
    const vrb = new Float32Array(n);
    const vgg = new Float32Array(n);
    const vgb = new Float32Array(n);
    const vbb = new Float32Array(n);
    const crp = new Float32Array(n);
    const cgp = new Float32Array(n);
    const cbp = new Float32Array(n);

    const mulBox = (a: Float32Array, b: Float32Array, dst: Float32Array) => {
      for (let i = 0; i < n; i++) work[i] = a[i] * b[i];
      boxFilter2D(work, tmp, dst, sw, sh, radius);
    };
    mulBox(R, R, vrr);
    mulBox(R, G, vrg);
    mulBox(R, B, vrb);
    mulBox(G, G, vgg);
    mulBox(G, B, vgb);
    mulBox(B, B, vbb);
    mulBox(R, P, crp);
    mulBox(G, P, cgp);
    mulBox(B, P, cbp);

    const ar = new Float32Array(n);
    const ag = new Float32Array(n);
    const ab = new Float32Array(n);
    const bb = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const mri = mr[i];
      const mgi = mg[i];
      const mbi = mb[i];
      const mpi = mp[i];
      const srr = vrr[i] - mri * mri + eps;
      const srg = vrg[i] - mri * mgi;
      const srb = vrb[i] - mri * mbi;
      const sgg = vgg[i] - mgi * mgi + eps;
      const sgb = vgb[i] - mgi * mbi;
      const sbb = vbb[i] - mbi * mbi + eps;
      const cp0 = crp[i] - mri * mpi;
      const cp1 = cgp[i] - mgi * mpi;
      const cp2 = cbp[i] - mbi * mpi;

      const c00 = sgg * sbb - sgb * sgb;
      const c01 = srb * sgb - srg * sbb;
      const c02 = srg * sgb - srb * sgg;
      const c11 = srr * sbb - srb * srb;
      const c12 = srb * srg - srr * sgb;
      const c22 = srr * sgg - srg * srg;
      const invDet = 1 / Math.max(srr * c00 + srg * c01 + srb * c02, 1e-12);

      const a0 = (c00 * cp0 + c01 * cp1 + c02 * cp2) * invDet;
      const a1 = (c01 * cp0 + c11 * cp1 + c12 * cp2) * invDet;
      const a2 = (c02 * cp0 + c12 * cp1 + c22 * cp2) * invDet;
      ar[i] = a0;
      ag[i] = a1;
      ab[i] = a2;
      bb[i] = mpi - (a0 * mri + a1 * mgi + a2 * mbi);
    }

    const mar = new Float32Array(n);
    const mag = new Float32Array(n);
    const mab = new Float32Array(n);
    const mbb = new Float32Array(n);
    boxFilter2D(ar, tmp, mar, sw, sh, radius);
    boxFilter2D(ag, tmp, mag, sw, sh, radius);
    boxFilter2D(ab, tmp, mab, sw, sh, radius);
    boxFilter2D(bb, tmp, mbb, sw, sh, radius);

    // 3. Evaluate linear coefficients against full-resolution RGB guide
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = outW;
    fullCanvas.height = outH;
    const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
    if (!fullCtx) return rawMap;
    fullCtx.drawImage(guideImg, 0, 0, outW, outH);
    const fullRgba = fullCtx.getImageData(0, 0, outW, outH).data;

    const outData = new Uint8Array(outW * outH);
    const sxScale = (sw - 1) / Math.max(1, outW - 1);
    const syScale = (sh - 1) / Math.max(1, outH - 1);

    for (let y = 0; y < outH; y++) {
      const fy = y * syScale;
      const y0 = fy | 0;
      const y1 = Math.min(sh - 1, y0 + 1);
      const ty = fy - y0;
      const ity = 1 - ty;
      const row0 = y0 * sw;
      const row1 = y1 * sw;
      const dstRow = y * outW;

      for (let x = 0; x < outW; x++) {
        const fx = x * sxScale;
        const x0 = fx | 0;
        const x1 = Math.min(sw - 1, x0 + 1);
        const tx = fx - x0;
        const itx = 1 - tx;
        const w00 = itx * ity;
        const w10 = tx * ity;
        const w01 = itx * ty;
        const w11 = tx * ty;
        const i00 = row0 + x0;
        const i10 = row0 + x1;
        const i01 = row1 + x0;
        const i11 = row1 + x1;

        const a0 = mar[i00] * w00 + mar[i10] * w10 + mar[i01] * w01 + mar[i11] * w11;
        const a1 = mag[i00] * w00 + mag[i10] * w10 + mag[i01] * w01 + mag[i11] * w11;
        const a2 = mab[i00] * w00 + mab[i10] * w10 + mab[i01] * w01 + mab[i11] * w11;
        const b0 = mbb[i00] * w00 + mbb[i10] * w10 + mbb[i01] * w01 + mbb[i11] * w11;

        const pIdx = dstRow + x;
        const o = pIdx * 4;
        const q = (a0 * fullRgba[o] + a1 * fullRgba[o + 1] + a2 * fullRgba[o + 2]) * inv255 + b0;
        const v = Math.round(q * 255);
        outData[pIdx] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }

    return {
      data: outData,
      width: outW,
      height: outH,
      backend: rawMap.backend,
      gpuName: rawMap.gpuName,
      elapsedMs: rawMap.elapsedMs,
    };
  } catch {
    return rawMap;
  }
}

/** Imports a user-supplied grayscale depth PNG image into a DepthMapData. */
export function imageToDepthMap(img: HTMLImageElement, maxEdge = 518): DepthMapData {
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    data[i] = Math.round(0.299 * pixels[o] + 0.587 * pixels[o + 1] + 0.114 * pixels[o + 2]);
  }
  return { data, width: w, height: h, backend: 'imported', elapsedMs: 0 };
}

export class DepthEstimatorService {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (res: DepthMapData) => void;
      reject: (err: Error) => void;
      onProgress?: (st: DepthStatus) => void;
    }
  >();

  status: DepthStatus = { state: 'idle', message: t('depth.svc.idle'), progress: 0 };
  onStatusChange: ((st: DepthStatus) => void) | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/depthWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (
        ev: MessageEvent<DepthWorkerProgress | DepthWorkerResult | DepthWorkerError>,
      ) => {
        const msg = ev.data;
        const job = this.pending.get(msg.id);
        if (!job) return;

        if (msg.type === 'progress') {
          const pct = typeof msg.progress === 'number' ? Math.round(msg.progress) : this.status.progress;
          const fileShort = msg.file ? msg.file.split('/').pop() : '';
          let text = t('depth.svc.loading');
          if (msg.status === 'download' || msg.status === 'progress') {
            text = t('depth.svc.downloading', { file: fileShort || '', pct });
          } else if (msg.status === 'ready') {
            text = t('depth.svc.modelReady');
          }
          const st: DepthStatus = {
            state: msg.status === 'ready' ? 'inferring' : 'loading',
            message: text,
            progress: pct,
          };
          this.setStatus(st);
          job.onProgress?.(st);
        } else if (msg.type === 'result') {
          this.pending.delete(msg.id);
          const map: DepthMapData = {
            data: msg.depth,
            width: msg.width,
            height: msg.height,
            backend: msg.backend,
            gpuName: msg.gpuName,
            elapsedMs: msg.elapsedMs,
          };
          const gpuSuffix = msg.gpuName ? ` · ${msg.gpuName}` : '';
          const st: DepthStatus = {
            state: 'ready',
            message: t('depth.svc.done', {
              backend: msg.backend.toUpperCase(),
              gpu: gpuSuffix,
              ms: Math.round(msg.elapsedMs),
            }),
            progress: 100,
            backend: msg.backend,
            elapsedMs: msg.elapsedMs,
          };
          this.setStatus(st);
          job.resolve(map);
        } else if (msg.type === 'error') {
          this.pending.delete(msg.id);
          const st: DepthStatus = {
            state: 'error',
            message: t('depth.svc.failed', { msg: msg.message }),
            progress: 0,
          };
          this.setStatus(st);
          job.reject(new Error(msg.message));
        }
      };
      const resetWorkerOnError = (message: string) => {
        const st: DepthStatus = {
          state: 'error',
          message,
          progress: 0,
        };
        this.setStatus(st);
        for (const [, job] of this.pending) {
          job.reject(new Error(st.message));
        }
        this.pending.clear();
        try {
          this.worker?.terminate();
        } catch {
          // ignore
        }
        this.worker = null;
      };
      this.worker.onerror = (err) => {
        resetWorkerOnError(t('depth.svc.workerErr', { msg: err.message || t('depth.svc.workerUnknown') }));
      };
      this.worker.onmessageerror = () => {
        resetWorkerOnError(t('depth.svc.workerDecodeErr'));
      };
    }
    return this.worker;
  }

  private setStatus(st: DepthStatus): void {
    this.status = st;
    this.onStatusChange?.(st);
  }

  async loadCached(cacheKey: string): Promise<DepthMapData | null> {
    const hit = await idbGet(cacheKey);
    if (!hit) return null;
    return {
      data: hit.data,
      width: hit.width,
      height: hit.height,
      backend: 'cache',
      elapsedMs: 0,
    };
  }

  async saveCached(cacheKey: string, map: DepthMapData): Promise<void> {
    await idbPut(cacheKey, { data: map.data, width: map.width, height: map.height });
  }

  async estimate(
    img: HTMLImageElement,
    cacheKey: string,
    opts: {
      remoteHost?: string;
      dtype?: 'q8' | 'fp16' | 'fp32';
      preferWebGPU?: boolean;
      gpuPreference?: GpuPowerPreference;
      forceRecompute?: boolean;
      onProgress?: (st: DepthStatus) => void;
    } = {},
  ): Promise<DepthMapData> {
    if (!opts.forceRecompute) {
      const cached = await this.loadCached(cacheKey);
      if (cached) {
        this.setStatus({
          state: 'ready',
          message: t('depth.svc.cacheHit'),
          progress: 100,
          backend: 'cache',
          elapsedMs: 0,
        });
        return cached;
      }
    }

    // Downsample input to Depth Anything V2's native ~518px resolution for fast transfer & inference
    const maxEdge = 518;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(14, Math.round(img.naturalWidth * scale));
    const h = Math.max(14, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const rgba = new Uint8ClampedArray(imgData.data);

    const id = this.nextId++;
    const worker = this.ensureWorker();
    this.setStatus({
      state: 'inferring',
      message: t('depth.svc.inferring'),
      progress: this.status.state === 'ready' ? 100 : 5,
    });

    const map = await new Promise<DepthMapData>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress: opts.onProgress });
      const req: DepthWorkerRequest = {
        type: 'estimate',
        id,
        rgba,
        width: w,
        height: h,
        modelId: DEPTH_MODEL_ID,
        dtype: opts.dtype ?? 'q8',
        preferWebGPU: opts.preferWebGPU ?? true,
        gpuPreference: opts.gpuPreference ?? 'default',
        remoteHost: opts.remoteHost ?? HF_HOST_OFFICIAL,
      };
      worker.postMessage(req, [rgba.buffer]);
    });

    await this.saveCached(cacheKey, map);
    return map;
  }
}
