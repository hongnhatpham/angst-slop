/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentMcpHttp from "../agentMcpHttp.js";
import type * as agentReadDomain from "../agentReadDomain.js";
import type * as agentReadHttp from "../agentReadHttp.js";
import type * as agentReads from "../agentReads.js";
import type * as agentRevertHttp from "../agentRevertHttp.js";
import type * as agentSessionHttp from "../agentSessionHttp.js";
import type * as agentSessions from "../agentSessions.js";
import type * as agentStages from "../agentStages.js";
import type * as agentTaskRevert from "../agentTaskRevert.js";
import type * as agentTasks from "../agentTasks.js";
import type * as agentWriteDomain from "../agentWriteDomain.js";
import type * as agentWriteHttp from "../agentWriteHttp.js";
import type * as agentWrites from "../agentWrites.js";
import type * as authorAuth from "../authorAuth.js";
import type * as cms from "../cms.js";
import type * as contentChangeSets from "../contentChangeSets.js";
import type * as editorialCommands from "../editorialCommands.js";
import type * as http from "../http.js";
import type * as public_ from "../public.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentMcpHttp: typeof agentMcpHttp;
  agentReadDomain: typeof agentReadDomain;
  agentReadHttp: typeof agentReadHttp;
  agentReads: typeof agentReads;
  agentRevertHttp: typeof agentRevertHttp;
  agentSessionHttp: typeof agentSessionHttp;
  agentSessions: typeof agentSessions;
  agentStages: typeof agentStages;
  agentTaskRevert: typeof agentTaskRevert;
  agentTasks: typeof agentTasks;
  agentWriteDomain: typeof agentWriteDomain;
  agentWriteHttp: typeof agentWriteHttp;
  agentWrites: typeof agentWrites;
  authorAuth: typeof authorAuth;
  cms: typeof cms;
  contentChangeSets: typeof contentChangeSets;
  editorialCommands: typeof editorialCommands;
  http: typeof http;
  public: typeof public_;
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
