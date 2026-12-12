import { openApiResponse } from "@/lib/agent-read-api";

export function GET(request: Request) {
  return openApiResponse(request);
}
