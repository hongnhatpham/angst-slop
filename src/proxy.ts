import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { isClerkRuntimeUsable } from "@/lib/cms-env";

const proxy = isClerkRuntimeUsable()
  ? clerkMiddleware()
  : function proxyWithoutClerk() {
      return NextResponse.next();
    };

export default proxy;

export const config = {
  matcher: [
    {
      source: "/admin/:path*",
      missing: [{ type: "header", key: "x-clerk-request-data" }],
    },
    {
      source: "/api/admin/:path*",
      missing: [{ type: "header", key: "x-clerk-request-data" }],
    },
    {
      source: "/api/agent/:path*",
      missing: [{ type: "header", key: "x-clerk-request-data" }],
    },
    "/__clerk/(.*)",
  ],
};
