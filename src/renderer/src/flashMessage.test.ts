// @vitest-environment jsdom
// A message an In flight row opened flashes once in the neutral --flash tint, never the accent, on its usual timing.
import { describe, expect, it, vi } from 'vitest';
import { DUR } from '../../shared/motion';

vi.mock('./data', () => ({ ...Object.fromEntries(['projectAct', 'pushUndo', 'pushUndoStep', 'run', 'undo', 'getConn', 'useConn', 'getClient', 'subscribeModel', 'errorText', 'uploadImage', 'useAgentConn', 'getAgentConn', 'tagAct'].map((k) => [k, vi.fn()])), act: vi.fn(), actMany: vi.fn(), actBatch: vi.fn(), getModel: vi.fn(), useModel: vi.fn() }));

const { flashMessage } = await import('./Captains');

describe('flashMessage', () => {
  it('flashes the bubble in the neutral tint over DUR.highlight', () => {
    const msg = document.body.appendChild(document.createElement('div'));
    const bubble = msg.appendChild(document.createElement('div'));
    bubble.className = 'ag-bubble';
    msg.scrollIntoView = vi.fn();
    const animate = vi.fn();
    bubble.animate = animate;
    flashMessage(msg);
    expect(animate).toHaveBeenCalledOnce();
    const [frames, opts] = animate.mock.calls[0]!;
    expect(JSON.stringify(frames)).toContain('var(--flash)');
    expect(JSON.stringify(frames)).not.toContain('--acc');
    expect(opts.duration).toBe(DUR.highlight);
  });
});
