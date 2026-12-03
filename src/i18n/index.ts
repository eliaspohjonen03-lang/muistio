import fi from './fi.json'
import en from './en.json'
import { useStore } from '../state/store'

export type Lang = 'fi' | 'en'
const dicts: Record<Lang, any> = { fi, en }

export function systemLang(): Lang {
  const l = (navigator.languages?.[0] || navigator.language || 'fi').toLowerCase()
  return l.startsWith('fi') ? 'fi' : l.startsWith('sv') ? 'fi' : 'en'
}

export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  let v: any = dicts[lang]
  for (const p of key.split('.')) v = v?.[p]
  if (typeof v !== 'string') {
    v = key.split('.').reduce((o: any, p) => o?.[p], dicts.fi)
    if (typeof v !== 'string') return key
  }
  if (vars) v = v.replace(/\{(\w+)\}/g, (_: string, k: string) => (k in vars ? String(vars[k]) : `{${k}}`))
  return v
}

/** Current language's translate function (re-renders on language change). */
export function useT() {
  const lang = useStore((s) => s.lang)
  return (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars)
}
