import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dictionaries } from '@csd/shared';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src', import.meta.url)), pt = dictionaries['pt-BR'];
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
/** Nomes próprios e siglas que não se traduzem. */
const FIXED = new Set(['CSD BR', 'CSD Privacy', '[RESTRITO | RESTRICTED]', 'Português', 'English']);
const VISIBLE = new Set(['title', 'placeholder', 'alt', 'aria-label', 'label', 'hint', 'help']);
export function scan(name: string, code: string): { fixed: string[]; missing: string[]; keys: number } {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS), out = { fixed: [] as string[], missing: [] as string[], keys: 0 };
  const text = (s: string, n: ts.Node) => { const v = s.trim(); if (/\p{L}{2,}/u.test(v) && !FIXED.has(v)) out.fixed.push(`${name}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${v}`); };
  const literals = (n: ts.Expression): string[] => ts.isStringLiteralLike(n) ? [n.text] : ts.isConditionalExpression(n) ? [...literals(n.whenTrue), ...literals(n.whenFalse)] : [];
  const visit = (n: ts.Node): void => {
    if (ts.isJsxText(n)) text(n.text, n);
    if (ts.isJsxExpression(n) && n.expression && ts.isStringLiteralLike(n.expression) && !ts.isJsxAttribute(n.parent)) text(n.expression.text, n);
    if (ts.isJsxAttribute(n) && VISIBLE.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer)) text(n.initializer.text, n);
    if (ts.isCallExpression(n) && n.expression.getText() === 't' && n.arguments[0]) for (const k of literals(n.arguments[0])) { out.keys++; if (!(k in pt)) out.missing.push(`${name} ${k}`); }
    ts.forEachChild(n, visit);
  };
  visit(file); return out;
}
describe('textos da tela', () => {
  const all = files.map((f) => scan(f, readFileSync(join(src, f), 'utf8')));
  it('nenhum texto fixo no código', () => { expect(all.flatMap((r) => r.fixed)).toEqual([]); });
  it('toda chave usada existe', () => { expect(all.flatMap((r) => r.missing)).toEqual([]); expect(all.reduce((n, r) => n + r.keys, 0)).toBeGreaterThan(300); });
  it('a conferência acusa texto fixo e chave ausente', () => {
    const r = scan('x.tsx', "const a = <p title=\"Fixo um\">Fixo dois{t('nao.existe')}</p>;"); expect(r.fixed).toHaveLength(2); expect(r.missing).toEqual(['x.tsx nao.existe']);
  });
  it('sem HTML cru nem dados de acesso guardados no navegador', () => { for (const f of files) { const c = readFileSync(join(src, f), 'utf8'); expect(c, f).not.toMatch(/dangerouslySetInnerHTML|innerHTML|document\.cookie/); } });
});
