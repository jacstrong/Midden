import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useToasts } from '../store/useToasts';
import { ClassificationBanner, HIDE_MS, hiddenUntil, textColorFor } from './ClassificationBanner';

describe('textColorFor', () => {
  it('picks whichever of black or white reads better', () => {
    expect(textColorFor('#007a33')).toBe('#ffffff');
    expect(textColorFor('#c8102e')).toBe('#ffffff');
    expect(textColorFor('#0033a0')).toBe('#ffffff');
    expect(textColorFor('#fce83a')).toBe('#000000');
    expect(textColorFor('#ff8c00')).toBe('#000000');
    expect(textColorFor('#ffffff')).toBe('#000000');
  });
});

describe('ClassificationBanner', () => {
  let banner: { text: string; color: string } | null;
  beforeEach(() => {
    localStorage.clear();
    banner = { text: 'UNCLASSIFIED', color: '#007a33' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ banner }), { status: 200 })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the server banner with readable text and makes room for it', async () => {
    render(<ClassificationBanner />);
    const el = await screen.findByTestId('classification-banner');
    expect(el.textContent).toBe('UNCLASSIFIED');
    expect(el.style.color).toBe('rgb(255, 255, 255)');
    expect(document.documentElement.classList.contains('has-banner')).toBe(true);
  });

  it('shows nothing when the server has no banner', async () => {
    banner = null;
    render(<ClassificationBanner />);
    await act(async () => {});
    expect(screen.queryByTestId('classification-banner')).toBeNull();
    expect(document.documentElement.classList.contains('has-banner')).toBe(false);
  });

  it('hides for 30 minutes when clicked, then comes back', async () => {
    render(<ClassificationBanner />);
    const el = await screen.findByTestId('classification-banner');
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
    fireEvent.click(el);
    expect(screen.queryByTestId('classification-banner')).toBeNull();
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      'Banner hidden for 30 minutes',
    );
    expect(document.documentElement.classList.contains('has-banner')).toBe(false);
    expect(hiddenUntil('UNCLASSIFIED')).toBeGreaterThan(Date.now());
    // A different banner is not hidden by that click.
    expect(hiddenUntil('SECRET')).toBe(0);

    act(() => vi.advanceTimersByTime(HIDE_MS - 1000));
    expect(screen.queryByTestId('classification-banner')).toBeNull();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByTestId('classification-banner')).toBeTruthy();
  });

  it('stays hidden across a reload within the 30 minutes', async () => {
    localStorage.setItem(
      'midden.banner.hidden',
      JSON.stringify({ text: 'UNCLASSIFIED', until: Date.now() + 60_000 }),
    );
    render(<ClassificationBanner />);
    await act(async () => {});
    expect(screen.queryByTestId('classification-banner')).toBeNull();
  });
});
