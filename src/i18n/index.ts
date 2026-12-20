import type { SoundCategoryKey } from '../engine/constants';
import type { SynthNumericParamKey, SynthPresetKey } from '../engine/fartSynth';
import { en } from './locales/en';
import { ja } from './locales/ja';
import { ko } from './locales/ko';
import { zh } from './locales/zh';
import type { LocaleCode, LocaleMeta, TranslationDict, TranslationKey } from './types';

export type { LocaleCode, LocaleMeta, TranslationDict, TranslationKey };

export const LOCALES: readonly LocaleMeta[] = [
  { code: 'zh', nativeName: '简体中文', shortLabel: '中文', htmlLang: 'zh-CN' },
  { code: 'en', nativeName: 'English', shortLabel: 'EN', htmlLang: 'en' },
  { code: 'ja', nativeName: '日本語', shortLabel: 'JP', htmlLang: 'ja' },
  { code: 'ko', nativeName: '한국어', shortLabel: 'KR', htmlLang: 'ko' },
];

const DICTIONARIES: Record<LocaleCode, TranslationDict> = {
  zh,
  en,
  ja,
  ko,
};

const LS_LOCALE_KEY = 'fgen_web_locale_v1';

function loadSavedLocale(): LocaleCode {
  try {
    const raw = localStorage.getItem(LS_LOCALE_KEY);
    if (raw === 'zh' || raw === 'en' || raw === 'ja' || raw === 'ko') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'zh';
}

let currentLocale: LocaleCode = loadSavedLocale();
const listeners = new Set<(locale: LocaleCode) => void>();

export function getLocale(): LocaleCode {
  return currentLocale;
}

export function getLocaleMeta(code: LocaleCode = currentLocale): LocaleMeta {
  return LOCALES.find((l) => l.code === code) ?? LOCALES[0];
}

export function setLocale(next: LocaleCode): void {
  if (!Object.prototype.hasOwnProperty.call(DICTIONARIES, next)) return;
  currentLocale = next;
  try {
    localStorage.setItem(LS_LOCALE_KEY, next);
  } catch {
    // ignore
  }
  applyDocumentLocale();
  for (const fn of listeners) fn(next);
}

export function onLocaleChange(fn: (locale: LocaleCode) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyDocumentLocale(): void {
  if (typeof document === 'undefined') return;
  const meta = getLocaleMeta(currentLocale);
  document.documentElement.lang = meta.htmlLang;
  document.title = t('app.title');
  const dropBox = document.querySelector('#drop-overlay .drop-box');
  if (dropBox) dropBox.textContent = t('app.dropHint');
}

export function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  const dict = DICTIONARIES[currentLocale] ?? zh;
  let out = dict[key] ?? zh[key] ?? key;
  if (vars) {
    out = out.replace(/\{(\w+)\}/g, (_, k: string) =>
      Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`,
    );
  }
  return out;
}

export function getPatternName(mode: number, pattern: number): string {
  const key = `pattern.${mode}_${pattern}` as TranslationKey;
  return t(key);
}

export function getModeTitle(mode: number): string {
  const key = `mode.${mode}` as TranslationKey;
  return t(key);
}

export function getModeShortTitle(mode: number): string {
  const key = `mode.short.${mode}` as TranslationKey;
  return t(key);
}

export function getShakeModeName(mode: number): string {
  const key = `shake.${mode}` as TranslationKey;
  return t(key);
}

export function getSoundCategoryLabel(key: SoundCategoryKey): string {
  return t(`soundCat.${key}` as TranslationKey);
}

export function getSynthPresetName(key: SynthPresetKey): string {
  return t(`synth.preset.${key}` as TranslationKey);
}

export function getSynthFieldLabel(key: SynthNumericParamKey): string {
  return t(`synth.field.${key}` as TranslationKey);
}

export function getSynthFieldUnit(key: SynthNumericParamKey): string {
  if (key === 'duration') return t('synth.unit.sec');
  if (key === 'pitch') return t('synth.unit.semi');
  return '%';
}
