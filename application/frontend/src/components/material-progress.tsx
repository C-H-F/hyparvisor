interface MaterialProgressProps {
  color?: string;
  className?: string;
  duration?: number;
  dots?: number;
  gapDelay?: number;
  label?: string;
}

import './MaterialProgressElement';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      'material-progress': React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        color?: string;
        duration?: number;
        label?: string;
        dots?: number;
        gapDelay?: number;
      };
    }
  }
}
export default function MaterialProgress({
  color = '#5470c6',
  className = '',
  duration = 4.5,
  label = 'progress',
  dots = 5,
  gapDelay = 0.25,
}: MaterialProgressProps) {
  return (
    // @ts-ignore - Custom Elements in React brauchen manchmal ignore oder detaillierte Typen
    <material-progress
      color={color}
      duration={duration}
      label={label}
      gap-delay={gapDelay}
      dots={dots}
      style={{ height: '8px' }}
      className={className}
    />
  );
}
