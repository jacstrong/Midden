import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { demoCaseState, sortedEvents, type KioskScreen } from '@midden/core';
import { parseRoute, routeHash } from '../lib/router';
import ReplayView from '../replay/ReplayView';
import { isLand, landDots, subsolarPoint, sunHeight } from './world';
import { validZone, zonesOf } from './screens';

describe('kiosk routes', () => {
  it('parses and writes the kiosk pages', () => {
    expect(parseRoute('#/kiosks', 'server')).toEqual({ kind: 'kiosks' });
    expect(parseRoute('#/kiosk', 'server')).toEqual({ kind: 'kiosk', kioskId: null });
    expect(parseRoute('#/kiosk/ki_1', 'server')).toEqual({ kind: 'kiosk', kioskId: 'ki_1' });
    expect(routeHash({ kind: 'kiosk', kioskId: 'ki_1' })).toBe('#/kiosk/ki_1');
    expect(routeHash({ kind: 'kiosk', kioskId: null })).toBe('#/kiosk');
    expect(routeHash({ kind: 'kiosks' })).toBe('#/kiosks');
    // The standalone file has no kiosks.
    expect(parseRoute('#/kiosk', 'standalone').kind).toBe('standalone');
  });
});

describe('day and night map', () => {
  it('knows roughly where land is', () => {
    expect(isLand(48, 2)).toBe(true); // Paris
    expect(isLand(-25, 135)).toBe(true); // central Australia
    expect(isLand(0, -150)).toBe(false); // Pacific
    expect(isLand(35, -40)).toBe(false); // Atlantic
    expect(landDots().length).toBeGreaterThan(1000);
  });

  it('puts the sun overhead in the right place', () => {
    // June solstice, noon UTC: over the Tropic of Cancer near Greenwich.
    const [lat, lon] = subsolarPoint(new Date('2026-06-21T12:00:00Z'));
    expect(lat).toBeGreaterThan(23);
    expect(lat).toBeLessThan(24);
    expect(Math.abs(lon)).toBeLessThan(3);
    // Midnight UTC: the other side of the world.
    const [, lon2] = subsolarPoint(new Date('2026-03-20T00:00:00Z'));
    expect(Math.abs(Math.abs(lon2) - 180)).toBeLessThan(3);
    expect(sunHeight(0, 0, [0, 0])).toBeCloseTo(1);
    expect(sunHeight(0, 180, [0, 0])).toBeCloseTo(-1);
  });
});

describe('clock zones', () => {
  it('defaults to UTC and this computer, and checks zone names', () => {
    const s: KioskScreen = { id: 'c', kind: 'clock', seconds: 30 };
    expect(zonesOf(s)[0]).toEqual({ label: 'UTC', tz: 'UTC' });
    expect(zonesOf({ ...s, zones: [{ label: 'Op', tz: 'Asia/Seoul' }] })).toHaveLength(1);
    expect(validZone('Europe/Berlin')).toBe(true);
    expect(validZone('Mars/Olympus')).toBe(false);
  });
});

describe('attack replay', () => {
  const state = demoCaseState();
  const events = sortedEvents(state);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reveals the graph event by event and stops at the end in the app', () => {
    const onClose = vi.fn();
    render(
      <ReplayView
        state={state}
        events={events}
        tz="utc"
        mode="app"
        scope="case"
        pace={{ totalMs: 30_000 }}
        onClose={onClose}
      />,
    );
    const shown = (): number => screen.queryAllByTestId('graph-node').length;
    expect(shown()).toBe(0);
    act(() => vi.advanceTimersByTime(10_000));
    const mid = shown();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(events.length);
    act(() => vi.advanceTimersByTime(25_000));
    expect(shown()).toBe(events.length);
    expect(screen.getByTestId('replay-play').textContent).toMatch(/again/);
    expect(screen.getByTestId('replay-caption').textContent).toContain(
      `${events.length}/${events.length}`,
    );
    fireEvent.click(screen.getByTestId('replay-close'));
    expect(onClose).toHaveBeenCalled();
  });

  it('gives each event eight seconds by default in the app', () => {
    render(
      <ReplayView
        state={state}
        events={events}
        tz="utc"
        mode="app"
        scope="case"
        pace={{ stepMs: 8000 }}
      />,
    );
    const shown = (): number => screen.queryAllByTestId('graph-node').length;
    act(() => vi.advanceTimersByTime(1000));
    expect(shown()).toBe(1);
    act(() => vi.advanceTimersByTime(8000));
    expect(shown()).toBe(2);
    expect((screen.getByTestId('replay-pace') as HTMLSelectElement).value).toBe('s:8');
    fireEvent.change(screen.getByTestId('replay-pace'), { target: { value: 't:30' } });
    act(() => vi.advanceTimersByTime(31_000));
    expect(shown()).toBe(events.length);
  });

  it('steps forward with the down arrow and back with the up arrow', () => {
    render(
      <ReplayView
        state={state}
        events={events}
        tz="utc"
        mode="kiosk"
        scope="case"
        pace={{ stepMs: 8000 }}
      />,
    );
    const shown = (): number => screen.queryAllByTestId('graph-node').length;
    act(() => vi.advanceTimersByTime(1000));
    expect(shown()).toBe(1);
    act(() => {
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(window, { key: 'ArrowDown' });
    });
    expect(shown()).toBe(3);
    act(() => {
      fireEvent.keyDown(window, { key: 'ArrowUp' });
    });
    expect(shown()).toBe(2);
    expect(screen.getByTestId('replay-caption').textContent).toContain(`2/${events.length}`);
  });

  it('replays one branch: fewer events, captioned with the path', () => {
    render(
      <ReplayView
        state={state}
        events={events}
        tz="utc"
        mode="kiosk"
        scope="branch"
        hostId="h_dc"
        pace={{ totalMs: 20_000 }}
      />,
    );
    act(() => vi.advanceTimersByTime(19_000));
    const n = screen.queryAllByTestId('graph-node').length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(events.length);
    expect(screen.getByTestId('replay-caption').textContent).toMatch(/Path to/);
  });

  it('loops on a kiosk, moving from the whole case to the first branch in auto mode', () => {
    render(
      <ReplayView
        state={state}
        events={events}
        tz="utc"
        mode="kiosk"
        scope="auto"
        pace={{ totalMs: 20_000 }}
      />,
    );
    expect(screen.getByTestId('replay-caption').textContent).toMatch(/Whole case/);
    act(() => vi.advanceTimersByTime(20_500));
    expect(screen.getByTestId('replay-caption').textContent).toMatch(/Path to/);
  });
});
