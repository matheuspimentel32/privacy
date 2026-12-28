import type { ComponentType } from 'react';
import { Archive, Bell, Image, KeyRound, ListChecks, ScrollText, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { Me } from '../../lib/session.js';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
/** Itens da Administração, nos grupos do menu e da página de entrada. */
const GROUPS = [
  ['identity', [['authentication', 'autenticacao', KeyRound], ['security', 'seguranca', ShieldCheck]]],
  ['data', [['records', 'cadastros', ListChecks], ['settings', 'configuracoes', SlidersHorizontal], ['brand', 'identidade', Image]]],
  ['control', [['audit', 'trilha', ScrollText], ['backup', 'copia', Archive]]],
  ['notices', [['notifications', 'notificacoes', Bell]]],
] as const satisfies readonly (readonly [string, readonly (readonly [string, string, Icon])[]])[];
export const adminGroups = (levels: Me['levels']) => GROUPS.map(([key, items]) => ({ key, items: items.filter(([k]) => (k === 'audit' ? levels.audit : levels.admin) > 0).map(([k, path, icon]) => ({ key: k, to: `/administracao/${path}`, icon })) })).filter((g) => g.items.length > 0);
