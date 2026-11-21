import { useBootState } from '@/lib/boot-state';
import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';

// Pages that change the installed system, like updates and features. While
// the host runs from a boot snapshot they lead to the recovery page instead.
export function MainSystemOnly({ children }: { children: ReactNode }) {
  const state = useBootState();
  if (state?.snapshot) return <Navigate to="/system/recovery" replace />;
  return <>{children}</>;
}
