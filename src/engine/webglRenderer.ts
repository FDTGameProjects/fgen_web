import { t } from '../i18n';
import { GM, PT_SHAPE_FILES, type GpuPowerPreference } from './constants';
import type { DepthMapData } from './depthService';
import { gmTriWave, type PartSystem } from './particleEngine';

export interface TextureAsset {
  key: string;
  glTex: WebGLTexture | null;
  source: HTMLImageElement | HTMLCanvasElement;
  width: number;
  height: number;
  originX: number;
  originY: number;
  u0?: number;
  v0?: number;
  u1?: number;
  v1?: number;
  subFrames?: TextureAsset[];
}

export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DepthImageHole {
  uvX: number;
  uvY: number;
  depth: number;
}

export interface DepthImageShakeParams {
  depthTex: WebGLTexture;
  holeUvX: number;
  holeUvY: number;
  holeDepth: number;
  holes?: DepthImageHole[]; // primary + extra emitter holes (up to 10)
  shakeUvX: number;
  shakeUvY: number;
  pulse: number; // radial elastic pressure bulge
  focus: number; // 0 = whole foreground subject, 1 = localized around hole
  heatmapAlpha: number; // 0 = off, >0 = false-color depth overlay
  planePreviewAlpha: number; // 0..1 virtual 3D depth-slice plane preview opacity
  planeDepth: number; // 0..1 depth of the virtual slice plane (holeDepth + depthOffset)
}

export interface DepthParticleRenderOptions {
  depthTex: WebGLTexture | null;
  imgX: number;
  imgY: number;
  imgW: number;
  imgH: number;
  occlusionEnabled: boolean;
  occlusionSoftness: number;
  volumetricStrength: number;
  depthSizeStrength: number; // 0 = off, >0 = exponential near-large / far-small 3D perspective scaling
  refDepth: number;
}

const MAX_QUADS = 16384;
const FLOATS_PER_VERTEX = 8; // x, y, u, v, r, g, b, a
const DEPTH_FLOATS_PER_VERTEX = 11; // x, y, u, v, r, g, b, a, localU, localV, partZ
const VERTS_PER_QUAD = 6;

const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec4 a_color;
uniform vec4 u_view;
out vec2 v_uv;
out vec4 v_color;
void main() {
  float nx = ((a_pos.x - u_view.x) / u_view.z) * 2.0 - 1.0;
  float ny = 1.0 - ((a_pos.y - u_view.y) / u_view.w) * 2.0;
  gl_Position = vec4(nx, ny, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
}
`;

const FS_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
uniform sampler2D u_tex;
out vec4 outColor;
void main() {
  vec4 t = texture(u_tex, v_uv);
  outColor = vec4(t.rgb * v_color.rgb, t.a * v_color.a);
}
`;

// Depth-aware localized elastic shake + optional false-color depth heatmap shader
const FS_DEPTH_IMG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
uniform sampler2D u_tex;
uniform sampler2D u_depthTex;
uniform vec4 u_holeInfo;     // primary holeUvX, holeUvY, holeDepth, aspect
uniform int u_holeCount;     // 1..10 (primary + extra emitter holes)
uniform vec4 u_holes[10];    // each: uvX, uvY, depth, 0
uniform vec4 u_shakeInfo;    // shakeUvX, shakeUvY, pulse, focus
uniform float u_heatmapAlpha;
uniform vec2 u_planePreview; // x = alpha (0..1), y = planeDepth (0..1)
out vec4 outColor;

vec3 turboColormap(float x) {
  float t = clamp(x, 0.0, 1.0);
  vec3 c0 = vec3(0.19, 0.07, 0.23);
  vec3 c1 = vec3(0.14, 0.45, 0.88);
  vec3 c2 = vec3(0.18, 0.80, 0.52);
  vec3 c3 = vec3(0.95, 0.82, 0.22);
  vec3 c4 = vec3(0.86, 0.19, 0.14);
  if (t < 0.25) return mix(c0, c1, t * 4.0);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) * 4.0);
  if (t < 0.75) return mix(c2, c3, (t - 0.50) * 4.0);
  return mix(c3, c4, (t - 0.75) * 4.0);
}

void main() {
  float d = texture(u_depthTex, v_uv).r;
  float aspect = u_holeInfo.w;
  float focus = clamp(u_shakeInfo.w, 0.0, 1.0);
  float depthBand = mix(0.32, 0.15, focus);
  float radius = mix(0.95, 0.22, focus);
  float invR2 = 1.0 / max(0.004, radius * radius);
  float focusBlend = clamp(focus * 1.15, 0.0, 1.0);

  // Combine depth-aware localized elastic shake & radial bulge across ALL emitter holes (primary + extras)
  float maxWeight = 0.0;
  float bestHoleDepth = u_holeInfo.z;
  vec2 totalBulge = vec2(0.0);
  int hCount = clamp(u_holeCount, 1, 10);

  for (int i = 0; i < 10; i++) {
    if (i >= hCount) break;
    vec3 h = u_holes[i].xyz;
    float dm = smoothstep(h.z - depthBand, h.z - depthBand * 0.18, d);
    vec2 rel = (v_uv - h.xy) * vec2(aspect, 1.0);
    float dist = length(rel);
    float sm = exp(-(dist * dist) * invR2);
    float w = dm * mix(1.0, sm, focusBlend);
    if (w > maxWeight) {
      maxWeight = w;
      bestHoleDepth = h.z;
    }

    vec2 rDir = dist > 0.001 ? (rel / dist) / vec2(aspect, 1.0) : vec2(0.0);
    totalBulge += -rDir * (u_shakeInfo.z * 0.022 * sm * dm * smoothstep(0.0, 0.05, dist));
  }

  // Clamp combined bulge so nearby/overlapping holes never tear or over-stretch pixels
  float bulgeLen = length(totalBulge);
  if (bulgeLen > 0.045) {
    totalBulge *= 0.045 / bulgeLen;
  }

  float parallax = 0.72 + 0.56 * d;
  vec2 disp = -u_shakeInfo.xy * maxWeight * parallax + totalBulge;
  vec2 sampleUv = clamp(v_uv + disp, vec2(0.001), vec2(0.999));

  // Guard against bleeding far background into foreground edges during strong displacement
  float sampleD = texture(u_depthTex, sampleUv).r;
  if (d > bestHoleDepth - depthBand * 0.5 && sampleD < d - 0.22) {
    sampleUv = mix(v_uv, sampleUv, 0.25);
  }

  // Use unwarped screen-space derivatives so hardware mipmaps stay sharp and free of edge shimmer
  vec4 col = textureGrad(u_tex, sampleUv, dFdx(v_uv), dFdy(v_uv)) * v_color;

  if (u_heatmapAlpha > 0.001) {
    vec3 heat = turboColormap(d);
    // Draw subtle white contour line at each emitter hole's depth plane
    float contour = 0.0;
    for (int i = 0; i < 10; i++) {
      if (i >= hCount) break;
      contour = max(contour, 1.0 - smoothstep(0.006, 0.016, abs(d - u_holes[i].z)));
    }
    heat = mix(heat, vec3(1.0, 1.0, 1.0), contour * 0.85);
    col.rgb = mix(col.rgb, heat, u_heatmapAlpha);
  }

  // Real-time 3D virtual depth-slice plane preview while adjusting depthOffset:
  // - Scene behind planeZ (d < planeZ, where gas will appear) shows a translucent cyan 3D grid plane.
  // - Foreground in front of planeZ (d > planeZ, which occludes gas) pokes cleanly through untouched.
  // - Intersection contour (d ≈ planeZ) glows with a crisp golden-white laser slice line.
  if (u_planePreview.x > 0.001) {
    float pAlpha = u_planePreview.x;
    float planeZ = u_planePreview.y;
    float diff = planeZ - d;
    float behindMask = smoothstep(-0.012, 0.012, diff);

    // Resolution-independent anti-aliased 3D virtual grid via fwidth()
    vec2 gMajor = v_uv * vec2(u_holeInfo.w, 1.0) * 18.0;
    vec2 cellMajor = abs(fract(gMajor - 0.5) - 0.5) / max(fwidth(gMajor), vec2(0.0001));
    float majorLine = 1.0 - min(min(cellMajor.x, cellMajor.y), 1.0);

    vec2 gMinor = gMajor * 2.0;
    vec2 cellMinor = abs(fract(gMinor - 0.5) - 0.5) / max(fwidth(gMinor), vec2(0.0001));
    float minorLine = (1.0 - min(min(cellMinor.x, cellMinor.y), 1.0)) * 0.4;

    float grid = max(majorLine, minorLine);
    float sliceContour = 1.0 - smoothstep(0.004, 0.018, abs(diff));
    float depthFade = 0.72 + 0.28 * smoothstep(0.0, 0.35, max(0.0, diff));

    vec3 planeCol = mix(vec3(0.14, 0.68, 0.96), vec3(0.78, 0.96, 1.0), grid * 0.75);
    float planeFill = behindMask * (0.28 + grid * 0.26) * depthFade;
    col.rgb = mix(col.rgb, planeCol, planeFill * pAlpha);

    // Soft cast shadow just behind foreground cutouts to heighten 3D plane separation
    float rimShadow = (1.0 - smoothstep(0.0, 0.045, max(0.0, diff))) * behindMask;
    col.rgb *= 1.0 - rimShadow * 0.16 * pAlpha;

    // Bright laser intersection contour where the virtual plane slices scene objects
    col.rgb = mix(col.rgb, vec3(1.0, 0.95, 0.68), sliceContour * 0.92 * pAlpha);
  }

  outColor = col;
}
`;

// Volumetric 3D + depth-occluded particle batch shader
const VS_DEPTH_PART_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec3 a_extra; // localU, localV, partZ
uniform vec4 u_view;
out vec2 v_uv;
out vec4 v_color;
out vec3 v_extra;
out vec2 v_worldPos;
void main() {
  float nx = ((a_pos.x - u_view.x) / u_view.z) * 2.0 - 1.0;
  float ny = 1.0 - ((a_pos.y - u_view.y) / u_view.w) * 2.0;
  gl_Position = vec4(nx, ny, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
  v_extra = a_extra;
  v_worldPos = a_pos;
}
`;

const FS_DEPTH_PART_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec4 v_color;
in vec3 v_extra;
in vec2 v_worldPos;
uniform sampler2D u_tex;
uniform sampler2D u_depthTex;
uniform vec4 u_imgRect;     // imgX, imgY, imgW, imgH
uniform vec4 u_depthParams; // occlusionOn, softness, volumetricStrength, hasDepthTex
out vec4 outColor;

void main() {
  vec4 t = texture(u_tex, v_uv);
  float alpha = t.a * v_color.a;
  if (alpha <= 0.002) discard;

  vec3 rgb = t.rgb * v_color.rgb;

  // 1. 3D spherical volumetric puff lighting (soft top-left studio light + translucent rim)
  float vol = u_depthParams.z;
  if (vol > 0.001) {
    vec2 p = v_extra.xy * 2.0 - 1.0;
    float r2 = dot(p, p);
    float nz = sqrt(max(0.0, 1.0 - min(1.0, r2)));
    vec3 N = normalize(vec3(p.x, -p.y, nz + 0.35));
    vec3 L = normalize(vec3(-0.45, 0.72, 0.68));
    float ndl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
    vec3 shade = mix(vec3(0.64, 0.61, 0.52), vec3(1.20, 1.17, 1.07), ndl);
    float rim = pow(1.0 - nz, 2.0) * 0.14;
    rgb = mix(rgb, rgb * shade + vec3(rim), vol);
  }

  // 2. Scene depth occlusion with 4x sub-pixel RGSS anti-aliasing + continuous RG8 Gaussian feather
  if (u_depthParams.x > 0.5 && u_depthParams.w > 0.5) {
    vec2 sceneUv = (v_worldPos - u_imgRect.xy) / max(u_imgRect.zw, vec2(1.0));
    if (sceneUv.x >= 0.0 && sceneUv.x <= 1.0 && sceneUv.y >= 0.0 && sceneUv.y <= 1.0) {
      float partZ = v_extra.z;
      float soft = max(0.008, u_depthParams.y);
      float softNorm = clamp((soft - 0.01) / 0.14, 0.0, 1.0);
      vec2 texel = 1.0 / max(u_imgRect.zw, vec2(1.0));

      // Tight 4x Rotated-Grid Supersampling within <= 0.65px (pure sub-pixel AA, zero ghost stripes)
      vec2 rg0 = texture(u_depthTex, clamp(sceneUv + vec2( 0.25,  0.60) * texel, vec2(0.0), vec2(1.0))).rg;
      vec2 rg1 = texture(u_depthTex, clamp(sceneUv + vec2(-0.25, -0.60) * texel, vec2(0.0), vec2(1.0))).rg;
      vec2 rg2 = texture(u_depthTex, clamp(sceneUv + vec2( 0.60, -0.25) * texel, vec2(0.0), vec2(1.0))).rg;
      vec2 rg3 = texture(u_depthTex, clamp(sceneUv + vec2(-0.60,  0.25) * texel, vec2(0.0), vec2(1.0))).rg;

      // R = crisp RGB-guided full-res depth; G = true continuous Gaussian-blurred depth
      float blurMix = softNorm * softNorm * 0.92 + softNorm * 0.08;
      float effSoft = soft * mix(1.0, 1.85, softNorm);

      float d0 = mix(rg0.r, rg0.g, blurMix);
      float d1 = mix(rg1.r, rg1.g, blurMix);
      float d2 = mix(rg2.r, rg2.g, blurMix);
      float d3 = mix(rg3.r, rg3.g, blurMix);

      float vis = 0.25 * (
        smoothstep(-effSoft, effSoft, partZ - d0) +
        smoothstep(-effSoft, effSoft, partZ - d1) +
        smoothstep(-effSoft, effSoft, partZ - d2) +
        smoothstep(-effSoft, effSoft, partZ - d3)
      );

      // Gentle perceptual falloff keeps feather smooth even under dense multi-particle stacks
      vis = pow(clamp(vis, 0.0, 1.0), mix(1.0, 2.0, softNorm));
      alpha *= vis;
      if (alpha <= 0.002) discard;

      // Soft ambient contact shading driven by continuous Gaussian depth
      float smoothD = 0.25 * (rg0.g + rg1.g + rg2.g + rg3.g);
      float contact = (1.0 - smoothstep(0.0, max(effSoft, 0.035) * 2.5, abs(partZ - smoothD))) * vis;
      rgb *= 1.0 - contact * 0.14 * max(0.35, vol);
    }
  }

  outColor = vec4(rgb, alpha);
}
`;

const SAFE_CANVAS_MAX_EDGE = 4096;
const SAFE_CANVAS_MAX_PIXELS = 16_777_216; // iOS Safari 2D canvas area limit (~4096x4096)

/** Smoothly downscales an image/canvas using iterative halving so high-res downscaling stays crisp. */
function downscaleToCanvas(
  source: HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): HTMLCanvasElement {
  let cur: HTMLImageElement | HTMLCanvasElement | ImageBitmap = source;
  let curW = srcW;
  let curH = srcH;

  // Iterative 2x halving avoids 1-step box-filter aliasing when shrinking very large photos
  while (curW * 0.5 > dstW * 1.25 && curH * 0.5 > dstH * 1.25) {
    const nextW = Math.max(dstW, Math.round(curW * 0.5));
    const nextH = Math.max(dstH, Math.round(curH * 0.5));
    const step = document.createElement('canvas');
    step.width = nextW;
    step.height = nextH;
    const sctx = step.getContext('2d');
    if (!sctx) break;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(cur, 0, 0, nextW, nextH);
    cur = step;
    curW = nextW;
    curH = nextH;
  }

  const out = document.createElement('canvas');
  out.width = dstW;
  out.height = dstH;
  const octx = out.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(cur, 0, 0, dstW, dstH);
  return out;
}

/**
 * Chroma-key background removal:
 * Samples the bottom-left pixel (0, height - 1) and sets alpha = 0 for exact RGB matches
 * while preserving any existing alpha channel.
 */
export function applyGmRemoveBack(source: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const natW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const natH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const scale = Math.min(
    1,
    SAFE_CANVAS_MAX_EDGE / Math.max(1, natW, natH),
    Math.sqrt(SAFE_CANVAS_MAX_PIXELS / Math.max(1, natW * natH)),
  );
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const blIdx = (h - 1) * w * 4;
  const keyR = data[blIdx];
  const keyG = data[blIdx + 1];
  const keyB = data[blIdx + 2];
  const keyA = data[blIdx + 3];
  if (keyA > 0) {
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === keyR && data[i + 1] === keyG && data[i + 2] === keyB) {
        data[i + 3] = 0;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }
  return c;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Only set crossOrigin for http(s) URLs; blob:/data: URLs don't need CORS and can fail on strict WebViews
    if (/^https?:\/\//i.test(url)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error(`Decoded image has zero dimensions: ${url}`));
      }
    };
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function inferImageMimeType(file: File): string {
  if (file.type && file.type.startsWith('image/')) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.jfif') || lower.endsWith('.pjpeg')) {
    return 'image/jpeg';
  }
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  return file.type || 'application/octet-stream';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('FileReader produced non-string result'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

export interface LoadedFileImage {
  img: HTMLImageElement;
  blob: Blob;
  objectUrl?: string;
}

/**
 * Resiliently decodes a user-selected File into an HTMLImageElement + standalone in-memory Blob:
 * 1. Copies bytes out of transient mobile content:// picker handles so IndexedDB & reloads never break.
 * 2. Infers missing MIME types common on Android/Windows downloads (.jfif, .webp, .avif, etc.).
 * 3. Falls back from blob: URL -> Data URL -> createImageBitmap() for restrictive mobile WebViews.
 */
export async function loadImageFromFile(file: File): Promise<LoadedFileImage> {
  const mime = inferImageMimeType(file);
  let safeBlob: Blob = file;
  try {
    const buf = await file.arrayBuffer();
    if (buf.byteLength === 0) {
      throw new Error('Image file is empty (0 bytes)');
    }
    safeBlob = new Blob([buf], { type: mime });
  } catch (err) {
    if (file.size === 0) throw err;
    safeBlob = file;
  }

  // Primary path: blob: URL (fast, low memory)
  let objectUrl: string | undefined;
  try {
    objectUrl = URL.createObjectURL(safeBlob);
    const img = await loadImage(objectUrl);
    return { img, blob: safeBlob, objectUrl };
  } catch {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
    }
  }

  // Fallback 1: FileReader Data URL (bypasses WebViews that restrict blob: URLs in <img>)
  try {
    const dataUrl = await blobToDataUrl(safeBlob);
    const img = await loadImage(dataUrl);
    return { img, blob: safeBlob };
  } catch {
    // try bitmap fallback
  }

  // Fallback 2: createImageBitmap -> normalized PNG canvas
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(safeBlob);
    try {
      const scale = Math.min(
        1,
        SAFE_CANVAS_MAX_EDGE / Math.max(1, bmp.width, bmp.height),
        Math.sqrt(SAFE_CANVAS_MAX_PIXELS / Math.max(1, bmp.width * bmp.height)),
      );
      const dw = Math.max(1, Math.round(bmp.width * scale));
      const dh = Math.max(1, Math.round(bmp.height * scale));
      const canvas = downscaleToCanvas(bmp, bmp.width, bmp.height, dw, dh);
      const img = await loadImage(canvas.toDataURL('image/png'));
      return { img, blob: safeBlob };
    } finally {
      bmp.close();
    }
  }

  throw new Error(`Unsupported or unreadable image file: ${file.name}`);
}

function sliceStrip(img: HTMLImageElement | HTMLCanvasElement, frames: number): HTMLCanvasElement[] {
  const totalW = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const fh = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
  const fw = Math.floor(totalW / frames);
  const result: HTMLCanvasElement[] = [];
  for (let i = 0; i < frames; i++) {
    const c = document.createElement('canvas');
    c.width = fw;
    c.height = fh;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, i * fw, 0, fw, fh, 0, 0, fw, fh);
    result.push(c);
  }
  return result;
}

export class StageRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext | null;
  readonly ctx2d: CanvasRenderingContext2D | null = null;
  readonly isWebGL: boolean;
  readonly requestedPowerPreference: GpuPowerPreference;
  readonly gpuRendererInfo: string;

  // Standard sprite batch pipeline
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private uViewLoc: WebGLUniformLocation | null = null;

  // Depth-aware localized shake image pipeline
  private depthImgProgram: WebGLProgram | null = null;
  private uDepthImgViewLoc: WebGLUniformLocation | null = null;
  private uDepthImgTexLoc: WebGLUniformLocation | null = null;
  private uDepthImgDepthLoc: WebGLUniformLocation | null = null;
  private uHoleInfoLoc: WebGLUniformLocation | null = null;
  private uHoleCountLoc: WebGLUniformLocation | null = null;
  private uHolesLoc: WebGLUniformLocation | null = null;
  private uShakeInfoLoc: WebGLUniformLocation | null = null;
  private uHeatmapAlphaLoc: WebGLUniformLocation | null = null;
  private uPlanePreviewLoc: WebGLUniformLocation | null = null;
  private holesUniformData = new Float32Array(40);

  // Depth-occluded 3D volumetric particle batch pipeline
  private depthPartProgram: WebGLProgram | null = null;
  private depthPartVao: WebGLVertexArrayObject | null = null;
  private depthPartVbo: WebGLBuffer | null = null;
  private uDpViewLoc: WebGLUniformLocation | null = null;
  private uDpTexLoc: WebGLUniformLocation | null = null;
  private uDpDepthLoc: WebGLUniformLocation | null = null;
  private uDpImgRectLoc: WebGLUniformLocation | null = null;
  private uDpParamsLoc: WebGLUniformLocation | null = null;
  private dummyDepthTex: WebGLTexture | null = null;

  private batchData = new Float32Array(MAX_QUADS * VERTS_PER_QUAD * FLOATS_PER_VERTEX);
  private depthBatchData = new Float32Array(MAX_QUADS * VERTS_PER_QUAD * DEPTH_FLOATS_PER_VERTEX);
  private quadCount = 0;
  private depthQuadCount = 0;
  private currentTex: WebGLTexture | null = null;
  private currentAdditive = false;
  private clipActive2d = false;
  private view: ViewRect = { x: 0, y: 0, w: 1024, h: 768 };

  private textures = new Map<string, TextureAsset>();
  private shapeTextures: (TextureAsset | null)[] = new Array(14).fill(null);
  private maxTextureSize = 4096;
  private anisoExt: EXT_texture_filter_anisotropic | null = null;
  private maxAnisotropy = 1;

  constructor(canvas: HTMLCanvasElement, powerPreference: GpuPowerPreference = 'default') {
    this.canvas = canvas;
    this.requestedPowerPreference = powerPreference;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference,
    });
    if (gl) {
      this.gl = gl;
      this.isWebGL = true;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
      const fallback = gl.getParameter(gl.RENDERER);
      this.gpuRendererInfo = String(unmasked || fallback || 'WebGL2 GPU');
      this.initGL(gl);
    } else {
      this.gl = null;
      this.isWebGL = false;
      this.gpuRendererInfo = t('gpu.noWebGl2');
      this.ctx2d = canvas.getContext('2d');
    }
  }

  private compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) || 'Shader compile failed');
      }
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
    }
    return prog;
  }

  private initGL(gl: WebGL2RenderingContext): void {
    this.maxTextureSize = Math.max(2048, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096);
    this.anisoExt =
      gl.getExtension('EXT_texture_filter_anisotropic') ||
      gl.getExtension('MOZ_EXT_texture_filter_anisotropic') ||
      gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    if (this.anisoExt) {
      const maxA = Number(gl.getParameter(this.anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1;
      this.maxAnisotropy = Math.max(1, Math.min(8, maxA));
    }

    // 1. Standard sprite batch program
    this.program = this.compileProgram(gl, VS_SRC, FS_SRC);
    this.uViewLoc = gl.getUniformLocation(this.program, 'u_view');
    gl.useProgram(this.program);
    gl.uniform1i(gl.getUniformLocation(this.program, 'u_tex'), 0);

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.batchData.byteLength, gl.DYNAMIC_DRAW);

    const stride = FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
    gl.bindVertexArray(null);
    this.vao = vao;
    this.vbo = vbo;

    // 2. Depth-aware localized shake image program (reuses standard VAO/VBO)
    this.depthImgProgram = this.compileProgram(gl, VS_SRC, FS_DEPTH_IMG_SRC);
    this.uDepthImgViewLoc = gl.getUniformLocation(this.depthImgProgram, 'u_view');
    this.uDepthImgTexLoc = gl.getUniformLocation(this.depthImgProgram, 'u_tex');
    this.uDepthImgDepthLoc = gl.getUniformLocation(this.depthImgProgram, 'u_depthTex');
    this.uHoleInfoLoc = gl.getUniformLocation(this.depthImgProgram, 'u_holeInfo');
    this.uHoleCountLoc = gl.getUniformLocation(this.depthImgProgram, 'u_holeCount');
    this.uHolesLoc = gl.getUniformLocation(this.depthImgProgram, 'u_holes[0]');
    this.uShakeInfoLoc = gl.getUniformLocation(this.depthImgProgram, 'u_shakeInfo');
    this.uHeatmapAlphaLoc = gl.getUniformLocation(this.depthImgProgram, 'u_heatmapAlpha');
    this.uPlanePreviewLoc = gl.getUniformLocation(this.depthImgProgram, 'u_planePreview');

    // 3. Depth-occluded 3D volumetric particle program
    this.depthPartProgram = this.compileProgram(gl, VS_DEPTH_PART_SRC, FS_DEPTH_PART_SRC);
    this.uDpViewLoc = gl.getUniformLocation(this.depthPartProgram, 'u_view');
    this.uDpTexLoc = gl.getUniformLocation(this.depthPartProgram, 'u_tex');
    this.uDpDepthLoc = gl.getUniformLocation(this.depthPartProgram, 'u_depthTex');
    this.uDpImgRectLoc = gl.getUniformLocation(this.depthPartProgram, 'u_imgRect');
    this.uDpParamsLoc = gl.getUniformLocation(this.depthPartProgram, 'u_depthParams');

    const dpVao = gl.createVertexArray()!;
    gl.bindVertexArray(dpVao);
    const dpVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, dpVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.depthBatchData.byteLength, gl.DYNAMIC_DRAW);

    const dpStride = DEPTH_FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, dpStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, dpStride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, dpStride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, dpStride, 32);
    gl.bindVertexArray(null);
    this.depthPartVao = dpVao;
    this.depthPartVbo = dpVbo;

    // 1x1 dummy depth texture (0.0) so sampler unit 1 is always valid
    this.dummyDepthTex = this.createDepthTexture({
      data: new Uint8Array([0]),
      width: 1,
      height: 1,
      backend: 'cache',
      elapsedMs: 0,
    });

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  /**
   * Builds a 2-channel RG8 depth texture:
   * - R = crisp full-resolution RGB-guided depth (exact silhouette)
   * - G = continuous multi-pass Gaussian-blurred depth (zero-banding spatial feather)
   */
  createDepthTexture(map: DepthMapData): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;

    const w = map.width;
    const h = map.height;
    const src = map.data;
    const rg = new Uint8Array(w * h * 2);

    if (w >= 8 && h >= 8) {
      // Fast half-res 3-pass separable box blur (~true Gaussian sigma ~5px, runs in <5ms)
      const bw = Math.max(4, Math.round(w * 0.5));
      const bh = Math.max(4, Math.round(h * 0.5));
      let cur = new Float32Array(bw * bh);
      let tmp = new Float32Array(bw * bh);
      const sx = (w - 1) / Math.max(1, bw - 1);
      const sy = (h - 1) / Math.max(1, bh - 1);
      for (let y = 0; y < bh; y++) {
        const py = Math.min(h - 1, Math.round(y * sy)) * w;
        const row = y * bw;
        for (let x = 0; x < bw; x++) {
          cur[row + x] = src[py + Math.min(w - 1, Math.round(x * sx))];
        }
      }

      const r = Math.max(2, Math.round(Math.max(bw, bh) * 0.0065));
      for (let pass = 0; pass < 3; pass++) {
        // Horizontal
        for (let y = 0; y < bh; y++) {
          const row = y * bw;
          let sum = 0;
          let cnt = 0;
          const endInit = Math.min(r, bw - 1);
          for (let x = 0; x <= endInit; x++) { sum += cur[row + x]; cnt++; }
          for (let x = 0; x < bw; x++) {
            tmp[row + x] = sum / cnt;
            if (x + r + 1 < bw) { sum += cur[row + x + r + 1]; cnt++; }
            if (x - r >= 0) { sum -= cur[row + x - r]; cnt--; }
          }
        }
        // Vertical
        for (let x = 0; x < bw; x++) {
          let sum = 0;
          let cnt = 0;
          const endInit = Math.min(r, bh - 1);
          for (let y = 0; y <= endInit; y++) { sum += tmp[y * bw + x]; cnt++; }
          for (let y = 0; y < bh; y++) {
            cur[y * bw + x] = sum / cnt;
            if (y + r + 1 < bh) { sum += tmp[(y + r + 1) * bw + x]; cnt++; }
            if (y - r >= 0) { sum -= tmp[(y - r) * bw + x]; cnt--; }
          }
        }
      }

      // Bilinearly upsample smooth channel into G alongside crisp R
      const ux = (bw - 1) / Math.max(1, w - 1);
      const uy = (bh - 1) / Math.max(1, h - 1);
      for (let y = 0; y < h; y++) {
        const fy = y * uy;
        const y0 = fy | 0;
        const y1 = Math.min(bh - 1, y0 + 1);
        const ty = fy - y0;
        const r0 = y0 * bw;
        const r1 = y1 * bw;
        const dstRow = y * w;
        for (let x = 0; x < w; x++) {
          const fx = x * ux;
          const x0 = fx | 0;
          const x1 = Math.min(bw - 1, x0 + 1);
          const tx = fx - x0;
          const top = cur[r0 + x0] + (cur[r0 + x1] - cur[r0 + x0]) * tx;
          const bot = cur[r1 + x0] + (cur[r1 + x1] - cur[r1 + x0]) * tx;
          const smoothV = Math.round(top + (bot - top) * ty);
          const idx = dstRow + x;
          rg[idx * 2] = src[idx];
          rg[idx * 2 + 1] = smoothV < 0 ? 0 : smoothV > 255 ? 255 : smoothV;
        }
      }
    } else {
      for (let i = 0; i < w * h; i++) {
        rg[i * 2] = src[i];
        rg[i * 2 + 1] = src[i];
      }
    }

    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, w, h, 0, gl.RG, gl.UNSIGNED_BYTE, rg);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.currentTex = null;
    return tex;
  }

  deleteDepthTexture(tex: WebGLTexture | null): void {
    if (this.gl && tex) this.gl.deleteTexture(tex);
  }

  private prepareUploadSource(src: HTMLImageElement | HTMLCanvasElement): HTMLImageElement | HTMLCanvasElement {
    const srcW = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
    const srcH = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
    if (srcW <= 0 || srcH <= 0) return src;

    // Respect GPU MAX_TEXTURE_SIZE (often 4096 on mobile) and keep VRAM/canvas area within 16 MP
    const maxEdge = Math.min(this.maxTextureSize, 8192);
    const scale = Math.min(
      1,
      maxEdge / Math.max(srcW, srcH),
      Math.sqrt(SAFE_CANVAS_MAX_PIXELS / (srcW * srcH)),
    );
    if (scale >= 0.999) return src;

    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    return downscaleToCanvas(src, srcW, srcH, dstW, dstH);
  }

  private uploadTexture(
    src: HTMLImageElement | HTMLCanvasElement,
    useMipmaps = true,
  ): WebGLTexture | null {
    const gl = this.gl;
    if (!gl || gl.isContextLost()) return null;
    const uploadSrc = this.prepareUploadSource(src);
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSrc);
    if (useMipmaps) {
      // WebGL2 supports full NPOT mipmaps -> eliminates aliasing/shimmer on high-res downscaled images
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (this.anisoExt && this.maxAnisotropy > 1) {
        gl.texParameterf(gl.TEXTURE_2D, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, this.maxAnisotropy);
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.currentTex = null;
    return tex;
  }

  registerImage(
    key: string,
    source: HTMLImageElement | HTMLCanvasElement,
    originX = 0,
    originY = 0,
    displayWidth?: number,
    displayHeight?: number,
  ): TextureAsset {
    const prev = this.textures.get(key);
    if (prev) this.disposeAsset(prev);
    const natW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const natH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    const asset: TextureAsset = {
      key,
      glTex: this.uploadTexture(source, true),
      source,
      width: displayWidth ?? natW,
      height: displayHeight ?? natH,
      originX,
      originY,
    };
    this.textures.set(key, asset);
    return asset;
  }

  registerStrip(
    key: string,
    img: HTMLImageElement | HTMLCanvasElement,
    frames: number,
    originX: number,
    originY: number,
  ): TextureAsset {
    const prev = this.textures.get(key);
    if (prev) this.disposeAsset(prev);
    const canvases = sliceStrip(img, frames);
    const subFrames: TextureAsset[] = canvases.map((c, idx) => ({
      key: `${key}#${idx}`,
      glTex: this.uploadTexture(c),
      source: c,
      width: c.width,
      height: c.height,
      originX,
      originY,
    }));
    const root: TextureAsset = {
      key,
      glTex: subFrames[0]?.glTex ?? null,
      source: canvases[0],
      width: canvases[0].width,
      height: canvases[0].height,
      originX,
      originY,
      subFrames,
    };
    this.textures.set(key, root);
    return root;
  }

  private disposeAsset(asset: TextureAsset): void {
    const gl = this.gl;
    if (!gl) return;
    if (asset.subFrames) {
      for (const sf of asset.subFrames) {
        if (sf.glTex) gl.deleteTexture(sf.glTex);
      }
    } else if (asset.glTex) {
      gl.deleteTexture(asset.glTex);
    }
  }

  getTexture(key: string): TextureAsset | undefined {
    return this.textures.get(key);
  }

  deleteTexture(key: string): void {
    const prev = this.textures.get(key);
    if (!prev) return;
    this.disposeAsset(prev);
    this.textures.delete(key);
  }

  async loadEngineAssets(): Promise<void> {
    // 1. Pack all 14 built-in 64x64 particle shapes into ONE 512x512 WebGL2 atlas
    const shapeImgs = await Promise.all(PT_SHAPE_FILES.map((url) => loadImage(url)));
    const ATLAS_SIZE = 512;
    const CELL = 68;
    const PAD = 2;
    const atlasCanvas = document.createElement('canvas');
    atlasCanvas.width = ATLAS_SIZE;
    atlasCanvas.height = ATLAS_SIZE;
    const actx = atlasCanvas.getContext('2d')!;
    actx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

    for (let idx = 0; idx < shapeImgs.length; idx++) {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      actx.drawImage(shapeImgs[idx], col * CELL + PAD, row * CELL + PAD);
    }
    // Keep mipmaps disabled on the tightly-packed particle atlas to avoid cell bleeding
    const atlasGlTex = this.uploadTexture(atlasCanvas, false);

    for (let idx = 0; idx < shapeImgs.length; idx++) {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const img = shapeImgs[idx];
      const asset: TextureAsset = {
        key: `pt_shape_${idx}`,
        glTex: atlasGlTex,
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        originX: 32,
        originY: 32,
        u0: (col * CELL + PAD) / ATLAS_SIZE,
        v0: (row * CELL + PAD) / ATLAS_SIZE,
        u1: (col * CELL + PAD + 64) / ATLAS_SIZE,
        v1: (row * CELL + PAD + 64) / ATLAS_SIZE,
      };
      this.textures.set(asset.key, asset);
      this.shapeTextures[idx] = asset;
    }

    // 2. Generate clean minimalist emitter crosshair rings
    const makeRingCanvas = (strokeColor: string, accentColor: string): HTMLCanvasElement => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.translate(32, 32);
      // Dark outer halo for contrast on bright images
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      // Crisp colored ring
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      // 4 short crosshair ticks
      ctx.beginPath();
      ctx.moveTo(0, -24); ctx.lineTo(0, -12);
      ctx.moveTo(0, 12); ctx.lineTo(0, 24);
      ctx.moveTo(-24, 0); ctx.lineTo(-12, 0);
      ctx.moveTo(12, 0); ctx.lineTo(24, 0);
      ctx.stroke();
      // Center dot
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      return c;
    };
    this.registerImage('marker_primary', makeRingCanvas('#38bdf8', '#ffffff'), 32, 32);
    this.registerImage('marker_extra', makeRingCanvas('#f59e0b', '#fef3c7'), 32, 32);

    // 3. Procedural 10-frame heart particle strips (replacing legacy game_sprites)
    const makeHeartStrip = (multi: boolean): HTMLCanvasElement => {
      const frames = 10;
      const cell = 64;
      const strip = document.createElement('canvas');
      strip.width = cell * frames;
      strip.height = cell;
      const ctx = strip.getContext('2d')!;

      const drawHeart = (cx: number, cy: number, size: number, fill: string, alpha: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(size, size);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(0, 0.35);
        ctx.bezierCurveTo(-0.55, -0.1, -1.0, -0.55, -0.5, -0.95);
        ctx.bezierCurveTo(-0.15, -1.2, 0, -0.82, 0, -0.62);
        ctx.bezierCurveTo(0, -0.82, 0.15, -1.2, 0.5, -0.95);
        ctx.bezierCurveTo(1.0, -0.55, 0.55, -0.1, 0, 0.35);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      for (let f = 0; f < frames; f++) {
        const phase = (f / frames) * Math.PI * 2;
        const ox = f * cell + cell / 2;
        const oy = cell / 2 + 4;
        const pulse = 1 + 0.12 * Math.sin(phase);
        if (!multi) {
          drawHeart(ox, oy, 20 * pulse, '#ff7aa2', 0.95);
          drawHeart(ox - 4, oy - 6, 6 * pulse, '#ffd6e5', 0.55);
        } else {
          drawHeart(ox - 10, oy + 4, 12 * pulse, '#ff7aa2', 0.92);
          drawHeart(ox + 10, oy - 4, 10 * (2 - pulse), '#ffa6c1', 0.88);
          drawHeart(ox, oy - 12, 8 * pulse, '#ffd1e0', 0.85);
        }
      }
      return strip;
    };
    this.registerStrip('spr_part_heart', makeHeartStrip(false), 10, 32, 32);
    this.registerStrip('spr_part_hearts', makeHeartStrip(true), 10, 32, 32);
    // Note: mouse_image is intentionally NOT bundled; users must upload their own image to use it.
  }

  resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.floor(width * dpr));
    const ph = Math.max(1, Math.floor(height * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
  }

  setView(view: ViewRect): void {
    this.view = view;
  }

  /** Clips subsequent draws to a world-space rectangle (e.g. image bounds); pass null to clear. */
  setWorldClipRect(rect: ViewRect | null): void {
    this.flush();
    if (this.gl) {
      const gl = this.gl;
      if (!rect) {
        gl.disable(gl.SCISSOR_TEST);
        return;
      }
      const vw = Math.max(1e-4, this.view.w);
      const vh = Math.max(1e-4, this.view.h);
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
      const px0 = Math.round(clamp01((rect.x - this.view.x) / vw) * cw);
      const px1 = Math.round(clamp01((rect.x + rect.w - this.view.x) / vw) * cw);
      const pyTop = Math.round(clamp01((rect.y - this.view.y) / vh) * ch);
      const pyBot = Math.round(clamp01((rect.y + rect.h - this.view.y) / vh) * ch);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(px0, ch - pyBot, Math.max(0, px1 - px0), Math.max(0, pyBot - pyTop));
    } else if (this.ctx2d) {
      const ctx = this.ctx2d;
      if (this.clipActive2d) {
        ctx.restore();
        this.clipActive2d = false;
      }
      if (rect) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(rect.x, rect.y, rect.w, rect.h);
        ctx.clip();
        this.clipActive2d = true;
      }
    }
  }

  beginFrame(view: ViewRect): void {
    this.view = view;
    this.quadCount = 0;
    this.depthQuadCount = 0;
    this.currentTex = null;
    this.currentAdditive = false;

    if (this.gl) {
      const gl = this.gl;
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(GM.DEFAULT_BG_COLOR[0], GM.DEFAULT_BG_COLOR[1], GM.DEFAULT_BG_COLOR[2], 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.uniform4f(this.uViewLoc, view.x, view.y, view.w, view.h);
      gl.bindVertexArray(this.vao);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else if (this.ctx2d) {
      const ctx = this.ctx2d;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#12151e';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      const sx = this.canvas.width / view.w;
      const sy = this.canvas.height / view.h;
      ctx.setTransform(sx, 0, 0, sy, -view.x * sx, -view.y * sy);
    }
  }

  flush(): void {
    if (!this.gl || this.quadCount === 0 || !this.currentTex) return;
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform4f(this.uViewLoc, this.view.x, this.view.y, this.view.w, this.view.h);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currentTex);
    gl.blendFunc(gl.SRC_ALPHA, this.currentAdditive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const floatCount = this.quadCount * VERTS_PER_QUAD * FLOATS_PER_VERTEX;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.batchData.subarray(0, floatCount));
    gl.drawArrays(gl.TRIANGLES, 0, this.quadCount * VERTS_PER_QUAD);
    this.quadCount = 0;
  }

  /** Draws the main image using the depth-aware localized elastic shake & optional heatmap shader. */
  drawDepthImage(asset: TextureAsset, x: number, y: number, params: DepthImageShakeParams): void {
    if (!this.gl || !asset.glTex || !this.depthImgProgram) {
      this.drawSprite(asset, x, y, 1, 1, 0, 1, 1, 1, 1, false);
      return;
    }
    this.flush();
    const gl = this.gl;

    const x0 = x - asset.originX;
    const y0 = y - asset.originY;
    const x1 = x0 + asset.width;
    const y1 = y0 + asset.height;

    const d = this.batchData;
    let o = 0;
    d[o++] = x0; d[o++] = y0; d[o++] = 0; d[o++] = 0; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;
    d[o++] = x1; d[o++] = y0; d[o++] = 1; d[o++] = 0; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;
    d[o++] = x1; d[o++] = y1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;
    d[o++] = x0; d[o++] = y0; d[o++] = 0; d[o++] = 0; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;
    d[o++] = x1; d[o++] = y1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;
    d[o++] = x0; d[o++] = y1; d[o++] = 0; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1; d[o++] = 1;

    gl.useProgram(this.depthImgProgram);
    gl.uniform4f(this.uDepthImgViewLoc, this.view.x, this.view.y, this.view.w, this.view.h);
    gl.uniform1i(this.uDepthImgTexLoc, 0);
    gl.uniform1i(this.uDepthImgDepthLoc, 1);
    gl.uniform4f(
      this.uHoleInfoLoc,
      params.holeUvX,
      params.holeUvY,
      params.holeDepth,
      asset.width / Math.max(1, asset.height),
    );
    const holeList = params.holes && params.holes.length > 0
      ? params.holes
      : [{ uvX: params.holeUvX, uvY: params.holeUvY, depth: params.holeDepth }];
    const hCount = Math.min(10, holeList.length);
    for (let i = 0; i < hCount; i++) {
      const h = holeList[i];
      const base = i * 4;
      this.holesUniformData[base] = h.uvX;
      this.holesUniformData[base + 1] = h.uvY;
      this.holesUniformData[base + 2] = h.depth;
      this.holesUniformData[base + 3] = 0;
    }
    gl.uniform1i(this.uHoleCountLoc, hCount);
    gl.uniform4fv(this.uHolesLoc, this.holesUniformData);
    gl.uniform4f(
      this.uShakeInfoLoc,
      params.shakeUvX,
      params.shakeUvY,
      params.pulse,
      params.focus,
    );
    gl.uniform1f(this.uHeatmapAlphaLoc, params.heatmapAlpha);
    gl.uniform2f(this.uPlanePreviewLoc, params.planePreviewAlpha, params.planeDepth);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, asset.glTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, params.depthTex);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.batchData.subarray(0, VERTS_PER_QUAD * FLOATS_PER_VERTEX));
    gl.drawArrays(gl.TRIANGLES, 0, VERTS_PER_QUAD);

    // Restore standard pipeline state
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(this.program);
    this.currentTex = null;
  }

  drawSprite(
    asset: TextureAsset,
    x: number,
    y: number,
    xscale = 1,
    yscale = 1,
    angleDeg = 0,
    r = 1,
    g = 1,
    b = 1,
    a = 1,
    additive = false,
  ): void {
    if (a <= 0.0005 || xscale === 0 || yscale === 0) return;

    if (this.gl) {
      const tex = asset.glTex;
      if (!tex) return;
      if (this.currentTex !== tex || this.currentAdditive !== additive || this.quadCount >= MAX_QUADS) {
        this.flush();
        this.currentTex = tex;
        this.currentAdditive = additive;
      }

      const x0 = -asset.originX * xscale;
      const y0 = -asset.originY * yscale;
      const x1 = (asset.width - asset.originX) * xscale;
      const y1 = (asset.height - asset.originY) * yscale;

      let p0x: number, p0y: number, p1x: number, p1y: number;
      let p2x: number, p2y: number, p3x: number, p3y: number;

      if (angleDeg === 0) {
        p0x = x + x0; p0y = y + y0;
        p1x = x + x1; p1y = y + y0;
        p2x = x + x1; p2y = y + y1;
        p3x = x + x0; p3y = y + y1;
      } else {
        const rad = angleDeg * (Math.PI / 180);
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        p0x = x + x0 * c + y0 * s; p0y = y - x0 * s + y0 * c;
        p1x = x + x1 * c + y0 * s; p1y = y - x1 * s + y0 * c;
        p2x = x + x1 * c + y1 * s; p2y = y - x1 * s + y1 * c;
        p3x = x + x0 * c + y1 * s; p3y = y - x0 * s + y1 * c;
      }

      const d = this.batchData;
      const u0 = asset.u0 ?? 0;
      const v0 = asset.v0 ?? 0;
      const u1 = asset.u1 ?? 1;
      const v1 = asset.v1 ?? 1;
      let o = this.quadCount * VERTS_PER_QUAD * FLOATS_PER_VERTEX;
      d[o++] = p0x; d[o++] = p0y; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = p1x; d[o++] = p1y; d[o++] = u1; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = p2x; d[o++] = p2y; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = p0x; d[o++] = p0y; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = p2x; d[o++] = p2y; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;
      d[o++] = p3x; d[o++] = p3y; d[o++] = u0; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = a;

      this.quadCount++;
    } else if (this.ctx2d) {
      const ctx = this.ctx2d;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.globalCompositeOperation = additive ? 'lighter' : 'source-over';
      ctx.translate(x, y);
      if (angleDeg !== 0) ctx.rotate(-angleDeg * (Math.PI / 180));
      ctx.scale(xscale, yscale);
      ctx.drawImage(asset.source, -asset.originX, -asset.originY, asset.width, asset.height);
      ctx.restore();
    }
  }

  private flushDepthParticles(opts: DepthParticleRenderOptions): void {
    if (!this.gl || this.depthQuadCount === 0 || !this.currentTex || !this.depthPartProgram) return;
    const gl = this.gl;
    gl.useProgram(this.depthPartProgram);
    gl.uniform4f(this.uDpViewLoc, this.view.x, this.view.y, this.view.w, this.view.h);
    gl.uniform1i(this.uDpTexLoc, 0);
    gl.uniform1i(this.uDpDepthLoc, 1);
    gl.uniform4f(this.uDpImgRectLoc, opts.imgX, opts.imgY, opts.imgW, opts.imgH);
    gl.uniform4f(
      this.uDpParamsLoc,
      opts.occlusionEnabled ? 1.0 : 0.0,
      opts.occlusionSoftness,
      opts.volumetricStrength,
      opts.depthTex ? 1.0 : 0.0,
    );

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currentTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, opts.depthTex ?? this.dummyDepthTex);
    gl.blendFunc(gl.SRC_ALPHA, this.currentAdditive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);

    gl.bindVertexArray(this.depthPartVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.depthPartVbo);
    const floatCount = this.depthQuadCount * VERTS_PER_QUAD * DEPTH_FLOATS_PER_VERTEX;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.depthBatchData.subarray(0, floatCount));
    gl.drawArrays(gl.TRIANGLES, 0, this.depthQuadCount * VERTS_PER_QUAD);
    this.depthQuadCount = 0;
  }

  /** Renders an entire PartSystem with frustum culling, global scale, and optional 3D depth occlusion & shading. */
  drawPartSystem(
    ps: PartSystem,
    sizeScale = 1.0,
    alphaScale = 1.0,
    depthOpts?: DepthParticleRenderOptions,
  ): void {
    const list = ps.particles;
    const len = list.length;
    if (len === 0 || sizeScale <= 0.001 || alphaScale <= 0.001) return;

    const useDepthShader = Boolean(
      this.gl &&
        this.depthPartProgram &&
        depthOpts &&
        ((depthOpts.occlusionEnabled && depthOpts.depthTex) || depthOpts.volumetricStrength > 0.001),
    );
    if (useDepthShader) {
      this.flush();
      this.currentTex = null;
      this.depthQuadCount = 0;
    }

    const start = ps.drawOrder ? 0 : len - 1;
    const end = ps.drawOrder ? len : -1;
    const step = ps.drawOrder ? 1 : -1;

    const vx0 = this.view.x;
    const vy0 = this.view.y;
    const vx1 = vx0 + this.view.w;
    const vy1 = vy0 + this.view.h;

    const depthSizeStr = depthOpts?.depthTex ? (depthOpts.depthSizeStrength ?? 0) : 0;

    for (let i = start; i !== end; i += step) {
      const p = list[i];
      if (!p.alive || p.life <= 0) continue;
      const alpha = Math.max(0, Math.min(1, p.alpha * alphaScale));
      if (alpha <= 0.002) continue;

      const t = ps.registry.get(p.typeId);
      if (!t) continue;

      let effSize = p.size;
      if (t.sizeWiggle !== 0) {
        effSize += gmTriWave(p.age + p.seed, 16) * t.sizeWiggle;
      }
      if (effSize <= 0) continue;

      // True camera-distance 3D perspective size scaling: nearer (z -> 1) grows larger, farther (z -> 0) shrinks smaller
      const perspScale =
        depthSizeStr > 0.001
          ? Math.max(0.22, Math.min(3.2, Math.pow(2, (p.z - 0.5) * depthSizeStr * 2.2)))
          : 1.0;

      let asset: TextureAsset | null = null;
      if (t.spriteKey) {
        const spr = this.textures.get(t.spriteKey);
        if (spr) {
          if (spr.subFrames && spr.subFrames.length > 0) {
            const subCount = spr.subFrames.length;
            let subIdx: number;
            if (!t.spriteAnimate) {
              subIdx = p.startSub;
            } else if (!t.spriteStretch) {
              subIdx = p.startSub + p.age;
            } else {
              subIdx = p.startSub + Math.floor((subCount * p.age) / p.life);
            }
            asset = spr.subFrames[((subIdx % subCount) + subCount) % subCount];
          } else {
            asset = spr;
          }
        }
      } else {
        asset = this.shapeTextures[t.shape] ?? null;
      }
      if (!asset) continue;

      const sx = effSize * t.xscale * sizeScale * perspScale;
      const sy = effSize * t.yscale * sizeScale * perspScale;
      const px = p.x + ps.x;
      const py = p.y + ps.y;

      const boundR = Math.max(asset.width, asset.height) * Math.max(Math.abs(sx), Math.abs(sy)) * 0.72;
      if (px + boundR < vx0 || px - boundR > vx1 || py + boundR < vy0 || py - boundR > vy1) {
        continue;
      }

      let effAng = p.ang;
      if (t.angRelative) effAng += p.dir;
      if (t.angWiggle !== 0) {
        effAng += gmTriWave(p.age + p.seed * 2, 16) * t.angWiggle;
      }

      if (useDepthShader && depthOpts) {
        const tex = asset.glTex;
        if (!tex) continue;
        if (this.currentTex !== tex || this.currentAdditive !== t.additive || this.depthQuadCount >= MAX_QUADS) {
          this.flushDepthParticles(depthOpts);
          this.currentTex = tex;
          this.currentAdditive = t.additive;
        }

        const x0 = -asset.originX * sx;
        const y0 = -asset.originY * sy;
        const x1 = (asset.width - asset.originX) * sx;
        const y1 = (asset.height - asset.originY) * sy;

        let p0x: number, p0y: number, p1x: number, p1y: number;
        let p2x: number, p2y: number, p3x: number, p3y: number;
        if (effAng === 0) {
          p0x = px + x0; p0y = py + y0;
          p1x = px + x1; p1y = py + y0;
          p2x = px + x1; p2y = py + y1;
          p3x = px + x0; p3y = py + y1;
        } else {
          const rad = effAng * (Math.PI / 180);
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          p0x = px + x0 * c + y0 * s; p0y = py - x0 * s + y0 * c;
          p1x = px + x1 * c + y0 * s; p1y = py - x1 * s + y0 * c;
          p2x = px + x1 * c + y1 * s; p2y = py - x1 * s + y1 * c;
          p3x = px + x0 * c + y1 * s; p3y = py - x0 * s + y1 * c;
        }

        const d = this.depthBatchData;
        const u0 = asset.u0 ?? 0;
        const v0 = asset.v0 ?? 0;
        const u1 = asset.u1 ?? 1;
        const v1 = asset.v1 ?? 1;
        const r = p.r / 255;
        const g = p.g / 255;
        const b = p.b / 255;
        const pz = p.z;
        let o = this.depthQuadCount * VERTS_PER_QUAD * DEPTH_FLOATS_PER_VERTEX;
        // Tri 1: p0(0,0), p1(1,0), p2(1,1)
        d[o++] = p0x; d[o++] = p0y; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 0; d[o++] = 0; d[o++] = pz;
        d[o++] = p1x; d[o++] = p1y; d[o++] = u1; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 1; d[o++] = 0; d[o++] = pz;
        d[o++] = p2x; d[o++] = p2y; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 1; d[o++] = 1; d[o++] = pz;
        // Tri 2: p0(0,0), p2(1,1), p3(0,1)
        d[o++] = p0x; d[o++] = p0y; d[o++] = u0; d[o++] = v0; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 0; d[o++] = 0; d[o++] = pz;
        d[o++] = p2x; d[o++] = p2y; d[o++] = u1; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 1; d[o++] = 1; d[o++] = pz;
        d[o++] = p3x; d[o++] = p3y; d[o++] = u0; d[o++] = v1; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = alpha; d[o++] = 0; d[o++] = 1; d[o++] = pz;
        this.depthQuadCount++;
      } else {
        this.drawSprite(
          asset,
          px,
          py,
          sx,
          sy,
          effAng,
          p.r / 255,
          p.g / 255,
          p.b / 255,
          alpha,
          t.additive,
        );
      }
    }

    if (useDepthShader && depthOpts) {
      this.flushDepthParticles(depthOpts);
      if (this.gl) {
        this.gl.activeTexture(this.gl.TEXTURE0);
        this.gl.useProgram(this.program);
        this.gl.bindVertexArray(this.vao);
      }
      this.currentTex = null;
    }
  }

  endFrame(): void {
    this.flush();
    if (this.gl) {
      this.gl.disable(this.gl.SCISSOR_TEST);
      this.gl.bindVertexArray(null);
    } else if (this.ctx2d && this.clipActive2d) {
      this.ctx2d.restore();
      this.clipActive2d = false;
    }
  }

  /** Converts client (CSS pixel) coordinates on the canvas into stage world coordinates. */
  clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const nx = (clientX - rect.left) / Math.max(1, rect.width);
    const ny = (clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: this.view.x + nx * this.view.w,
      y: this.view.y + ny * this.view.h,
    };
  }
}
