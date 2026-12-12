import { httpRouter } from "convex/server";
import { createDeviceRequest, pollDeviceRequest } from "./agentSessionHttp";
import {
  getAgentContract,
  getAgentOpenApi,
  readDelegatedContent,
} from "./agentReadHttp";
import {
  executeDelegatedCommand,
  executeDelegatedPackage,
  stageDelegatedPackage,
  validateDelegatedPackage,
} from "./agentWriteHttp";
import { handleAgentMcp, rejectAgentMcpMethod } from "./agentMcpHttp";
import {
  getLatestDelegatedAgentTask,
  revertLatestDelegatedAgentTask,
} from "./agentRevertHttp";

const http = httpRouter();

http.route({
  path: "/api/agent/v1/device/requests",
  method: "POST",
  handler: createDeviceRequest,
});

http.route({
  path: "/api/agent/v1/device/poll",
  method: "POST",
  handler: pollDeviceRequest,
});

http.route({
  path: "/api/agent/v1/contract",
  method: "GET",
  handler: getAgentContract,
});

http.route({
  path: "/api/agent/v1/openapi.json",
  method: "GET",
  handler: getAgentOpenApi,
});

http.route({
  path: "/api/agent/v1/mcp",
  method: "POST",
  handler: handleAgentMcp,
});
for (const method of ["GET", "DELETE"] as const) {
  http.route({
    path: "/api/agent/v1/mcp",
    method,
    handler: rejectAgentMcpMethod,
  });
}

http.route({
  path: "/api/agent/v1/agent-tasks/latest",
  method: "GET",
  handler: getLatestDelegatedAgentTask,
});

http.route({
  path: "/api/agent/v1/agent-tasks/latest/revert",
  method: "POST",
  handler: revertLatestDelegatedAgentTask,
});

http.route({
  path: "/api/agent/v1/commands",
  method: "POST",
  handler: executeDelegatedCommand,
});

http.route({
  path: "/api/agent/v1/packages/validate",
  method: "POST",
  handler: validateDelegatedPackage,
});

http.route({
  path: "/api/agent/v1/packages/execute",
  method: "POST",
  handler: executeDelegatedPackage,
});

http.route({
  path: "/api/agent/v1/packages/stage",
  method: "POST",
  handler: stageDelegatedPackage,
});

for (const resource of ["taxonomy", "series", "stories", "chapters"]) {
  http.route({
    path: `/api/agent/v1/${resource}`,
    method: "GET",
    handler: readDelegatedContent,
  });
  http.route({
    pathPrefix: `/api/agent/v1/${resource}/`,
    method: "GET",
    handler: readDelegatedContent,
  });
}

export default http;
