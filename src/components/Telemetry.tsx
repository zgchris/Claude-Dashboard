/** Little bouncing level bars: Claude is transmitting. Purely decorative. */
export function Telemetry({ bars = 5 }: { bars?: number }) {
  return (
    <span className="telemetry" aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <i key={i} style={{ animationDelay: `${(i * 137) % 520}ms` }} />
      ))}
    </span>
  );
}
