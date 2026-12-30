import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapyModel, CapyModelList } from './capyModels';
import { CAPY_MODELS_KEPT_MS, capyModelsStale, capyModelsState, loadCapyModels, type IntegrationsSource } from './integrations';

const model = (id: string, name: string): CapyModel => ({ id, name, billing: 'Claude plan', route: 'member_seat', reasoningModes: ['low', 'medium', 'high'], fast: false, pro: false, ultrafast: false });
const before: CapyModelList = { items: [model('anthropic/claude-opus-5-5', 'Claude Opus 5.5')], default: { modelId: 'anthropic/claude-opus-5-5', source: 'personal' } };
const after: CapyModelList = { items: [model('anthropic/claude-opus-5-6', 'Claude Opus 5.6'), ...before.items], default: before.default };

function sourceOf(...answers: (CapyModelList | Error)[]) {
  const capyModels = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (next instanceof Error) throw next;
    return next;
  });
  return { source: { capyModels } as unknown as IntegrationsSource, capyModels };
}

describe('capyModelsStale', () => {
  it('is due once the read is as old as the keep window, and always when never read', () => {
    expect(capyModelsStale(1_000, 1_000 + CAPY_MODELS_KEPT_MS - 1)).toBe(false);
    expect(capyModelsStale(1_000, 1_000 + CAPY_MODELS_KEPT_MS)).toBe(true);
    expect(capyModelsStale(0, Date.now())).toBe(true);
  });
});

describe('loadCapyModels', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('reads once, then again only when a picker opens after the list is over ten minutes old', async () => {
    const { source, capyModels } = sourceOf(before, after);
    await loadCapyModels(source);
    expect(capyModelsState(source).list).toEqual(before);

    vi.advanceTimersByTime(CAPY_MODELS_KEPT_MS - 1);
    expect(loadCapyModels(source)).toBeUndefined();
    expect(capyModels).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    const asking = loadCapyModels(source);
    expect(asking).toBeDefined();
    expect(capyModelsState(source)).toEqual({ list: before, error: null, loading: true });
    await asking;
    expect(capyModels).toHaveBeenCalledTimes(2);
    expect(capyModelsState(source)).toEqual({ list: after, error: null, loading: false });
  });

  it('shares one request between pickers opening at once', async () => {
    const { source, capyModels } = sourceOf(before);
    const first = loadCapyModels(source), second = loadCapyModels(source);
    expect(second).toBe(first);
    await first;
    expect(capyModels).toHaveBeenCalledTimes(1);
  });

  it('keeps the list on a failed read and tries again the next time a picker opens', async () => {
    const { source, capyModels } = sourceOf(before, new Error('offline'), after);
    await loadCapyModels(source);
    vi.advanceTimersByTime(CAPY_MODELS_KEPT_MS);
    await loadCapyModels(source);
    expect(capyModelsState(source)).toMatchObject({ list: before, error: 'offline', loading: false });

    await loadCapyModels(source);
    expect(capyModels).toHaveBeenCalledTimes(3);
    expect(capyModelsState(source)).toEqual({ list: after, error: null, loading: false });
  });

  it('asks again on retry even while the list is fresh', async () => {
    const { source, capyModels } = sourceOf(before, after);
    await loadCapyModels(source);
    await loadCapyModels(source, true);
    expect(capyModels).toHaveBeenCalledTimes(2);
    expect(capyModelsState(source).list).toEqual(after);
  });
});
