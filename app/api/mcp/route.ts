import { handleMcp, mcpMethodNotAllowed, selfOrigin } from "@/lib/mcp";
import { apiCaller, h3Tools } from "@/lib/mcp-tools";

// MCP endpoint for Claude Code: `claude mcp add --transport http -s user h3-workshop http://localhost:38217/api/mcp`.
export const dynamic = "force-dynamic";
// AI steps can take several minutes.
export const maxDuration = 1200;

const INFO = {
  name: "h3-workshop",
  version: "1.0.0",
  instructions:
    "H3 Story Prompt Workshop: turns a story gist into MiniMax H3 video prompts and renders them in ComfyUI. Typical flow: h3_create_story -> h3_run_step analyze -> cast (regular stories) -> image_prompt -> h3_generate_image -> frames -> prompts. Stories open in the browser at http://localhost:38217/stories/<id>/<step>. For anything else (videos, comparisons, joins) read h3_api_catalog and use h3_api.",
};

export async function POST(req: Request) {
  return handleMcp(req, h3Tools(apiCaller(selfOrigin(req))), INFO);
}

export const GET = mcpMethodNotAllowed;
export const DELETE = mcpMethodNotAllowed;
