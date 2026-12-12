import {
  metadataCorsOptionsRequestHandler,
  protectedResourceHandlerClerk,
} from "@clerk/mcp-tools/next";

const handler = protectedResourceHandlerClerk({
  scopes_supported: ["openid", "profile", "email"],
});
const options = metadataCorsOptionsRequestHandler();

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  return withExactResource(handler(request), `${origin}/api/agent/v1/mcp`);
}

export const OPTIONS = options;

function withExactResource(response: Response, resource: string) {
  return response.json().then((metadata) => Response.json(
    { ...metadata, resource },
    { headers: response.headers },
  ));
}
