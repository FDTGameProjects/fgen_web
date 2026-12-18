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
  elapsedMs: number;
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

  status: DepthStatus = { state: 'idle', message: '尚未加载深度模型', progress: 0 };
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
          let text = '正在加载 Depth Anything V2...';
          if (msg.status === 'download' || msg.status === 'progress') {
            text = `下载模型 ${fileShort || ''} (${pct}%)`;
          } else if (msg.status === 'ready') {
            text = '模型就绪，正在反求图片深度...';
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
            elapsedMs: msg.elapsedMs,
          };
          const st: DepthStatus = {
            state: 'ready',
            message: `深度计算完成 (${msg.backend.toUpperCase()} · ${Math.round(msg.elapsedMs)}ms)`,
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
            message: `深度推理失败: ${msg.message}`,
            progress: 0,
          };
          this.setStatus(st);
          job.reject(new Error(msg.message));
        }
      };
      this.worker.onerror = (err) => {
        const st: DepthStatus = {
          state: 'error',
          message: `Worker 异常: ${err.message || '未知错误'}`,
          progress: 0,
        };
        this.setStatus(st);
        for (const [, job] of this.pending) {
          job.reject(new Error(st.message));
        }
        this.pending.clear();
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
      forceRecompute?: boolean;
      onProgress?: (st: DepthStatus) => void;
    } = {},
  ): Promise<DepthMapData> {
    if (!opts.forceRecompute) {
      const cached = await this.loadCached(cacheKey);
      if (cached) {
        this.setStatus({
          state: 'ready',
          message: '已从本地缓存瞬时加载深度图',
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
      message: '正在调用 Depth Anything V2 反求深度...',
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
        remoteHost: opts.remoteHost ?? HF_HOST_OFFICIAL,
      };
      worker.postMessage(req, [rgba.buffer]);
    });

    await this.saveCached(cacheKey, map);
    return map;
  }
}
