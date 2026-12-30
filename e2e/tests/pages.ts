/** Todas as telas do sistema. A lista é conferida com as rotas de apps/web/src/app.tsx: tela nova sem linha aqui faz o teste falhar. */
export interface Screen {
  /** Rota como está no código e endereço usado no teste. */
  route: string; url: string; name: string;
  /** Pessoa com acesso e pessoa sem acesso a esta tela ou a este registro. */
  user: string; other: string | null;
  /** Consulta principal da tela: usada para simular falha e para a tentativa direta. */
  api: string;
  /** Ação principal da tela, tentada direto na API por quem não pode. */
  action?: [method: 'POST' | 'PUT' | 'DELETE', path: string, other: string];
}
const ADMIN = 'colaborador-a';
export const SCREENS: Screen[] = [
  { route: '/', url: '/', name: 'Painel', user: 'cgdp', other: 'colaborador-a', api: '/dashboard' },
  { route: '/avisos', url: '/avisos', name: 'Avisos', user: 'cgdp', other: null, api: '/notifications' },
  { route: '/meu-acesso', url: '/meu-acesso', name: 'Meu acesso', user: 'cgdp', other: null, api: '/auth/me' },
  { route: '/inventario', url: '/inventario', name: 'Inventário', user: 'colaborador-a', other: null, api: '/inventory', action: ['POST', '/inventory/export/csv', 'colaborador-a'] },
  { route: '/inventario/nova', url: '/inventario/nova', name: 'Nova atividade', user: 'colaborador-a', other: 'auditoria', api: '/inventory/form', action: ['POST', '/inventory/activities', 'auditoria'] },
  { route: '/inventario/importar', url: '/inventario/importar', name: 'Importação do inventário', user: 'colaborador-a', other: 'auditoria', api: '/auth/me', action: ['POST', '/inventory/import/preview', 'auditoria'] },
  { route: '/inventario/conferir-dossie', url: '/inventario/conferir-dossie', name: 'Conferir dossiê', user: 'cgdp', other: null, api: '/auth/me' },
  { route: '/inventario/:id', url: '/inventario/1', name: 'Atividade', user: 'colaborador-a', other: 'colaborador-b', api: '/inventory/activities/1', action: ['POST', '/inventory/activities/1/review', 'colaborador-a'] },
  { route: '/inventario/:id/editar', url: '/inventario/1/editar', name: 'Edição da atividade', user: 'colaborador-a', other: 'colaborador-b', api: '/inventory/activities/1', action: ['PUT', '/inventory/activities/1', 'auditoria'] },
  { route: '/consulta', url: '/consulta', name: 'Consulta de Dados', user: 'cgdp', other: null, api: '/lookup', action: ['POST', '/lookup/export/csv?dimension=systems', 'colaborador-a'] },
  { route: '/dpias', url: '/dpias', name: 'DPIAs', user: 'cgdp', other: null, api: '/dpias', action: ['POST', '/dpias', 'auditoria'] },
  { route: '/dpias/novo', url: '/dpias/novo', name: 'Novo DPIA', user: 'cgdp', other: 'auditoria', api: '/dpias/activities', action: ['POST', '/dpias', 'auditoria'] },
  { route: '/dpias/:id', url: '/dpias/1', name: 'DPIA', user: 'encarregado', other: 'colaborador-b', api: '/dpias/1', action: ['POST', '/dpias/1/decision', 'cgdp'] },
  { route: '/dpias/:id/editar', url: '/dpias/1/editar', name: 'Edição do DPIA', user: 'cgdp', other: 'colaborador-b', api: '/dpias/1', action: ['PUT', '/dpias/1', 'auditoria'] },
  { route: '/titulares', url: '/titulares', name: 'Titulares', user: 'encarregado', other: 'colaborador-a', api: '/requests', action: ['POST', '/requests', 'cgdp'] },
  { route: '/titulares/nova', url: '/titulares/nova', name: 'Nova solicitação', user: 'encarregado', other: 'cgdp', api: '/requests/form', action: ['POST', '/requests', 'cgdp'] },
  { route: '/titulares/:id', url: '/titulares/1', name: 'Solicitação', user: 'encarregado', other: 'colaborador-a', api: '/requests/1', action: ['POST', '/requests/1/interactions', 'cgdp'] },
  { route: '/administracao', url: '/administracao', name: 'Administração', user: 'admin', other: ADMIN, api: '/auth/me' },
  { route: '/administracao/cadastros', url: '/administracao/cadastros', name: 'Cadastros', user: 'admin', other: ADMIN, api: '/admin/lists', action: ['POST', '/admin/departments', 'encarregado'] },
  { route: '/administracao/cadastros/:key', url: '/administracao/cadastros/systems', name: 'Itens da lista', user: 'admin', other: ADMIN, api: '/admin/lists/systems/items', action: ['POST', '/admin/lists/systems/items', 'encarregado'] },
  { route: '/administracao/configuracoes', url: '/administracao/configuracoes', name: 'Configurações', user: 'admin', other: ADMIN, api: '/admin/fields/inventory', action: ['PUT', '/admin/matrix', 'encarregado'] },
  { route: '/administracao/autenticacao', url: '/administracao/autenticacao', name: 'Autenticação', user: 'admin', other: ADMIN, api: '/admin/sso', action: ['PUT', '/admin/sso', 'encarregado'] },
  { route: '/administracao/seguranca', url: '/administracao/seguranca', name: 'Perfis, grupos e pessoas', user: 'admin', other: ADMIN, api: '/admin/roles', action: ['POST', '/admin/roles', 'encarregado'] },
  { route: '/administracao/notificacoes', url: '/administracao/notificacoes', name: 'Notificações', user: 'admin', other: ADMIN, api: '/admin/parameters/notifications', action: ['PUT', '/admin/parameters/notifications', 'encarregado'] },
  { route: '/administracao/identidade', url: '/administracao/identidade', name: 'Identidade visual', user: 'admin', other: ADMIN, api: '/auth/me', action: ['PUT', '/admin/brand/logo?dark=false', 'encarregado'] },
  { route: '/administracao/copia', url: '/administracao/copia', name: 'Cópia e restauração', user: 'admin', other: ADMIN, api: '/admin/org', action: ['POST', '/admin/backup/export/full', 'encarregado'] },
  { route: '/administracao/trilha', url: '/administracao/trilha', name: 'Trilha de Auditoria', user: 'auditoria', other: ADMIN, api: '/audit', action: ['POST', '/audit/export', 'colaborador-a'] },
];
