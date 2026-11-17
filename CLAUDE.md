@AGENTS.md

`app/api/mcp/` is an MCP server for Claude Code (tools in `lib/mcp-tools.ts`, protocol in `lib/mcp.ts`, shared with Story Scene Prompter). The step tools repeat runAnalyze, runCast, runImagePrompt, runImage, runBreakdown, runPrompts, runTranslate and saveRevision from `components/workshop.tsx`: when those change, change `lib/mcp-tools.ts` too (video start and status are shared through `lib/video-run.ts`), and keep the tool list in README.md current.
