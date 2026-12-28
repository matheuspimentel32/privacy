import { dictionaries, translate } from '@csd/shared';
import { describe, expect, it } from 'vitest';
import { settle } from '../src/pages/dpia-form.js';
import type { Option } from '../src/ui/form.js';

type State = Parameters<typeof settle>[0];
const bases = [{ id: 1, name: 'Comum', appliesCommon: true, appliesSensitive: false }, { id: 2, name: 'Ambas', appliesCommon: true, appliesSensitive: true }, { id: 3, name: 'Só sensível', appliesCommon: false, appliesSensitive: true }] as Option[];
const state = (o: { legal?: number; sensitive?: boolean; controls?: number; residual?: { p: number; i: number } | null }): State => ({
  processName: 'P', activityName: 'A', startDate: '2026-01-01', role: 'CONTROLLER', internationalTransfer: false, allDataNecessary: true, inherent: { p: 3, i: 4 }, residual: o.residual ?? null, justification: '', custom: {},
  options: { personalData: [], sensitiveData: o.sensitive ? [{ id: 9, name: 'S' }] : [], legalBasis: o.legal ? [{ id: o.legal, name: 'B' }] : [], controls: Array.from({ length: o.controls ?? 0 }, (_, i) => ({ id: 20 + i, name: `C${i}` })) },
} as unknown as State);
describe('DPIA: o que deixa de valer é limpo', () => {
  it('base legal conforme a natureza do dado', () => {
    expect(settle(state({ legal: 1 }), bases).options.legalBasis).toHaveLength(1); expect(settle(state({ legal: 1, sensitive: true }), bases).options.legalBasis).toHaveLength(0);
    expect(settle(state({ legal: 2, sensitive: true }), bases).options.legalBasis).toHaveLength(1); expect(settle(state({ legal: 3 }), bases).options.legalBasis).toHaveLength(0);
  });
  it('risco residual: sem controle, só igual ao inerente; nunca acima', () => {
    expect(settle(state({ residual: { p: 2, i: 2 } }), bases).residual).toBeNull(); expect(settle(state({ residual: { p: 3, i: 4 } }), bases).residual).toEqual({ p: 3, i: 4 });
    expect(settle(state({ residual: { p: 2, i: 2 }, controls: 1 }), bases).residual).toEqual({ p: 2, i: 2 }); expect(settle(state({ residual: { p: 4, i: 4 }, controls: 1 }), bases).residual).toBeNull();
  });
});
it('os dois idiomas respondem por chave, com variável e plural', () => { expect(Object.keys(dictionaries)).toEqual(['pt-BR', 'en-US']); expect(translate('pt-BR', 'ui.notices', { n: 3 })).toBe('Avisos não lidos: 3'); });
