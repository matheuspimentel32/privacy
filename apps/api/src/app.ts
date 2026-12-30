import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AuditService } from './admin/audit.service.js';
import { BrandService } from './admin/brand.service.js';
import { BackupService } from './admin/backup.service.js';
import { CatalogService } from './admin/catalog.service.js';
import { OptionsService } from './admin/options.service.js';
import { SecurityService } from './admin/security.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AccessGuard } from './auth/guard.js';
import { RootService } from './auth/root.service.js';
import { SamlService } from './auth/saml.service.js';
import { SessionService } from './auth/session.service.js';
import { AdminController, AuditController, DossierController, DpiaController, InventoryController, LookupController, RequestsController, SystemController } from './controllers.js';
import { CryptoService } from './core/crypto.js';
import { Db } from './core/db.js';
import { ENV, type Env } from './core/env.js';
import { contextMiddleware, ErrorFilter } from './core/http.js';
import { Refusals } from './core/refusals.js';
import { errorInfo, logger } from './core/logger.js';
import { Params } from './core/params.js';
import { DashboardService } from './dashboard/dashboard.service.js';
import { DossierService } from './dossier/dossier.service.js';
import { DpiaService } from './dpia/dpia.service.js';
import { DpiaLink } from './dpia/link.js';
import { ExportService } from './exports/export.service.js';
import { Reports } from './exports/reports.js';
import { Storage } from './exports/storage.js';
import { ImportService } from './inventory/import.service.js';
import { InventoryService } from './inventory/inventory.service.js';
import { InventoryReader } from './inventory/reader.js';
import { JobsService } from './jobs/jobs.service.js';
import { LookupService } from './lookup/lookup.service.js';
import { MailOccasions } from './mail/occasions.js';
import { MailService } from './mail/mail.service.js';
import { RequestsService } from './requests/requests.service.js';
import { SiemService } from './siem/siem.service.js';

export const CONTROLLERS = [SystemController, AuthController, InventoryController, LookupController, DpiaController, RequestsController, AdminController, AuditController, DossierController];
@Module({})
export class AppModule {
  static with(env: Env): DynamicModule {
    return {
      module: AppModule, controllers: CONTROLLERS,
      providers: [{ provide: ENV, useValue: env }, { provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_FILTER, useClass: ErrorFilter }, Db, Refusals, CryptoService, Params, SessionService, SamlService, RootService, OptionsService, CatalogService, SecurityService,
        BackupService, BrandService, AuditService, InventoryReader, InventoryService, ImportService, LookupService, DpiaLink, DpiaService, RequestsService, MailOccasions, MailService, DashboardService, Storage, ExportService, Reports, DossierService, SiemService, JobsService],
    };
  }
}

export async function createApp(env: Env): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(env), { bodyParser: false, logger: false, abortOnError: false });
  app.disable('x-powered-by');
  // Só confia no X-Forwarded-For vindo do balanceador informado.
  app.set('trust proxy', env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((x) => x.trim()) : false);
  app.use(contextMiddleware);
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'"], connectSrc: ["'self'"], formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"] } },
    strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true }, xFrameOptions: { action: 'deny' }, referrerPolicy: { policy: 'no-referrer' }, crossOriginOpenerPolicy: { policy: 'same-origin' }, crossOriginResourcePolicy: { policy: 'same-origin' },
  }));
  app.use((_: Request, res: Response, next: NextFunction) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'); next(); });
  app.use('/api', (_: Request, res: Response, next: NextFunction) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/api/auth/saml/acs', express.urlencoded({ extended: false, limit: '600kb', parameterLimit: 10 }));
  app.use('/api/admin/backup', express.raw({ type: 'application/octet-stream', limit: '50mb' }));
  app.use('/api/dossiers', express.raw({ type: 'application/pdf', limit: '30mb' }));
  app.use('/api/admin/brand', express.raw({ type: 'image/png', limit: '512kb' }));
  app.use('/api', express.raw({ type: 'text/csv', limit: '2100kb' }));
  app.use('/api', express.json({ limit: '1mb', strict: true }));
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  if (env.WEB_DIST) {
    const dist = resolve(env.WEB_DIST), index = join(dist, 'index.html');
    if (!existsSync(index)) throw new Error('WEB_DIST sem index.html');
    app.use(express.static(dist, { index: false, maxAge: '1h', dotfiles: 'ignore' }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (!['GET', 'HEAD'].includes(req.method) || req.path.startsWith('/api')) { next(); return; }
      res.setHeader('Cache-Control', 'no-store'); res.sendFile(index);
    });
  }
  return app;
}
export async function start(env: Env): Promise<NestExpressApplication> {
  const app = await createApp(env);
  await app.listen(env.PORT);
  const server = app.getHttpServer() as import('node:http').Server;
  server.requestTimeout = 200_000; server.headersTimeout = 20_000;
  // Última barreira: erro fora de qualquer requisição derruba o processo de forma registrada, e o orquestrador sobe outro.
  const crash = (e: unknown): void => {
    logger.fatal({ err: errorInfo(e) }, 'erro sem tratamento');
    const end = setTimeout(() => process.exit(1), 3_000);
    void app.get(Db).log({ module: 'system', action: 'system_crashed', actorType: 'system', result: 'error', reason: errorInfo(e).type, severity: 9 }).catch(() => undefined).finally(() => { clearTimeout(end); process.exit(1); });
  };
  process.on('uncaughtException', crash); process.on('unhandledRejection', crash);
  logger.info({ port: env.PORT, environment: env.APP_ENV }, 'sistema iniciado');
  return app;
}
