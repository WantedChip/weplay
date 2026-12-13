import { Moon, Sun } from 'lucide-react';
import { useThemeStore } from '../stores/themeStore';

export function ThemeToggle() {
  const mode = useThemeStore((s) => s.mode);
  const toggleMode = useThemeStore((s) => s.toggleMode);

  return (
    <button
      type="button"
      onClick={toggleMode}
      aria-label={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--wp-text-primary)] transition-colors hover:bg-[var(--wp-bg-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--wp-accent)] whitespace-nowrap shrink-0 cursor-pointer"
    >
      {mode === 'dark' ? (
        <>
          <Sun className="h-4 w-4 text-[var(--wp-positive)]" aria-hidden="true" />
          <span>Light</span>
        </>
      ) : (
        <>
          <Moon className="h-4 w-4 text-[var(--wp-info)]" aria-hidden="true" />
          <span>Dark</span>
        </>
      )}
    </button>
  );
}
