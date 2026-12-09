import { Fragment, type ReactNode } from 'react';

/**
 * A small, safe markdown renderer for Claude's messages: paragraphs, lists,
 * headings, code blocks, inline code, bold, italics and links. It builds
 * React elements only, never raw HTML.
 */

function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(\*[^*\n]+\*)|(_[^_\n]+_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{inline(m[2].slice(2, -2), i)}</strong>);
    else if (m[3]) {
      const label = m[3].slice(1, m[3].indexOf(']('));
      out.push(
        <a key={k} href={m[4]} target="_blank" rel="noreferrer noopener">
          {label}
        </a>,
      );
    } else if (m[5]) out.push(<em key={k}>{m[5].slice(1, -1)}</em>);
    else if (m[6]) out.push(<em key={k}>{m[6].slice(1, -1)}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const parts = text.replace(/\r\n/g, '\n').split(/^```[^\n]*\n?/m);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) {
      blocks.push(
        <pre key={`c${pi}`}>
          <code>{part.replace(/\n$/, '')}</code>
        </pre>,
      );
      return;
    }
    const paras = part.split(/\n{2,}/);
    paras.forEach((para, i) => {
      const lines = para.split('\n').filter((l) => l.trim() !== '');
      if (!lines.length) return;
      const k = `${pi}-${i}`;
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) {
        blocks.push(
          <ul key={k}>
            {lines.map((l, j) => (
              <li key={j}>{inline(l.replace(/^\s*[-*•]\s+/, ''), j)}</li>
            ))}
          </ul>,
        );
      } else if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
        blocks.push(
          <ol key={k}>
            {lines.map((l, j) => (
              <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''), j)}</li>
            ))}
          </ol>,
        );
      } else if (lines.length === 1 && /^#{1,6}\s/.test(lines[0]!)) {
        blocks.push(<h4 key={k}>{inline(lines[0]!.replace(/^#{1,6}\s+/, ''))}</h4>);
      } else {
        blocks.push(
          <p key={k}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l.replace(/^#{1,6}\s+/, ''), j)}
              </Fragment>
            ))}
          </p>,
        );
      }
    });
  });
  return <>{blocks}</>;
}
