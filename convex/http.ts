import { httpRouter } from "convex/server";
import { createDeviceRequest, pollDeviceRequest } from "./agentSessionHttp";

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

export default http;
