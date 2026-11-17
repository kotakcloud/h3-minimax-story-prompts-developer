// A minimal MCP server (Streamable HTTP, stateless, JSON responses) for app/api/mcp/route.ts, so Claude Code can use
// this app as tools: `claude mcp add --transport http -s user <name> http://localhost:<port>/api/mcp`.
// No SDK: initialize, ping, tools/list and tools/call over JSON-RPC 2.0 are all a client needs. The same file lives
// in story-scene-prompter (lib/mcp.ts); keep the two in sync.

export type McpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<unknown>;
};

export type McpServerInfo = { name: string; version: string; instructions: string };

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// Browsers send Origin; a page on another site must not drive these tools (DNS rebinding). CLI clients send none.
function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === new URL(req.url).hostname;
  } catch {
    return false;
  }
}

// The app's own API, called from inside the server (same port, loopback), so tools reuse the routes as they are.
export function selfOrigin(req: Request): string {
  const port = new URL(req.url).port || "80";
  return `http://127.0.0.1:${port}`;
}

const reply = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handleOne(msg: RpcRequest, tools: McpTool[], info: McpServerInfo): Promise<object | null> {
  const { id, method, params = {} } = msg;
  // Notifications (no id) get no answer.
  if (id === undefined || id === null) return null;
  switch (method) {
    case "initialize": {
      const asked = String(params.protocolVersion ?? "");
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: info.name, version: info.version },
        instructions: info.instructions,
      });
    }
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) return fail(id, -32602, `Unknown tool: ${String(params.name)}`);
      try {
        const result = await tool.run((params.arguments as Record<string, unknown>) ?? {});
        const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
        return reply(id, { content: [{ type: "text", text }] });
      } catch (e) {
        return reply(id, { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${String(method)}`);
  }
}

export async function handleMcp(req: Request, tools: McpTool[], info: McpServerInfo): Promise<Response> {
  if (!originAllowed(req)) return Response.json(fail(null, -32600, "Origin not allowed."), { status: 403 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json(fail(null, -32700, "Parse error."), { status: 400 });
  }
  const batch = Array.isArray(body);
  const msgs = (batch ? body : [body]) as RpcRequest[];
  const out = (await Promise.all(msgs.map((m) => handleOne(m, tools, info)))).filter(Boolean);
  if (out.length === 0) return new Response(null, { status: 202 });
  return Response.json(batch ? out : out[0]);
}

// This server keeps no sessions and sends no server-to-client stream.
export function mcpMethodNotAllowed(): Response {
  return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
}

// Small helpers for tool argument checks.
export function str(args: Record<string, unknown>, key: string, required = false): string {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new Error(`Missing argument: ${key}`);
    return "";
  }
  return String(v);
}
