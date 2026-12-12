import { contractResponse } from "@/lib/agent-read-api";

export function GET(request: Request) {
  return contractResponse(request);
}
