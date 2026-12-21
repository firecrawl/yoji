import { describe, expect, it } from 'vitest';
import { inboxNotice } from './inboxNotice';
import { labelLead, newReactions, reactedWith, reactionText, reactorLabel } from './inboxReactions';
import { inInbox } from './agents';
import { blankMessage, reactionsInThread, rowContext, slackTs } from './integrations';
import { CANVAS, CANVAS_NAME } from './canvasAgent';

const r = (name: string, ...people: string[]) => ({ name, by: people.map((p) => ({ name: p })) });

describe('inbox reactions', () => {
  it('names everyone who reacted once, leading with the newest', () => {
    expect(reactorLabel([r('+1', 'Ana')])).toBe('Ana');
    expect(reactorLabel([r('+1', 'Ana'), r('heart', 'Ana', 'Ben')], 'Ben')).toBe('Ben and Ana');
    expect(reactorLabel([r('+1', 'Ana', 'Ben'), r('heart', 'Cy', 'Dee')], 'Cy')).toBe('Cy and 3 others');
    expect(reactorLabel([r('+1', 'Ana')], 'Gone')).toBe('Ana');
    expect(labelLead('Cy and 3 others', [r('+1', 'Ana', 'Cy')])).toBe('Cy');
    expect(labelLead('Cy and Ana', [r('+1', 'Ana')])).toBeUndefined();
  });

  it('says who reacted the way Slack does on hover', () => {
    expect(reactedWith({ name: 'eyes', count: 1, mine: true })).toBe('You reacted with :eyes:');
    expect(reactedWith({ name: 'eyes', count: 2, mine: true, names: ['Ana'] })).toBe('You and Ana reacted with :eyes:');
    expect(reactedWith({ name: '+1', count: 3, names: ['Ana', 'Ben', 'Cy'] })).toBe('Ana, Ben and Cy reacted with :+1:');
    expect(reactedWith({ name: '+1', count: 9, mine: true, names: ['Ana', 'Ben', 'Cy', 'Dee', 'Eve', 'Fay', 'Gus', 'Hal'] })).toBe('You, Ana, Ben, Cy, Dee, Eve and 3 others reacted with :+1:');
    expect(reactedWith({ name: '+1', count: 2, names: ['Ana'] })).toBe('Ana and 1 other reacted with :+1:');
    expect(reactedWith({ name: '+1', count: 2 })).toBe('2 people reacted with :+1:');
  });

  it('counts each new emoji-and-person pair as new', () => {
    expect(newReactions([r('+1', 'Ana')], [r('+1', 'Ana', 'Ben'), r('heart', 'Ana')])).toEqual([{ name: '+1', person: 'Ben' }, { name: 'heart', person: 'Ana' }]);
    expect(newReactions([r('+1', 'Ana', 'Ben')], [r('+1', 'Ana')])).toEqual([]);
  });

  it('reads as a reaction in notifications and rows', () => {
    expect(reactionText([{ name: '+1' }, { name: 'partyparrot' }])).toBe('👍 :partyparrot:');
    const base = { kind: 'reaction' as const, author: 'Ana and Ben', createdAt: 0, url: 'https://x.slack.com/archives/C1/p1' };
    expect(inboxNotice({ ...base, provider: 'slack', title: 'Shipped it', body: 'Shipped it', context: '#launch', reactions: [{ name: '+1', by: [] }, { name: 'heart', by: [] }] }))
      .toEqual({ title: 'Ana and Ben reacted 👍 ❤️ · #launch', body: 'Shipped it' });
    expect(inboxNotice({ ...base, provider: 'slack', title: 'ok', body: 'ok', context: 'Direct message', reactions: [{ name: 'eyes', by: [] }] }).title).toBe('Ana and Ben reacted 👀 · direct message');
    expect(inboxNotice({ ...base, provider: 'slack', kind: 'mention', title: 'Read it', body: 'Read <https://firecrawl.dev/blog|the post>', context: '#launch' }).body).toBe('Read the post');
    expect(inboxNotice({ ...base, provider: 'asana', title: 'Hero', body: 'Done, take a look', context: 'Website' })).toEqual({ title: 'Ana and Ben liked your comment on Hero', body: 'Done, take a look' });
    expect(inboxNotice({ ...base, provider: 'asana', title: 'Hero', body: '', context: 'Website' })).toEqual({ title: 'Ana and Ben liked your task', body: 'Hero' });
    expect(inboxNotice({ ...base, provider: CANVAS, kind: 'ready', title: 'v7', body: '[orbit-launch-v7](lumen://asset/revision-10c2?boardId=d677) is **ready**.', context: 'Orbit Visual' }))
      .toEqual({ title: `${CANVAS_NAME} finished · Orbit Visual`, body: 'orbit-launch-v7 is ready.' });
    expect(rowContext({ provider: 'slack', kind: 'reaction', context: '#launch' })).toBe('Reaction · #launch');
    expect(rowContext({ provider: 'asana', kind: 'reaction', context: 'Website' })).toBe('Liked · Website');
    expect(slackTs({ externalId: 'T1:U1:C1:100.000100:reactions' })).toBe('100.000100');
    expect(slackTs({ externalId: 'T1:U1:C1:100.000100' })).toBe('100.000100');
  });

  it('leaves a Slack DM reaction to the DM, and shows a channel one once, on its message', () => {
    expect(inInbox({ provider: 'slack', kind: 'reaction', read: false, context: 'Direct message' })).toBe(false);
    expect(inInbox({ provider: 'slack', kind: 'reaction', read: false, context: 'Group message' })).toBe(false);
    expect(inInbox({ provider: 'slack', kind: 'dm', read: false, context: 'Direct message' })).toBe(true);
    expect(inInbox({ provider: 'slack', kind: 'reaction', read: false, context: '#launch' })).toBe(true);
    expect(inInbox({ provider: 'asana', kind: 'reaction', read: false, context: 'Website' })).toBe(true);
    const item = { provider: 'slack' as const, kind: 'reaction' as const, externalId: 'T1:U1:C1:100.000100:reactions' };
    expect(reactionsInThread(item, null)).toBe(false);
    expect(reactionsInThread(item, [{ ts: '100.000100' }])).toBe(false);
    expect(reactionsInThread(item, [{ ts: '99.000100' }, { ts: '100.000100', reactions: [{ name: '+1', count: 1 }] }])).toBe(true);
    expect(reactionsInThread({ ...item, kind: 'mention' }, [{ ts: '100.000100', reactions: [{ name: '+1', count: 1 }] }])).toBe(false);
    expect(reactionsInThread({ provider: 'asana', kind: 'reaction', externalId: 'S1:reactions' }, [{ ts: 'S1', reactions: [{ name: '+1', count: 1 }] }])).toBe(false);
  });

  it('marks a message with neither text nor files as blank, so it shows a placeholder instead of an empty bubble', () => {
    expect(blankMessage({ text: '  ', files: 0 })).toBe(true);
    expect(blankMessage({ text: '', files: 1 })).toBe(false);
    expect(blankMessage({ text: '', files: 0, attachments: [{ id: 'F1', name: 'a.png', kind: 'image' }] })).toBe(false);
    expect(blankMessage({ text: 'hi', files: 0 })).toBe(false);
  });
});
