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
  gpuPreference?: 'default' | 'high-performance' | 'low-power';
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
  gpuName?: string;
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
let activeGpuName = '';
let webgpuFailed = false;
let activeGpuPref: 'default' | 'high-performance' | 'low-power' = 'default';

// Intercept worker-side navigator.gpu.requestAdapter so even internal calls without powerPreference
// honor the user's chosen GPU preference (discrete high-performance vs integrated low-power).
const navGpu = (navigator as unknown as {
  gpu?: {
    requestAdapter: (opts?: { powerPreference?: string; forceFallbackAdapter?: boolean }) => Promise<{
      info?: { description?: string; device?: string; vendor?: string; architecture?: string };
    } | null>;
  };
}).gpu;
const rawRequestAdapter = navGpu?.requestAdapter?.bind(navGpu);
if (navGpu && rawRequestAdapter) {
  navGpu.requestAdapter = (opts?: { powerPreference?: string; forceFallbackAdapter?: boolean }) => {
    const pref = activeGpuPref === 'default' ? opts?.powerPreference : activeGpuPref;
    const nextOpts = pref ? { ...(opts ?? {}), powerPreference: pref } : opts;
    return rawRequestAdapter(nextOpts);
  };
}

function formatAdapterName(adapter: {
  info?: { description?: string; device?: string; vendor?: string; architecture?: string };
} | null): string {
  const info = adapter?.info;
  if (!info) return '';
  if (info.description) return info.description;
  const parts = [info.vendor, info.architecture, info.device].filter(Boolean);
  return parts.join(' ');
}

async function probeWebGPU(pref: 'default' | 'high-performance' | 'low-power'): Promise<string | null> {
  if (webgpuFailed || !navGpu) return null;
  try {
    const adapter = await navGpu.requestAdapter(pref === 'default' ? undefined : { powerPreference: pref });
    if (!adapter) return null;
    return formatAdapterName(adapter) || 'WebGPU';
  } catch {
    return null;
  }
}

async function getOrLoadPipeline(req: DepthWorkerRequest): Promise<PipelineFn> {
  const gpuPref = req.gpuPreference ?? 'default';
  if (gpuPref !== activeGpuPref) {
    activeGpuPref = gpuPref;
    webgpuFailed = false;
  }

  // Forward powerPreference to ONNX Runtime WebGPU backend config
  const onnxEnv = (env as unknown as { backends?: { onnx?: { webgpu?: { powerPreference?: string } } } })
    .backends?.onnx;
  if (onnxEnv?.webgpu) {
    onnxEnv.webgpu.powerPreference = gpuPref === 'default' ? undefined : gpuPref;
  }

  const wantWebGPU = req.preferWebGPU && !webgpuFailed;
  const key = `${req.remoteHost}|${req.modelId}|${req.dtype}|${wantWebGPU}|${gpuPref}`;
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

  const tryLoad = async (device: 'webgpu' | 'wasm', effectiveWebGPU: boolean, gpuLabel: string) => {
    const pipe = (await pipeline('depth-estimation', req.modelId, {
      device,
      dtype: req.dtype,
      progress_callback,
    } as Record<string, unknown>)) as unknown as PipelineFn;
    activeBackend = device;
    activeGpuName = gpuLabel;
    cachedPipe = pipe;
    cachedKey = `${req.remoteHost}|${req.modelId}|${req.dtype}|${effectiveWebGPU}|${gpuPref}`;
    return pipe;
  };

  if (wantWebGPU) {
    const gpuName = await probeWebGPU(gpuPref);
    if (gpuName) {
      try {
        return await tryLoad('webgpu', true, gpuName);
      } catch {
        // Remember WebGPU failure so subsequent image switches stay on cached WASM cleanly
        webgpuFailed = true;
        return await tryLoad('wasm', false, 'CPU (WASM)');
      }
    }
  }
  return await tryLoad('wasm', false, 'CPU (WASM)');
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
      // If WebGPU fails at runtime (e.g. dynamic shape switch across aspect ratios), permanently fall back to WASM
      if (activeBackend === 'webgpu') {
        webgpuFailed = true;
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
      gpuName: activeGpuName || undefined,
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
