import { forms } from './forms.js';
import { messages } from './messages.js';
import { ui } from './ui.js';

const all = { ...forms, ...messages, ...ui };
export type MessageKey = keyof typeof all;
export const LOCALES = ['pt-BR', 'en-US'] as const;
export type Locale = (typeof LOCALES)[number];
const pick = (n: 0 | 1) => Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v[n]])) as Record<MessageKey, string>;
export const dictionaries: Record<Locale, Record<MessageKey, string>> = { 'pt-BR': pick(0), 'en-US': pick(1) };
/** Substitui {variáveis}. Plural: "{n|item|itens}". */
export function translate(locale: Locale, key: MessageKey, vars: Record<string, string | number> = {}): string {
  return dictionaries[locale][key].replace(/\{([^{}]+)\}/g, (whole, body: string) => {
    const [k = '', one, many] = body.split('|'), v = vars[k];
    if (v === undefined) return whole;
    return one === undefined ? String(v) : Number(v) === 1 ? one : (many ?? '');
  });
}
export const isMessageKey = (k: string): k is MessageKey => Object.hasOwn(all, k);
