import { Inject, Injectable } from '@nestjs/common';
import { addDays, containsHolderData, type CustomValues, daysBetween, fromDay, hasPlaceholder, type interactionInput, OPEN_REQUEST_STATUS, type RequestInput, type requestQuery, type RequestStatus, today, toDay } from '@csd/shared';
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
const include = { link: true, nature: true, channel: true } satisfies Prisma.SubjectRequestInclude;

@Injectable()
export class RequestsService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(OptionsService) private readonly options: OptionsService, @Inject(InventoryReader) private readonly inventory: InventoryReader) {}

  /** CPF ou e-mail em qualquer texto livre é recusado. A trilha registra a recusa, nunca o conteúdo. */
  private async noHolderData(texts: Record<string, string>, custom: CustomValues = {}): Promise<void> {
    const all = { ...texts, ...Object.fromEntries(Object.entries(custom).flatMap(([k, v]) => (typeof v === 'string' ? [[`custom:${k}`, v]] : v.flatMap((o) => ('text' in o ? [[`custom:${k}`, o.text]] : []))))) };
    const bad = Object.entries(all).filter(([, v]) => containsHolderData(v)).map(([field]) => ({ field, code: 'HOLDER_DATA' }));
    if (!bad.length) return;
    await this.db.log({ module: 'requests', action: 'holder_data_refused', result: 'denied', reason: bad.map((b) => b.field).join(','), severity: 5 });
    throw invalid(bad);
  }
  private summary(r: Prisma.SubjectRequestGetPayload<{ include: typeof include }>) {
    const isOpen = open.includes(r.status as RequestStatus);
    return { id: r.id, protocol: protocol(r.id), holderReference: r.holderReference, nature: r.nature.name, status: r.status, dueDate: toDay(r.dueDate), daysLeft: isOpen ? daysBetween(today(), toDay(r.dueDate)) : null };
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
    const { access } = actor(), edit = access.levels.requests === 2, isOpen = open.includes(r.status as RequestStatus);
    const where = await this.inventory.load(access.view.inventory, { options: { some: { field: 'subjects', itemId: r.linkId } } });
    const vars: Record<string, string> = { protocolo: protocol(r.id), natureza: r.nature.name.toLocaleLowerCase('pt-BR'), encarregado: officer.name, email: officer.email };
    return {
      ...this.summary(r), version: r.version, link: { id: r.linkId, name: r.link.name }, channel: r.channel.name, receivedAt: toDay(r.receivedAt), description: r.description, evidenceRef: r.evidenceRef, alertDays: p.alertDays,
      identity: r.identityConfirmedAt ? { at: r.identityConfirmedAt, by: names.get(r.identityConfirmedBy ?? 0) ?? null } : null, requireIdentity: p.requireIdentity, custom: custom.get(id) ?? [],
      interactions: r.interactions.map((i) => ({ kind: i.kind, text: i.text, evidenceRef: i.evidenceRef, at: i.createdAt, by: i.actorId ? (names.get(i.actorId) ?? null) : null })),
      locate: { systems: countItems(where, 'systems'), activities: where.map((a) => ({ id: a.id, name: a.name, process: a.processName })), departments: [...new Set(where.map((a) => a.departmentName))] },
      // {encarregado} e {email} sem cadastro ficam no texto, e o registro é recusado até serem preenchidos.
      template: p.replyTemplate.replace(/\{(protocolo|natureza|encarregado|email)\}/g, (all, k: string) => vars[k] || all),
      can: { edit, confirmIdentity: edit && !r.identityConfirmedAt && isOpen, reply: edit && (!!r.identityConfirmedAt || !p.requireIdentity), close: edit && r.status === 'ANSWERED' },
    };
  }

  async create(d: RequestInput, key?: string): Promise<{ id: number }> {
    if (d.receivedAt > today()) throw invalid([{ field: 'receivedAt', code: 'INVALID' }]);
    await this.noHolderData({ holderReference: d.holderReference, description: d.description, evidenceRef: d.evidenceRef }, d.custom);
    const { userId } = actor();
    return this.db.once(key, userId, async (tx, log) => {
      const [p, cfg] = await Promise.all([this.params.get('requests', tx), this.options.formConfig('requests', tx)]);
      const missing = cfg.custom.filter((c) => c.active && c.required && !d.custom[String(c.id)]?.length);
      if (missing.length) throw invalid(missing.map((c) => ({ field: `custom:${c.id}`, code: 'REQUIRED' })));
      const pick = async (list: string, field: string, id: number) => (await this.options.resolve(tx, log, list, field, [{ id }], [], false))[0]!;
      const linkId = await pick('subjects', 'link', d.linkId), natureId = await pick('requestNatures', 'nature', d.natureId), channelId = await pick('requestChannels', 'channel', d.channelId);
      const r = await tx.subjectRequest.create({ data: {
        holderReference: d.holderReference, linkId, natureId, channelId, receivedAt: fromDay(d.receivedAt), dueDate: fromDay(addDays(d.receivedAt, p.dueDays)), description: d.description, evidenceRef: d.evidenceRef, createdBy: userId,
        interactions: { create: { kind: 'CREATED', actorId: userId } },
      } });
      await this.options.saveCustom(tx, 'requests', 'request', r.id, d.custom, cfg);
      log({ module: 'requests', action: 'request_created', entityType: 'subject_request', entityId: r.id, after: { linkId, natureId, channelId, receivedAt: d.receivedAt, dueDate: toDay(r.dueDate) } });
      return { id: r.id };
    });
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
    await this.noHolderData({ text: d.text, evidenceRef: d.evidenceRef });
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
