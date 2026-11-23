// A small history as line and area, scaled to max. The newest value is on
// the right; `span` values fill the width, fewer start further right.
export function Spark({
  values,
  max = 100,
  span = values.length,
  color,
  height = 70,
  dashed,
  area = true,
  label,
  className = '',
}: {
  values: number[];
  max?: number;
  span?: number;
  color: string;
  height?: number;
  dashed?: boolean;
  area?: boolean;
  label?: string;
  className?: string;
}) {
  const width = 300;
  const count = Math.max(span, values.length, 2);
  const step = width / (count - 1);
  const start = (count - values.length) * step;
  const points = values.map((v, i) => [
    start + i * step,
    height - (Math.min(Math.max(v, 0), max) / (max || 1)) * (height - 4) - 2,
  ]);
  const line = points
    .map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' ');
  return (
    <svg
      className={'block w-full ' + className}
      style={{ height }}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {points.length > 1 && area && (
        <path
          d={`${line} L${width} ${height} L${start} ${height} Z`}
          fill={color}
          fillOpacity={0.16}
        />
      )}
      {points.length > 1 && (
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeDasharray={dashed ? '4 3' : undefined}
          strokeOpacity={dashed ? 0.75 : 1}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
