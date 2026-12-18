import { env, pipeline, RawImage } from '@huggingface/transformers';

// Vite browser environment settings: prevent /models/ HTML 404 fallback.
// On non-HTTPS LAN origins (e.g. mobile accessing http://192.168.x.x), Web Cache API (`caches`)
// is unavailable; gracefully disable `useBrowserCache`/`useWasmCache` and fall back to IndexedDB.
const hasWebCache = typeof caches !== 'undefined';
env.allowLocalModels = false;
env.useBrowserCache = hasWebCache;
env.useWasmCache = hasWebCache;

if (!hasWebCache && typeof indexedDB !== 'undefined') {
  const MODEL_DB_NAME = 'fgen_web_model_cache_v1';
  const MODEL_STORE = 'responses';

  const openModelDb = (): Promise<IDBDatabase | null> =>
    new Promise((resolve) => {
      try {
        const req = indexedDB.open(MODEL_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(MODEL_STORE)) {
            db.createObjectStore(MODEL_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

  const toKey = (req: string | Request): string => (typeof req === 'string' ? req : req.url);

  env.useCustomCache = true;
  env.customCache = {
    async match(request: string | Request): Promise<Response | undefined> {
      const db = await openModelDb();
      if (!db) return undefined;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(MODEL_STORE, 'readonly');
          const r = tx.objectStore(MODEL_STORE).get(toKey(request));
          r.onsuccess = () => {
            const rec = r.result as
              | { body: ArrayBuffer; headers: [string, string][]; status: number }
              | undefined;
            if (!rec?.body) {
              resolve(undefined);
              return;
            }
            resolve(new Response(rec.body, { status: rec.status || 200, headers: rec.headers }));
          };
          r.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      });
    },
    async put(request: string | Request, response: Response): Promise<void> {
      try {
        const cloned = response.clone();
        const body = await cloned.arrayBuffer();
        const headers: [string, string][] = [];
        cloned.headers.forEach((v, k) => headers.push([k, v]));
        const db = await openModelDb();
        if (!db) return;
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(MODEL_STORE, 'readwrite');
            tx.objectStore(MODEL_STORE).put(
              { body, headers, status: cloned.status },
              toKey(request),
            );
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      } catch {
        // Ignore storage/quota errors so model loading still succeeds
      }
    },
  };
}

export interface DepthWorkerRequest {
  type: 'estimate';
  id: number;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  modelId: string;
  dtype: 'q8' | 'fp16' | 'fp32';
  preferWebGPU: boolean;
  remoteHost: string;
}

export interface DepthWorkerProgress {
  type: 'progress';
  id: number;
  status: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

export interface DepthWorkerResult {
  type: 'result';
  id: number;
  depth: Uint8Array;
  width: number;
  height: number;
  backend: 'webgpu' | 'wasm';
  elapsedMs: number;
}

export interface DepthWorkerError {
  type: 'error';
  id: number;
  message: string;
}

type PipelineFn = (input: RawImage) => Promise<{
  depth: RawImage;
  predicted_depth?: { data: Float32Array; dims: number[] };
}>;

let cachedPipe: PipelineFn | null = null;
let cachedKey = '';
let activeBackend: 'webgpu' | 'wasm' = 'wasm';

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    if (!gpu) return false;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getOrLoadPipeline(req: DepthWorkerRequest): Promise<PipelineFn> {
  const key = `${req.remoteHost}|${req.modelId}|${req.dtype}|${req.preferWebGPU}`;
  if (cachedPipe && cachedKey === key) return cachedPipe;

  const normalizedHost = req.remoteHost.endsWith('/') ? req.remoteHost : `${req.remoteHost}/`;
  env.remoteHost = normalizedHost;
  env.remotePathTemplate = normalizedHost.includes('modelscope.cn')
    ? '{model}/resolve/master/'
    : '{model}/resolve/{revision}/';

  const progress_callback = (info: Record<string, unknown>) => {
    const msg: DepthWorkerProgress = {
      type: 'progress',
      id: req.id,
      status: String(info.status ?? ''),
      file: typeof info.file === 'string' ? info.file : undefined,
      progress: typeof info.progress === 'number' ? info.progress : undefined,
      loaded: typeof info.loaded === 'number' ? info.loaded : undefined,
      total: typeof info.total === 'number' ? info.total : undefined,
    };
    self.postMessage(msg);
  };

  const tryLoad = async (device: 'webgpu' | 'wasm') => {
    const pipe = (await pipeline('depth-estimation', req.modelId, {
      device,
      dtype: req.dtype,
      progress_callback,
    } as Record<string, unknown>)) as unknown as PipelineFn;
    activeBackend = device;
    cachedPipe = pipe;
    cachedKey = key;
    return pipe;
  };

  if (req.preferWebGPU && (await hasWebGPU())) {
    try {
      return await tryLoad('webgpu');
    } catch {
      // Transparent fallback to WASM using the exact same cached ONNX file
      return await tryLoad('wasm');
    }
  }
  return await tryLoad('wasm');
}

self.addEventListener('message', async (ev: MessageEvent<DepthWorkerRequest>) => {
  const req = ev.data;
  if (!req || req.type !== 'estimate') return;

  try {
    const pipe = await getOrLoadPipeline(req);
    const t0 = performance.now();
    const img = new RawImage(req.rgba, req.width, req.height, 4);

    let out: { depth: RawImage; predicted_depth?: { data: Float32Array; dims: number[] } };
    try {
      out = await pipe(img);
    } catch (inferErr) {
      // If WebGPU fails at runtime on a quantized op, fall back to WASM cleanly
      if (activeBackend === 'webgpu') {
        cachedPipe = null;
        cachedKey = '';
        const wasmPipe = await getOrLoadPipeline({ ...req, preferWebGPU: false });
        out = await wasmPipe(img);
      } else {
        throw inferErr;
      }
    }

    const elapsedMs = performance.now() - t0;
    const rawDepth = out.depth;
    const outW = rawDepth.width;
    const outH = rawDepth.height;

    // Copy single-channel 0..255 depth data (higher = closer to camera in Depth Anything V2)
    const src = rawDepth.data as Uint8Array;
    const ch = rawDepth.channels || 1;
    const depth = new Uint8Array(outW * outH);
    if (ch === 1) {
      depth.set(src.subarray(0, outW * outH));
    } else {
      for (let i = 0; i < outW * outH; i++) {
        depth[i] = src[i * ch];
      }
    }

    const res: DepthWorkerResult = {
      type: 'result',
      id: req.id,
      depth,
      width: outW,
      height: outH,
      backend: activeBackend,
      elapsedMs,
    };
    self.postMessage(res, { transfer: [depth.buffer] });
  } catch (err) {
    const msg: DepthWorkerError = {
      type: 'error',
      id: req.id,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
});
