import { describe, expect, it } from 'vitest';
import { agentModelList, chatRunsAs, type AgentModelOption, type AgentModelStatus } from './agentModels';
import type { CapyModelList } from './capyModels';
import { chatAccept, chatFileKind, chatFileRefusal, chatTakes } from './chatFiles';

// What a chat with a model attaches: text files on every model, images and PDFs where the provider sends them. And the
// model its composer checks against, which is the one its chip and its refusals name: the model the chat runs on.

/** The deployment's house model in use, as yoji Agent is when Settings › Chats has no pick. */
const house: AgentModelStatus = {
  active: { kind: 'house', name: 'House', model: 'anthropic/claude-sonnet-5.5' },
  providers: [],
  house: { id: 'hm', name: 'House', model: 'anthropic/claude-sonnet-5.5' },
  labels: { 'anthropic/claude-sonnet-5.5': 'Claude Sonnet 5.5', 'anthropic/claude-opus-5.5': 'Claude Opus 5.5' },
};
const houseOptions: AgentModelOption[] = [{ provider: 'hm', kind: 'house', name: 'House', active: true, models: ['anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5'], labels: house.labels }];
/** Capy's catalog spells the same models with dashes, and names them. */
const catalog: CapyModelList = {
  items: [
    { id: 'anthropic/claude-opus-5-5', name: 'Claude Opus 5.5', reasoningModes: ['low', 'medium', 'high'], billing: '', route: 'subscription', fast: false, pro: false, ultrafast: false },
    { id: 'anthropic/claude-sonnet-5-5', name: 'Claude Sonnet 5.5', reasoningModes: ['low', 'medium', 'high'], billing: '', route: 'subscription', fast: false, pro: false, ultrafast: false },
  ],
  default: { modelId: 'anthropic/claude-opus-5-5', source: 'workspace' },
};

describe('what a chat with a model attaches', () => {
  it('knows text files by type or by extension, whatever type the system gave them', () => {
    expect(chatFileKind({ name: 'orbit-launch-plan.md', type: '' })).toBe('text');
    expect(chatFileKind({ name: 'plan.md', type: 'text/markdown' })).toBe('text');
    expect(chatFileKind({ name: 'app.ts', type: 'video/mp2t' })).toBe('text');
    expect(chatFileKind({ name: 'ci.yaml', type: 'application/octet-stream' })).toBe('text');
    for (const name of ['notes.txt', 'rows.csv', 'data.json', 'run.log', 'main.py', 'Main.swift', 'q.sql']) expect(chatFileKind({ name, type: '' })).toBe('text');
    expect(chatFileKind({ name: 'cat.png', type: 'image/png' })).toBe('image');
    expect(chatFileKind({ name: 'brief.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(chatFileKind({ name: 'clip.zip', type: 'application/zip' })).toBeNull();
  });

  it('lets every model read text files, and images and PDFs only where its provider sends them', () => {
    expect(chatTakes('house', 'anthropic/claude-sonnet-5.5')).toEqual(['text']);
    expect(chatTakes('anthropic', 'claude-opus-5-5')).toEqual(['text', 'image', 'pdf']);
    expect(chatTakes('openai', 'o3-mini')).toEqual(['text']);
    expect(chatTakes('openaiCompatible', 'llava')).toEqual(['text', 'image']);
  });

  it('allows a .md on a model that reads text only, and refuses an image there naming the model', () => {
    expect(chatFileRefusal(['text'], { name: 'orbit-launch-plan.md', type: 'text/markdown', size: 16_092 }, 'Claude Sonnet 5.5')).toBeNull();
    expect(chatFileRefusal(['text'], { name: 'cat.png', type: 'image/png', size: 10 }, 'Claude Sonnet 5.5')).toBe('cat.png can’t go to Claude Sonnet 5.5: it reads text files.');
    expect(chatFileRefusal(['text', 'image', 'pdf'], { name: 'cat.png', type: 'image/png', size: 10 }, 'Claude Opus 5.5')).toBeNull();
    expect(chatFileRefusal(['text'], { name: 'huge.txt', type: 'text/plain', size: 1024 * 1024 + 1 })).toBe('huge.txt is over the 1 MB limit for a text file.');
  });

  it('lets the picker offer text files on every model', () => {
    expect(chatAccept(['text']).split(',')).toEqual(expect.arrayContaining(['text/*', '.md', '.json', '.csv', '.ts']));
    expect(chatAccept(['text'])).not.toContain('image/png');
  });
});

describe('the model a chat with a model runs on', () => {
  it('names the house model in use by its name when nothing is picked, never by its id', () => {
    const built = agentModelList(house, houseOptions, { pick: null, missing: false }, catalog);
    expect(chatRunsAs(house, built, null, null)).toEqual({ kind: 'house', model: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', takes: ['text'] });
    expect(chatRunsAs(house, null, null, null)?.name).toBe('Claude Sonnet 5.5');
  });

  it('runs on Settings › Chats’ pick, then the chat’s own pick, and names the one it runs on as the picker does', () => {
    const state = { pick: { provider: 'hm', kind: 'house', name: 'House', model: 'anthropic/claude-opus-5.5' }, missing: false };
    const built = agentModelList(house, houseOptions, state, catalog);
    expect(chatRunsAs(house, built, null, { provider: 'hm', model: 'anthropic/claude-opus-5.5' })).toMatchObject({ model: 'anthropic/claude-opus-5.5', name: 'Claude Opus 5.5' });
    expect(chatRunsAs(house, built, { provider: 'hm', model: 'anthropic/claude-sonnet-5.5' }, { provider: 'hm', model: 'anthropic/claude-opus-5.5' })).toMatchObject({ model: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5' });
  });

  it('checks a chat on your own Anthropic key against that key’s model, which reads images and PDFs', () => {
    const status: AgentModelStatus = { ...house, providers: [{ _id: 'a1', kind: 'anthropic', name: 'Anthropic', model: 'claude-opus-5-5', active: false }] };
    const built = agentModelList(status, [...houseOptions, { provider: 'a1', kind: 'anthropic', name: 'Anthropic', active: false, models: ['claude-opus-5-5'] }], { pick: null, missing: false }, catalog);
    expect(chatRunsAs(status, built, { provider: 'a1', model: 'claude-opus-5-5' }, null)).toEqual({ kind: 'anthropic', model: 'claude-opus-5-5', name: 'Claude Opus 5.5', takes: ['text', 'image', 'pdf'] });
  });

  it('follows a pick whose key is gone to the model in use, and names that one', () => {
    expect(chatRunsAs(house, null, { provider: 'gone', model: 'claude-opus-5-5' }, null)).toMatchObject({ kind: 'house', name: 'Claude Sonnet 5.5' });
  });
});
