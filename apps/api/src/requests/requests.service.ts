import { Inject, Injectable } from '@nestjs/common';
import { addDays, addYears, containsHolderData, type CustomValues, daysBetween, fromDay, hasPlaceholder, type holderInput, type interactionInput, OPEN_REQUEST_STATUS, type RequestInput, type requestQuery, type RequestStatus, today, toDay } from '@csd/shared';
import type { z } from 'zod';
import { OptionsService } from '../admin/options.service.js';
import { actor } from '../core/context.js';
import { Db, mustChange, type Prisma } from '../core/db.js';
import { AppError, invalid, notFound, refuse } from '../core/errors.js';
import { Params } from '../core/params.js';
import { countItems, InventoryReader } from '../inventory/reader.js';
import { people } from '../inventory/inventory.service.js';

export const protocol = (id: number): string => `TIT-${String(id).padStart(4, '0')}`;
const open = [...OPEN_REQUEST_STATUS];
/** Troca o nome do titular nos textos livres, sem diferenciar maiúsculas nem quantidade de espaços. */
const hideName = (s: string, name: string, mask: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return words.length ? s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'), () => mask) : s;
};
const include = { link: true, nature: true, channel: true } satisfies Prisma.SubjectRequestInclude;

@Injectable()
export class RequestsService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(OptionsService) private readonly options: OptionsService, @Inject(InventoryReader) private readonly inventory: InventoryReader) {}

  /** Nome e e-mail do titular só para quem responde. Quem consulta vê que existem, sem o conteúdo. */
  private canEdit(): boolean { return actor().access.levels.requests === 2; }
  /** Endereços do Encarregado e do substituto: assinam a resposta e não são dado do titular. */
  private async officers(): Promise<string[]> { const o = await this.params.get('officer'); return [o.email, o.substituteEmail].filter(Boolean); }
  /** CPF ou e-mail em qualquer texto livre é recusado. A trilha registra a recusa, nunca o conteúdo. */
  private async noHolderData(texts: Record<string, string>, custom: CustomValues = {}, allowed: string[] = []): Promise<void> {
    const all = { ...texts, ...Object.fromEntries(Object.entries(custom).flatMap(([k, v]) => (typeof v === 'string' ? [[`custom:${k}`, v]] : v.flatMap((o) => ('text' in o ? [[`custom:${k}`, o.text]] : []))))) };
    const bad = Object.entries(all).filter(([, v]) => containsHolderData(v, allowed)).map(([field]) => ({ field, code: 'HOLDER_DATA' }));
    if (!bad.length) return;
    await this.db.log({ module: 'requests', action: 'holder_data_refused', result: 'denied', reason: bad.map((b) => b.field).join(','), severity: 5 });
    throw invalid(bad);
  }
  private summary(r: Prisma.SubjectRequestGetPayload<{ include: typeof include }>) {
    const isOpen = open.includes(r.status as RequestStatus);
    return { id: r.id, protocol: protocol(r.id), holderName: this.canEdit() ? r.holderName : null, nature: r.nature.name, status: r.status, dueDate: toDay(r.dueDate), daysLeft: isOpen ? daysBetween(today(), toDay(r.dueDate)) : null };
  }
  async list(q: z.output<typeof requestQuery>) {
    const { alertDays } = await this.params.get('requests');
    const where: Prisma.SubjectRequestWhereInput = {
      ...(q.filter === 'open' ? { status: { in: open } } : q.filter === 'done' ? { status: { notIn: open } } : {}), ...(q.status ? { status: q.status } : {}),
      ...(q.due ? { status: { in: open }, dueDate: { lte: fromDay(addDays(today(), alertDays)) } } : {}),
    };
    const [total, rows] = await Promise.all([this.db.client.subjectRequest.count({ where }), this.db.client.subjectRequest.findMany({ where, include, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], skip: (q.page - 1) * q.size, take: q.size })]);
    return { total, alertDays, items: rows.map((r) => this.summary(r)) };
  }
  async stats() {
    const { alertDays } = await this.params.get('requests'), c = this.db.client.subjectRequest;
    const [n, due] = await Promise.all([c.count({ where: { status: { in: open } } }), c.count({ where: { status: { in: open }, dueDate: { lte: fromDay(addDays(today(), alertDays)) } } })]);
    return { open: n, due, alertDays };
  }
  async detail(id: number) {
    const r = await this.db.client.subjectRequest.findUnique({ where: { id }, include: { ...include, interactions: { orderBy: { id: 'asc' } } } });
    if (!r) throw notFound();
    const [p, officer, custom, names] = await Promise.all([this.params.get('requests'), this.params.get('officer'), this.options.customOf('request', [id]), people(this.db.client, [...r.interactions.map((i) => i.actorId), r.identityConfirmedBy])]);
    const { access } = actor(), edit = this.canEdit(), isOpen = open.includes(r.status as RequestStatus);
    const where = await this.inventory.load(access.view.inventory, { options: { some: { field: 'subjects', itemId: r.linkId } } }, this.db.client, { fields: ['systems'] });
    const vars: Record<string, string> = { protocolo: protocol(r.id), natureza: r.nature.name.toLocaleLowerCase('pt-BR'), encarregado: officer.name, email: officer.email, titular: r.holderName };
    // O nome também aparece na saudação das respostas registradas.
    const seen = (s: string) => (edit ? s : hideName(s, r.holderName, '[titular]'));
    return {
      ...this.summary(r), version: r.version, link: { id: r.linkId, name: r.link.name }, channel: r.channel.name, receivedAt: toDay(r.receivedAt), description: seen(r.description), evidenceRef: seen(r.evidenceRef), holderEmail: edit ? r.holderEmail : null, holderUntil: !isOpen && (r.holderName || r.holderEmail) ? addYears(toDay(r.interactions.at(-1)?.createdAt ?? r.createdAt), p.holderRetentionYears) : null, officerEmails: edit ? await this.officers() : [], alertDays: p.alertDays,
      identity: r.identityConfirmedAt ? { at: r.identityConfirmedAt, by: names.get(r.identityConfirmedBy ?? 0) ?? null } : null, requireIdentity: p.requireIdentity, custom: (custom.get(id) ?? []).map((c) => ({ ...c, text: c.text && seen(c.text) })),
      interactions: r.interactions.map((i) => ({ kind: i.kind, text: seen(i.text), evidenceRef: seen(i.evidenceRef), at: i.createdAt, by: i.actorId ? (names.get(i.actorId) ?? null) : null })),
      locate: { systems: countItems(where, 'systems'), activities: where.map((a) => ({ id: a.id, name: a.name, process: a.processName })), departments: [...new Set(where.map((a) => a.departmentName))] },
      // Campo sem cadastro fica no texto, e o registro é recusado até ele ser preenchido.
      template: !edit ? '' : p.replyTemplate.replace(/\{(protocolo|natureza|titular|encarregado|email)\}/g, (all, k: string) => vars[k] || all),
      can: { edit, editHolder: edit && isOpen, confirmIdentity: edit && !r.identityConfirmedAt && isOpen, reply: edit && (!!r.identityConfirmedAt || !p.requireIdentity), close: edit && r.status === 'ANSWERED' },
    };
  }

  async create(d: RequestInput, key?: string): Promise<{ id: number }> {
    if (d.receivedAt > today()) throw invalid([{ field: 'receivedAt', code: 'INVALID' }]);
    await this.noHolderData({ holderName: d.holderName, description: d.description, evidenceRef: d.evidenceRef }, d.custom);
    const { userId } = actor();
    return this.db.once(key, userId, async (tx, log) => {
      const [p, cfg] = await Promise.all([this.params.get('requests', tx), this.options.formConfig('requests', tx)]);
      const missing = cfg.custom.filter((c) => c.active && c.required && !d.custom[String(c.id)]?.length);
      if (missing.length) throw invalid(missing.map((c) => ({ field: `custom:${c.id}`, code: 'REQUIRED' })));
      const pick = async (list: string, field: string, id: number) => (await this.options.resolve(tx, log, list, field, [{ id }], [], false))[0]!;
      const linkId = await pick('subjects', 'link', d.linkId), natureId = await pick('requestNatures', 'nature', d.natureId), channelId = await pick('requestChannels', 'channel', d.channelId);
      const r = await tx.subjectRequest.create({ data: {
        holderName: d.holderName, holderEmail: d.holderEmail, linkId, natureId, channelId, receivedAt: fromDay(d.receivedAt), dueDate: fromDay(addDays(d.receivedAt, p.dueDays)), description: d.description, evidenceRef: d.evidenceRef, createdBy: userId,
        interactions: { create: { kind: 'CREATED', actorId: userId } },
      } });
      await this.options.saveCustom(tx, 'requests', 'request', r.id, d.custom, cfg);
      log({ module: 'requests', action: 'request_created', entityType: 'subject_request', entityId: r.id, after: { linkId, natureId, channelId, receivedAt: d.receivedAt, dueDate: toDay(r.dueDate) } });
      return { id: r.id };
    });
  }
  /** Corrige nome ou e-mail enquanto a solicitação está em aberto. Trocar o e-mail desfaz a confirmação de identidade: ela valia para o endereço anterior. */
  async updateHolder(id: number, d: z.output<typeof holderInput>): Promise<{ id: number }> {
    await this.noHolderData({ holderName: d.holderName });
    const { userId } = actor();
    return this.db.tx(async (tx, log) => {
      const r = await tx.subjectRequest.findUnique({ where: { id } });
      if (!r) throw notFound();
      if (!open.includes(r.status as RequestStatus)) throw new AppError('CONFLICT', 409);
      const fields = (['holderName', 'holderEmail'] as const).filter((f) => r[f] !== d[f]), reset = !!r.identityConfirmedAt && r.holderEmail.toLowerCase() !== d.holderEmail.toLowerCase();
      if (!fields.length) return { id };
      mustChange(await tx.subjectRequest.updateMany({ where: { id, version: d.version, status: r.status }, data: { holderName: d.holderName, holderEmail: d.holderEmail, ...(reset ? { identityConfirmedAt: null, identityConfirmedBy: null } : {}), version: { increment: 1 } } }));
      await tx.subjectInteraction.create({ data: { requestId: id, kind: 'HOLDER_UPDATED', actorId: userId } });
      log({ module: 'requests', action: 'request_holder_updated', entityType: 'subject_request', entityId: id, after: { fields, identityReset: reset }, severity: 5 });
      return { id };
    });
  }
  /**
   * Remove nome e e-mail do titular depois do prazo de guarda, contado da última movimentação. Solicitação em aberto nunca entra.
   * O protocolo, as datas e os textos continuam, com o nome trocado por "[titular removido]".
   */
  async purgeHolders(): Promise<number> {
    const { holderRetentionYears } = await this.params.get('requests'), limit = fromDay(addDays(addYears(today(), -holderRetentionYears), 1)), MASK = '[titular removido]';
    const where = { status: { notIn: open }, OR: [{ holderName: { not: '' } }, { holderEmail: { not: '' } }], createdAt: { lt: limit }, interactions: { none: { createdAt: { gte: limit } } } } satisfies Prisma.SubjectRequestWhereInput;
    let done = 0;
    for (const { id } of await this.db.client.subjectRequest.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } })) {
      done += await this.db.tx(async (tx, log) => {
        const r = await tx.subjectRequest.findFirst({ where: { ...where, id }, include: { interactions: true } });
        if (!r) return 0;
        const clean = (s: string) => hideName(s, r.holderName, MASK);
        // Alguém reabriu no mesmo instante: fica para a próxima rotina, que confere tudo de novo.
        if (!(await tx.subjectRequest.updateMany({ where: { id, version: r.version }, data: { holderName: '', holderEmail: '', description: clean(r.description), evidenceRef: clean(r.evidenceRef), version: { increment: 1 } } })).count) return 0;
        for (const i of r.interactions) if (clean(i.text) !== i.text || clean(i.evidenceRef) !== i.evidenceRef) await tx.subjectInteraction.update({ where: { id: i.id }, data: { text: clean(i.text), evidenceRef: clean(i.evidenceRef) } });
        for (const c of await tx.customValue.findMany({ where: { entityType: 'request', entityId: id, text: { not: null } } })) if (clean(c.text!) !== c.text) await tx.customValue.update({ where: { id: c.id }, data: { text: clean(c.text!) } });
        await tx.subjectInteraction.create({ data: { requestId: id, kind: 'HOLDER_REMOVED' } });
        log({ module: 'requests', action: 'request_holder_removed', actorType: 'system', entityType: 'subject_request', entityId: id, reason: 'retention', after: { years: holderRetentionYears }, severity: 5 });
        return 1;
      });
    }
    return done;
  }
  async confirmIdentity(id: number, version: number): Promise<{ id: number }> {
    const { userId } = actor();
    return this.db.tx(async (tx, log) => {
      const r = await tx.subjectRequest.findUnique({ where: { id } });
      if (!r) throw notFound();
      if (r.identityConfirmedAt || !open.includes(r.status as RequestStatus)) throw new AppError('CONFLICT', 409);
      mustChange(await tx.subjectRequest.updateMany({ where: { id, version, identityConfirmedAt: null }, data: { identityConfirmedAt: new Date(), identityConfirmedBy: userId, status: 'IN_ANALYSIS', version: { increment: 1 } } }));
      await tx.subjectInteraction.create({ data: { requestId: id, kind: 'IDENTITY_CONFIRMED', actorId: userId } });
      log({ module: 'requests', action: 'request_identity_confirmed', entityType: 'subject_request', entityId: id, before: { status: r.status }, after: { status: 'IN_ANALYSIS' } });
      return { id };
    });
  }
  async interact(id: number, d: z.output<typeof interactionInput>): Promise<{ id: number; reopened: boolean }> {
    await this.noHolderData({ text: d.text, evidenceRef: d.evidenceRef }, {}, await this.officers());
    const { userId } = actor(), reply = d.kind === 'COMPANY_REPLY';
    if (reply && hasPlaceholder(d.text)) throw invalid([{ field: 'text', code: 'PLACEHOLDER' }]);
    return this.db.tx(async (tx, log) => {
      const r = await tx.subjectRequest.findUnique({ where: { id } }), p = await this.params.get('requests', tx);
      if (!r) throw notFound();
      if (reply && p.requireIdentity && !r.identityConfirmedAt) throw refuse('IDENTITY_REQUIRED');
      const reopened = !reply && !open.includes(r.status as RequestStatus);
      const data = reply ? { status: 'ANSWERED' } : reopened ? { status: 'IN_ANALYSIS', dueDate: fromDay(addDays(today(), p.dueDays)) } : {};
      mustChange(await tx.subjectRequest.updateMany({ where: { id, version: d.version }, data: { ...data, version: { increment: 1 } } }));
      await tx.subjectInteraction.create({ data: { requestId: id, kind: d.kind, text: d.text, evidenceRef: d.evidenceRef, actorId: userId } });
      if (reopened) await tx.subjectInteraction.create({ data: { requestId: id, kind: 'REOPENED', actorId: userId } });
      log({ module: 'requests', action: reply ? 'request_answered' : reopened ? 'request_reopened' : 'request_statement', entityType: 'subject_request', entityId: id, before: { status: r.status, dueDate: toDay(r.dueDate) }, after: { status: data.status ?? r.status, dueDate: toDay('dueDate' in data && data.dueDate ? data.dueDate : r.dueDate) } });
      return { id, reopened };
    });
  }
  async close(id: number, version: number): Promise<{ id: number }> {
    const { userId } = actor();
    return this.db.tx(async (tx, log) => {
      const r = await tx.subjectRequest.findUnique({ where: { id } });
      if (!r) throw notFound();
      if (r.status !== 'ANSWERED') throw refuse('NOT_ANSWERED');
      mustChange(await tx.subjectRequest.updateMany({ where: { id, version, status: 'ANSWERED' }, data: { status: 'CLOSED', version: { increment: 1 } } }));
      await tx.subjectInteraction.create({ data: { requestId: id, kind: 'CLOSED', actorId: userId } });
      log({ module: 'requests', action: 'request_closed', entityType: 'subject_request', entityId: id, before: { status: 'ANSWERED' }, after: { status: 'CLOSED' } });
      return { id };
    });
  }
}
