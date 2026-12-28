import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { type Locale, LOCALES, type MessageKey, TIME_ZONE, translate } from '@csd/shared';

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;
interface I18n { locale: Locale; setLocale(l: Locale): void; t: T; day(d: string | null | undefined): string; time(d: string | null | undefined): string }
const Ctx = createContext<I18n | null>(null);
const KEY = 'csd.locale';
const initial = (): Locale => { const s = localStorage.getItem(KEY); return LOCALES.find((l) => l === s) ?? (navigator.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US'); };

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, set] = useState<Locale>(initial);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  const setLocale = useCallback((l: Locale) => { localStorage.setItem(KEY, l); set(l); }, []);
  const value = useMemo<I18n>(() => ({
    locale, setLocale, t: (k, v) => translate(locale, k, v),
    day: (d) => (d ? new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '—'),
    time: (d) => (d ? new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, dateStyle: 'short', timeStyle: 'short' }).format(new Date(d)) : '—'),
  }), [locale, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useI18n(): I18n { const c = useContext(Ctx); if (!c) throw new Error('I18nProvider ausente'); return c; }
