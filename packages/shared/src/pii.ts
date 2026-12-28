/** Detecta CPF e e-mail em texto livre de Titulares. Não cobre outros dados pessoais: o aviso no campo continua necessário. */
const CPF = /(?<!\d)\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[-.\s/]?\d{2}(?!\d)/;
const EMAIL = /[^\s@<>()[\],;:"]+\s?@\s?[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}/;
export function containsHolderData(text: string): boolean {
  const s = text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
  return CPF.test(s) || EMAIL.test(s);
}
/** Trecho do modelo de resposta que ainda não foi preenchido. */
export const hasPlaceholder = (text: string): boolean => /\[[^\]]*\]|\{(protocolo|natureza|encarregado|email)\}/.test(text);
