// Capy decision requests in full: a yoji:ask marker that carries the request as its agent sent it (key, title, Markdown
// context, options with what each does, the recommended one, and a task's link and watching line), the options an agent
// wrote out beside a request Capy's API sends without them, and the one key per card that keeps a double press to one answer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_CONTEXT_MAX, askDecision, askMarkers, askRows, contextLead } from './ask';
import { capyForm, proseOptions, withProseOptions, type AskTranscriptRow, type CaptainView, type PendingCaptainSend } from './captains';
import { askCard, cardSendKey } from './cards';

vi.mock('convex/react', () => ({ ConvexReactClient: class {} }));
const { captainSendsOf, cardAnswerKey, sendToCaptain, keepCaptainViews } = await import('./integrations');
type IntegrationsSource = import('./integrations').IntegrationsSource;

afterEach(() => {
  keepCaptainViews(null);
  vi.restoreAllMocks();
});

/** A request a Captain sent (yoji-agent-task-reader), as its request_decision input. */
const reader = {
  key: 'yoji-agent-task-reader',
  title: 'Let agents read yoji tasks (private, read-only)?',
  context: "This lets the video tool read the post copy straight from a yoji task when you say \"make me a video for YJ-123\".\n\n- **Go, personal token:** only your Captains can use it (my pick).\n- **Go, shared token:** any Captain in the org can use it.\n- **Not yet:** keep pasting copy by hand.\n\nProjects it can read: only your launch/posts project, unless you name others.",
  options: [
    { label: 'Go, personal', does: 'The Captain builds and deploys it; token stored as your personal Capy variable; launch/posts project only' },
    { label: 'Go, shared', does: 'Same build, token shared org-wide' },
    { label: 'Not yet', does: 'Nothing is built; skill keeps taking pasted copy' },
  ],
  recommended: 0,
};
const marker = (v: unknown) => `Two calls for you.\n\n<!-- yoji:ask ${JSON.stringify(v)} -->`;

describe('a yoji:ask marker carrying a Capy decision request', () => {
  it('reads it in full: key, title, Markdown context with its line breaks and list, each option with what it does, the recommended one first', () => {
    const [a] = askMarkers(marker(reader));
    expect(a).toMatchObject({ key: 'yoji-agent-task-reader', ref: 'yoji-agent-task-reader', title: 'Let agents read yoji tasks (private, read-only)?', recommended: true });
    expect(a!.context).toBe(reader.context);
    expect(a!.context!.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(3);
    expect(a!.options).toEqual([
      { label: 'Go, personal', does: reader.options[0]!.does, reply: 'Go, personal on yoji-agent-task-reader' },
      { label: 'Go, shared', does: 'Same build, token shared org-wide', reply: 'Go, shared on yoji-agent-task-reader' },
      { label: 'Not yet', does: 'Nothing is built; skill keeps taking pasted copy', reply: 'Not yet on yoji-agent-task-reader' },
    ]);
    expect(a!.task).toBeUndefined();
  });

  it('leads with the recommended option wherever it is listed, and marks none recommended without the field', () => {
    expect(askMarkers(marker({ ...reader, recommended: 2 }))[0]!.options.map((o) => o.label)).toEqual(['Not yet', 'Go, personal', 'Go, shared']);
    const plain = askMarkers(marker({ ...reader, recommended: undefined }))[0]!;
    expect(plain.recommended).toBeUndefined();
    expect(plain.options[0]!.label).toBe('Go, personal');
    expect(askMarkers(marker({ ...reader, recommended: 9 }))[0]!.recommended).toBeUndefined();
  });

  it('takes options given as bare labels, as an agent wrote them', () => {
    const [a] = askMarkers('<!-- yoji:ask {"key":"go-agent-task-reader","title":"Build the private read-only task reader for agents?","options":["Go with A (Personal token)","Go with A (Shared token)","Not yet"]} -->');
    expect(a!.options.map((o) => [o.label, o.reply])).toEqual([
      ['Go with A (Personal token)', 'Go with A (Personal token) on go-agent-task-reader'],
      ['Go with A (Shared token)', 'Go with A (Shared token) on go-agent-task-reader'],
      ['Not yet', 'Not yet on go-agent-task-reader'],
    ]);
  });

  it('tidies the context but keeps it Markdown, and cuts a very long one', () => {
    expect(askMarkers(marker({ key: 'k', title: 'T', context: '  One.  \r\n\r\n\r\n\r\n- a\n- b  ' }))[0]!.context).toBe('One.\n\n- a\n- b');
    const long = askMarkers(marker({ key: 'k', title: 'T', context: 'word '.repeat(2000) }))[0]!.context!;
    expect(long.length).toBeLessThanOrEqual(ASK_CONTEXT_MAX + 1);
    expect(long.endsWith('…')).toBe(true);
  });

  it('draws a task with no options as its link and a Done that answers it, or nothing to press while the agent watches', () => {
    const task = askMarkers(marker({ key: 'dns-record', title: 'Add the TXT record in Cloudflare', link: { label: 'Open Cloudflare', url: 'https://dash.cloudflare.com/x' } }))[0]!;
    expect(task).toMatchObject({ task: true, link: { label: 'Open Cloudflare', url: 'https://dash.cloudflare.com/x' } });
    expect(task.options).toEqual([{ label: 'Done', reply: 'done on dns-record' }]);
    expect(askDecision('done on dns-record', task)).toBe('Done');
    const watched = askMarkers(marker({ key: 'dns-record', title: 'Add the TXT record', link: { label: 'Open Cloudflare', url: 'https://dash.cloudflare.com/x' }, watching: 'I check the record every minute and close this when it resolves' }))[0]!;
    expect(watched).toMatchObject({ task: true, watching: 'I check the record every minute and close this when it resolves' });
    expect(watched.options).toEqual([]);
  });

  it('leaves out a link that is not https, and a marker with options is never a task', () => {
    const a = askMarkers(marker({ key: 'k', title: 'T', link: { label: 'x', url: 'http://example.com' }, watching: 'w' }))[0]!;
    expect(a.link).toBeUndefined();
    expect(a.task).toBe(true);
    const b = askMarkers(marker({ ...reader, link: { label: 'Docs', url: 'https://example.com' } }))[0]!;
    expect(b.task).toBeUndefined();
    expect(b.options).toHaveLength(3);
  });

  it('folds to what you picked once your reply is in the transcript, and is still open before it', () => {
    const text = marker(reader);
    expect(askRows(text, [])[0]!.state).toBe('open');
    const [row] = askRows(text, ['Go, personal on yoji-agent-task-reader']);
    expect(row).toMatchObject({ state: 'chosen', chosen: 'Go, personal' });
    expect(askCard(row!, [])).toMatchObject({ phase: 'approved', label: 'Go, personal', reply: 'Go, personal on yoji-agent-task-reader' });
  });
});

/** The Captain's message that went with the request. */
const said = `Halcyon has scoped how agents could read your yoji tasks. It is read-only.

1. **Go, personal token** (my pick): only your Captains can use it, and it reads your launch/posts project only.
2. **Go, shared token:** any Captain in the org can use it.
3. **Not yet:** you keep pasting the copy in.

If it should read projects other than launch/posts, name them in your reply.`;

describe('options an agent wrote out beside a request', () => {
  it('reads a numbered list of bold labels, what each does and the one it picked', () => {
    expect(proseOptions(said, 'yoji-agent-task-reader')).toEqual({
      recommended: 0,
      options: [
        { label: 'Go, personal token', does: 'only your Captains can use it, and it reads your launch/posts project only.', reply: 'Go, personal token on yoji-agent-task-reader' },
        { label: 'Go, shared token', does: 'any Captain in the org can use it.', reply: 'Go, shared token on yoji-agent-task-reader' },
        { label: 'Not yet', does: 'you keep pasting the copy in.', reply: 'Not yet on yoji-agent-task-reader' },
      ],
    });
  });

  it('reads bullets with the label and colon in bold, and the pick at the end', () => {
    const got = proseOptions('- **Ship all:** merges the 10 (recommended)\n- **Hold:** nothing merges', 'k');
    expect(got?.recommended).toBe(0);
    expect(got?.options.map((o) => [o.label, o.does])).toEqual([['Ship all', 'merges the 10'], ['Hold', 'nothing merges']]);
  });

  it('finds nothing in a message without such a list, a single item, more than six, or repeated labels', () => {
    expect(proseOptions('Done. The PR is up and CI is green.', 'k')).toBeNull();
    expect(proseOptions('1. **Only one**: x', 'k')).toBeNull();
    expect(proseOptions(Array.from({ length: 7 }, (_, i) => `- **Opt ${i}**: x`).join('\n'), 'k')).toBeNull();
    expect(proseOptions('- **Same**: a\n- **same**: b', 'k')).toBeNull();
    expect(proseOptions('- plain bullet\n- another', 'k')).toBeNull();
  });

  const items = (between: AskTranscriptRow[] = []): AskTranscriptRow[] => [
    { id: 'm0', source: 'user', text: 'Scoped it', sender: { id: 'jam_peer' } },
    { id: 'toolu_r', source: 'tool', tool: 'request_decision', text: 'Let agents read yoji tasks (private, read-only)?' },
    ...between,
    { id: 'm1', source: 'assistant', text: said },
  ];
  const ask = { key: 'ask:yoji-agent-task-reader', kind: 'conversation', text: 'Let agents read yoji tasks (private, read-only)?' };

  it('fills a request Capy sent without options from the message its agent sent with it, the recommended one first', () => {
    const before = capyForm(ask)!;
    expect(before.decision!.options).toEqual([]);
    const form = withProseOptions(before, items())!;
    expect(form.decision).toMatchObject({ key: 'yoji-agent-task-reader', recommended: true, approval: false, prose: true });
    expect(form.decision!.options.map((o) => o.label)).toEqual(['Go, personal token', 'Go, shared token', 'Not yet']);
    expect(form.decision!.options[0]!.reply).toBe('Go, personal token on yoji-agent-task-reader');
  });

  it('leaves the request alone when you or another agent wrote between, when its row is not on the page, or when it has options', () => {
    const form = capyForm(ask)!;
    expect(withProseOptions(form, items([{ id: 'u1', source: 'user', text: 'wait' }]))).toBe(form);
    expect(withProseOptions(form, items().slice(2))).toBe(form);
    const full = capyForm({ ...ask, options: [{ label: 'A' }, { label: 'B' }] })!;
    expect(withProseOptions(full, items())).toBe(full);
    expect(withProseOptions(null, items())).toBeNull();
  });
});

describe('one answer per card', () => {
  it('keys every press on one card the same, within the 64 characters Capy takes, and a card asked again differently', () => {
    const k = cardSendKey('cap1', 'msg1', 'ask:yoji-agent-task-reader');
    expect(k).toBe(cardSendKey('cap1', 'msg1', 'ask:yoji-agent-task-reader'));
    expect(k).toMatch(/^card-[0-9a-f]{32}$/);
    expect(new Set([k, cardSendKey('cap1', 'msg2', 'ask:yoji-agent-task-reader'), cardSendKey('cap2', 'msg1', 'ask:yoji-agent-task-reader'), cardSendKey('cap1', 'msg1', 'ask:other')]).size).toBe(4);
  });

  const pending = (key: string, text: string): PendingCaptainSend => ({ text, key, at: Date.now(), sent: false, before: [] });

  it('posts a double press once, under the card key, so Capy dedupes a retry too', async () => {
    const sendCaptain = vi.fn(async (..._: unknown[]) => undefined);
    const source = { sendCaptain, captain: vi.fn(async (): Promise<CaptainView> => { throw new Error('offline'); }) } as unknown as IntegrationsSource;
    const card = cardSendKey('dd1', 'msg1', 'ask:yoji-agent-task-reader');
    const press = (text: string) => {
      const key = cardAnswerKey('dd1', card);
      if (key) void sendToCaptain(source, 'dd1', pending(key, text), { files: [], ups: [] });
    };
    press('Go, personal on yoji-agent-task-reader');
    press('Go, personal on yoji-agent-task-reader');
    press('Not yet on yoji-agent-task-reader');
    await vi.waitFor(() => expect(captainSendsOf('dd1')[0]?.sent).toBe(true));
    expect(captainSendsOf('dd1')).toHaveLength(1);
    expect(sendCaptain.mock.calls).toEqual([['dd1', 'Go, personal on yoji-agent-task-reader', card, []]]);
  });

  it('lets a new answer go after a failed one, under a fresh key, and drops the failed one', async () => {
    const sendCaptain = vi.fn(async (..._: unknown[]) => {
      throw new Error('Capy 400: capy/InvalidRequest');
    });
    const source = { sendCaptain, captain: vi.fn() } as unknown as IntegrationsSource;
    const card = cardSendKey('dd2', 'msg1', 'ask:k');
    void sendToCaptain(source, 'dd2', pending(cardAnswerKey('dd2', card)!, 'A on k'), { files: [], ups: [] });
    await vi.waitFor(() => expect(captainSendsOf('dd2')[0]?.failed).toBeTruthy());
    const next = cardAnswerKey('dd2', card)!;
    expect(next).not.toBe(card);
    expect(next.startsWith(card + '-')).toBe(true);
    expect(next.length).toBeLessThanOrEqual(64);
    expect(captainSendsOf('dd2')).toHaveLength(0);
  });
});

describe('a decision context folded on its card', () => {
  it('keeps the prose before the first list as one plain line, and says there is more', () => {
    expect(contextLead('It is a **small** private endpoint.\nOne deploy.\n\n- **Go:** builds it\n- **Not yet:** nothing', 150)).toEqual({ lead: 'It is a small private endpoint. One deploy.', more: true });
  });

  it('takes the first item when the context opens with a list', () => {
    expect(contextLead('- **Go:** builds it\n- **Not yet:** nothing', 150)).toEqual({ lead: 'Go: builds it', more: true });
  });

  it('has nothing more for one short paragraph, and more once it passes what fits', () => {
    expect(contextLead('One deploy, no app builds.', 150)).toEqual({ lead: 'One deploy, no app builds.', more: false });
    expect(contextLead('One deploy, no app builds.', 10).more).toBe(true);
  });
});
