import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const component = readFileSync(new URL('../src/components/dashboard/UnifiedInboxView.tsx', import.meta.url), 'utf8');

describe('Unified Inbox responsive layout', () => {
  it('constrains the inbox grid and its three columns without changing the desktop grid breakpoints', () => {
    expect(component).toContain('grid-cols-1 lg:grid-cols-12');
    expect(component).toContain('w-full min-w-0 max-w-full');
    expect(component).toContain('lg:col-span-3');
    expect(component).toContain('lg:col-span-6');
    expect(component).toContain('max-h-[300px]');
  });

  it('wraps long phone numbers, previews, message text, and keeps the composer input shrinkable', () => {
    expect(component).toContain('break-all text-[11px] font-mono');
    expect(component).toContain('[overflow-wrap:anywhere]');
    expect(component).toContain('whitespace-pre-wrap break-words');
    expect(component).toContain('min-w-0 flex-1 px-3.5 py-2');
  });
});
