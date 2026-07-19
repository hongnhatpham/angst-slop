export function agentMcpBridgeMessage(
  timestamp: string,
  authorSubject: string,
  body: unknown,
) {
  return `mcp-bridge:v1\n${timestamp}\n${authorSubject}\n${JSON.stringify(body)}`;
}
