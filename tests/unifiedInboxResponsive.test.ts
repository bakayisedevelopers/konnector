import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const component = readFileSync(new URL('../src/components/dashboard/UnifiedInboxView.tsx', import.meta.url), 'utf8');

describe('Unified Inbox responsive layout', () => {
  it('stacks the conversation list and message view on mobile, then uses a constrained two-column desktop layout', () => {
    expect(component).toContain('grid-cols-1');
    expect(component).toContain('lg:grid-cols-[minmax(240px,0.85fr)_minmax(0,2fr)]');
    expect(component).toContain('w-full min-w-0 max-w-full');
    expect(component).toContain('max-h-[280px]');
    expect(component).toContain('lg:max-h-none');
    expect(component).toContain('overflow-hidden');
  });

  it('wraps long phone numbers, previews, message text, and keeps the composer input shrinkable', () => {
    expect(component).toContain('break-all text-[11px] font-mono');
    expect(component).toContain('[overflow-wrap:anywhere]');
    expect(component).toContain('whitespace-pre-wrap break-words');
    expect(component).toContain('min-w-0 flex-1 px-3.5 py-2');
  });
});
