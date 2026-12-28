import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { activityDisplayStatus, containsHolderData, CsvError, DEFAULT_MATRIX, dictionaries, FIELDS, hasPlaceholder, isDay, levelOf, LIST_KEYS, MODULES, neutralize, parseCsv, residualAllowed, restore, textOn, toCsv, translate, today, addDays, daysBetween, reviewValidUntil } from '../src/index.js';

describe('matriz 5x5', () => {
  it('segue as faixas da especificação nas 25 posições', () => {
    for (let p = 1; p <= 5; p++) for (let i = 1; i <= 5; i++) { const s = p + i; expect(levelOf(DEFAULT_MATRIX, { p, i })).toBe(s <= 3 ? 1 : s === 4 ? 2 : s <= 6 ? 3 : s === 7 ? 4 : 5); }
  });
  it('residual nunca excede o inerente em nenhum eixo', () => {
    for (let p = 1; p <= 5; p++) for (let i = 1; i <= 5; i++) { expect(residualAllowed({ p: 3, i: 3 }, 1, { p, i })).toBe(p <= 3 && i <= 3); expect(residualAllowed({ p: 3, i: 3 }, 0, { p, i })).toBe(p === 3 && i === 3); }
    for (const bad of [{ p: 0, i: 1 }, { p: 1.5, i: 1 }, { p: 6, i: 1 }, null]) expect(residualAllowed({ p: 5, i: 5 }, 1, bad)).toBe(false);
  });
  it('o texto sobre as cores dos níveis tem contraste AA', () => {
    const lum = (h: string) => { const [r, g, b] = [1, 3, 5].map((n) => { const c = parseInt(h.slice(n, n + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (const { color } of DEFAULT_MATRIX.levels) { const a = lum(color), b = lum(textOn(color)); expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5); }
  });
});
describe('dado de titular', () => {
  it.each(['123.456.789-09', '12345678909', '123 456 789 09', 'a@b.com', 'NOME <a.b@empresa.com.br>', '１２３45678909'])('detecta %s', (s) => expect(containsHolderData(`texto ${s} fim`)).toBe(true));
  it.each(['TIT-0001', '24/12/2026, 10h30', 'protocolo 2026/000123', 'chamado 123456', 'arroba @ sozinha'])('não acusa %s', (s) => expect(containsHolderData(s)).toBe(false));
  it('acusa trecho do modelo não preenchido', () => { expect(hasPlaceholder('a [descrever] b')).toBe(true); expect(hasPlaceholder('{email}')).toBe(true); expect(hasPlaceholder('texto pronto')).toBe(false); });
});
describe('CSV', () => {
  it('ida e volta preserva aspas, separador, quebra de linha e fórmula', () => { const rows = [['a;b', 'c"d', 'e\nf'], ['=1+1', '-5', '@x'], ['\tcom tab', "'aspas", '+55']]; expect(parseCsv(toCsv(rows)).map((r) => r.map(restore))).toEqual(rows); });
  it.each(['=1', '+1', '-1', '@a', '\t=1', '\r=1'])('neutraliza %j', (s) => expect(neutralize(s)).toMatch(/^'/));
  it('recusa aspas sem fechamento', () => expect(() => parseCsv('a;"b')).toThrow(CsvError));
});
describe('datas', () => {
  it('usa o dia de São Paulo', () => { expect(today(new Date('2026-12-28T02:30:00Z'))).toBe('2026-12-27'); expect(addDays('2026-12-20', 15)).toBe('2027-01-04'); });
  it('recusa dia inexistente', () => { expect(isDay('2026-02-30')).toBe(false); expect(isDay('2028-02-29')).toBe(true); });
  const rolling = { reviewValidityDays: 365, reviewCycleStart: '' }, fixed = { reviewValidityDays: 365, reviewCycleStart: '2027-09-04' };
  it('sem data de ciclo, vence só depois do último dia', () => { expect(activityDisplayStatus('REVIEWED', '2025-01-01', '2026-01-01', rolling)).toBe('REVIEWED'); expect(activityDisplayStatus('REVIEWED', '2025-01-01', '2026-01-02', rolling)).toBe('EXPIRED'); });
  it('com data de ciclo, a revisão feita 250 dias antes vence na véspera do ciclo', () => {
    expect(daysBetween('2026-12-28', '2027-09-04')).toBe(250); expect(reviewValidUntil('2026-12-28', fixed)).toBe('2027-09-03');
    expect(activityDisplayStatus('REVIEWED', '2026-12-28', '2027-09-03', fixed)).toBe('REVIEWED'); expect(activityDisplayStatus('REVIEWED', '2026-12-28', '2027-09-04', fixed)).toBe('EXPIRED');
  });
  it('a revisão feita no ciclo novo vale até o ciclo seguinte, e nunca mais do que o intervalo', () => {
    expect(reviewValidUntil('2027-09-04', fixed)).toBe('2028-09-02'); expect(reviewValidUntil('2027-09-03', fixed)).toBe('2027-09-03'); expect(reviewValidUntil('2029-01-10', fixed)).toBe('2029-09-02');
    for (let i = 0; i < 1500; i += 7) { const d = addDays('2025-01-01', i), left = daysBetween(d, reviewValidUntil(d, fixed)); expect(left).toBeGreaterThanOrEqual(0); expect(left).toBeLessThan(365); }
  });
});
describe('dicionários', () => {
  const pt = dictionaries['pt-BR'], en = dictionaries['en-US'], vars = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
  it('têm as mesmas chaves e variáveis, sem texto vazio', () => { expect(Object.keys(en)).toEqual(Object.keys(pt)); for (const [k, v] of Object.entries(pt)) { const e = en[k as keyof typeof en]; expect(v.trim() && e.trim(), k).toBeTruthy(); expect(vars(e), k).toEqual(vars(v)); } });
  it('sem exclamação, reticências, emoji ou ponto centralizado', () => { for (const [k, v] of [...Object.entries(pt), ...Object.entries(en)]) expect(v, k).not.toMatch(/[!…·]|\.\.\.|\p{Extended_Pictographic}/u); });
  it('todo campo, lista e módulo tem texto', () => { for (const [m, fs] of Object.entries(FIELDS)) for (const f of fs) for (const p of ['field', 'help']) expect(pt, `${p}.${m}.${f.key}`).toHaveProperty([`${p}.${m}.${f.key}`]); for (const l of LIST_KEYS) expect(pt).toHaveProperty([`list.${l}`]); for (const m of MODULES) expect(pt).toHaveProperty([`module.${m}`]); });
  it('o inventário da trilha (docs/trilha.md) lista toda ação registrada, e só elas', () => {
    const doc = readFileSync(new URL('../../../docs/trilha.md', import.meta.url), 'utf8').split('## Lista de eventos')[1]!, listed = [...doc.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!), used = Object.keys(pt).filter((k) => k.startsWith('audit.action.')).map((k) => k.slice(13));
    expect(listed.sort()).toEqual(used.sort());
  });
  it('plural', () => { expect(translate('pt-BR', 'notice.requestDue.late', { protocol: 'TIT-0001', days: 1 })).toContain('há 1 dia.'); expect(translate('pt-BR', 'notice.requestDue.late', { protocol: 'TIT-0001', days: 2 })).toContain('há 2 dias.'); });
});
