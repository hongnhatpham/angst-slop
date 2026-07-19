import { httpRouter } from "convex/server";
import { createDeviceRequest, pollDeviceRequest } from "./agentSessionHttp";
import {
  getAgentContract,
  getAgentOpenApi,
  readDelegatedContent,
} from "./agentReadHttp";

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
