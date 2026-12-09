const base = { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export const SearchIcon = () => (
  <svg {...base}><circle cx="8.6" cy="8.6" r="5.4" /><path d="m12.6 12.6 4.4 4.4" /></svg>
);
export const SoundIcon = ({ on }: { on: boolean }) => (
  <svg {...base}>
    <path d="M3.5 7.8h3l4-3.3v11l-4-3.3h-3Z" />
    {on ? <path d="M13.4 7.2a3.6 3.6 0 0 1 0 5.6M15.6 5a6.6 6.6 0 0 1 0 10" /> : <path d="m13.5 8 4 4m0-4-4 4" />}
  </svg>
);
export const BellIcon = ({ on }: { on: boolean }) => (
  <svg {...base}>
    <path d="M5.2 13.8V9a4.8 4.8 0 0 1 9.6 0v4.8l1.4 1.6H3.8Z" />
    <path d="M8.3 17.2a1.9 1.9 0 0 0 3.4 0" />
    {!on && <path d="m3.4 3.4 13.2 13.2" />}
  </svg>
);
export const SunIcon = () => (
  <svg {...base}><circle cx="10" cy="10" r="3.6" /><path d="M10 2.2v1.8M10 16v1.8M2.2 10H4M16 10h1.8M4.5 4.5l1.3 1.3M14.2 14.2l1.3 1.3M4.5 15.5l1.3-1.3M14.2 5.8l1.3-1.3" /></svg>
);
export const MoonIcon = () => (
  <svg {...base}><path d="M15.6 12.4A6.4 6.4 0 0 1 7.6 4.4a6.4 6.4 0 1 0 8 8Z" /></svg>
);
export const LogoutIcon = () => (
  <svg {...base}><path d="M8 4H4.5v12H8M12.5 6.5 16 10l-3.5 3.5M16 10H8" /></svg>
);
export const CloseIcon = () => (
  <svg {...base}><path d="m5 5 10 10M15 5 5 15" /></svg>
);
export const Caret = () => (
  <svg className="caret" width="12" height="12" viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />
  </svg>
);
export const PlusIcon = () => (
  <svg {...base} width={16} height={16}><path d="M10 4v12M4 10h12" /></svg>
);
