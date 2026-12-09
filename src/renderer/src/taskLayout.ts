// The task page's widths (TaskPage.css), measured on the page itself rather than the window, so the cards docked beside
// it (In flight, yoji Agent) count.

/**
 * Below this page width Properties fold into a row of chips above the title (@container task in TaskPage.css): the
 * 40 px paddings either side, a 400 px body, the 48 px gap and the 248 px Properties column.
 */
export const TASK_STACK = 40 + 400 + 48 + 248;

/**
 * The narrowest the task page gets while In flight or yoji Agent is docked beside it, its folded layout with 24 px
 * paddings around a 472 px body. Room runs out in this order: yoji Agent narrows to AGENT_MIN, then In flight to
 * FLIGHT_NARROW, and the page last (the panel rules in AgentPanel.css and InFlight.css); the window keeps this much
 * for it while it can (useFlightRoom).
 */
export const TASK_MIN = 520;
