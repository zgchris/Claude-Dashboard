import type { ThreadStatus } from '../../shared/types';

/**
 * One shape per status, so a status is never told by colour alone:
 * a caution diamond, a speech bubble, a stop octagon, a turning arc,
 * a check, a crescent.
 */
export function StatusIcon({ status, size = 14 }: { status: ThreadStatus; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, className: `status-icon s-${status}` } as const;
  switch (status) {
    case 'approval':
      return (
        <svg {...common}>
          <path d="M8 1.2 14.8 8 8 14.8 1.2 8Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M8 4.8v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="11.2" r="1" fill="currentColor" />
        </svg>
      );
    case 'reply':
      return (
        <svg {...common}>
          <path d="M2.2 3.4h11.6v7.4H7.6l-3.4 2.8v-2.8h-2Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="5.4" cy="7.1" r="0.9" fill="currentColor" />
          <circle cx="8" cy="7.1" r="0.9" fill="currentColor" />
          <circle cx="10.6" cy="7.1" r="0.9" fill="currentColor" />
        </svg>
      );
    case 'error':
      return (
        <svg {...common}>
          <path d="M5.4 1.5h5.2l3.9 3.9v5.2l-3.9 3.9H5.4l-3.9-3.9V5.4Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case 'working':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.8" />
          <path className="spin" d="M8 2.4A5.6 5.6 0 0 1 13.6 8" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      );
    case 'done':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="m5.2 8.2 2 2 3.8-4.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'resting':
    default:
      return (
        <svg {...common}>
          <path d="M10.8 2.2a6 6 0 1 0 3 8.6 5 5 0 0 1-3-8.6Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
  }
}
