/**
 * Markdown for analyst-written report text. Case content is untrusted (imported files, API
 * tokens, other analysts), so nothing here goes through innerHTML: marked only tokenises, and
 * this file turns tokens into React elements, which escape text by construction.
 *
 * - Raw HTML in the source shows as literal text.
 * - Links work only for http(s), mailto and `midden:` case references; anything else
 *   (javascript:, data:, relative paths) renders as plain text.
 * - Images are never fetched from outside Midden: an external image becomes a link, and a
 *   `midden:attachment/…` image is handed to `renderRef`.
 */
import { createElement, Fragment, type ReactNode } from 'react';
import { Lexer, type Token, type Tokens } from 'marked';
import { parseCaseRef, type CaseRef } from '@midden/core';

export interface MarkdownViewProps {
  source: string;
  /** Levels added to every heading, so `#` sits below the section's own title. Capped at h6. */
  headingShift?: number;
  /** Render a link (or, with `image`, an embedded image) that points at a case item. */
  renderRef?: (ref: CaseRef, label: ReactNode, opts: { image: boolean; key: string }) => ReactNode;
  className?: string;
}

type RefRenderer = NonNullable<MarkdownViewProps['renderRef']>;

const defaultRef: RefRenderer = (_ref, label, { image, key }) =>
  image ? (
    <span key={key} className="md-image-missing">
      [image: {label}]
    </span>
  ) : (
    <span key={key} className="md-ref">
      {label}
    </span>
  );

type Href = { kind: 'external'; href: string } | { kind: 'ref'; ref: CaseRef } | null;

/** Classify a link target. Exported for tests. */
export function classifyHref(raw: string): Href {
  const href = raw.trim();
  if (/^(https?:\/\/|mailto:)/i.test(href)) return { kind: 'external', href };
  const ref = parseCaseRef(href);
  return ref ? { kind: 'ref', ref } : null;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};
/** marked flags text it has already HTML-escaped; undo that, since React escapes again. */
const plain = (t: { text: string; escaped?: boolean }): string =>
  t.escaped ? t.text.replace(/&(amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e) : t.text;

interface Ctx {
  shift: number;
  renderRef: RefRenderer;
}

function inline(tokens: Token[] | undefined, ctx: Ctx, prefix: string): ReactNode[] {
  return (tokens ?? []).map((t, i) => inlineToken(t, ctx, `${prefix}.${i}`));
}

function inlineToken(t: Token, ctx: Ctx, key: string): ReactNode {
  switch (t.type) {
    case 'text': {
      const tok = t as Tokens.Text;
      return tok.tokens ? (
        <Fragment key={key}>{inline(tok.tokens, ctx, key)}</Fragment>
      ) : (
        <Fragment key={key}>{plain(tok)}</Fragment>
      );
    }
    case 'escape':
      return <Fragment key={key}>{(t as Tokens.Escape).text}</Fragment>;
    case 'strong':
      return <strong key={key}>{inline((t as Tokens.Strong).tokens, ctx, key)}</strong>;
    case 'em':
      return <em key={key}>{inline((t as Tokens.Em).tokens, ctx, key)}</em>;
    case 'del':
      return <del key={key}>{inline((t as Tokens.Del).tokens, ctx, key)}</del>;
    case 'codespan':
      return <code key={key}>{(t as Tokens.Codespan).text}</code>;
    case 'br':
      return <br key={key} />;
    case 'checkbox':
      return (
        <input
          key={key}
          type="checkbox"
          className="md-task"
          checked={(t as Tokens.Checkbox).checked}
          disabled
          readOnly
        />
      );
    case 'link': {
      const tok = t as Tokens.Link;
      const label = inline(tok.tokens, ctx, key);
      const target = classifyHref(tok.href);
      if (!target) return <Fragment key={key}>{label}</Fragment>;
      if (target.kind === 'ref') return ctx.renderRef(target.ref, label, { image: false, key });
      return (
        <a
          key={key}
          href={target.href}
          title={tok.title ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
        >
          {label}
        </a>
      );
    }
    case 'image': {
      const tok = t as Tokens.Image;
      const alt = tok.text || 'image';
      const target = classifyHref(tok.href);
      // The caption may be empty; the renderer knows the file's name.
      if (target?.kind === 'ref') return ctx.renderRef(target.ref, tok.text, { image: true, key });
      if (target?.kind === 'external')
        return (
          <a key={key} href={target.href} target="_blank" rel="noopener noreferrer">
            [image: {alt}]
          </a>
        );
      return <Fragment key={key}>[image: {alt}]</Fragment>;
    }
    case 'html':
    case 'tag':
      return <Fragment key={key}>{(t as Tokens.HTML).text}</Fragment>;
    default:
      return <Fragment key={key}>{'raw' in t ? String(t.raw) : ''}</Fragment>;
  }
}

function blocks(tokens: Token[], ctx: Ctx, prefix: string): ReactNode[] {
  return tokens.map((t, i) => blockToken(t, ctx, `${prefix}${i}`));
}

function blockToken(t: Token, ctx: Ctx, key: string): ReactNode {
  switch (t.type) {
    case 'space':
    case 'def':
      return null;
    case 'heading': {
      const tok = t as Tokens.Heading;
      const level = Math.min(6, Math.max(1, tok.depth + ctx.shift));
      return createElement(`h${level}`, { key }, inline(tok.tokens, ctx, key));
    }
    case 'paragraph':
      return <p key={key}>{inline((t as Tokens.Paragraph).tokens, ctx, key)}</p>;
    case 'text': {
      // Block-level text: the body of a tight list item.
      const tok = t as Tokens.Text;
      return (
        <Fragment key={key}>{tok.tokens ? inline(tok.tokens, ctx, key) : plain(tok)}</Fragment>
      );
    }
    case 'code': {
      const tok = t as Tokens.Code;
      return (
        <pre key={key}>
          <code data-lang={tok.lang || undefined}>{tok.text}</code>
        </pre>
      );
    }
    case 'blockquote':
      return (
        <blockquote key={key}>{blocks((t as Tokens.Blockquote).tokens, ctx, key + '.')}</blockquote>
      );
    case 'list': {
      const tok = t as Tokens.List;
      const items = tok.items.map((item, i) => (
        <li key={i} className={item.task ? 'md-task-item' : undefined}>
          {blocks(item.tokens, ctx, `${key}.${i}.`)}
        </li>
      ));
      const start = typeof tok.start === 'number' && tok.start !== 1 ? tok.start : undefined;
      return tok.ordered ? (
        <ol key={key} start={start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case 'table': {
      const tok = t as Tokens.Table;
      const align = (i: number) => (tok.align[i] ? { textAlign: tok.align[i]! } : undefined);
      return (
        <table key={key} className="md-table">
          <thead>
            <tr>
              {tok.header.map((cell, i) => (
                <th key={i} style={align(i)}>
                  {inline(cell.tokens, ctx, `${key}.h${i}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tok.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} style={align(i)}>
                    {inline(cell.tokens, ctx, `${key}.${r}.${i}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case 'hr':
      return <hr key={key} />;
    case 'html':
      // Raw HTML is shown, not interpreted.
      return (
        <p key={key} className="md-raw">
          {(t as Tokens.HTML).text}
        </p>
      );
    default:
      return inlineToken(t, ctx, key);
  }
}

export function MarkdownView({
  source,
  headingShift = 0,
  renderRef = defaultRef,
  className,
}: MarkdownViewProps) {
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(source);
  const ctx: Ctx = { shift: headingShift, renderRef };
  return <div className={className ? `md ${className}` : 'md'}>{blocks(tokens, ctx, '')}</div>;
}
