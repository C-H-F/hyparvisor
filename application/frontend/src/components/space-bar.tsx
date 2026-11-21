import bytes from 'bytes-iec';

const format = (x: number) =>
  bytes.format(x, { mode: 'binary', unitSeparator: ' ', decimalPlaces: 1 });

// How full a file system is. Turns yellow and red at the same levels as the
// low disk space messages.
export function SpaceBar({
  space,
  className = '',
}: {
  space: { total: number; free: number };
  className?: string;
}) {
  const used = Math.max(0, space.total - space.free);
  const percent = space.total > 0 ? (used / space.total) * 100 : 0;
  const color =
    percent >= 95
      ? 'bg-red-500'
      : percent >= 90
        ? 'bg-yellow-500'
        : 'bg-cyan-500';
  return (
    <div className={className}>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        aria-label="Used space"
      >
        <div className={`h-full ${color}`} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {format(space.free)} free of {format(space.total)}
      </p>
    </div>
  );
}
