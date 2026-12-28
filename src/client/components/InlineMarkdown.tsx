import { Fragment, type ReactNode } from 'react';
import type { GlossaryTermId } from '../lib/glossary.js';
import { tokenizeInlineMarkdown } from '../lib/inline-markdown.js';
import { AnnotatedText } from './TermTooltip.js';

export interface InlineMarkdownProps {
  text: string;
  strongClassName?: string;
  emClassName?: string;
  codeClassName?: string;
  renderText?: (text: string) => ReactNode;
  annotateGlossary?: boolean;
  seenTerms?: Set<GlossaryTermId>;
}

/**
 * Renderiza Markdown en línea de forma segura en JSX sin `dangerouslySetInnerHTML`.
 */
export function InlineMarkdown({
  text,
  strongClassName = 'font-bold',
  emClassName = 'italic',
  codeClassName = 'font-mono text-[0.92em] px-1 py-0.5 rounded bg-zinc-800/80 text-zinc-100',
  renderText,
  annotateGlossary,
  seenTerms,
}: InlineMarkdownProps) {
  const tokens = tokenizeInlineMarkdown(text);
  const effectiveSeenTerms = annotateGlossary ? (seenTerms ?? new Set<GlossaryTermId>()) : undefined;
  const renderPlain = (plain: string): ReactNode => {
    if (renderText) return renderText(plain);
    if (annotateGlossary) {
      return <AnnotatedText text={plain} onlyFirstPerTerm seenTerms={effectiveSeenTerms} />;
    }
    return plain;
  };

  return (
    <>
      {tokens.map((tok, idx) => {
        switch (tok.type) {
          case 'bold':
            return (
              <strong key={idx} className={strongClassName}>
                {renderPlain(tok.text)}
              </strong>
            );
          case 'italic':
            return (
              <em key={idx} className={emClassName}>
                {renderPlain(tok.text)}
              </em>
            );
          case 'bold_italic':
            return (
              <strong key={idx} className={strongClassName}>
                <em className={emClassName}>{renderPlain(tok.text)}</em>
              </strong>
            );
          case 'code':
            return (
              <code key={idx} className={codeClassName}>
                {tok.text}
              </code>
            );
          case 'text':
          default:
            return <Fragment key={idx}>{renderPlain(tok.text)}</Fragment>;
        }
      })}
    </>
  );
}
