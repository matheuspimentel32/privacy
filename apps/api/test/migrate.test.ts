import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, prismaEnv, requireVerified } from '../src/cli/migrate.js';

const dir = mkdtempSync(join(tmpdir(), 'csd-tls-')), file = (n: string) => join(dir, n);
/** Certificado fictício para "localhost", criado na hora. */
const cert = (n: string) => execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', file(`${n}.key`), '-out', file(`${n}.pem`)], { stdio: 'ignore' });
/** Responde como um PostgreSQL com TLS e conta quem aceitou o certificado. Fica em outra linha de execução: a migração bloqueia esta. */
const SERVER = `
const { parentPort, workerData: w } = require('node:worker_threads'), { TLSSocket } = require('node:tls'), hits = new Int32Array(w.hits);
const s = require('node:net').createServer((c) => { c.on('error', () => {}); c.once('data', () => { c.write('S'); const t = new TLSSocket(c, { isServer: true, key: w.key, cert: w.cert }); t.on('error', () => {}); t.on('secure', () => { Atomics.add(hits, 0, 1); t.destroy(); }); }); });
s.listen(0, '127.0.0.1', () => parentPort.postMessage(s.address().port));`;
const hits = new Int32Array(new SharedArrayBuffer(4)), trusted = (): number => Atomics.exchange(hits, 0, 0);
let server: Worker, port = 0;
beforeAll(async () => {
  cert('banco'); cert('outra'); server = new Worker(SERVER, { eval: true, workerData: { hits: hits.buffer, key: readFileSync(file('banco.key')), cert: readFileSync(file('banco.pem')) } });
  port = await new Promise<number>((ok, no) => { server.once('message', ok); server.once('error', no); });
});
afterAll(async () => { await server.terminate(); rmSync(dir, { recursive: true, force: true }); });
const url = (ca: string, host = 'localhost') => `postgresql://dono:x@${host}:${port}/privacy?sslmode=verify-full&sslrootcert=${file(ca)}`;

describe('migração do banco', () => {
  it('não conversa com servidor de certificado desconhecido ou com outro nome', async () => {
    for (const u of [url('outra.pem'), url('banco.pem', '127.0.0.1')]) { await expect(migrate(u, 'csd_app')).rejects.toThrow(); expect(trusted(), u).toBe(0); }
    // Com a autoridade certa, a conexão segura é aceita: o teste acima falha pelo motivo certo.
    await expect(migrate(url('banco.pem'), 'csd_app')).rejects.toThrow(); expect(trusted()).toBeGreaterThan(0);
  });
  it('verify-full vira a opção estrita, e a senha e o banco continuam os mesmos', () => {
    const e = prismaEnv('postgresql://dono:a%40b@banco.example:5432/privacy?sslmode=verify-full&sslrootcert=/ca.pem'), u = new URL(e.MIGRATION_DATABASE_URL!); expect(e.SSL_CERT_FILE).toBe('/ca.pem'); expect(u.password).toBe('a%40b'); expect(u.pathname).toBe('/privacy'); expect(Object.fromEntries(u.searchParams)).toEqual({ sslmode: 'require', sslaccept: 'strict' });
    expect(prismaEnv('postgresql://dono:x@localhost/privacy')).toEqual({ MIGRATION_DATABASE_URL: 'postgresql://dono:x@localhost/privacy' });
  });
  it('banco em outro servidor exige verify-full', () => { for (const q of ['', '?sslmode=require', '?sslmode=disable']) expect(() => requireVerified(`postgresql://dono:x@banco.example/privacy${q}`)).toThrow('verify-full'); requireVerified('postgresql://dono:x@banco.example/privacy?sslmode=verify-full'); requireVerified('postgresql://dono:x@localhost/privacy'); });
});
