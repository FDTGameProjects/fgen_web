import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

function readAppBuildMeta(): { appVersion: string; gitHash: string } {
  let appVersion = '1.1.0';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8'),
    ) as { version?: string };
    if (pkg.version) appVersion = pkg.version;
  } catch {
    // keep default
  }

  let gitHash = '';
  try {
    gitHash = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf-8',
    }).trim();
  } catch {
    // fallback to CI env (e.g. Cloudflare Pages) or dev
  }
  const ciSha = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA;
  if (!gitHash && ciSha) {
    gitHash = ciSha.slice(0, 7);
  }
  return { appVersion, gitHash: gitHash || 'dev' };
}

/**
 * Prevent Vite's `new URL(..., import.meta.url)` static analyzer from copying
 * onnxruntime-web's 26.8 MB `.wasm` file into `dist/assets/` (which exceeds
 * Cloudflare Pages' 25 MiB single-file limit).
 * `@huggingface/transformers` already loads the matching WASM binary from jsDelivr CDN
 * at runtime and caches it in the browser.
 */
function externalizeOrtWasmPlugin(): Plugin {
  let ortVersion = '1.31.0-dev.20260914-8d85527a0';
  try {
    const pkgPath = path.resolve(process.cwd(), 'node_modules/@huggingface/transformers/package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
      dependencies?: Record<string, string>;
    };
    const dep = pkg.dependencies?.['onnxruntime-web'];
    if (dep) ortVersion = dep.replace(/^[\^~]/, '');
  } catch {
    // keep fallback version
  }
  const cdnWasmUrl = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/ort-wasm-simd-threaded.asyncify.wasm`;

  return {
    name: 'externalize-ort-wasm',
    enforce: 'pre',
    transform(code, _id) {
      if (!code.includes('ort-wasm-simd-threaded.asyncify.wasm')) {
        return null;
      }
      const replaced = code.replace(
        /new\s+URL\(\s*["']ort-wasm-simd-threaded\.asyncify\.wasm["']\s*,\s*import\.meta\.url\s*\)/g,
        `new URL(${JSON.stringify(cdnWasmUrl)})`,
      );
      return replaced !== code ? { code: replaced, map: null } : null;
    },
  };
}

const { appVersion, gitHash } = readAppBuildMeta();

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __GIT_HASH__: JSON.stringify(gitHash),
  },
  plugins: [externalizeOrtWasmPlugin()],
  server: {
    port: 5173,
    host: true,
  },
  worker: {
    format: 'es',
    plugins: () => [externalizeOrtWasmPlugin()],
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
