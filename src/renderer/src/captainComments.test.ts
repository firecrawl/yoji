// @vitest-environment jsdom
// A Captain's chat draws a message without the HTML comments it carries: they hold data for other apps, not words for you.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Captain, CaptainMessage, CaptainView } from '../../shared/captains';

const state = vi.hoisted(() => ({ view: null as CaptainView | null }));
vi.mock('./integrationsData', async (original) => ({
  ...(await original<typeof import('./integrationsData')>()),
  useCaptain: () => ({ view: state.view, error: null, earlier: [], more: false, loadingEarlier: false, loadEarlier: () => undefined, refresh: async () => undefined }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  HTMLElement.prototype.scrollTo = function () {} as HTMLElement['scrollTo'];
});

const { CaptainPane } = await import('./Captains');

const captain: Captain = { id: 'cap1', name: 'Halcyon', color: '#AE69B1', avatar: { emoji: '🎩' }, status: 'idle', needsYou: false, crewNeedsYou: 0, crewCount: 0, unread: false, lastActivityAt: 0 };
const source = new Proxy({}, { get: (_, k) => (k === 'then' || k === 'connection' || k === 'peek' ? undefined : k === 'watch' ? () => () => undefined : async () => undefined) }) as never;

let root: Root, host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = (messages: CaptainMessage[]) => {
  state.view = { captain, needs: [], crew: [], ask: null, messages, before: null };
  act(() => root.render(createElement(CaptainPane, { id: 'cap1', fallback: captain, source, onChanged: () => undefined })));
};

describe('a Captain chat hides the HTML comments a message carries', () => {
  it('draws your message, the Captain’s reply and an agent’s note without them, and a message that is only a comment as no bubble', () => {
    show([
      { id: 'y1', mine: true, at: 1, text: 'Move the title right.\n\n<!-- app:context {"scene":"intro"} -->' },
      { id: 'c1', mine: false, senderId: 'cap1', at: 2, text: 'Done, the new version is ready.\n<!-- app:result {"id":"v2"} -->' },
      { id: 'n1', mine: false, senderId: 'jam_peer', from: 'Peer → Halcyon', sender: { name: 'Peer', color: '#000' }, at: 3, text: '<!-- app:context {"x":1} -->\nHeads-up on the guard.' },
      { id: 'y2', mine: true, at: 4, text: '<!-- app:ping {} -->' },
    ]);
    const text = host.textContent ?? '';
    expect(text).toContain('Move the title right.');
    expect(text).toContain('Done, the new version is ready.');
    expect(text).toContain('Heads-up on the guard.');
    expect(text).not.toContain('<!--');
    expect(text).not.toContain('app:');
    expect(host.querySelector('[data-msg="y2"] .ag-bubble')).toBeNull();
  });

  it('still shows a comment written inside code', () => {
    show([{ id: 'c1', mine: false, senderId: 'cap1', at: 2, text: 'Close it with `<!-- yoji:close {"id":"x"} -->`.' }]);
    expect(host.textContent).toContain('<!-- yoji:close {"id":"x"} -->');
  });
});
