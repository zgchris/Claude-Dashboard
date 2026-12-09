import { useRef, useState } from 'react';
import type { Approval, ApprovalQuestion } from '../../shared/types';
import { api } from '../lib/api';
import { rectOf, stamp } from '../lib/fx';
import { StatusIcon } from './StatusIcon';

interface Props {
  approval: Approval;
}

/** Claude asking to use a tool: the exact command or change, then Allow once, Always allow, or Deny. */
export function ApprovalCard({ approval: a }: Props) {
  const [denying, setDenying] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);

  const decide = async (decision: 'allow' | 'always' | 'deny', withNote?: string) => {
    setBusy(true);
    setError(null);
    const at = rectOf(card.current);
    try {
      await api.decide(a.id, { decision, note: withNote });
      stamp(at, decision === 'deny' ? 'No go' : 'Go', decision === 'deny' ? 'nogo' : 'go');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  if (a.questions) return <QuestionCard approval={a} questions={a.questions} />;

  return (
    <section className="approval s-approval" aria-label="Approval needed" ref={card}>
      <h3 className="approval-title">
        <StatusIcon status="approval" size={16} />
        {a.title}
      </h3>
      {a.description && <p className="approval-desc">{a.description}</p>}
      {a.diff ? (
        <pre className="codebox diff">
          {a.diff.map((l, i) => (
            <span key={i} className={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx'}>
              {l[0] === '+' || l[0] === '-' ? `${l[0]} ${l.slice(1)}` : l}
            </span>
          ))}
        </pre>
      ) : null}
      {a.detail && <pre className="codebox">{a.detail}</pre>}
      {denying ? (
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void decide('deny', note);
          }}
        >
          <label className="field">
            Tell Claude what to do instead (optional)
            <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} autoFocus placeholder="For example: run only the unit tests" />
          </label>
          <div className="approval-actions">
            <button type="submit" className="btn warn" disabled={busy}>
              Deny
            </button>
            <button type="button" className="btn ghost" onClick={() => setDenying(false)} disabled={busy}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="approval-actions">
          <button type="button" className="btn go" onClick={() => void decide('allow')} disabled={busy}>
            Allow once
          </button>
          {a.alwaysRule && (
            <button type="button" className="btn" onClick={() => void decide('always')} disabled={busy} title="Saves this rule to the project's .claude/settings.local.json, so Claude stops asking">
              Always allow <span className="rule">{a.alwaysRule}</span>
            </button>
          )}
          <button type="button" className="btn warn" onClick={() => setDenying(true)} disabled={busy}>
            Deny…
          </button>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}

/** Claude's multiple-choice questions, answered with a click. */
function QuestionCard({ approval, questions }: { approval: Approval; questions: ApprovalQuestion[] }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);

  const answerFor = (q: ApprovalQuestion) => {
    const o = other[q.question]?.trim();
    if (o) return o;
    return (picked[q.question] ?? []).join(', ');
  };
  const complete = questions.every((q) => answerFor(q));

  const send = async () => {
    setBusy(true);
    setError(null);
    const at = rectOf(card.current);
    try {
      await api.decide(approval.id, { decision: 'answer', answers: Object.fromEntries(questions.map((q) => [q.question, answerFor(q)])) });
      stamp(at, 'Roger', 'roger');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const toggle = (q: ApprovalQuestion, label: string) => {
    setOther((o) => ({ ...o, [q.question]: '' }));
    setPicked((p) => {
      const cur = p[q.question] ?? [];
      if (!q.multiSelect) return { ...p, [q.question]: [label] };
      return { ...p, [q.question]: cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label] };
    });
  };

  return (
    <section className="approval s-approval" aria-label="Claude is asking you" ref={card}>
      <h3 className="approval-title">
        <StatusIcon status="approval" size={16} />
        {approval.title}
      </h3>
      {questions.map((q) => (
        <div className="question" key={q.question}>
          {q.header && <span className="header-chip">{q.header}</span>}
          <h4>{q.question}</h4>
          <div className="options" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
            {q.options.map((o) => {
              const on = (picked[q.question] ?? []).includes(o.label) && !other[q.question]?.trim();
              return (
                <button key={o.label} type="button" className="option" aria-pressed={on} onClick={() => toggle(q, o.label)} disabled={busy}>
                  <b>{o.label}</b>
                  {o.description && <span>{o.description}</span>}
                </button>
              );
            })}
          </div>
          <input
            className="input"
            placeholder="Or type your own answer"
            value={other[q.question] ?? ''}
            onChange={(e) => setOther((o) => ({ ...o, [q.question]: e.target.value }))}
            disabled={busy}
            aria-label={`Your own answer to: ${q.question}`}
          />
        </div>
      ))}
      <div className="approval-actions">
        <button type="button" className="btn go" onClick={() => void send()} disabled={!complete || busy}>
          {questions.length > 1 ? 'Send answers' : 'Send answer'}
        </button>
        <button type="button" className="btn warn" onClick={() => void api.decide(approval.id, { decision: 'deny', note: 'The user skipped the question.' })} disabled={busy}>
          Skip
        </button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}
