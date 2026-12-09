import type { ThreadStatus } from '../../shared/types';
import { LAMP_LEGEND, STATUS_LABEL } from '../lib/format';
import { Segment } from './Segment';

interface Props {
  status: ThreadStatus;
  count: number;
  /** This lamp's status is the active filter. */
  active: boolean;
  /** Another lamp is the active filter. */
  dimmed: boolean;
  /** Something just started needing you here. */
  blink: boolean;
  /** The power-on lamp test is running. */
  testing: boolean;
  onClick: () => void;
}

/** A backlit panel lamp: a lens with a count, and an engraved legend beneath it. */
export function Lamp({ status, count, active, dimmed, blink, testing, onClick }: Props) {
  const lit = count > 0 || testing;
  const label = `${STATUS_LABEL[status]}: ${count} thread${count === 1 ? '' : 's'}${active ? ', filtering the board' : ''}`;
  return (
    <button
      type="button"
      className={`lamp s-${status}${lit ? ' is-lit' : ''}${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}${blink ? ' is-blinking' : ''}${testing ? ' is-testing' : ''}`}
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={count ? `Show only threads that are ${STATUS_LABEL[status].toLowerCase()}` : STATUS_LABEL[status]}
    >
      <span className="lamp-lens">
        <Segment key={count} className="lamp-digits" text={String(Math.min(count, 99)).padStart(2, ' ')} size={20} label={String(count)} scramble={testing ? 900 : 0} />
      </span>
      <span className="lamp-legend">{LAMP_LEGEND[status]}</span>
    </button>
  );
}
