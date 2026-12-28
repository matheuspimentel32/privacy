import type { ReactNode } from 'react';
import type { Locale } from '@csd/shared';
import { Link } from 'react-router';
import { BrandMark, logoUrl, useBrand } from '../lib/brand.js';
import { useI18n } from '../lib/i18n.js';

const star = Array.from({ length: 15 }, (_, i) => [1.6 + (i % 5) * 2, 1.6 + Math.floor(i / 5) * 2.4] as const);
const Brazil = () => <svg aria-hidden viewBox="0 0 28 20" className="h-4 w-[22px] shrink-0 rounded-[2px]"><path fill="#009739" d="M0 0h28v20H0z" /><path fill="#fedd00" d="M14 2.4 25.6 10 14 17.6 2.4 10z" /><circle cx="14" cy="10" r="4.4" fill="#012169" /><path d="M9.9 9.1c3-.5 6 .2 8.2 2.2" fill="none" stroke="#fff" strokeWidth=".9" /></svg>;
const Usa = () => <svg aria-hidden viewBox="0 0 28 20" className="h-4 w-[22px] shrink-0 rounded-[2px]"><path fill="#fff" d="M0 0h28v20H0z" /><path stroke="#b22234" strokeWidth="1.54" d="M0 .77h28M0 3.85h28M0 6.92h28M0 10h28M0 13.08h28M0 16.15h28M0 19.23h28" /><path fill="#3c3b6e" d="M0 0h11.6v10.77H0z" />{star.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r=".55" fill="#fff" />)}</svg>;
const LANGUAGES: { value: Locale; name: string; Flag: () => ReactNode }[] = [{ value: 'pt-BR', name: 'Português (Brasil)', Flag: Brazil }, { value: 'en-US', name: 'English (US)', Flag: Usa }];
function Languages() {
  const { locale, setLocale, t } = useI18n();
  return <div role="group" aria-label={t('ui.language')} className="flex items-center sm:gap-1">{LANGUAGES.map(({ value, name, Flag }) => (
    <button key={value} type="button" lang={value} aria-pressed={locale === value} aria-label={name} title={name} onClick={() => setLocale(value)} className={`flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border px-2 text-sm text-white lg:px-3 ${locale === value ? 'border-white bg-bar-2' : 'border-transparent hover:bg-bar-2'}`}><Flag /><span className="hidden lg:inline">{name}</span></button>
  ))}</div>;
}
/** Barra superior de todas as telas: logotipo e nome à esquerda, idioma à direita. */
export function TopBar({ before, badge, children, home }: { before?: ReactNode; badge?: ReactNode; children?: ReactNode; home?: boolean }) {
  const { t } = useI18n(), { logo, symbol } = useBrand();
  const mark = symbol ? <img src={logoUrl(symbol, 'symbol')} alt="" className={`size-7 shrink-0 object-contain ${symbol.dark ? '' : 'rounded bg-white p-0.5'}`} /> : logo ? <BrandMark src={logoUrl(logo)} dark={logo.dark} small /> : <span className="hidden border-r border-white/50 pr-3 sm:inline">CSD BR</span>;
  const name = <>{mark}<span className="truncate">{t('app.name')}</span></>, look = 'flex min-h-11 min-w-0 items-center gap-1.5 text-base font-bold sm:gap-3 sm:text-lg text-white no-underline';
  return (
    <header className="sticky top-0 z-40 flex h-[60px] items-center gap-1 border-b-[3px] border-green bg-bar px-2 text-white sm:gap-2 sm:px-4">
      {before}{home ? <Link to="/" className={look}>{name}</Link> : <div className={look}>{name}</div>}{badge}
      <div className="ml-auto flex shrink-0 items-center sm:gap-1">{children}<Languages /></div>
    </header>
  );
}
