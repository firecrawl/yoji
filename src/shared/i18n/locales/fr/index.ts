import settings from './settings';
import time from './time';
import notices from './notices';
import chats from './chats';
import tasks from './tasks';
import shell from './shell';
import inbox from './inbox';
import calendar from './calendar';
import docs from './docs';
import agents from './agents';
import channels from './channels';
import pairing from './pairing';
import home from './home';
import automations from './automations';
import type { SharedCatalog } from '..';

/** Français: a first pass to review (../../REVIEW.md). */
export default { ...time, ...notices, ...settings, ...chats, ...tasks, ...shell, ...inbox, ...calendar, ...docs, ...agents, ...channels, ...pairing, ...home, ...automations } satisfies SharedCatalog;
