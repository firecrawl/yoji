/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as adapters_capy from "../adapters/capy.js";
import type * as adapters_mcp from "../adapters/mcp.js";
import type * as adapters_mcpClient from "../adapters/mcpClient.js";
import type * as agent from "../agent.js";
import type * as agentDocuments from "../agentDocuments.js";
import type * as agentFiles from "../agentFiles.js";
import type * as agentGuidance from "../agentGuidance.js";
import type * as agentReview from "../agentReview.js";
import type * as agentSchema from "../agentSchema.js";
import type * as agentTables from "../agentTables.js";
import type * as agents from "../agents.js";
import type * as ai from "../ai.js";
import type * as attention from "../attention.js";
import type * as auth from "../auth.js";
import type * as authRateLimits from "../authRateLimits.js";
import type * as automations from "../automations.js";
import type * as canvasStart from "../canvasStart.js";
import type * as capy from "../capy.js";
import type * as capyChats from "../capyChats.js";
import type * as capyModels from "../capyModels.js";
import type * as chatAttachments from "../chatAttachments.js";
import type * as claim from "../claim.js";
import type * as config from "../config.js";
import type * as crons from "../crons.js";
import type * as data from "../data.js";
import type * as documents from "../documents.js";
import type * as done from "../done.js";
import type * as drafts from "../drafts.js";
import type * as events from "../events.js";
import type * as extensions from "../extensions.js";
import type * as fileProxy from "../fileProxy.js";
import type * as files from "../files.js";
import type * as flower from "../flower.js";
import type * as home from "../home.js";
import type * as http from "../http.js";
import type * as inbox from "../inbox.js";
import type * as inboxSource from "../inboxSource.js";
import type * as integrations from "../integrations.js";
import type * as integrationsSchema from "../integrationsSchema.js";
import type * as launchClose from "../launchClose.js";
import type * as lib from "../lib.js";
import type * as mirror from "../mirror.js";
import type * as models from "../models.js";
import type * as net from "../net.js";
import type * as pairing from "../pairing.js";
import type * as plainChats from "../plainChats.js";
import type * as prefs from "../prefs.js";
import type * as presence from "../presence.js";
import type * as privacy from "../privacy.js";
import type * as projects from "../projects.js";
import type * as providers_asana from "../providers/asana.js";
import type * as providers_canvas from "../providers/canvas.js";
import type * as providers_firecrawl from "../providers/firecrawl.js";
import type * as providers_google from "../providers/google.js";
import type * as providers_index from "../providers/index.js";
import type * as providers_mcp from "../providers/mcp.js";
import type * as providers_models from "../providers/models.js";
import type * as providers_shared from "../providers/shared.js";
import type * as providers_slack from "../providers/slack.js";
import type * as providers_speech from "../providers/speech.js";
import type * as providers_time from "../providers/time.js";
import type * as pulls from "../pulls.js";
import type * as push from "../push.js";
import type * as reconcile from "../reconcile.js";
import type * as routeTokens from "../routeTokens.js";
import type * as seed from "../seed.js";
import type * as sessions from "../sessions.js";
import type * as slackEvents from "../slackEvents.js";
import type * as subtaskMigration from "../subtaskMigration.js";
import type * as tags from "../tags.js";
import type * as taskActivity from "../taskActivity.js";
import type * as taskEvents from "../taskEvents.js";
import type * as taskProject from "../taskProject.js";
import type * as tasks from "../tasks.js";
import type * as tokens from "../tokens.js";
import type * as toolSources from "../toolSources.js";
import type * as turns from "../turns.js";
import type * as undo from "../undo.js";
import type * as validators from "../validators.js";
import type * as voice from "../voice.js";
import type * as webSearch from "../webSearch.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  "adapters/capy": typeof adapters_capy;
  "adapters/mcp": typeof adapters_mcp;
  "adapters/mcpClient": typeof adapters_mcpClient;
  agent: typeof agent;
  agentDocuments: typeof agentDocuments;
  agentFiles: typeof agentFiles;
  agentGuidance: typeof agentGuidance;
  agentReview: typeof agentReview;
  agentSchema: typeof agentSchema;
  agentTables: typeof agentTables;
  agents: typeof agents;
  ai: typeof ai;
  attention: typeof attention;
  auth: typeof auth;
  authRateLimits: typeof authRateLimits;
  automations: typeof automations;
  canvasStart: typeof canvasStart;
  capy: typeof capy;
  capyChats: typeof capyChats;
  capyModels: typeof capyModels;
  chatAttachments: typeof chatAttachments;
  claim: typeof claim;
  config: typeof config;
  crons: typeof crons;
  data: typeof data;
  documents: typeof documents;
  done: typeof done;
  drafts: typeof drafts;
  events: typeof events;
  extensions: typeof extensions;
  fileProxy: typeof fileProxy;
  files: typeof files;
  flower: typeof flower;
  home: typeof home;
  http: typeof http;
  inbox: typeof inbox;
  inboxSource: typeof inboxSource;
  integrations: typeof integrations;
  integrationsSchema: typeof integrationsSchema;
  launchClose: typeof launchClose;
  lib: typeof lib;
  mirror: typeof mirror;
  models: typeof models;
  net: typeof net;
  pairing: typeof pairing;
  plainChats: typeof plainChats;
  prefs: typeof prefs;
  presence: typeof presence;
  privacy: typeof privacy;
  projects: typeof projects;
  "providers/asana": typeof providers_asana;
  "providers/canvas": typeof providers_canvas;
  "providers/firecrawl": typeof providers_firecrawl;
  "providers/google": typeof providers_google;
  "providers/index": typeof providers_index;
  "providers/mcp": typeof providers_mcp;
  "providers/models": typeof providers_models;
  "providers/shared": typeof providers_shared;
  "providers/slack": typeof providers_slack;
  "providers/speech": typeof providers_speech;
  "providers/time": typeof providers_time;
  pulls: typeof pulls;
  push: typeof push;
  reconcile: typeof reconcile;
  routeTokens: typeof routeTokens;
  seed: typeof seed;
  sessions: typeof sessions;
  slackEvents: typeof slackEvents;
  subtaskMigration: typeof subtaskMigration;
  tags: typeof tags;
  taskActivity: typeof taskActivity;
  taskEvents: typeof taskEvents;
  taskProject: typeof taskProject;
  tasks: typeof tasks;
  tokens: typeof tokens;
  toolSources: typeof toolSources;
  turns: typeof turns;
  undo: typeof undo;
  validators: typeof validators;
  voice: typeof voice;
  webSearch: typeof webSearch;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
