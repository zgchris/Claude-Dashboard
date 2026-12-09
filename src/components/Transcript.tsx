import { useState } from 'react';
import type { ToolCall, ToolGroup, TranscriptItem } from '../../shared/types';
import { clockTime } from '../lib/format';
import { InlineCode } from './InlineCode';
import { Markdown } from './Markdown';
import { Caret } from './Icons';

function summarize(tools: ToolCall[], awaitingApproval: boolean): string {
  const counts = new Map<ToolGroup, number>();
  for (const t of tools) if (t.status !== 'pending') counts.set(t.group, (counts.get(t.group) ?? 0) + 1);
  const phrase: Record<ToolGroup, (n: number) => string> = {
    edit: (n) => `edited ${n} file${n === 1 ? '' : 's'}`,
    command: (n) => `ran ${n} command${n === 1 ? '' : 's'}`,
    read: (n) => `read ${n} file${n === 1 ? '' : 's'}`,
    search: (n) => `searched ${n} time${n === 1 ? '' : 's'}`,
    web: (n) => `used the web ${n} time${n === 1 ? '' : 's'}`,
    agent: (n) => `delegated ${n} task${n === 1 ? '' : 's'}`,
    plan: () => 'updated the plan',
    other: (n) => `used ${n} other tool${n === 1 ? '' : 's'}`,
  };
  const order: ToolGroup[] = ['edit', 'command', 'web', 'agent', 'search', 'read', 'plan', 'other'];
  const s = order.filter((g) => counts.has(g)).map((g) => phrase[g](counts.get(g)!)).join(', ');
  const pending = tools.filter((t) => t.status === 'pending').length;
  const failed = tools.filter((t) => t.status === 'error').length;
  const denied = tools.filter((t) => t.status === 'denied').length;
  const extra = [failed ? `${failed} failed` : '', denied ? `${denied} denied` : ''].filter(Boolean).join(', ');
  const done = s ? `${s[0]!.toUpperCase()}${s.slice(1)}${extra ? ` (${extra})` : ''}` : '';
  const wait = pending ? `${pending === 1 ? 'one tool' : `${pending} tools`} ${awaitingApproval ? 'waiting for approval' : 'running'}` : '';
  if (done && wait) return `${done}; ${wait}`;
  return done || (wait ? wait[0]!.toUpperCase() + wait.slice(1) : 'Used tools');
}

const STATE_TEXT: Record<ToolCall['status'], string> = { ok: '', error: 'failed', denied: 'denied', pending: 'running' };

function Diff({ lines }: { lines: string[] }) {
  return (
    <pre className="codebox diff">
      {lines.map((l, i) => {
        const c = l[0];
        const cls = c === '+' ? 'add' : c === '-' ? 'del' : 'ctx';
        return (
          <span key={i} className={cls}>
            {c === '+' || c === '-' ? `${c} ${l.slice(1)}` : l}
          </span>
        );
      })}
    </pre>
  );
}

function ToolRow({ call, awaitingApproval }: { call: ToolCall; awaitingApproval: boolean }) {
  const [open, setOpen] = useState(false);
  const hasBody = !!(call.detail || call.diff || call.output);
  return (
    <li className="tool-item">
      <button type="button" aria-expanded={hasBody ? open : undefined} onClick={() => hasBody && setOpen((v) => !v)} disabled={!hasBody} style={{ cursor: hasBody ? 'pointer' : 'default' }}>
        {hasBody ? <Caret /> : <span style={{ width: 12 }} />}
        <span>
          <InlineCode text={call.label} />
        </span>
        <span className={`tool-state is-${call.status}`}>{call.status === 'pending' && awaitingApproval ? 'waiting for you' : STATE_TEXT[call.status]}</span>
      </button>
      {open && (
        <div className="tool-body">
          {call.detail && !call.diff && call.group !== 'read' && <pre className="codebox">{call.detail}</pre>}
          {call.diff && <Diff lines={call.diff} />}
          {call.output && <pre className="codebox">{call.output}</pre>}
        </div>
      )}
    </li>
  );
}


function ToolGroupChip({ tools, awaitingApproval }: { tools: ToolCall[]; awaitingApproval: boolean }) {
  const pending = tools.some((t) => t.status === 'pending');
  const [open, setOpen] = useState(pending);
  return (
    <div className="tools">
      <button type="button" className="tools-summary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Caret />
        <span>{summarize(tools, awaitingApproval)}</span>
        <span className="tool-dots" aria-hidden>
          {tools.slice(-14).map((t) => (
            <span key={t.id} className={`tool-dot is-${t.status}`} />
          ))}
        </span>
      </button>
      {open && (
        <ul className="tool-list">
          {tools.map((t) => (
            <ToolRow key={t.id} call={t} awaitingApproval={awaitingApproval} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function Transcript({ items, typing, awaitingApproval = false }: { items: TranscriptItem[]; typing?: string; awaitingApproval?: boolean }) {
  return (
    <>
      {items.map((it) => {
        switch (it.kind) {
          case 'user':
            return (
              <div key={it.id} className="msg msg-user">
                <span className="speaker">You{it.t ? `, ${clockTime(it.t)}` : ''}</span>
                {it.text}
              </div>
            );
          case 'assistant':
            return (
              <div key={it.id} className="msg msg-claude">
                <span className="speaker">Claude{it.t ? `, ${clockTime(it.t)}` : ''}</span>
                <Markdown text={it.text} />
              </div>
            );
          case 'tools':
            return <ToolGroupChip key={it.id} tools={it.tools} awaitingApproval={awaitingApproval} />;
          case 'notice':
            return (
              <div key={it.id} className={`notice${it.tone === 'error' ? ' is-error' : ''}`} role={it.tone === 'error' ? 'alert' : undefined}>
                {it.text}
              </div>
            );
          default:
            return null;
        }
      })}
      {typing !== undefined && (
        <div className="msg msg-claude" aria-live="polite">
          <span className="speaker">Claude is writing</span>
          <div className="typing">
            <Markdown text={typing || ' '} />
          </div>
        </div>
      )}
    </>
  );
}
