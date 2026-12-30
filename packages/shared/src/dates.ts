export const TIME_ZONE = 'America/Sao_Paulo';
const DAY = 86_400_000;
/** Criado uma vez: montar o formatador a cada data pesa nas listas grandes. */
const CALENDAR = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Data de calendário (AAAA-MM-DD) em São Paulo. */
export const today = (now: Date = new Date()): string => CALENDAR.format(now);
export const toDay = (d: Date): string => d.toISOString().slice(0, 10);
export const fromDay = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
export const addDays = (s: string, n: number): string => toDay(new Date(fromDay(s).getTime() + n * DAY));
/** Mesmo dia, `n` anos depois. 29 de fevereiro passa a 1º de março. */
export const addYears = (s: string, n: number): string => { const d = fromDay(s); d.setUTCFullYear(d.getUTCFullYear() + n); return toDay(d); };
/** Soma meses. Sem o dia no mês de destino, vale o último dia dele. */
export const addMonths = (s: string, n: number): string => { const d = fromDay(s), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return toDay(d); };
export const daysBetween = (from: string, to: string): number => Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / DAY);
/** Dias úteis depois de `from`, até `to`. De segunda a sexta, sem descontar feriados. */
export function businessDaysBetween(from: string, to: string): number { let n = 0; for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (![0, 6].includes(fromDay(d).getUTCDay())) n++; return n; }
export function isDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && toDay(d) === s;
}
export const formatDay = (s: string | null | undefined): string => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—');
