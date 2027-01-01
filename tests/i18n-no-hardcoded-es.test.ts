import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import esJson from '../src/client/i18n/locales/es.json';

const CLIENT_ROOT = path.resolve(process.cwd(), 'src/client');
const I18N_KEYS = new Set<string>(Object.keys(esJson));

/**
 * Módulos de infraestructura i18n / formateo bilingüe que definen intencionadamente
 * tablas paralelas ES + EN o patrones léxicos del glosario.
 * Prohibido añadir páginas o componentes de UI aquí.
 */
const BILINGUAL_INFRA_FILES = new Set<string>([
  'src/client/i18n/index.ts',
  'src/client/i18n/types.ts',
  'src/client/i18n/domain-labels.ts',
  'src/client/lib/glossary.ts',
  'src/client/lib/fitness-constants.ts',
  'src/client/lib/synergy-format.ts',
  'src/client/components/DateInput.tsx',
  'src/client/components/health-coach/period-utils.ts',
  'src/client/components/health-coach/stream-utils.ts',
  'src/client/components/wrapped/WrappedPosterCanvas.ts',
  'src/client/components/wrapped/WrappedAthleticCardCanvas.ts',
  'src/client/components/fitness/routes/route-display-helpers.tsx',
]);

/** Unidades científicas, acrónimos biométricos, marcas y símbolos universales invariantes ES/EN. */
const ALLOWED_UNIVERSAL_UI_TEXT_RE =
  /^([0-9.,:;+\-−×÷/()%·•|→←↑↓↔⚡★☆✓✕…"'“”‘’!?#@&<>=\[\]{}\s]|px|cm|cm\/30d\)|mm|km|km\/h|m|kg|kg\)|g|mg|lb|t|h|min|min\)|s|ms|d|yr|kcal|kcal\/d|kcal\/kg|bpm|ppm|brpm|rpm|spm|pts|pts\)|tok|num|vs|ref\.?|norm|\(norm|prev|max|ok|ia|ai|llm|rag|sqlite|gpx|tcx|csv|json|png|rpg|api|url|id|oauth|client|secret|pro|custom|flash|replay|score|readiness|debrief|playbook|reps|rem|spo₂|spo2|hrv|rhr|fr|rr|temp|δtemp|ema|bmr|imc|bmi|ffmi|whtr|whr|rfm|bia|pal|acwr|e1rm|1rm|rir|mev|mrv|pr|prs|pr\(s\)!|gps|z1–z2|z3–z4|±1σ|\(cache\)|petao|petao wrapped|petao rpg|google health|hevy|traza|traza music|natural climb|lm studio|· alt|ntfy|last\.fm|© openstreetmap · © carto|location\.readonly|spearman ρ =|cliff's d=|cliff&apos;s d=|args:|\(nA=|, nB=|es|en|am|pm|str|dex|con|sta|wis|brd|w|c|n|p|d|r|f|b|s|e|l)+$/i;

/** Ejemplos técnicos en placeholders o documentación de endpoints. */
const TECHNICAL_EXAMPLE_RE =
  /^(https?:\/\/|[a-z0-9-.]+\.(example\.com|googleusercontent\.com)|cb1_\.\.\.|petao-coach|(GET|POST|PUT|PATCH|DELETE)(\|[A-Z]+)?\s+\/)/i;

const UI_JSX_ATTRS = new Set<string>([
  'aria-label',
  'placeholder',
  'title',
  'alt',
  'label',
  'shortLabel',
  'subtitle',
  'description',
  'emptyMessage',
  'emptyText',
  'unitLabel',
  'actionLabel',
  'confirmLabel',
  'cancelLabel',
  'name', // Solo se evalúa en componentes PascalCase (p. ej. series <Line name="..." /> de Recharts)
]);

const UI_OBJECT_PROPS = new Set<string>([
  'label',
  'shortLabel',
  'title',
  'subtitle',
  'description',
  'placeholder',
  'ariaLabel',
  'emptyMessage',
  'emptyText',
  'hint',
  'actionLabel',
  'confirmLabel',
  'cancelLabel',
]);

const SPANISH_DIACRITICS_RE = /[áéíóúÁÉÍÓÚñÑüÜ¿¡]/;

const SPANISH_STOPWORDS_RE =
  /\b(todos|todas|todo|sin datos|sin sesiones|sin rutas|sin cambios|sin meta|sin referencia|cargando|guardar|guardando|cancelar|cerrar|eliminar|editar|añadir|sustituir|aplicar|aplicado|aplicando|reintentar|refrescar|ocultar|mostrar|buscar|filtrar|confirmar|descartar|reabrir|archivar|reactivar|detener|enviar|empezar|consultar|analizar|reanalizar|ejecutar|probar|semana|semanas|semanal|día|días|diario|diaria|mes|meses|mensual|año|años|anual|hoy|ayer|último|última|últimos|últimas|próximo|próxima|anterior|siguiente|nuevo|nueva|nuevas|nuevos|entrenamiento|entreno|entrenos|sesión|sesiones|rutina|rutinas|ejercicio|ejercicios|fuerza|escalada|caminata|senderismo|carrera|ciclismo|sueño|cintura|pecho|brazo|muslo|cadera|espalda|hombros|pierna|piernas|gemelos|grasa|magra|músculo|muscular|volumen|series|serie|repeticiones|rutas|vías|encadenes|encadenadas|pegues|intentos|rocódromo|ritmo|pasos|horas|minutos|media|promedio|objetivo|racha|nivel|grado|notas|nota|fecha|hora|duración|distancia|desnivel|calorías|energía|estrés|molestia|molestias|descanso|calentamiento|asimilación|asimilando|fatiga|descarga|sobrecarga|tendencia|comparativa|comparativas|resumen|resúmenes|historial|ajustes|banda sonora|temas|conversación|conversaciones|hipótesis|regla|reglas|leyes|código|despertar|noche|matinal|nocturno|útil|flojo|pendiente|recomendada|frescura|ayuda|asistido|numérico|opciones|apoyo|cualquier|ninguna|todavía|aún)\b/i;

/** Mapas y formateadores estáticos solo-ES prohibidos en páginas y componentes UI. */
const FORBIDDEN_ES_ONLY_IDENTIFIERS = new Set<string>([
  'MUSCLE_LABELS',
  'EQUIPMENT_LABELS',
  'LOAD_MODE_LABELS',
  'SET_TYPE_META',
  'SUGGESTED_ACTION_META',
  'CLIMBING_COLOR_ROLE_META',
  'DISCOMFORT_SEVERITY_LABELS',
  'TAG_CATEGORIES',
  'MUSCLE_GROUP_LABELS',
  'ROUTINE_AUDIT_PRESET_META',
  'formatClimbingRouteLabel',
  'formatClimbingRouteShortBadge',
]);

function collectClientFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'locales') continue;
      collectClientFiles(fullPath, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

function isFirstArgumentOfTranslationCall(node: ts.Node, sf: ts.SourceFile): boolean {
  let cur: ts.Node | undefined = node;
  if (ts.isTemplateHead(cur) || ts.isTemplateMiddle(cur) || ts.isTemplateTail(cur)) {
    while (cur && !ts.isTemplateExpression(cur)) cur = cur.parent;
  }
  while (
    cur?.parent &&
    (ts.isAsExpression(cur.parent) ||
      ts.isParenthesizedExpression(cur.parent) ||
      ts.isTypeAssertionExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  const parent = cur?.parent;
  if (parent && ts.isCallExpression(parent) && parent.arguments[0] === cur) {
    const callee = parent.expression.getText(sf);
    return callee === 't' || callee === 'tr' || callee.endsWith('.t');
  }
  return false;
}

function isInsideCodeOrPreElement(node: ts.Node, sf: ts.SourceFile): boolean {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isJsxElement(cur)) {
      const tag = cur.openingElement.tagName.getText(sf);
      if (tag === 'code' || tag === 'pre') return true;
    }
    cur = cur.parent;
  }
  return false;
}

function isConsoleOrInternalInvariant(node: ts.Node, sf: ts.SourceFile): boolean {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (
      ts.isCallExpression(cur) &&
      /^console\.(log|warn|error|info|debug)$/.test(cur.expression.getText(sf))
    ) {
      return true;
    }
    if (ts.isNewExpression(cur) && cur.expression.getText(sf).endsWith('Error')) {
      const text = cur.getText(sf);
      if (text.includes('ToastProvider') || text.includes('Error HTTP')) return true;
    }
    cur = cur.parent;
  }
  return false;
}

function hasEarlyReturnLocaleGuardInBlock(block: ts.Block, sf: ts.SourceFile): boolean {
  return block.statements.some(
    (stmt) =>
      ts.isIfStatement(stmt) &&
      /\b(locale|isEn|lang)\b/i.test(stmt.expression.getText(sf)) &&
      /\breturn\b/.test(stmt.thenStatement.getText(sf))
  );
}

function isObjectKeysArgument(node: ts.Node, sf: ts.SourceFile): boolean {
  const p = node.parent;
  return (
    ts.isCallExpression(p) &&
    p.expression.getText(sf) === 'Object.keys' &&
    p.arguments[0] === node
  );
}

function isGuardedByLocaleBranch(node: ts.Node, sf: ts.SourceFile): boolean {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (ts.isConditionalExpression(cur) && /\b(locale|isEn|lang)\b/i.test(cur.condition.getText(sf))) {
      return true;
    }
    if (ts.isIfStatement(cur) && /\b(locale|isEn|lang)\b/i.test(cur.expression.getText(sf))) {
      return true;
    }
    if (ts.isPropertyAssignment(cur)) {
      const prop = cur.name.getText(sf).replace(/['"]/g, '');
      if (prop === 'es' || prop === 'en' || prop === 'labelEs' || prop === 'labelEn') return true;
    }
    if (
      ts.isBlock(cur) &&
      hasEarlyReturnLocaleGuardInBlock(cur, sf)
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

describe('Static AST i18n guardian — no hardcoded Spanish in React UI', () => {
  it('impide textos JSX, atributos UI, literales en español o mapas ES-only en src/client/', () => {
    const violations: string[] = [];

    for (const absPath of collectClientFiles(CLIENT_ROOT)) {
      const relPath = path.relative(process.cwd(), absPath).replace(/\\/g, '/');
      if (BILINGUAL_INFRA_FILES.has(relPath)) continue;

      const sourceText = fs.readFileSync(absPath, 'utf-8');
      const sf = ts.createSourceFile(
        absPath,
        sourceText,
        ts.ScriptTarget.Latest,
        true,
        absPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      );

      const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

      const visit = (node: ts.Node): void => {
        // 1. Prohibir mapas estáticos solo-ES y propiedades .colorEs / .levelEs en UI
        if (ts.isIdentifier(node) && FORBIDDEN_ES_ONLY_IDENTIFIERS.has(node.text)) {
          const p = node.parent;
          if (
            !ts.isImportSpecifier(p) &&
            !ts.isExportSpecifier(p) &&
            !isObjectKeysArgument(node, sf) &&
            !isGuardedByLocaleBranch(node, sf)
          ) {
            violations.push(
              `${relPath}:${lineOf(node.getStart(sf))} [ES_ONLY_MAP] Uso directo de "${node.text}" (usa el helper localizado de domain-labels / fitness-constants)`
            );
          }
        }
        if (
          ts.isPropertyAccessExpression(node) &&
          (node.name.text === 'colorEs' || node.name.text === 'levelEs') &&
          !isGuardedByLocaleBranch(node, sf)
        ) {
          violations.push(
            `${relPath}:${lineOf(node.getStart(sf))} [ES_ONLY_PROP] Uso directo de "${node.getText(sf)}" (usa getClimbingColorLabel / getClimbingLevelLabel)`
          );
        }

        // 2. Nodos de texto JSX visibles
        if (ts.isJsxText(node)) {
          const text = node.text.replace(/\s+/g, ' ').trim();
          if (
            text &&
            /[A-Za-zÁÉÍÓÚáéíóúÑñÜü]{2,}/.test(text) &&
            !isInsideCodeOrPreElement(node, sf) &&
            !TECHNICAL_EXAMPLE_RE.test(text) &&
            !isGuardedByLocaleBranch(node, sf)
          ) {
            if (
              SPANISH_DIACRITICS_RE.test(text) ||
              SPANISH_STOPWORDS_RE.test(text) ||
              !ALLOWED_UNIVERSAL_UI_TEXT_RE.test(text)
            ) {
              violations.push(`${relPath}:${lineOf(node.getStart(sf))} [JSX_TEXT] ${JSON.stringify(text)}`);
            }
          }
        }

        // 3. Literales de texto y fragmentos de template literals
        if (
          ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node)
        ) {
          const raw = node.text;
          const text = raw.replace(/\s+/g, ' ').trim();
          if (text && /[A-Za-zÁÉÍÓÚáéíóúÑñÜü]{2,}/.test(text)) {
            const p = node.parent;
            if (
              !ts.isImportDeclaration(p) &&
              !ts.isExportDeclaration(p) &&
              !ts.isLiteralTypeNode(p) &&
              !I18N_KEYS.has(raw) &&
              !I18N_KEYS.has(text) &&
              !isFirstArgumentOfTranslationCall(node, sf) &&
              !TECHNICAL_EXAMPLE_RE.test(text) &&
              !isConsoleOrInternalInvariant(node, sf) &&
              !isGuardedByLocaleBranch(node, sf)
            ) {
              let cur: ts.Node | undefined = p;
              let jsxAttr: ts.JsxAttribute | null = null;
              let enclosingPropName: string | null = null;
              while (cur && !ts.isBlock(cur) && !ts.isJsxElement(cur) && !ts.isSourceFile(cur)) {
                if (!enclosingPropName && ts.isPropertyAssignment(cur)) {
                  enclosingPropName = cur.name.getText(sf).replace(/['"]/g, '');
                }
                if (ts.isJsxAttribute(cur)) {
                  jsxAttr = cur;
                  break;
                }
                cur = cur.parent;
              }

              const isEqualityCheck =
                ts.isBinaryExpression(p) &&
                ['===', '!==', '==', '!='].includes(p.operatorToken.getText(sf));

              if (jsxAttr) {
                const attrName = jsxAttr.name.getText(sf);
                const tagNode = jsxAttr.parent?.parent;
                const tagName =
                  tagNode && (ts.isJsxOpeningElement(tagNode) || ts.isJsxSelfClosingElement(tagNode))
                    ? tagNode.tagName.getText(sf)
                    : '';
                const isUiAttr =
                  UI_JSX_ATTRS.has(attrName) && (attrName !== 'name' || /^[A-Z]/.test(tagName));
                const objPropRelevant =
                  !enclosingPropName ||
                  enclosingPropName === 'value' ||
                  UI_OBJECT_PROPS.has(enclosingPropName);

                if (isUiAttr && objPropRelevant && !isEqualityCheck) {
                  if (
                    SPANISH_DIACRITICS_RE.test(text) ||
                    SPANISH_STOPWORDS_RE.test(text) ||
                    !ALLOWED_UNIVERSAL_UI_TEXT_RE.test(text)
                  ) {
                    violations.push(
                      `${relPath}:${lineOf(node.getStart(sf))} [JSX_ATTR:${attrName}] ${JSON.stringify(text)}`
                    );
                  }
                }
              } else {
                const isSwitchCase = ts.isCaseClause(p);
                const isTailwindCls =
                  /^(bg-|text-|border-|rounded-|flex|grid|from-|via-|to-|px-|py-|p-|m-|w-|h-|min-|max-|font-|shadow|ring-|hover:|focus:)/.test(
                    text
                  );
                const isRegexCharRange = text.includes('A-Za-zÀ-ÿ');

                if (!isEqualityCheck && !isSwitchCase && !isTailwindCls && !isRegexCharRange) {
                  if (SPANISH_DIACRITICS_RE.test(text) || SPANISH_STOPWORDS_RE.test(text)) {
                    violations.push(
                      `${relPath}:${lineOf(node.getStart(sf))} [ES_LITERAL] ${JSON.stringify(text)}`
                    );
                  } else if (ts.isPropertyAssignment(p)) {
                    const propName = p.name.getText(sf).replace(/['"]/g, '');
                    if (
                      UI_OBJECT_PROPS.has(propName) &&
                      !/^[a-z0-9]+_[a-z0-9_]+$/.test(text) &&
                      !ALLOWED_UNIVERSAL_UI_TEXT_RE.test(text)
                    ) {
                      violations.push(
                        `${relPath}:${lineOf(node.getStart(sf))} [UI_PROP:${propName}] ${JSON.stringify(text)}`
                      );
                    }
                  }
                }
              }
            }
          }
        }

        ts.forEachChild(node, visit);
      };

      visit(sf);
    }

    expect(
      violations,
      `Fugas de español hardcodeado detectadas:\n${violations.join('\n')}`
    ).toEqual([]);
  });
});
