import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import {
  type ActivityInput, activityInput, auditQuery, bulkIds, customFieldInput, customFieldUpdate, departmentInput, type DpiaInput, dpiaCreate, dpiaDecision, dpiaInput, dpiaLink, dpiaQuery, fieldConfigInput, fieldModule, type FieldModule, formatQuery, groupInput, guid, holderInput, idParam,
  interactionInput, inventoryQuery, listKey, line, lookupQuery, matrixUpdate, mergeInput, metadataFetch, optionItemInput, type OptionItemInput, optionItemUpdate, PARAMETER_KEYS, type ParameterKey, parameterUpdate, paging, processInput, reorderInput, requestInput, type RequestInput,
  dossierInput, type Locale, mailInput, type MailInput, requestQuery, reviewDecision, riskAcceptance, riskAnalysis, roleInput, type RoleInput, siemInput, type SiemInput, ssoInput, type SsoInput, stepLabelsInput, toCsv, today, typedConfirm, versionOnly, withVersion,
} from '@csd/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { AuditService } from './admin/audit.service.js';
import { BRAND_SLOTS, type BrandSlot, BrandService } from './admin/brand.service.js';
import { BackupService } from './admin/backup.service.js';
import { CatalogService, LIST_COLUMNS, ORG_COLUMNS } from './admin/catalog.service.js';
import { OptionsService } from './admin/options.service.js';
import { CRITICAL_PARAMS, SecurityService } from './admin/security.service.js';
import { AnySession, CanDo, CanEdit, CanView, Public, Reauth } from './auth/guard.js';
import { inScope } from './auth/access.js';
import { samlCookie } from './auth/session.service.js';
import { actor } from './core/context.js';
import { sha256 } from './core/crypto.js';
import { Db } from './core/db.js';
import { AppError, notFound } from './core/errors.js';
import { sendFile, zod } from './core/http.js';
import { Params } from './core/params.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { DpiaService } from './dpia/dpia.service.js';
import { CSV_MIME, ExportService, JSON_MIME, PDF_MIME } from './exports/export.service.js';
import { COLUMNS } from './inventory/csv.js';
import { ImportService } from './inventory/import.service.js';
import { InventoryService } from './inventory/inventory.service.js';
import { InventoryReader } from './inventory/reader.js';
import { LookupService } from './lookup/lookup.service.js';
import { RequestsService } from './requests/requests.service.js';
import { DossierService } from './dossier/dossier.service.js';
import { MailService } from './mail/mail.service.js';
import { SiemService } from './siem/siem.service.js';

type Out<T extends z.ZodType> = z.output<T>;
const Id = () => Param('id', zod(idParam));
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const mime = (f: string) => (f === 'csv' ? CSV_MIME : PDF_MIME);
const stamp = () => today();
const brandSlot = z.enum(Object.keys(BRAND_SLOTS) as [BrandSlot, ...BrandSlot[]]);
const template = (res: Response, name: string, head: string[]) => sendFile(res, name, CSV_MIME, toCsv([head]));
const confirmHeader = z.string().max(40);
/** Arquivo recebido para conferência: tamanho, código do conteúdo e quantas linhas foram recusadas. */
const checked = (module: 'admin' | 'inventory', kind: string, raw: unknown) => (p: { errors: unknown[] }) => ({ module, action: 'import_checked', result: p.errors.length ? 'denied' as const : 'success' as const, after: { kind, file: sha256(raw as Buffer), size: (raw as Buffer).length, errors: p.errors.length }, severity: 4 });
/** Reautenticação válida agora, para ações que só às vezes a exigem. */
export const recentAuth = (minutes: number): boolean => { const at = actor().session.reauthAt; return !!at && Date.now() - at.getTime() <= minutes * 60_000; };

const mailPage = z.strictObject({ page: z.coerce.number().int().min(1).max(100_000).default(1) });
@Controller()
export class SystemController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(DashboardService) private readonly dash: DashboardService, @Inject(ExportService) private readonly exports: ExportService, @Inject(BrandService) private readonly brand: BrandService) {}
  @Get('health') @Public()
  async health() { await this.db.client.$queryRaw`SELECT 1`; return { status: 'ok' }; }
  /* O logotipo aparece na tela de entrada, antes da sessão. */
  @Get('brand') @Public()
  brandInfo() { return this.brand.info(); }
  @Get('brand/:slot') @Public()
  async logo(@Param('slot', zod(brandSlot)) slot: BrandSlot, @Res() res: Response) {
    const l = await this.brand.image(slot); if (!l) throw notFound();
    res.setHeader('Content-Type', 'image/png'); res.setHeader('Content-Disposition', 'inline; filename="logotipo.png"');
    // O endereço usado pela tela muda junto com a imagem.
    res.setHeader('Cache-Control', 'public, max-age=3600'); res.end(l.body);
  }
  @Get('dashboard') @CanView('dashboard')
  dashboard() { return this.dash.summary(); }
  @Get('counters') @AnySession()
  async counters() {
    const a = actor().access;
    return { requests: a.levels.requests ? await this.db.client.subjectRequest.count({ where: { status: { in: ['RECEIVED', 'IN_ANALYSIS'] } } }) : 0, notices: (await this.dash.notices()).filter((n) => !n.read).length };
  }
  @Get('notifications') @AnySession()
  notices() { return this.dash.notices(); }
  @Post('notifications/read') @HttpCode(204) @AnySession()
  read(@Body(zod(z.strictObject({ keys: z.array(z.string().max(120)).max(200) }))) d: { keys: string[] }) { return this.dash.markRead(d.keys); }
  @Get('exports/:id') @AnySession()
  status(@Param('id', zod(guid)) id: string) { return this.exports.status(id); }
  @Get('exports/:id/file') @AnySession()
  async file(@Param('id', zod(guid)) id: string, @Res() res: Response) { const f = await this.exports.download(id); sendFile(res, f.name, f.mime, f.body); }
}

@Controller('inventory')
export class InventoryController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(InventoryService) private readonly svc: InventoryService, @Inject(ImportService) private readonly imports: ImportService, @Inject(OptionsService) private readonly options: OptionsService, @Inject(ExportService) private readonly exports: ExportService, @Inject(InventoryReader) private readonly reader: InventoryReader) {}
  @Get() @CanView('inventory')
  tree(@Query(zod(inventoryQuery)) q: Out<typeof inventoryQuery>) { return this.svc.tree(q.q, q.status); }
  @Get('form') @CanView('inventory')
  async form() { return { ...(await this.options.form('inventory')), departments: await this.svc.places() }; }
  @Get('activities/:id') @CanView('inventory')
  detail(@Id() id: number) { return this.db.seen(this.svc.detail(id), { module: 'inventory', action: 'record_viewed', entityType: 'activity', entityId: id }); }
  @Post('activities') @CanEdit('inventory')
  create(@Body(zod(activityInput)) d: ActivityInput, @Headers('idempotency-key') key?: string) { return this.svc.create(d, key); }
  @Put('activities/:id') @CanEdit('inventory')
  update(@Id() id: number, @Body(zod(activityInput)) d: ActivityInput) { return this.svc.update(id, d); }
  @Post('activities/:id/review') @HttpCode(200) @CanDo('inventory', 'reviewInventory')
  review(@Id() id: number, @Body(zod(reviewDecision)) d: Out<typeof reviewDecision>) { return this.svc.review(id, d); }
  @Post('export/:format') @HttpCode(200) @CanDo('inventory', 'export')
  async export(@Param('format', zod(formatQuery)) format: 'csv' | 'pdf', @Query(zod(inventoryQuery)) q: Out<typeof inventoryQuery>) {
    const scope = actor().access.view.inventory, tree = q.q || q.status ? await this.svc.tree(q.q, q.status) : null;
    const ids = tree ? tree.departments.flatMap((d) => d.processes.flatMap((p) => (p.activities as { id: number }[]).map((a) => a.id))) : null;
    return this.exports.request('inventory', { scope, ids, format }, `CSD_Privacy_inventario_${stamp()}.${format}`, mime(format), { module: 'inventory', action: 'inventory_exported', after: { format, filtered: !!ids } });
  }
  @Post('activities/:id/export/:format') @HttpCode(200) @CanDo('inventory', 'export')
  async exportOne(@Id() id: number, @Param('format', zod(formatQuery)) format: 'csv' | 'pdf') {
    await this.svc.find(id);
    return this.exports.request('activity', { scope: actor().access.view.inventory, id, format }, `CSD_Privacy_atividade_${id}_${stamp()}.${format}`, mime(format), { module: 'inventory', action: 'activity_exported', entityType: 'activity', entityId: id, after: { format } });
  }
  @Get('import/template') @CanEdit('inventory')
  async template(@Res() res: Response) { const cfg = await this.options.formConfig('inventory'); template(res, 'CSD_Privacy_modelo_inventario.csv', [...COLUMNS, ...cfg.custom.filter((c) => c.active).map((c) => c.name)]); }
  @Post('import/preview') @HttpCode(200) @CanEdit('inventory')
  preview(@Body() raw: unknown) { return this.db.seen(this.imports.preview(raw), checked('inventory', 'inventory', raw)); }
  @Post('import/confirm') @HttpCode(200) @CanEdit('inventory')
  confirm(@Body() raw: unknown, @Query('digest', zod(digest)) d: string) { return this.imports.confirm(raw, d); }
  /** Usado pelo painel de teste de totais: mesma contagem da lista. */
  @Get('totals') @CanView('inventory')
  totals() { return this.reader.totals(actor().access.view.inventory); }
}

@Controller('lookup')
export class LookupController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(LookupService) private readonly svc: LookupService, @Inject(ExportService) private readonly exports: ExportService) {}
  @Get() @CanView('lookup')
  search(@Query(zod(lookupQuery)) q: Out<typeof lookupQuery>) { return this.db.seen(this.svc.search(actor().access.view.lookup, q.dimension, q.itemId, q.page, q.size), { module: 'lookup', action: 'lookup_viewed', after: { dimension: q.dimension, itemId: q.itemId ?? null, page: q.page } }); }
  @Post('export/:format') @HttpCode(200) @CanDo('lookup', 'export')
  export(@Param('format', zod(formatQuery)) format: 'csv' | 'pdf', @Query(zod(lookupQuery)) q: Out<typeof lookupQuery>) {
    return this.exports.request('lookup', { scope: actor().access.view.lookup, dimension: q.dimension, ...(q.itemId ? { itemId: q.itemId } : {}), format }, `CSD_Privacy_consulta_${stamp()}.${format}`, mime(format), { module: 'lookup', action: 'lookup_exported', after: { dimension: q.dimension, itemId: q.itemId ?? null, format } });
  }
}

@Controller('dpias')
export class DpiaController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(DpiaService) private readonly svc: DpiaService, @Inject(OptionsService) private readonly options: OptionsService, @Inject(CatalogService) private readonly catalog: CatalogService) {}
  @Get() @CanView('dpia')
  list(@Query(zod(dpiaQuery)) q: Out<typeof dpiaQuery>) { return this.svc.list(q); }
  @Get('form') @CanView('dpia')
  async form() { return { ...(await this.options.form('dpia')), matrix: (await this.catalog.matrix()).matrix }; }
  /* Atividades que a pessoa pode escolher para um DPIA novo ou para vincular um antigo. */
  @Get('activities') @CanEdit('dpia')
  activities() { return this.svc.activities(); }
  @Get(':id') @CanView('dpia')
  detail(@Id() id: number) { return this.db.seen(this.svc.detail(id), { module: 'dpia', action: 'record_viewed', entityType: 'dpia', entityId: id }); }
  @Post() @CanEdit('dpia')
  create(@Body(zod(dpiaCreate)) d: Out<typeof dpiaCreate>, @Headers('idempotency-key') key?: string) { return this.svc.create(d.activityId, key); }
  @Put(':id') @CanEdit('dpia')
  update(@Id() id: number, @Body(zod(dpiaInput)) d: DpiaInput) { return this.svc.update(id, d); }
  @Post(':id/refresh') @HttpCode(200) @CanEdit('dpia')
  refresh(@Id() id: number, @Body(zod(versionOnly)) d: Out<typeof versionOnly>) { return this.svc.refresh(id, d.version); }
  @Post(':id/link') @HttpCode(200) @CanEdit('dpia')
  link(@Id() id: number, @Body(zod(dpiaLink)) d: Out<typeof dpiaLink>) { return this.svc.link(id, d); }
  @Post(':id/decision') @HttpCode(200) @CanDo('dpia', 'approveDpia')
  decide(@Id() id: number, @Body(zod(dpiaDecision)) d: Out<typeof dpiaDecision>) { return this.svc.decide(id, d, recentAuth); }
  @Post(':id/risk-analysis') @HttpCode(200) @CanDo('dpia', 'analyzeRisk') @Reauth()
  analyzeRisk(@Id() id: number, @Body(zod(riskAnalysis)) d: Out<typeof riskAnalysis>) { return this.svc.analyzeRisk(id, d); }
  @Post(':id/risk-acceptance') @HttpCode(200) @CanDo('dpia', 'acceptRisk') @Reauth()
  acceptRisk(@Id() id: number, @Body(zod(riskAcceptance)) d: Out<typeof riskAcceptance>) { return this.svc.acceptRisk(id, d); }
}

@Controller('requests')
export class RequestsController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(RequestsService) private readonly svc: RequestsService, @Inject(OptionsService) private readonly options: OptionsService) {}
  @Get() @CanView('requests')
  list(@Query(zod(requestQuery)) q: Out<typeof requestQuery>) { return this.svc.list(q); }
  @Get('form') @CanView('requests')
  form() { return this.options.form('requests'); }
  @Get(':id') @CanView('requests')
  detail(@Id() id: number) { return this.db.seen(this.svc.detail(id), { module: 'requests', action: 'record_viewed', entityType: 'subject_request', entityId: id }); }
  @Post() @CanEdit('requests')
  create(@Body(zod(requestInput)) d: RequestInput, @Headers('idempotency-key') key?: string) { return this.svc.create(d, key); }
  @Put(':id/holder') @CanEdit('requests')
  holder(@Id() id: number, @Body(zod(holderInput)) d: Out<typeof holderInput>) { return this.svc.updateHolder(id, d); }
  @Post(':id/identity') @HttpCode(200) @CanEdit('requests')
  identity(@Id() id: number, @Body(zod(versionOnly)) d: { version: number }) { return this.svc.confirmIdentity(id, d.version); }
  @Post(':id/interactions') @HttpCode(200) @CanEdit('requests')
  interact(@Id() id: number, @Body(zod(interactionInput)) d: Out<typeof interactionInput>) { return this.svc.interact(id, d); }
  @Post(':id/close') @HttpCode(200) @CanEdit('requests')
  close(@Id() id: number, @Body(zod(versionOnly)) d: { version: number }) { return this.svc.close(id, d.version); }
}

const processUpdate = withVersion(processInput), departmentUpdate = withVersion(departmentInput), roleUpdate = withVersion(roleInput), userActive = z.strictObject({ active: z.boolean(), version: z.number().int().nonnegative() });
const userQuery = z.strictObject({ q: line(120).default(''), ...paging }), stepsModule = z.enum(['inventory', 'dpia']), paramKey = z.enum(PARAMETER_KEYS as [ParameterKey, ...ParameterKey[]]), itemList = z.union([listKey, z.string().regex(/^custom:\d{1,9}$/)]);

@Controller()
export class DossierController {
  constructor(@Inject(DossierService) private readonly dossiers: DossierService) {}
  @Post('inventory/activities/:id/dossier') @HttpCode(200) @CanDo('inventory', 'export') fromActivity(@Id() id: number, @Body(zod(dossierInput)) d: { locale: Locale }) { return this.dossiers.request(id, d.locale); }
  @Post('dpias/:id/dossier') @HttpCode(200) @CanDo('dpia', 'export') fromDpia(@Id() id: number, @Body(zod(dossierInput)) d: { locale: Locale }) { return this.dossiers.requestFromDpia(id, d.locale); }
  @Post('dossiers/check') @HttpCode(200) @CanView('inventory') check(@Body() raw: unknown) { return this.dossiers.check(raw); }
}

@Controller('admin')
export class AdminController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(CatalogService) private readonly catalog: CatalogService, @Inject(SecurityService) private readonly security: SecurityService, @Inject(MailService) private readonly mail: MailService, @Inject(BackupService) private readonly backup: BackupService, @Inject(BrandService) private readonly brand: BrandService, @Inject(ExportService) private readonly exports: ExportService, @Inject(Params) private readonly params: Params, @Inject(SiemService) private readonly siem: SiemService) {}
  /* Listas */
  @Get('lists') @CanView('admin') lists() { return this.catalog.overview(); }
  @Get('lists/template') @CanEdit('admin') listTemplate(@Res() res: Response) { template(res, 'CSD_Privacy_modelo_listas.csv', LIST_COLUMNS); }
  @Post('lists/import/preview') @HttpCode(200) @CanEdit('admin') listPreview(@Body() raw: unknown) { return this.db.seen(this.catalog.previewLists(raw), checked('admin', 'lists', raw)); }
  @Post('lists/import/confirm') @HttpCode(200) @CanEdit('admin') listImport(@Body() raw: unknown, @Query('digest', zod(digest)) d: string) { return this.catalog.importLists(raw, d); }
  @Post('lists/export') @HttpCode(200) @CanDo('admin', 'export') listExport() { return this.exports.request('lists', {}, `CSD_Privacy_listas_${stamp()}.csv`, CSV_MIME, { module: 'admin', action: 'lists_exported' }); }
  @Get('lists/:key/items') @CanView('admin') items(@Param('key', zod(itemList)) key: string) { return this.catalog.items(key); }
  @Post('lists/:key/items') @CanEdit('admin') addItem(@Param('key', zod(itemList)) key: string, @Body(zod(optionItemInput)) d: OptionItemInput) { return this.catalog.addItem(key, d); }
  @Put('lists/:key/order') @HttpCode(204) @CanEdit('admin') reorder(@Param('key', zod(itemList)) key: string, @Body(zod(reorderInput)) d: { ids: number[] }) { return this.catalog.reorder(key, d.ids); }
  @Put('items/:id') @CanEdit('admin') updateItem(@Id() id: number, @Body(zod(optionItemUpdate)) d: Out<typeof optionItemUpdate>) { return this.catalog.updateItem(id, d); }
  @Delete('items/:id') @HttpCode(204) @CanEdit('admin') removeItem(@Id() id: number) { return this.catalog.removeItem(id); }
  @Get('suggestions') @CanView('admin') suggestions() { return this.catalog.suggestions(); }
  @Post('suggestions/approve') @HttpCode(200) @CanEdit('admin') approve(@Body(zod(bulkIds)) d: { ids: number[] }) { return this.catalog.approve(d.ids); }
  @Post('suggestions/:id/merge') @HttpCode(204) @CanEdit('admin') merge(@Id() id: number, @Body(zod(mergeInput)) d: { targetId: number }) { return this.catalog.merge(id, d.targetId); }
  @Get('suggestions/processes') @CanView('admin') processSuggestions() { return this.catalog.processSuggestions(); }
  @Post('suggestions/processes/approve') @HttpCode(200) @CanEdit('admin') approveProcesses(@Body(zod(bulkIds)) d: { ids: number[] }) { return this.catalog.approveProcesses(d.ids); }
  @Post('suggestions/processes/:id/merge') @HttpCode(204) @CanEdit('admin') mergeProcess(@Id() id: number, @Body(zod(mergeInput)) d: { targetId: number }) { return this.catalog.mergeProcess(id, d.targetId); }
  /* Departamentos e processos */
  @Get('org') @CanView('admin') org() { return this.catalog.org(); }
  @Get('org/template') @CanEdit('admin') orgTemplate(@Res() res: Response) { template(res, 'CSD_Privacy_modelo_departamentos.csv', ORG_COLUMNS); }
  @Post('org/import/preview') @HttpCode(200) @CanEdit('admin') orgPreview(@Body() raw: unknown) { return this.db.seen(this.catalog.previewOrg(raw), checked('admin', 'org', raw)); }
  @Post('org/import/confirm') @HttpCode(200) @CanEdit('admin') orgImport(@Body() raw: unknown, @Query('digest', zod(digest)) d: string) { return this.catalog.importOrg(raw, d); }
  @Post('departments') @CanEdit('admin') addDep(@Body(zod(departmentInput)) d: { name: string }) { return this.catalog.addDepartment(d.name); }
  @Put('departments/:id') @HttpCode(204) @CanEdit('admin') renDep(@Id() id: number, @Body(zod(departmentUpdate)) d: Out<typeof departmentUpdate>) { return this.catalog.renameDepartment(id, d.name, d.version); }
  @Delete('departments/:id') @HttpCode(204) @CanEdit('admin') delDep(@Id() id: number) { return this.catalog.removeDepartment(id); }
  @Post('processes') @CanEdit('admin') addProc(@Body(zod(processInput)) d: Out<typeof processInput>) { return this.catalog.addProcess(d.name, d.departmentId); }
  @Put('processes/:id') @HttpCode(204) @CanEdit('admin') updProc(@Id() id: number, @Body(zod(processUpdate)) d: Out<typeof processUpdate>) { return this.catalog.updateProcess(id, d.name, d.departmentId, d.version); }
  @Delete('processes/:id') @HttpCode(204) @CanEdit('admin') delProc(@Id() id: number) { return this.catalog.removeProcess(id); }
  /* Campos, etapas e matriz */
  @Get('fields/:module') @CanView('admin') fields(@Param('module', zod(fieldModule)) m: FieldModule) { return this.catalog.fields(m); }
  @Put('fields/:module/:field') @HttpCode(204) @CanEdit('admin') setField(@Param('module', zod(fieldModule)) m: FieldModule, @Param('field', zod(line(40))) f: string, @Body(zod(fieldConfigInput)) d: Out<typeof fieldConfigInput>) { return this.catalog.setField(m, f, d); }
  @Post('custom-fields') @CanEdit('admin') addCustom(@Body(zod(customFieldInput)) d: Out<typeof customFieldInput>) { return this.catalog.addCustom(d); }
  @Put('custom-fields/:id') @HttpCode(204) @CanEdit('admin') setCustom(@Id() id: number, @Body(zod(customFieldUpdate)) d: Out<typeof customFieldUpdate>) { return this.catalog.setCustom(id, d); }
  @Put('steps/:module') @HttpCode(204) @CanEdit('admin') steps(@Param('module', zod(stepsModule)) m: 'inventory' | 'dpia', @Body(zod(stepLabelsInput)) d: Out<typeof stepLabelsInput>) { return this.catalog.setSteps(m, d.names, d.version); }
  @Get('matrix') @CanView('admin') matrix() { return this.catalog.matrix(); }
  @Put('matrix') @CanEdit('admin') @Reauth() setMatrix(@Body(zod(matrixUpdate)) d: Out<typeof matrixUpdate>) { return this.catalog.setMatrix(d.matrix, d.version); }
  /* Parâmetros */
  @Get('parameters/:key') @CanView('admin') param(@Param('key', zod(paramKey)) k: ParameterKey) { return this.params.withVersion(k); }
  @Put('parameters/:key') @HttpCode(204) @CanEdit('admin')
  async setParam(@Param('key', zod(paramKey)) k: ParameterKey, @Body(zod(parameterUpdate)) d: { value?: unknown; version: number }) {
    if (CRITICAL_PARAMS.includes(k) && !recentAuth((await this.params.get('security')).reauthMinutes)) throw new AppError('REAUTH_REQUIRED', 403);
    await this.security.setParam(k, d.value, d.version);
  }
  /* Perfis, grupos e pessoas */
  @Get('roles') @CanView('admin') roles() { return this.security.roles(); }
  @Post('roles') @CanEdit('admin') @Reauth() addRole(@Body(zod(roleInput)) d: RoleInput) { return this.security.saveRole(null, d); }
  @Put('roles/:id') @CanEdit('admin') @Reauth() setRole(@Id() id: number, @Body(zod(roleUpdate)) { version, ...d }: Out<typeof roleUpdate>) { return this.security.saveRole(id, d, version); }
  @Delete('roles/:id') @HttpCode(204) @CanEdit('admin') @Reauth() delRole(@Id() id: number) { return this.security.removeRole(id); }
  @Get('groups') @CanView('admin') groups() { return this.security.groups(); }
  @Put('groups') @HttpCode(204) @CanEdit('admin') @Reauth() saveGroup(@Body(zod(groupInput)) d: Out<typeof groupInput>) { return this.security.saveGroup(d); }
  @Delete('groups/:id') @HttpCode(204) @CanEdit('admin') @Reauth() delGroup(@Param('id', zod(guid)) id: string) { return this.security.removeGroup(id); }
  @Get('users') @CanView('admin') users(@Query(zod(userQuery)) q: Out<typeof userQuery>) { return this.db.seen(this.security.users(q.q, q.page, q.size), { module: 'admin', action: 'users_viewed', after: { filtered: !!q.q, page: q.page } }); }
  @Put('users/:id/active') @HttpCode(204) @CanEdit('admin') @Reauth() active(@Id() id: number, @Body(zod(userActive)) d: Out<typeof userActive>) { return this.security.setActive(id, d.active, d.version); }
  @Delete('users/:id') @HttpCode(204) @CanEdit('admin') @Reauth() erase(@Id() id: number) { return this.security.eraseUser(id); }
  /* SSO */
  @Get('sso') @CanView('admin') sso() { return this.security.sso(); }
  @Put('sso') @HttpCode(204) @CanEdit('admin') @Reauth() saveSso(@Body(zod(ssoInput)) d: SsoInput) { return this.security.saveSso(d); }
  @Post('sso/metadata') @HttpCode(200) @CanEdit('admin') @Reauth() metadata(@Body(zod(metadataFetch)) d: { url: string }) { return this.security.readMetadata(d.url); }
  @Post('sso/test') @HttpCode(200) @CanEdit('admin') @Reauth()
  async test(@Res({ passthrough: true }) res: Response) { const s = await this.security.testSso(); samlCookie(res, s.browser); return { url: s.url }; }
  @Post('sso/activate') @HttpCode(204) @CanEdit('admin') @Reauth() activate(@Body(zod(typedConfirm)) d: { confirmation: string }) { return this.security.activateSso(d.confirmation); }
  /* SIEM */
  @Get('siem') @CanView('admin') siemView() { return this.siem.view(); }
  @Put('siem') @HttpCode(204) @CanEdit('admin') @Reauth() siemSave(@Body(zod(siemInput)) d: SiemInput) { return this.siem.save(d); }
  @Post('siem/test') @HttpCode(204) @CanEdit('admin') @Reauth() siemTest() { return this.siem.test(); }
  /* Avisos por e-mail */
  @Get('mail') @CanView('admin') mailView() { return this.mail.view(); }
  @Get('mail/messages') @CanView('admin') mailHistory(@Query(zod(mailPage)) q: { page: number }) { return this.mail.history(q.page); }
  @Put('mail') @HttpCode(204) @CanEdit('admin') @Reauth() mailSave(@Body(zod(mailInput)) d: MailInput) { return this.mail.save(d); }
  @Post('mail/test') @HttpCode(204) @CanEdit('admin') @Reauth() mailTest() { return this.mail.test(); }
  /* Identidade visual */
  @Put('brand/:slot') @CanEdit('admin') @Reauth() saveLogo(@Param('slot', zod(brandSlot)) slot: BrandSlot, @Body() raw: unknown, @Query('dark', zod(z.enum(['true', 'false']))) dark: string) { return this.brand.save(slot, raw, dark === 'true'); }
  @Delete('brand/:slot') @HttpCode(204) @CanEdit('admin') @Reauth() removeLogo(@Param('slot', zod(brandSlot)) slot: BrandSlot) { return this.brand.remove(slot); }
  /* Cópia e restauração */
  @Post('backup/export/:kind') @HttpCode(200) @CanDo('admin', 'export') @Reauth()
  exportBackup(@Param('kind', zod(z.enum(['full', 'config']))) kind: 'full' | 'config') {
    return this.exports.request('backup', { kind, author: actor().userId }, `CSD_Privacy_${kind === 'full' ? 'copia_completa' : 'configuracao'}_${stamp()}.json`, JSON_MIME, { module: 'admin', action: 'backup_exported', after: { kind }, severity: 8 });
  }
  @Post('backup/export-department/:id') @HttpCode(200) @CanDo('admin', 'export')
  exportDepartment(@Id() id: number) {
    const s = actor().access.view.inventory; if (!inScope(s, id)) throw notFound();
    return this.exports.request('inventory', { scope: [id], ids: null, format: 'csv' }, `CSD_Privacy_inventario_departamento_${id}_${stamp()}.csv`, CSV_MIME, { module: 'admin', action: 'inventory_exported', entityType: 'department', entityId: id });
  }
  @Post('backup/preview') @HttpCode(200) @CanEdit('admin') @Reauth() previewBackup(@Body() raw: unknown) { return this.backup.preview(raw); }
  @Post('backup/restore') @HttpCode(200) @CanEdit('admin') @Reauth() restore(@Body() raw: unknown, @Query('confirmation', zod(confirmHeader)) c: string) { return this.backup.restore(raw, c); }
  @Post('backup/defaults') @HttpCode(204) @CanEdit('admin') @Reauth() defaults(@Body(zod(typedConfirm)) d: { confirmation: string }) { return this.backup.resetDefaults(d.confirmation); }
}

@Controller('audit')
export class AuditController {
  constructor(@Inject(AuditService) private readonly svc: AuditService, @Inject(ExportService) private readonly exports: ExportService) {}
  @Get() @CanView('audit') search(@Query(zod(auditQuery)) q: Out<typeof auditQuery>) { return this.svc.search(q); }
  @Post('verify') @HttpCode(200) @CanView('audit') verify() { return this.svc.checkChain(); }
  @Post('export') @HttpCode(200) @CanDo('audit', 'export') @Reauth()
  export(@Query(zod(auditQuery)) q: Out<typeof auditQuery>) { return this.exports.request('audit', { query: q }, `CSD_Privacy_trilha_${stamp()}.csv`, CSV_MIME, { module: 'audit', action: 'audit_exported', severity: 7 }); }
}
