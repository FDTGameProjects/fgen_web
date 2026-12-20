import type { zh } from './locales/zh';

export type LocaleCode = 'zh' | 'en' | 'ja' | 'ko';

export type TranslationKey = keyof typeof zh;

export type TranslationDict = Record<TranslationKey, string>;

export interface LocaleMeta {
  code: LocaleCode;
  nativeName: string;
  shortLabel: string;
  htmlLang: string;
}
