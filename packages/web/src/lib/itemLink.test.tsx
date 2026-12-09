import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { demoCaseState, emptyState } from '@midden/core';
import { LocalFileStore } from '../store/LocalFileStore';
import { useCaseStore } from '../store/useCaseStore';
import { useUiStore } from '../store/useUiStore';
import { useToasts } from '../store/useToasts';
import { eventUrl, hostUrl, parseRoute, routeHash, useRoute } from './router';
import { useItemLink } from './itemLink';

const demo = demoCaseState();
const EVENT = Object.keys(demo.events)[0]!;
const HOST = Object.keys(demo.hosts)[0]!;

describe('event routes', () => {
  it('parses an event with or without a view, and writes it back', () => {
    expect(parseRoute(`#/c/c1/e/${EVENT}`, 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'graph',
      eventId: EVENT,
    });
    expect(parseRoute(`#/c/c1/timeline/e/${EVENT}`, 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'timeline',
      eventId: EVENT,
    });
    // no id after /e/: just the case
    expect(parseRoute('#/c/c1/timeline/e', 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'timeline',
    });
    const r = { kind: 'case', caseId: 'c1', view: 'hosts', eventId: EVENT } as const;
    expect(routeHash(r)).toBe(`#/c/c1/hosts/e/${EVENT}`);
    expect(parseRoute(routeHash(r), 'server')).toEqual(r);
    expect(routeHash({ kind: 'case', caseId: 'c1', view: 'graph' })).toBe('#/c/c1/graph');
    expect(eventUrl('c1', EVENT)).toMatch(new RegExp(`^http[^#]*#/c/c1/graph/e/${EVENT}$`));
  });
});

describe('host routes', () => {
  it('parses a host with or without a view, and writes it back', () => {
    // a bare host link lands on the hosts tab
    expect(parseRoute(`#/c/c1/h/${HOST}`, 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'hosts',
      hostId: HOST,
    });
    expect(parseRoute(`#/c/c1/graph/h/${HOST}`, 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'graph',
      hostId: HOST,
    });
    expect(parseRoute('#/c/c1/hosts/h', 'server')).toEqual({
      kind: 'case',
      caseId: 'c1',
      view: 'hosts',
    });
    const r = { kind: 'case', caseId: 'c1', view: 'timeline', hostId: 'h/1 x' } as const;
    expect(routeHash(r)).toBe('#/c/c1/timeline/h/h%2F1%20x');
    expect(parseRoute(routeHash(r), 'server')).toEqual(r);
    expect(hostUrl('c1', HOST)).toMatch(new RegExp(`^http[^#]*#/c/c1/hosts/h/${HOST}$`));
  });
});

describe('the event link in the address bar', () => {
  const go = (hash: string): void =>
    act(() => useRoute.getState().navigate(parseRoute(hash, 'server')));

  afterEach(() => {
    act(() => {
      useUiStore.getState().closeModal();
      useCaseStore.getState().attachAdapter(new LocalFileStore(emptyState()));
      useRoute.getState().navigate({ kind: 'cases' });
      useToasts.setState({ toasts: [] });
    });
  });

  it('opens a linked event once its case has loaded', () => {
    go(`#/c/c1/timeline/e/${EVENT}`);
    renderHook(() => useItemLink('c1'));
    expect(useUiStore.getState().modal.kind).toBe('none');
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    expect(useUiStore.getState().modal).toEqual({ kind: 'event', id: EVENT });
    expect(useUiStore.getState().sel).toBe(EVENT);
    expect(location.hash).toBe(`#/c/c1/timeline/e/${EVENT}`);
  });

  it('puts an opened event in the address bar and takes it off on close', () => {
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    go('#/c/c1/hosts');
    renderHook(() => useItemLink('c1'));
    const before = history.length;
    act(() => useUiStore.getState().openModal({ kind: 'event', id: EVENT }));
    expect(location.hash).toBe(`#/c/c1/hosts/e/${EVENT}`);
    act(() => useUiStore.getState().closeModal());
    expect(location.hash).toBe('#/c/c1/hosts');
    // replaced, not pushed: Back leaves the case instead of reopening the event
    expect(history.length).toBe(before);
    // a new, unsaved event has no address
    act(() => useUiStore.getState().openModal({ kind: 'event', id: null }));
    expect(location.hash).toBe('#/c/c1/hosts');
  });

  it('says so when the linked event is gone', () => {
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    go('#/c/c1/graph/e/ev_gone');
    renderHook(() => useItemLink('c1'));
    expect(useUiStore.getState().modal.kind).toBe('none');
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual([
      'That event is not in this case. It may have been deleted.',
    ]);
    expect(location.hash).toBe('#/c/c1/graph');
  });

  it('opens a linked host once its case has loaded', () => {
    go(`#/c/c1/h/${HOST}`);
    renderHook(() => useItemLink('c1'));
    expect(useUiStore.getState().modal.kind).toBe('none');
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    expect(useUiStore.getState().modal).toEqual({ kind: 'host', id: HOST });
    expect(location.hash).toBe(`#/c/c1/hosts/h/${HOST}`);
  });

  it('puts an opened host in the address bar, swaps it for an event, and clears it', () => {
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    go('#/c/c1/hosts');
    renderHook(() => useItemLink('c1'));
    act(() => useUiStore.getState().openModal({ kind: 'host', id: HOST }));
    expect(location.hash).toBe(`#/c/c1/hosts/h/${HOST}`);
    act(() => useUiStore.getState().openModal({ kind: 'event', id: EVENT }));
    expect(location.hash).toBe(`#/c/c1/hosts/e/${EVENT}`);
    act(() => useUiStore.getState().closeModal());
    expect(location.hash).toBe('#/c/c1/hosts');
    // a new, unsaved host has no address
    act(() => useUiStore.getState().openModal({ kind: 'host', id: null }));
    expect(location.hash).toBe('#/c/c1/hosts');
  });

  it('says so when the linked host is gone', () => {
    act(() => useCaseStore.getState().attachAdapter(new LocalFileStore(demo), { caseId: 'c1' }));
    go('#/c/c1/hosts/h/h_gone');
    renderHook(() => useItemLink('c1'));
    expect(useUiStore.getState().modal.kind).toBe('none');
    expect(useToasts.getState().toasts.map((t) => t.message)).toEqual([
      'That host is not in this case. It may have been deleted.',
    ]);
    expect(location.hash).toBe('#/c/c1/hosts');
  });
});
