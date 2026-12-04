import { describe, expect, it } from 'vitest';
import { askedPeriod, dateCheckNote, dateChecks, parseStep, planCalls, systemPrompt, type AgentCall, type World } from './agent';
import { ASK, LEAKED, LEAKED_PROSE, LEAKED_RAW, LEAKED_STEP } from './agentStep.fixture';
import { replyLeaked, tidyReply } from './agentReply';
import { agentStepsOnly, jsonObjects, withoutAgentSteps, withoutToolCalls } from './toolCallText';

// yoji Agent answers each step with one JSON object. A model that corrects itself partway writes prose and a second
// object around it; the last usable object is the step, and none of it is ever drawn as the answer.

const step = JSON.stringify(LEAKED_STEP);
const READ = '{"note": "Reading", "calls": [{"tool": "listPlaybooks", "args": {}}]}';

describe('parseStep: the step inside prose, fences and corrections', () => {
  it('reads the reply that leaked: prose, then the proposal', () => {
    const s = parseStep(LEAKED)!;
    expect(s.propose).toBe(true);
    expect(s.calls).toHaveLength(10);
    expect(s.calls![0]).toEqual({ tool: 'createTask', args: LEAKED_STEP.calls[0]!.args });
  });

  it('reads it as the model sent it, with a markup call to no tool in front', () => {
    expect(parseStep(LEAKED_RAW, (name) => name !== 'propose')).toMatchObject({ propose: true, calls: expect.arrayContaining([expect.objectContaining({ tool: 'createTask' })]) });
    expect(withoutToolCalls(LEAKED_RAW)).toBe(LEAKED);
  });

  it('takes the last usable object when the model corrected an earlier one', () => {
    const s = parseStep(`${READ}\n\nWait, that's not right. Here is the proper one:\n\n${step}`)!;
    expect(s.calls).toHaveLength(10);
    expect(parseStep(`{"calls": [{"tool": "createTask", "args": {"title": "x"\n\nSorry, again:\n${step}`)!.calls).toHaveLength(10);
  });

  it('reads a fenced object, with or without a language, and ignores trailing commentary', () => {
    expect(parseStep(`Here you go:\n\n\`\`\`json\n${step}\n\`\`\``)!.calls).toHaveLength(10);
    expect(parseStep(`\`\`\`\n${READ}\n\`\`\`\nThat reads the playbooks first.`)!.calls).toEqual([{ tool: 'listPlaybooks', args: {} }]);
    expect(parseStep(`${step}\n\nLet me know if you want different days.`)!.calls).toHaveLength(10);
  });

  it('still reads a reply step whose text holds braces, and skips JSON that is not a step', () => {
    expect(parseStep('{"reply": "Use {name} in the template } here."}')).toEqual({ reply: 'Use {name} in the template } here.' });
    expect(parseStep('{"name": "Ada"} then {"reply": "Done."}')).toEqual({ reply: 'Done.' });
    expect(parseStep('{"name": "Ada"}')).toBeNull();
    expect(parseStep('No JSON here at all.')).toBeNull();
  });

  it('finds every top-level object, strings and escapes included', () => {
    const objs = jsonObjects('a {"x": "}{\\"", "y": {"z": 1}} b {broken c {"w": 2}');
    expect(objs.map((o) => o.value)).toEqual([{ x: '}{"', y: { z: 1 } }, { w: 2 }]);
  });
});

describe('the reply as drawn: no step JSON on Mac or phone', () => {
  it('draws the reply that leaked as one that could not finish, with Try again', () => {
    expect(withoutAgentSteps(LEAKED)).toBe(LEAKED_PROSE);
    expect(agentStepsOnly(LEAKED)).toBe(true);
    expect(replyLeaked({ status: 'done', text: LEAKED })).toBe(true);
    expect(tidyReply(LEAKED, [])).not.toMatch(/"calls"|createTask|\{/);
  });

  it('hides a step that was cut off before it closed', () => {
    const cut = LEAKED.slice(0, 900);
    expect(withoutAgentSteps(cut)).toBe(LEAKED_PROSE);
    expect(replyLeaked({ status: 'done', text: cut })).toBe(true);
  });

  it('takes out a fenced step but leaves other code and data alone', () => {
    const fenced = `Done.\n\n\`\`\`json\n${READ}\n\`\`\``;
    expect(withoutAgentSteps(fenced)).toBe('Done.');
    const code = 'Set it like this:\n\n\`\`\`json\n{"theme": "dark"}\n\`\`\`';
    expect(withoutAgentSteps(code)).toBe(code);
    expect(withoutAgentSteps('The payload was {"id": 3, "ok": true}.')).toBe('The payload was {"id": 3, "ok": true}.');
    expect(replyLeaked({ status: 'done', text: 'The launch is **Mon Dec 7**.' })).toBe(false);
  });
});

const world: World = { today: '2026-12-04', me: 'Mara', tasks: [{ _id: 't1', num: 1, title: 'Old launch', notes: '', status: 'done', priority: 0, tags: [], length: 60, checklist: [], owner: { id: 'U1', name: 'Mara Lind' } }], projects: [{ _id: 'p1', name: 'Launches', color: 'red', createdAt: 1 }], tags: [], inbox: [], sessions: [], playbooks: [] } as unknown as World;

describe('dates to check on a proposal', () => {
  it('flags the visual dated today when he asked for next week, and nothing else', () => {
    const calls = LEAKED_STEP.calls as AgentCall[];
    const lines = dateChecks(planCalls(world, calls).lines, calls, '2026-12-04', ASK);
    expect(lines.map((l) => l.check ?? null)).toEqual(['nextWeek', null, null, null, null, null, null, null, null, null]);
    expect(dateCheckNote(lines, '2026-12-04', ASK)).toContain('Alpha launch: visual (Fri, Dec 4) is outside Mon, Dec 7 to Sun, Dec 13');
  });

  it('flags a date that has passed whatever was asked, and a new subtask on its own line', () => {
    const calls: AgentCall[] = [{ tool: 'createTask', args: { title: 'Teaser', day: '2026-12-02', subtasks: [{ text: 'Draft', date: '2026-12-01' }, { text: 'Post', date: '2026-12-05' }] } }];
    const lines = dateChecks(planCalls(world, calls).lines, calls, '2026-12-04', 'plan the teaser');
    expect(lines.map((l) => l.check ?? null)).toEqual(['past', 'past', null]);
  });

  it('works out the week from the day, Monday to Sunday', () => {
    expect(askedPeriod('next week please', '2026-12-04')).toEqual({ check: 'nextWeek', from: '2026-12-07', to: '2026-12-13' });
    expect(askedPeriod('next week please', '2026-12-06')).toEqual({ check: 'nextWeek', from: '2026-12-07', to: '2026-12-13' });
    expect(askedPeriod('next week please', '2026-12-07')).toEqual({ check: 'nextWeek', from: '2026-12-14', to: '2026-12-20' });
    expect(askedPeriod('anything this week?', '2026-12-04')).toEqual({ check: 'thisWeek', from: '2026-12-04', to: '2026-12-06' });
    expect(askedPeriod('move it to tomorrow', '2026-12-31')).toEqual({ check: 'tomorrow', from: '2027-01-01', to: '2027-01-01' });
    expect(askedPeriod('plan the launch', '2026-12-04')).toBeNull();
  });

  it('gives the model the user’s day, zone and both weeks', () => {
    const p = systemPrompt('2026-12-04', 'America/New_York', 'Mara');
    expect(p).toContain('Today is 2026-12-04 (America/New_York)');
    expect(p).toContain('This week is Mon 2026-11-30 to Sun 2026-12-06; next week is Mon 2026-12-07 to Sun 2026-12-13.');
    expect(p).toContain('every date you propose falls inside it');
  });
});
