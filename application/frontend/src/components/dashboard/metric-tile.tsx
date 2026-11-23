import type { CSSProperties, ReactNode } from 'react';

export type Measurement = 'cpu' | 'ram' | 'net' | 'disk';

// A tile of one measurement: a band in its color on top, a sign in a
// hexagon, its title.
export function MetricTile({
  measurement,
  icon,
  title,
  aside,
  children,
}: {
  measurement: Measurement;
  icon: ReactNode;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = `metric-${measurement}`;
  return (
    <section
      className="dash-card dash-metric"
      aria-labelledby={id}
      style={
        {
          '--m': `var(--${measurement})`,
          '--m-ink': `var(--${measurement}-ink)`,
        } as CSSProperties
      }
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={id} className="dash-metric__title">
          <span className="dash-metric__sign">{icon}</span>
          {title}
        </h2>
        {aside && <span className="dash-label text-right">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

// The big number of a tile, in the color of its measurement.
export function BigValue({ value, unit }: { value: ReactNode; unit?: string }) {
  return (
    <span className="dash-big">
      {value}
      {unit && <small>{unit}</small>}
    </span>
  );
}
