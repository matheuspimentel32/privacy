export interface Position { p: number; i: number }
export interface ScaleItem { name: string; description: string }
export interface RiskMatrix {
  /** 5 níveis, do menor ao maior. */
  levels: { name: string; color: string }[];
  probabilities: ScaleItem[];
  impacts: ScaleItem[];
  /** cells[impacto-1][probabilidade-1] = nível de 1 a 5. */
  cells: number[][];
}
export const isPosition = (x: Position | null | undefined): x is Position =>
  !!x && [x.p, x.i].every((n) => Number.isInteger(n) && n >= 1 && n <= 5);
export function levelOf(m: Pick<RiskMatrix, 'cells'>, pos: Position | null | undefined): number {
  return isPosition(pos) ? (m.cells[pos.i - 1]?.[pos.p - 1] ?? 0) : 0;
}
/** O residual não excede o inerente em nenhum eixo. Sem controle implementado, só a posição do inerente. */
export function residualAllowed(inherent: Position | null | undefined, implementedControls: number, pos: Position | null | undefined): boolean {
  if (!isPosition(inherent) || !isPosition(pos)) return false;
  return implementedControls > 0 ? pos.p <= inherent.p && pos.i <= inherent.i : pos.p === inherent.p && pos.i === inherent.i;
}
const sumToLevel = (s: number): number => (s <= 3 ? 1 : s === 4 ? 2 : s <= 6 ? 3 : s === 7 ? 4 : 5);
/** Matriz padrão da seção 12.4 (P5: validação da GRCI pendente). */
export const DEFAULT_MATRIX: RiskMatrix = {
  levels: [
    { name: 'Muito Baixo', color: '#2E7D32' }, { name: 'Baixo', color: '#8FDBA4' }, { name: 'Médio', color: '#F4E36E' },
    { name: 'Alto', color: '#F6A04D' }, { name: 'Crítico', color: '#C62828' },
  ],
  probabilities: [
    { name: 'Raríssimo', description: 'Menos de 1 vez ao ano' }, { name: 'Raro', description: 'Entre 1 e 2 vezes ao ano' },
    { name: 'Eventual', description: 'Entre 3 e 11 vezes ao ano' }, { name: 'Frequente', description: 'Entre 12 e 50 vezes ao ano' },
    { name: 'Muito Frequente', description: 'Mais de 50 vezes ao ano' },
  ],
  impacts: [
    { name: 'Perdas Pequenas', description: 'O titular tem um transtorno leve e passageiro.' },
    { name: 'Perdas Moderadas', description: 'O titular precisa de algum esforço para resolver.' },
    { name: 'Perdas Relevantes', description: 'O titular sofre prejuízo importante, mas reversível.' },
    { name: 'Perdas Graves', description: 'O titular sofre prejuízo grave e de difícil reversão.' },
    { name: 'Perdas Gravíssimas', description: 'O titular sofre dano permanente ou irreversível.' },
  ],
  cells: [1, 2, 3, 4, 5].map((i) => [1, 2, 3, 4, 5].map((p) => sumToLevel(p + i))),
};
/** Texto preto ou branco, o que tiver maior contraste sobre a cor do nível. */
export function textOn(hex: string): '#000000' | '#FFFFFF' {
  const [r, g, b] = [1, 3, 5].map((n) => {
    const c = parseInt(hex.slice(n, n + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#FFFFFF' : '#000000';
}
