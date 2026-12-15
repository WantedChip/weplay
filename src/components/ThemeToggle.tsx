import { Monitor, Moon, Sun } from 'lucide-react';
import { useThemeStore, type ThemeMode } from '../stores/themeStore';

interface ThemeToggleProps {
  variant?: 'compact' | 'default' | 'full';
}

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
}> = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

export function ThemeToggle({ variant = 'default' }: ThemeToggleProps) {
  const mode = useThemeStore((s) => s.mode);
  const systemTheme = useThemeStore((s) => s.systemTheme);
  const setMode = useThemeStore((s) => s.setMode);

  const labelVisibility =
    variant === 'full'
      ? 'inline'
      : variant === 'compact'
        ? 'hidden lg:inline'
        : 'hidden sm:inline';

  return (
    <div
      role="radiogroup"
      aria-label="Theme preference"
      className="inline-flex items-center rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] p-0.5 shrink-0"
    >
      {THEME_OPTIONS.map((option) => {
        const active = mode === option.id;
        const isSystem = option.id === 'system';
        const accessibleLabel = isSystem
          ? `System theme (currently ${systemTheme})`
          : `${option.label} theme`;

        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={accessibleLabel}
            title={accessibleLabel}
            data-testid={`theme-option-${option.id}`}
            onClick={() => setMode(option.id)}
            className={`relative inline-flex min-h-[34px] min-w-[32px] items-center justify-center gap-1.5 rounded-[10px] px-2 sm:px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--wp-accent)] ${
              active
                ? 'bg-[var(--wp-accent)] text-[var(--wp-accent-ink)] shadow-xs'
                : 'text-[var(--wp-text-secondary)] hover:bg-[var(--wp-bg-subtle)] hover:text-[var(--wp-text-primary)]'
            }`}
          >
            {option.id === 'light' ? (
              <Sun className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : option.id === 'dark' ? (
              <Moon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <span className="relative inline-flex shrink-0" aria-hidden="true">
                <Monitor className="h-3.5 w-3.5" />
                <span
                  className={`absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full border border-[var(--wp-bg-surface)] ${
                    systemTheme === 'dark' ? 'bg-[var(--wp-info)]' : 'bg-[var(--wp-positive)]'
                  }`}
                />
              </span>
            )}
            <span className={labelVisibility}>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
