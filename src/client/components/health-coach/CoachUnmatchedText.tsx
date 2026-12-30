import type { ReactNode } from 'react';
import { useI18n } from '../../i18n/index.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { InlineMarkdown } from '../InlineMarkdown.js';
import { AnnotatedText } from '../TermTooltip.js';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tokenAppearsInText(text: string, token: string): boolean {
  if (!token) return false;
  const re = new RegExp(
    `(?<![A-Za-zÀ-ÿ0-9_])(?<!\\d[.,])${escapeRegExp(token)}(?![A-Za-zÀ-ÿ0-9_])(?![.,]\\d)`
  );
  return re.test(text);
}

/** Construye el patrón con límites léxicos y numéricos para subrayar solo tokens completos no validados. */
export function buildUnmatchedHighlightRegex(unmatched: ReadonlyArray<string>): RegExp | null {
  const sorted = [...new Set(unmatched)].filter(Boolean).sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return null;
  return new RegExp(
    `(?<![A-Za-zÀ-ÿ0-9_])(?<!\\d[.,])(${sorted.map(escapeRegExp).join('|')})(?![A-Za-zÀ-ÿ0-9_])(?![.,]\\d)`,
    'g'
  );
}

/** Divide un texto marcando únicamente los fragmentos que coinciden exactamente con un token no validado. */
export function splitTextWithUnmatched(
  text: string,
  unmatched: ReadonlyArray<string>
): Array<{ text: string; isUnmatched: boolean }> {
  const sorted = [...new Set(unmatched)].filter(Boolean);
  const pattern = buildUnmatchedHighlightRegex(sorted);
  if (!pattern) return [{ text, isUnmatched: false }];
  const unmatchedSet = new Set(sorted);
  return text.split(pattern).map((part) => ({
    text: part,
    isUnmatched: unmatchedSet.has(part),
  }));
}

export function HighlightUnmatchedText({
  text,
  unmatched,
}: {
  text: string;
  unmatched: string[];
}): ReactNode {
  const { t } = useI18n();
  const seenTerms = new Set<GlossaryTermId>();
  const hasUnmatched = (unmatched ?? []).some(Boolean);

  const renderSegment = (segment: string): ReactNode => {
    if (!hasUnmatched) {
      return <AnnotatedText text={segment} onlyFirstPerTerm seenTerms={seenTerms} />;
    }
    const parts = splitTextWithUnmatched(segment, unmatched);
    return (
      <>
        {parts.map((part, idx) =>
          part.isUnmatched ? (
            <span
              key={idx}
              title={t('coach.unmatched.tooltip')}
              className="underline decoration-dotted decoration-amber-400 underline-offset-4 text-amber-200 cursor-help"
            >
              {part.text}
            </span>
          ) : (
            <span key={idx}>
              <AnnotatedText text={part.text} onlyFirstPerTerm seenTerms={seenTerms} />
            </span>
          )
        )}
      </>
    );
  };

  return <InlineMarkdown text={text} strongClassName="font-bold" renderText={renderSegment} />;
}
