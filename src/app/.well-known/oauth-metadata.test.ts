import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GET as getProtectedResource,
  OPTIONS as optionsProtectedResource,
} from "./oauth-protected-resource/api/agent/v1/mcp/route";
import { GET as getAuthorizationServer } from "./oauth-authorization-server/route";

const clerkHost = "clerk.site.test";
const publishableKey = `pk_test_${btoa(`${clerkHost}$`)
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/g, "")}`;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("MCP OAuth discovery metadata", () => {
  it("publishes the exact MCP resource and Clerk authorization server", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", publishableKey);
    const response = await getProtectedResource(new Request(
      "https://site.test/.well-known/oauth-protected-resource/api/agent/v1/mcp",
    ));
    const metadata = await response.json();
    expect(metadata.resource).toBe("https://site.test/api/agent/v1/mcp");
    expect(metadata.authorization_servers).toEqual([`https://${clerkHost}`]);
    expect(metadata.scopes_supported).toEqual(["openid", "profile", "email"]);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("proxies Clerk authorization-server metadata and allows browser discovery", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", publishableKey);
    const fetchMock = vi.fn(async () => Response.json({
      issuer: `https://${clerkHost}`,
      authorization_endpoint: `https://${clerkHost}/oauth/authorize`,
      token_endpoint: `https://${clerkHost}/oauth/token`,
      registration_endpoint: `https://${clerkHost}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await getAuthorizationServer();
    expect(await response.json()).toMatchObject({
      issuer: `https://${clerkHost}`,
      code_challenge_methods_supported: ["S256"],
    });
    expect(fetchMock).toHaveBeenCalledWith(
      `https://${clerkHost}/.well-known/oauth-authorization-server`,
    );
    expect(optionsProtectedResource().headers.get("access-control-allow-methods"))
      .toContain("GET");
  });
});
