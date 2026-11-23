import { type PointerEvent, useRef, useState } from 'react';

export type Series = {
  name: string;
  values: number[];
  color: string;
  dashed?: boolean;
  area?: boolean;
};

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

// The next round number above a value, for the top of a scale: 1, 2, 2.5,
// 5 times a power of ten.
export function niceCeil(value: number) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10])
    if (value <= step * power) return step * power;
  return 10 * power;
}

// "60 min ago", "2 min ago", "30 s ago"
function ago(ms: number) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 90) return `${seconds} s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}

// A history of one or more measurements, scaled from 0 to max, the newest
// on the right. Shows the top of its scale and its time range; pointing at
// it shows the time and the exact values.
export function History({
  series,
  times,
  max,
  format,
  height = 70,
  label,
  scale = true,
}: {
  series: Series[];
  // One time per value, in milliseconds.
  times: number[];
  // The top of the scale; the highest value if left out.
  max?: number;
  format: (value: number) => string;
  height?: number;
  label?: string;
  // Small charts leave out the labels of the scale.
  scale?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState<number | null>(null);
  const count = Math.max(...series.map((x) => x.values.length), 0);
  const top = max ?? niceCeil(Math.max(0, ...series.flatMap((x) => x.values)));
  const width = 300;
  const x = (i: number) => (count < 2 ? width : (i / (count - 1)) * width);
  const y = (v: number) =>
    height - (Math.min(Math.max(v, 0), top) / (top || 1)) * (height - 4) - 2;

  const point = (event: PointerEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || count < 1) return;
    const ratio = Math.min(
      1,
      Math.max(0, (event.clientX - box.left) / box.width)
    );
    setIndex(Math.round(ratio * (count - 1)));
  };

  const hovered = index !== null && index < count ? index : null;
  const left = hovered === null ? 0 : (x(hovered) / width) * 100;
  const time = hovered === null ? null : times[hovered];

  return (
    <div className="dash-history">
      <div
        ref={ref}
        className="dash-history__plot"
        style={{ height }}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setIndex(null)}
        role={label ? 'img' : undefined}
        aria-label={label}
      >
        {scale && count > 1 && (
          <>
            <span className="dash-history__grid" aria-hidden="true" />
            <span className="dash-history__top" aria-hidden="true">
              {format(top)}
            </span>
          </>
        )}
        <svg
          className="block h-full w-full"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {series.map((s) => {
            if (s.values.length < 2) return null;
            const line = s.values
              .map(
                (v, i) =>
                  `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`
              )
              .join(' ');
            return (
              <g key={s.name}>
                {s.area !== false && !s.dashed && (
                  <path
                    d={`${line} L${width} ${height} L0 ${height} Z`}
                    fill={s.color}
                    fillOpacity={0.16}
                  />
                )}
                <path
                  d={line}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeDasharray={s.dashed ? '4 3' : undefined}
                  strokeOpacity={s.dashed ? 0.8 : 1}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
        {hovered !== null && (
          <>
            <span
              className="dash-history__cursor"
              style={{ left: `${left}%` }}
              aria-hidden="true"
            />
            {series.map(
              (s) =>
                s.values[hovered] !== undefined && (
                  <span
                    key={s.name}
                    className="dash-history__dot"
                    style={{
                      left: `${left}%`,
                      top: `${(y(s.values[hovered]) / height) * 100}%`,
                      background: s.color,
                    }}
                    aria-hidden="true"
                  />
                )
            )}
            <div
              className="dash-history__tip"
              style={
                left > 55
                  ? { right: `calc(${100 - left}% + 10px)` }
                  : { left: `calc(${left}% + 10px)` }
              }
              role="status"
            >
              {time !== null && time !== undefined && (
                <span className="dash-history__time">
                  {timeFormat.format(time)}
                </span>
              )}
              {series.map(
                (s) =>
                  s.values[hovered] !== undefined && (
                    <span key={s.name} className="dash-history__value">
                      <i
                        style={{
                          background: s.dashed ? 'transparent' : s.color,
                          borderColor: s.color,
                        }}
                      />
                      {series.length > 1 && <span>{s.name}</span>}
                      <b>{format(s.values[hovered])}</b>
                    </span>
                  )
              )}
            </div>
          </>
        )}
      </div>
      {scale && count > 1 && times.length > 1 && (
        <div className="dash-history__axis" aria-hidden="true">
          <span>{ago(times.at(-1)! - times[0])}</span>
          <span>now</span>
        </div>
      )}
    </div>
  );
}
