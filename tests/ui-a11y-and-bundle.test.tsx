import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

function collectTsx(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsx(full, acc);
    else if (entry.name.endsWith('.tsx')) acc.push(full);
  }
  return acc;
}

function getAttrNames(node: ts.JsxOpeningLikeElement): Set<string> {
  const names = new Set<string>();
  for (const attr of node.attributes.properties) {
    if (ts.isJsxAttribute(attr)) {
      names.add(attr.name.getText());
    } else if (ts.isJsxSpreadAttribute(attr)) {
      names.add('...spread');
    }
  }
  return names;
}

function hasTextOrNonIconChild(el: ts.JsxElement): boolean {
  for (const child of el.children) {
    if (ts.isJsxText(child) && child.getText().trim().length > 0) return true;
    if (ts.isJsxExpression(child) && child.expression) {
      const txt = child.expression.getText();
      if (
        txt.includes('t(') ||
        txt.includes('label') ||
        txt.includes('name') ||
        txt.includes('?') ||
        txt.includes('||')
      ) {
        return true;
      }
      if (!/^[A-Z]/.test(txt)) return true;
    }
    if (ts.isJsxElement(child)) {
      const tag = child.openingElement.tagName.getText();
      if (tag === 'span' || tag === 'div' || tag === 'p') {
        if (hasTextOrNonIconChild(child)) return true;
      }
    }
  }
  return false;
}

describe('UI accessibility & bundle code-splitting guardians', () => {
  it('todo <button> solo-icono y todo <nav> en src/client/ tiene nombre accesible', () => {
    const root = path.resolve(process.cwd(), 'src', 'client');
    const missingButtons: string[] = [];
    const missingNavs: string[] = [];

    for (const file of collectTsx(root)) {
      const rel = path.relative(root, file).replace(/\\/g, '/');
      const src = fs.readFileSync(file, 'utf-8');
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node)) {
          const tag = node.openingElement.tagName.getText();
          const attrs = getAttrNames(node.openingElement);
          const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;

          if (
            tag === 'button' &&
            !attrs.has('aria-label') &&
            !attrs.has('aria-labelledby') &&
            !attrs.has('title') &&
            !attrs.has('...spread') &&
            !hasTextOrNonIconChild(node)
          ) {
            missingButtons.push(`${rel}:${line}`);
          }
          if (tag === 'nav' && !attrs.has('aria-label') && !attrs.has('aria-labelledby')) {
            missingNavs.push(`${rel}:${line}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(missingButtons).toEqual([]);
    expect(missingNavs).toEqual([]);
  });

  it('SessionsPage y WorkoutHistorySection cargan en diferido modales pesados y telemetría/Recharts', () => {
    const sessionsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/client/pages/SessionsPage.tsx'),
      'utf-8'
    );
    const historySrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/client/components/fitness/sessions/WorkoutHistorySection.tsx'),
      'utf-8'
    );

    expect(sessionsSrc).toMatch(/lazyWithRetry\(\(\) =>\s*import\(['"].*PostWorkoutDebriefModal/);
    expect(sessionsSrc).toMatch(/lazyWithRetry\(\(\) =>\s*import\(['"].*ExerciseLibraryPickerModal/);
    expect(historySrc).toMatch(/lazyWithRetry\(\(\) =>\s*import\(['"].*WorkoutRouteAndTelemetryPanel/);
    expect(historySrc).toContain("from '../WorkoutHrZonesBar.js'");
  });
});
