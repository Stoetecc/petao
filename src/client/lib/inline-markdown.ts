export type InlineMarkdownToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'bold_italic'; text: string }
  | { type: 'code'; text: string };

const INLINE_MARKDOWN_RE = new RegExp(
  [
    // 1. Código inline en una sola línea
    '`([^`\\n]+)`',
    // 2. Negrita + cursiva (***texto***)
    '\\*\\*\\*(?!\\s)((?:[^*\\n]|\\*(?!\\*\\*))+?)\\*\\*\\*',
    // 3. Negrita (**texto**); permite espacio final ocasional antes del cierre (ej. "**Etiqueta: **")
    '\\*\\*(?!\\s)((?:[^*\\n]|\\*(?!\\*))+?)\\*\\*',
    // 4. Negrita (__texto__) respetando límites de identificador
    '(?<![A-Za-zÀ-ÿ0-9_])__(?!\\s)([^_\\n]+?)__(?![A-Za-zÀ-ÿ0-9_])',
    // 5. Cursiva (*texto*) sin capturar multiplicaciones ni viñetas
    '(?<!\\*)\\*(?!\\s|\\*)([^*\\n]+?)(?<!\\s|\\*)\\*(?!\\*)',
    // 6. Cursiva (_texto_) sin capturar identificadores snake_case
    '(?<![A-Za-zÀ-ÿ0-9_])_(?!\\s|_)([^_\\n]+?)(?<!\\s|_)_(?![A-Za-zÀ-ÿ0-9_])',
  ].join('|'),
  'g'
);

/**
 * Tokeniza formato Markdown en línea (negrita, cursiva, negrita+cursiva y código)
 * dentro de una misma línea sin cruzar saltos ni romper identificadores.
 */
export function tokenizeInlineMarkdown(input: string): InlineMarkdownToken[] {
  if (!input) return [];

  const tokens: InlineMarkdownToken[] = [];
  INLINE_MARKDOWN_RE.lastIndex = 0;

  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_MARKDOWN_RE.exec(input)) !== null) {
    if (match.index > cursor) {
      tokens.push({ type: 'text', text: input.slice(cursor, match.index) });
    }

    if (match[1] !== undefined) {
      tokens.push({ type: 'code', text: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ type: 'bold_italic', text: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'bold', text: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: 'bold', text: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ type: 'italic', text: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ type: 'italic', text: match[6] });
    }

    cursor = match.index + match[0].length;
  }

  if (cursor < input.length) {
    tokens.push({ type: 'text', text: input.slice(cursor) });
  }

  return tokens;
}
