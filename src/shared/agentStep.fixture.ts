// A yoji Agent reply that corrected itself partway (Dec 4): two lines of prose to nobody, then the proposal it meant to
// send as its whole answer, a {note, propose, calls} step of 10 createTask calls. Same shape, prose, days and lengths
// as the reply that leaked into a chat as text; the launches are renamed.

const LAUNCHES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'] as const;
const LAUNCH_DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'] as const;
const LAUNCH_NAMES = ['Mon Dec 7', 'Tue Dec 8', 'Wed Dec 9', 'Thu Dec 10', 'Fri Dec 11'] as const;
/** The visual for Monday's launch landed on the Friday before it (today, to avoid weekend work); the rest the day before. */
export const VISUAL_DAYS = ['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'] as const;

export const LEAKED_STEP = {
  note: 'Proposing 5 visual tasks and 5 launch tasks',
  propose: true,
  calls: [
    ...LAUNCHES.map((name, i) => ({ tool: 'createTask', args: { title: `${name} launch: visual`, project: 'Launches', owner: 'Mara', day: VISUAL_DAYS[i], length: 60, notes: `Visual for the ${LAUNCH_NAMES[i]} launch, posts 8:49 AM PT on X and LinkedIn. Copy is in Ordinal: example.com/posts/${i + 1}.${i === 0 ? ' Set for Fri to avoid weekend work.' : ''}` } })),
    ...LAUNCHES.map((name, i) => ({ tool: 'createTask', args: { title: `Launch: ${name}`, project: 'Launches', day: LAUNCH_DAYS[i], length: 30, notes: 'Launch 8:49 AM PT = 11:49 AM New York on X and LinkedIn.' } })),
  ],
};

export const LEAKED_PROSE = "Wait, that's not the required format.\n\nI need to correct this: here is the proper single JSON object.";

/** The reply as it was saved and drawn. */
export const LEAKED = `${LEAKED_PROSE}\n\n${JSON.stringify(LEAKED_STEP)}`;

/**
 * What the model most likely sent before the save took the markup out: a call to a tool that doesn't exist, written as
 * markup with half a JSON list in it, then the correction. Before the fix this read as no step at all, twice, so the
 * loop saved it as the answer.
 */
export const LEAKED_RAW = `<invoke name="propose">\n<parameter name="calls">[{"tool": "createTask", "args": {"title": "Alpha launch: visual"</parameter>\n</invoke>\n\n${LEAKED}`;

/** What he asked. */
export const ASK = "i need you to create design tasks and launch sessions on my calendar for all of these design visuals for next week, but I'll get their copy from ordinal";
