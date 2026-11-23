import { Button } from '@/components/shadcn/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/shadcn/ui/dropdown-menu';
import { useToast } from '@/components/shadcn/ui/use-toast';
import { client } from '@/trpc-client';
import { Pin, PinOff, Star } from 'lucide-react';
import { useState } from 'react';

export type PinLevel = 'pinned' | 'important' | null;

const labels = {
  none: 'Not on the dashboard',
  pinned: 'Pinned: in the list',
  important: 'Important: in full',
};

// Pins a VM to the dashboard: in its list, or in full with its screen and
// measurements. Saved right away.
export function PinMenu({
  name,
  pin,
  onChange,
}: {
  name: string;
  pin: PinLevel;
  onChange: (pin: PinLevel) => void;
}) {
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const change = async (value: string) => {
    const next = value === 'none' ? null : (value as PinLevel);
    if (next === pin) return;
    setSaving(true);
    try {
      await client.vm.setPin.mutate({ name, pin: next });
      onChange(next);
    } catch (exc) {
      toast({
        variant: 'destructive',
        title: 'Could not change the pin',
        description: (exc as { message?: string })?.message ?? String(exc),
      });
    } finally {
      setSaving(false);
    }
  };
  const Icon = pin === 'important' ? Star : pin ? Pin : PinOff;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="link" disabled={saving}>
          <Icon className="mr-1.5 h-4 w-4" />
          {pin === 'important' ? 'Important' : pin ? 'Pinned' : 'Pin'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>Dashboard</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={pin ?? 'none'} onValueChange={change}>
          <DropdownMenuRadioItem value="none">
            {labels.none}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="pinned">
            {labels.pinned}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="important">
            {labels.important}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
