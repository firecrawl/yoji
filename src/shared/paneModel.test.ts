import { describe, expect, it } from 'vitest';
import { foldedCount, pickerGroups, shownGroups, type CapyModel, type CapyModelList, type ModelDefaults } from './capyModels';
import { levelPick, moveLocalPick, paneLevels, paneSend, paneTarget } from './paneModel';

const model = (id: string, name: string, extra: Partial<CapyModel> = {}): CapyModel => ({ id, name, billing: 'Capy API', route: 'capy', reasoningModes: [], fast: false, pro: false, ultrafast: false, ...extra });
const list: CapyModelList = {
  items: [
    model('anthropic/claude-opus-5-5', 'Claude Opus 5.5', { billing: 'Claude plan', route: 'claude', reasoningModes: ['low', 'medium', 'high', 'max'] }),
    model('anthropic/claude-opus-4-8', 'Claude Opus 4.8', { billing: 'Claude plan', route: 'claude', reasoningModes: ['low', 'high'] }),
    model('openai/gpt-6.2-sol', 'GPT-6.2 Sol', { billing: 'Codex plan', route: 'codex', reasoningModes: ['low', 'medium', 'high', 'xhigh'], fast: true }),
    model('zai/glm-5.3', 'GLM 5.3', { billing: 'OpenRouter key', route: 'openrouter' }),
  ],
  default: { modelId: 'anthropic/claude-opus-5-5', source: 'organization' },
};
const sol = { modelId: 'openai/gpt-6.2-sol', reasoningMode: 'high' as const };
const defaults: ModelDefaults = { workspace: { modelId: 'zai/glm-5.3' }, agents: { cap1: sol }, projectId: null, chats: { jam_chat: { modelId: 'anthropic/claude-opus-4-8', reasoningMode: 'low' } } };

describe('a pane’s model, the same on the Mac and the phone', () => {
  it('writes a Captain’s default or a plain Capy chat’s own pick', () => {
    expect(paneTarget('cap1', false)).toBe('agent:cap1');
    expect(paneTarget('jam_chat', true)).toBe('chat:jam_chat');
  });

  it('reads the pick back from the one defaults query, over the workspace’s', () => {
    expect(paneLevels(defaults, 'cap1', false)).toEqual({ value: sol, inherit: { workspace: { modelId: 'zai/glm-5.3' } } });
    expect(paneLevels(defaults, 'jam_chat', true).value).toEqual({ modelId: 'anthropic/claude-opus-4-8', reasoningMode: 'low' });
    expect(paneLevels(defaults, 'cap2', false).value).toBeNull();
    expect(paneLevels({ workspace: null, agents: {}, projectId: null }, 'jam_chat', true)).toEqual({ value: null, inherit: { workspace: null } });
    expect(paneLevels(null, 'cap1', false)).toEqual({ value: null, inherit: { workspace: null } });
  });

  it('sends the pick, else the workspace’s, else Capy’s, fitted to the model', () => {
    expect(paneSend(list, defaults, 'cap1', false)).toEqual(sol);
    expect(paneSend(list, defaults, 'jam_chat', true)).toEqual({ modelId: 'anthropic/claude-opus-4-8', reasoningMode: 'low' });
    expect(paneSend(list, defaults, 'cap2', false)).toEqual({ modelId: 'zai/glm-5.3' });
    expect(paneSend(list, null, 'cap2', false)).toEqual({ modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'medium' });
    expect(paneSend(list, { ...defaults, agents: { cap1: { modelId: 'gone/model' } } }, 'cap1', false)).toEqual({ modelId: 'zai/glm-5.3' });
  });

  it('stores a pick only while it differs from what the levels under it run', () => {
    expect(levelPick(list, { workspace: null }, { modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'medium' })).toBeNull();
    expect(levelPick(list, { workspace: null }, { modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'high' })).toEqual({ modelId: 'anthropic/claude-opus-5-5', reasoningMode: 'high' });
    expect(levelPick(list, { workspace: { modelId: 'zai/glm-5.3' } }, { modelId: 'zai/glm-5.3', reasoningMode: 'high' })).toBeNull();
    expect(levelPick(list, undefined, { modelId: 'anthropic/claude-opus-4-8', reasoningMode: 'max' })).toEqual({ modelId: 'anthropic/claude-opus-4-8', reasoningMode: 'high' });
  });

  it('moves an older Mac’s local pick only while the deployment has none for the chat', () => {
    expect(moveLocalPick(null, 'jam_chat')).toBe('wait');
    expect(moveLocalPick(defaults, 'jam_chat')).toBe('clear');
    expect(moveLocalPick(defaults, 'jam_other')).toBe('write');
    expect(moveLocalPick({ workspace: null, agents: {}, projectId: null }, 'jam_chat')).toBe('write');
  });

  it('lists the same rows in the popover and the sheet: current models, the pick kept, older ones folded', () => {
    const groups = pickerGroups(list);
    expect(shownGroups(groups, { query: '', all: false }).flatMap((g) => g.models.map((m) => m.id))).toEqual(['anthropic/claude-opus-5-5', 'openai/gpt-6.2-sol', 'zai/glm-5.3']);
    expect(foldedCount(groups)).toBe(1);
    expect(shownGroups(groups, { query: '', all: false, keep: 'anthropic/claude-opus-4-8' }).flatMap((g) => g.models.map((m) => m.id))).toContain('anthropic/claude-opus-4-8');
    expect(foldedCount(groups, 'anthropic/claude-opus-4-8')).toBe(0);
    expect(shownGroups(groups, { query: 'opus', all: false }).flatMap((g) => g.models.map((m) => m.id))).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-opus-4-8']);
    expect(shownGroups(groups, { query: '', all: true }).flatMap((g) => g.models)).toHaveLength(4);
  });
});
