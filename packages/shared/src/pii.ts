/** Detecta CPF e e-mail em texto livre de Titulares. Nome e e-mail do titular têm campos próprios. Não cobre outros dados pessoais: o aviso no campo continua necessário. */
const CPF = /(?<!\d)\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[-.\s/]?\d{2}(?!\d)/;
const EMAIL = /[^\s@<>()[\],;:"]+\s?@\s?[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}/;
const EMAILS = new RegExp(EMAIL.source, 'g');
/** `allowed`: endereços do próprio Encarregado, que assinam a resposta. */
export function containsHolderData(text: string, allowed: readonly string[] = []): boolean {
  const s = text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, ''), ok = new Set(allowed.filter(Boolean).map((e) => e.toLowerCase()));
  return CPF.test(s) || [...s.matchAll(EMAILS)].some(([m]) => !ok.has(m.replace(/[.?!]+$/, '').toLowerCase()));
}
const CPFS = new RegExp(CPF.source, 'g');
/** Troca CPF e e-mail por uma marca, em arquivo que sai do sistema. Não reconhece nome. */
export const maskHolderData = (text: string): string => text.replace(CPFS, '[CPF]').replace(EMAILS, '[e-mail]');
/** Trecho do modelo de resposta que ainda não foi preenchido. */
export const hasPlaceholder = (text: string): boolean => /\[[^\]]*\]|\{(protocolo|natureza|titular|encarregado|email)\}/.test(text);
