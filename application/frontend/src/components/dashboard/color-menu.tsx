import { Button } from '@/components/shadcn/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/shadcn/ui/popover';
import {
  type Measurement,
  SUGGESTIONS,
  useDashboardColors,
} from '@/lib/dashboard-colors';
import { Palette } from 'lucide-react';

const names: Record<Measurement, string> = {
  cpu: 'CPU',
  ram: 'Memory',
  net: 'Network',
  disk: 'Disk',
};

// Changes the colors of the measurements, for this browser.
export function ColorMenu() {
  const { colors, set, reset } = useDashboardColors();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          <Palette className="mr-2 h-4 w-4" />
          Colors
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <p className="mb-3 text-sm font-medium">Colors of the measurements</p>
        <div className="flex flex-col gap-2">
          {(Object.keys(names) as Measurement[]).map((key) => (
            <label
              key={key}
              className="flex items-center justify-between gap-3 text-sm"
            >
              {names[key]}
              <input
                type="color"
                value={colors[key]}
                onChange={(event) => set({ [key]: event.target.value })}
                className="h-8 w-12 cursor-pointer rounded border bg-transparent"
              />
            </label>
          ))}
        </div>
        <p className="mb-2 mt-4 text-xs text-muted-foreground">Suggestions</p>
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((suggestion, index) => (
            <button
              key={index}
              type="button"
              className="flex overflow-hidden rounded-md border hover:ring-2 hover:ring-ring"
              aria-label={`Use suggestion ${index + 1}`}
              onClick={() => set(suggestion)}
            >
              {(Object.keys(names) as Measurement[]).map((key) => (
                <span
                  key={key}
                  className="h-6 w-5"
                  style={{ background: suggestion[key] }}
                />
              ))}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="mt-4 w-full"
          onClick={reset}
        >
          Reset
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          Saved in this browser only.
        </p>
      </PopoverContent>
    </Popover>
  );
}
