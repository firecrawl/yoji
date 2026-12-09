// For tests: an MCP agent and built-in docs tools as a deployment's extensions configures them (convex/extensions.ts), named
// for the tools the mocked agent server in these tests answers. A test mocks '@extensions/convex' with them.
// Convex skips this file, since its name has two dots.
import type { McpAgentConfig } from './adapters/mcpClient';
import type { AgentExtension, DocsExtension } from './extensions';
import type { PromptDocs } from '../src/shared/agent';
import { CANVAS_NAME } from '../src/shared/canvasAgent';

const ORIGIN = 'https://brain.example';

export const canvasAgent = (): McpAgentConfig => ({
  kind: 'mcp',
  url: `${ORIGIN}/api/mcp?preset=direct`,
  label: CANVAS_NAME,
  tools: {
    start: 'lumen_chat_start',
    send: 'lumen_chat_send',
    events: 'lumen_chat_events_list',
    answer: 'lumen_chat_answer',
    upload: 'lumen_upload_create',
    mediaUrl: 'lumen_chat_media_url',
    sessions: 'lumen_session_list',
    canvases: 'lumen_canvases_list',
  },
});

export const testAgent = (): AgentExtension => ({
  name: CANVAS_NAME,
  oauth: { authorize: `${ORIGIN}/api/auth/oauth2/authorize`, token: `${ORIGIN}/api/auth/oauth2/token`, resource: `${ORIGIN}/api/mcp` },
  config: canvasAgent(),
  web: `${ORIGIN}/canvas/`,
  canvasUrl: (canvasId) => `${ORIGIN}/canvas/#canvas/${encodeURIComponent(canvasId)}`,
});

export const testDocs: DocsExtension = {
  name: 'Team docs',
  tools: [
    { name: 'searchDocs', access: 'read', group: 'docs', doc: 'searchDocs {query}. Searches the team docs.' },
    { name: 'readDoc', access: 'read', group: 'docs', doc: 'readDoc {path}. Reads one team doc.' },
  ],
  intro: ', and answer questions from the team docs',
  section: (captains) => `Team docs:\n- searchDocs and readDoc reach the team docs.${captains ? ' If they don\'t answer it, offer "Hand to a Captain".' : ''}\n\n`,
  run: async (_token, c) => ({ text: `ran ${c.tool}`, docs: [], step: `Used ${c.tool}` }),
};

export const promptDocs = (captains: boolean): PromptDocs => ({ tools: testDocs.tools, intro: testDocs.intro, section: testDocs.section(captains) });
