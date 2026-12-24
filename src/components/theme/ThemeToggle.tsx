'use client';

import { Moon, Sun } from 'lucide-react';
import { useTheme } from './ThemeProvider';

export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={`Dark theme ${dark ? 'on' : 'off'}. Switch to ${dark ? 'light' : 'dark'} theme`}
      title={`Switch to ${dark ? 'light' : 'dark'} theme`}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={`relative inline-flex h-11 w-[76px] shrink-0 items-center rounded-full border border-kb-border-strong bg-kb-elevated p-1 transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg ${className ?? ''}`}
    >
      <Sun className="absolute left-[9px] h-4 w-4 text-kb-fg-muted" aria-hidden="true" />
      <Moon className="absolute right-[9px] h-4 w-4 text-kb-fg-muted" aria-hidden="true" />
      <span
        className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full bg-kb-surface text-kb-primary shadow-md transition-transform duration-300 ease-out ${dark ? 'translate-x-8' : 'translate-x-0'}`}
      >
        {dark ? <Moon className="h-4 w-4" aria-hidden="true" /> : <Sun className="h-4 w-4" aria-hidden="true" />}
      </span>
    </button>
  );
}
