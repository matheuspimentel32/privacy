import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests', fullyParallel: false, timeout: 45_000, expect: { timeout: 7_000 }, workers: 3, retries: 0, reporter: [['list']], forbidOnly: !!process.env.CI,
  use: { baseURL: 'http://localhost:3200', actionTimeout: 8_000, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', viewport: { width: 1366, height: 900 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'jornada', testMatch: /jornada/ }, { name: 'telas', testMatch: /telas/, fullyParallel: true, dependencies: ['jornada'] }, { name: 'preparo', testMatch: /owasp\.setup/, dependencies: ['telas'] }, { name: 'owasp', testMatch: /3-owasp/, fullyParallel: true, dependencies: ['preparo'] }, { name: 'instalacao', testMatch: /root/, use: { baseURL: 'http://localhost:3201' } }],
  webServer: [['', 3200], ['root', 3201]].map(([arg, port]) => ({ command: `node server.mjs ${arg}`, url: `http://localhost:${port}/api/health`, timeout: 90_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 } })),
});
