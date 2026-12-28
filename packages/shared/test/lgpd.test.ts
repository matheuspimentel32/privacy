import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dictionaries } from '../src/index.js';
import { law, lawQuotes } from '../src/i18n/lgpd.js';

const plain = (s: string) => s.replace(/\s+/g, ' ').toLowerCase();
/** Procura dentro do artigo e do inciso citados, e não na lei inteira. */
const lines = readFileSync(new URL('./lgpd-vigente.txt', import.meta.url), 'utf8').split('\n');
function provision(ref: string): string {
  const [head = '', item] = ref.split(', '), art = head.replace(/\D/g, '');
  const start = lines.findIndex((l) => l.startsWith(`Art. ${art}º`) || l.startsWith(`Art. ${art}.`)), next = lines.findIndex((l, i) => i > start && l.startsWith('Art. ')), all = lines.slice(start, next < 0 ? undefined : next);
  if (start < 0) return '';
  return plain((item ? all.find((l) => l.startsWith(`${item} - `)) : all[0]) ?? '');
}
describe('textos da LGPD', () => {
  it.each(lawQuotes.map((q) => [q.key, q.article, q.text] as const))('%s: idêntico ao %s', (_, article, text) => { expect(provision(article)).toContain(plain(text)); });
  it('a conferência acusa texto diferente e artigo errado', () => { expect(provision('art. 5º, VI')).not.toContain('a companhia decide'); expect(provision('art. 5º, VII')).not.toContain('a quem competem as decisões'); expect(provision('art. 999')).toBe(''); });
  it('mostra o artigo citado, nos dois idiomas', () => { expect(law('controller')).toEqual([expect.stringMatching(/^Pessoa natural ou jurídica, .* \(LGPD, art\. 5º, VI\)\.$/), expect.stringMatching(/^Natural or legal person, .* \(LGPD, art\. 5, VI\)\.$/)]); });
  it('trechos da lei escritos em outros textos também conferem', () => {
    const pt = dictionaries['pt-BR'], inside = (key: keyof typeof pt, ref: string, text: string) => { expect(plain(pt[key]), key).toContain(plain(text)); expect(provision(ref), ref).toContain(plain(text)); };
    inside('help.inventory.accessMeans', 'art. 18, III', 'correção de dados incompletos, inexatos ou desatualizados'); inside('help.inventory.accessMeans', 'art. 18, II', 'acesso aos dados');
    inside('help.inventory.disposal', 'art. 5º, XIV', 'exclusão de dado ou de conjunto de dados armazenados em banco de dados, independentemente do procedimento empregado');
    inside('alert.abroad', 'art. 33', 'a transferência internacional de dados pessoais somente é permitida nos');
  });
  it('não usa termo que a lei não traz', () => { for (const [k, v] of Object.entries(dictionaries['pt-BR'])) { expect(v, k).not.toMatch(/dados? comu(m|ns)\b/i); expect(v, k).not.toMatch(/(?<!pessoa(l|is) )\bdados? sens[ií]ve(l|is)/i); expect(v, k).not.toMatch(/RESTRITO/); } });
});
