import { CAPABILITIES, DECISIONS, maxLevel, MODULES, type Capability, type ModuleKey } from '@csd/shared';
export type Scope = 'all' | number[];
export interface Access {
  roleIds: number[]; roleNames: string[]; departmentIds: number[];
  levels: Record<ModuleKey, 0 | 1 | 2>;
  /** Alcance por módulo: todos os departamentos ou só os da pessoa. */
  view: Record<ModuleKey, Scope>; edit: Record<ModuleKey, Scope>;
  caps: Record<Capability, boolean>;
}
export interface RoleData extends Record<Capability, boolean> {
  id: number; name: string; departmentScoped: boolean;
  permissions: { module: string; level: number }[];
}
const NONE: Scope = [];
export const emptyAccess = (): Access => ({
  roleIds: [], roleNames: [], departmentIds: [],
  levels: Object.fromEntries(MODULES.map((m) => [m, 0])) as Access['levels'],
  view: Object.fromEntries(MODULES.map((m) => [m, NONE])) as Access['view'], edit: Object.fromEntries(MODULES.map((m) => [m, NONE])) as Access['edit'],
  caps: Object.fromEntries(CAPABILITIES.map((c) => [c, false])) as Access['caps'],
});

/** Soma as permissões dos perfis. As travas de separação de funções prevalecem sobre a soma. */
export function computeAccess(roles: RoleData[], departmentIds: number[]): Access {
  const a = emptyAccess();
  a.roleIds = roles.map((r) => r.id); a.roleNames = roles.map((r) => r.name); a.departmentIds = [...new Set(departmentIds)];
  for (const r of roles) {
    for (const p of r.permissions) {
      const m = p.module as ModuleKey, lv = Math.min(maxLevel(m), Math.max(0, p.level)) as 0 | 1 | 2;
      if (!MODULES.includes(m) || !lv) continue;
      a.levels[m] = Math.max(a.levels[m], lv) as 0 | 1 | 2;
      const scope: Scope = r.departmentScoped ? a.departmentIds : 'all';
      if (a.view[m] !== 'all') a.view[m] = scope;
      if (lv === 2 && a.edit[m] !== 'all') a.edit[m] = scope;
    }
    for (const c of CAPABILITIES) a.caps[c] ||= r[c];
  }
  // Trava: quem administra o sistema não revisa, não aprova nem aceita risco, mesmo com outro perfil somado.
  if (a.levels.admin === 2) for (const c of DECISIONS) a.caps[c] = false;
  return a;
}
/** Conta root: só administração e trilha. Não revisa, não aprova e não vê registros. */
export function rootAccess(): Access {
  const a = emptyAccess();
  a.roleNames = ['root']; a.levels.admin = 2; a.levels.audit = 1; a.view.admin = a.edit.admin = a.view.audit = 'all';
  return a;
}
export const inScope = (s: Scope, departmentId: number | null | undefined): boolean => s === 'all' || (departmentId != null && s.includes(departmentId));
