import { describe, expect, it } from "vitest";
import {
  AGENT_READ_LIMITS,
  AgentReadContractError,
  parseAgentReadRequest,
  parseAgentReadUrl,
} from "./agent-read";

describe("agent read request contract", () => {
  it("normalizes bounded resource-specific filters", () => {
    expect(parseAgentReadUrl(new URL(
      "https://example.test/api/agent/v1/stories?search=letter&limit=10&cursor=20&status=draft&seriesId=series-1",
    ), "stories")).toEqual({
      resource: "stories",
      search: "letter",
      limit: 10,
      cursor: 20,
      status: "draft",
      seriesId: "series-1",
    });
  });

  it("rejects arbitrary filters, duplicate query keys, and detail filters", () => {
    expect(() => parseAgentReadUrl(
      new URL("https://example.test/api/agent/v1/stories?table=comments"),
      "stories",
    )).toThrowError(AgentReadContractError);
    expect(() => parseAgentReadUrl(
      new URL("https://example.test/api/agent/v1/stories?limit=1&limit=2"),
      "stories",
    )).toThrow("INVALID_QUERY");
    expect(() => parseAgentReadRequest({ resource: "chapters", id: "chapter-1", search: "x" }))
      .toThrow("INVALID_QUERY");
  });

  it("enforces search, page, cursor, and URL bounds", () => {
    expect(() => parseAgentReadRequest({
      resource: "taxonomy",
      search: "x".repeat(AGENT_READ_LIMITS.maxSearchLength + 1),
    })).toThrow("SEARCH_TOO_LONG");
    expect(() => parseAgentReadRequest({
      resource: "series",
      limit: AGENT_READ_LIMITS.maxPageSize + 1,
    })).toThrow("INVALID_LIMIT");
    expect(() => parseAgentReadRequest({
      resource: "chapters",
      cursor: AGENT_READ_LIMITS.maxCursorOffset + 1,
    })).toThrow("INVALID_CURSOR");
  });
});
