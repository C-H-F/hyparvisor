import { OsLogo } from '@/components/os-logo';
import { osColor } from '@/lib/os-colors';
import type { CSSProperties } from 'react';

// A machine as a hexagon in the color of its system, its logo inside.
// `os` is an ID of /etc/os-release or of libosinfo.
export function OsBadge({
  os,
  name,
  size = 56,
  className = '',
}: {
  os: string | null | undefined;
  // The system, for screen readers.
  name?: string;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={'os-badge ' + className}
      style={{ '--os': osColor(os), '--s': `${size}px` } as CSSProperties}
      role={name ? 'img' : undefined}
      aria-label={name}
      aria-hidden={name ? undefined : true}
    >
      <span>
        <OsLogo osId={os} />
      </span>
    </span>
  );
}
