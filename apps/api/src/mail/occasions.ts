import { Inject, Injectable } from '@nestjs/common';
import { ACCEPTANCE_WARNING_DAYS, addDays, businessDaysBetween, daysBetween, DRAFT_STALLED_DAYS, fromDay, type MailType, OPEN_REQUEST_STATUS, today, toDay } from '@csd/shared';
import type { Access } from '../auth/access.js';
import { requestContext, type SessionInfo } from '../core/context.js';
import { Db } from '../core/db.js';
import { Params } from '../core/params.js';
import { DpiaService } from '../dpia/dpia.service.js';
import { dpiaIn } from '../dpia/link.js';
import { InventoryReader } from '../inventory/reader.js';
import { protocol } from '../requests/requests.service.js';

/** Aviso que cabe a uma pessoa agora. `key` muda quando ele deve sair de novo. `now`: sai na hora, sem esperar o e-mail diário. */
export interface Occasion { type: MailType; ref: string; key: string; now: boolean; code: string; due: string | null; path: string }
const REMINDER = 3;

@Injectable()
export class MailOccasions {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(DpiaService) private readonly dpias: DpiaService, @Inject(InventoryReader) private readonly reader: InventoryReader) {}

  /** As mesmas regras de acesso das telas, com a permissão de agora. Nada aqui lê nome, e-mail ou pedido de titular. */
  of(userId: number, access: Access): Promise<Occasion[]> {
    return requestContext.run({ requestId: '', ip: '', userAgent: '', method: '', route: '', session: { userId } as SessionInfo, access }, () => this.list(userId, access));
  }
  private async list(userId: number, access: Access): Promise<Occasion[]> {
    const c = this.db.client, now = today(), out: Occasion[] = [], { levels, caps } = access;
    const add = (type: MailType, ref: string, stamp: string | number, immediate: boolean, code: string, due: string | null, path: string) => out.push({ type, ref, key: `${type}:${ref}:${stamp}`, now: immediate, code, due, path });
    if (levels.requests === 2) {
      const { alertDays } = await this.params.get('requests');
      for (const r of await c.subjectRequest.findMany({ where: { status: { in: [...OPEN_REQUEST_STATUS] }, dueDate: { lte: fromDay(addDays(now, alertDays)) } }, select: { id: true, dueDate: true }, orderBy: { dueDate: 'asc' } })) {
        // Antes do prazo, uma vez. No dia, uma vez. Vencida, todo dia.
        const due = toDay(r.dueDate), left = daysBetween(now, due); add('requestDue', String(r.id), `${due}:${left > 0 ? 'antes' : now}`, false, protocol(r.id), due, `/titulares/${r.id}`);
      }
    }
    if (levels.dpia) {
      const seen = dpiaIn(access.view.dpia), at = (id: number) => [`DPIA nº ${id}`, `/dpias/${id}`] as const;
      if (caps.approveDpia || caps.analyzeRisk || caps.acceptRisk) for (const d of await this.dpias.staged()) {
        const type = d.can.decide ? 'dpiaPending' : d.can.analyze ? 'riskAnalysis' : d.can.accept ? 'riskAcceptance' : null, [code, path] = at(d.id);
        if (type) { const n = Math.floor(businessDaysBetween(today(d.since), now) / REMINDER); add(type, String(d.id), `${d.since.getTime()}:${n}`, n === 0, code, null, path); }
      }
      for (const d of await this.dpias.accepted()) {
        const left = d.reassessDays, [code, path] = at(d.id); if (left === null || left > ACCEPTANCE_WARNING_DAYS || !(caps.analyzeRisk || caps.approveDpia || d.acceptedBy === userId)) continue;
        add('acceptanceDue', String(d.id), `${d.reassessOn}:${left <= 0 ? 0 : left <= 7 ? 7 : ACCEPTANCE_WARNING_DAYS}`, false, code, d.reassessOn, path);
      }
      for (const d of await c.dpia.findMany({ where: { AND: [seen], current: true, status: 'DRAFT', createdBy: userId }, select: { id: true, updatedAt: true } })) if (daysBetween(today(d.updatedAt), now) >= DRAFT_STALLED_DAYS) add('dpiaDraft', String(d.id), d.updatedAt.getTime(), false, at(d.id)[0], null, at(d.id)[1]);
    }
    // A devolução avisa quem fez o envio, como dentro do sistema: se essa pessoa saiu, avisa quem pode corrigir.
    const active = new Set((await c.appUser.findMany({ where: { active: true, deletedAt: null }, select: { id: true } })).map((u) => u.id)), mine = (author: number | null) => author === userId || author === null || !active.has(author);
    if (levels.dpia === 2) for (const d of await c.dpia.findMany({ where: { AND: [dpiaIn(access.edit.dpia)], current: true, status: 'RETURNED' }, select: { id: true, version: true, submittedBy: true } })) if (mine(d.submittedBy)) add('returned', `d${d.id}`, d.version, true, `DPIA nº ${d.id}`, null, `/dpias/${d.id}`);
    if (levels.inventory === 2) for (const a of await this.reader.due(access.edit.inventory)) if (a.status === 'RETURNED' && mine(a.editedBy)) add('returned', `a${a.id}`, a.version, true, `Atividade nº ${a.id}`, null, `/inventario/${a.id}`);
    if (levels.inventory && caps.reviewInventory) {
      const { reviewWarningDays } = await this.params.get('deadlines');
      for (const a of await this.reader.due(access.view.inventory)) if (a.status !== 'RETURNED' && a.expiresInDays !== null && a.expiresInDays <= reviewWarningDays) add('reviewDue', String(a.id), `${a.reviewedAt}${a.expiresInDays < 0 ? 'v' : ''}`, false, `Atividade nº ${a.id}`, addDays(now, a.expiresInDays), `/inventario/${a.id}`);
    }
    return out;
  }
}
