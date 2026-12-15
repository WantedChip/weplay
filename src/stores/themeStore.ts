import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

interface ThemeState {
  mode: ThemeMode;
  systemTheme: ResolvedTheme;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

const STORAGE_KEY = 'weplay_theme_mode';

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') {
    return 'system';
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Ignore storage access errors (e.g., private mode / blocked site data)
  }
  return 'system';
}

function resolveEffectiveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme {
  return mode === 'system' ? systemTheme : mode;
}

function applyThemeToDom(mode: ThemeMode, resolvedTheme: ResolvedTheme): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
  document.documentElement.style.colorScheme = resolvedTheme;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', mode === 'system' ? 'light dark' : mode);
  }
}

function persistMode(mode: ThemeMode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (mode === 'system') {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // Theme still applies in-memory even if persistence is blocked
  }
}

const initialSystemTheme = getSystemTheme();
const initialMode = readStoredMode();
const initialResolved = resolveEffectiveTheme(initialMode, initialSystemTheme);
applyThemeToDom(initialMode, initialResolved);

export const useThemeStore = create<ThemeState>((set, get) => ({
  mode: initialMode,
  systemTheme: initialSystemTheme,
  resolvedTheme: initialResolved,
  setMode: (mode) => {
    const systemTheme = get().systemTheme;
    const resolvedTheme = resolveEffectiveTheme(mode, systemTheme);
    persistMode(mode);
    applyThemeToDom(mode, resolvedTheme);
    set({ mode, resolvedTheme });
  },
  toggleMode: () => {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    const current = get().mode;
    const next = order[(order.indexOf(current) + 1) % order.length];
    get().setMode(next);
  },
}));

if (typeof window !== 'undefined') {
  if (typeof window.matchMedia === 'function') {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemChange = (event: MediaQueryListEvent) => {
      const nextSystem: ResolvedTheme = event.matches ? 'dark' : 'light';
      const currentMode = useThemeStore.getState().mode;
      const nextResolved = resolveEffectiveTheme(currentMode, nextSystem);
      applyThemeToDom(currentMode, nextResolved);
      useThemeStore.setState({ systemTheme: nextSystem, resolvedTheme: nextResolved });
    };
    mediaQuery.addEventListener('change', handleSystemChange);
  }

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const nextMode: ThemeMode =
      event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'system';
    const nextSystem = getSystemTheme();
    const nextResolved = resolveEffectiveTheme(nextMode, nextSystem);
    applyThemeToDom(nextMode, nextResolved);
    useThemeStore.setState({
      mode: nextMode,
      systemTheme: nextSystem,
      resolvedTheme: nextResolved,
    });
  });
}
