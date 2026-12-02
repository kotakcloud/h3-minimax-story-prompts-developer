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
    "H3 Story Prompt Workshop: turns a story into MiniMax H3 video prompts and renders them in ComfyUI. Story to finished video: h3_create_story (the story text as gist) -> h3_run_step analyze -> h3_run_step shorts (how many YouTube Shorts the story gives; the channel needs Shorts views for monetisation: if fewer than 3, show the owner the suggestions before going on, and run it again after prompts for exact cut points) -> cast (regular stories only) -> image_prompt -> h3_generate_image -> frames -> prompts -> h3_start_video -> h3_video_status with wait until done (it returns the video file). Storyboard route (one picture per scene, more control over each shot): with the scene-prompter tools write the scenes (sceneCount 4, 6, 8, 9, 12 or 16), render them with models [\"qwen21\"] (Qwen-Image 2.1 only; no FIBO, qwenfibo or other image models unless the user names one) (ssp_render, ssp_render_status wait) and get them with ssp_storyboard; then here h3_create_story -> analyze -> cast (regular) -> h3_set_storyboard -> h3_run_step frames_from_grid -> prompts -> h3_start_video -> h3_video_status. Each AI step costs a little OpenRouter credit; image and video need ComfyUI running. Unless the user asked to go straight through, show the frames and the reference image before writing prompts and rendering. Stories open in the browser at http://localhost:38217/stories/<id>/<step>. For anything else (comparisons, joins, bridges) read h3_api_catalog and use h3_api.",
};

export async function POST(req: Request) {
  return handleMcp(req, h3Tools(apiCaller(selfOrigin(req))), INFO);
}

export const GET = mcpMethodNotAllowed;
export const DELETE = mcpMethodNotAllowed;
