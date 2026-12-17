# Build prompt: H3 Story Prompt Workshop (a local web app)

Build a local web app called "H3 Story Prompt Workshop". It turns a short story (a "gist") into a set of
paste-ready prompts for the MiniMax H3 video model, then renders those prompts as video takes on a local
ComfyUI server. The interface does not have to match the original pixel for pixel, but every feature below
must work. Build it so one person can run it on one Windows PC, with the GPU video backend on the same machine.

The app is used by a single creator who makes a series of short animated stories (characters are animals,
in a Pixar-like 3D style). Speech is in several languages, including Hindi and Gujarati, so the app must
handle non-Latin scripts everywhere.

## 0. Files to bring along

The prompts below describe behaviour. The exact wording the AI steps use, and the rendering graphs, live in
files. A rebuild without them will work but will behave differently. Copy these from the original repository.

Must bring (the app does not work, or behaves differently, without them):
- `prompts/*.md`: every system prompt the AI steps read (analysis, cast, breakdown, frame split, grid frames,
  the ref2va and t2va writing and update prompts, story formats, reference image, Shorts check, production
  lessons). Load them from files, never from code.
- `comfy/*.json`: the ComfyUI workflow templates (Veda Turbo, Veda Turbo MT, Veda Turbo8, Singularity Veda,
  Sage SLA, Pika Flex, long take, Story V2, Z-Image text-to-image, 2K finish). Skip `comfy/archived/` and any
  file ending in " - Copy". Keep `h3-story-v2-ref2va.example-inputs.json` as an example of the inputs.
- `ai-handoffs/AI-CHECKLIST-video-review.md`: the checklist ids the Review tool uses (A1, A2, B1 and so on).

Recommended (rules and reference for the building AI):
- `CLAUDE.md` and `AGENTS.md`: project rules (for example, MCP tools must match the UI functions, and the
  tool list in the README must stay current).
- `README.md`: the detailed spec. The sections above are a summary of it.
- `skills/`: the H3 prompt-writing skill and its references, which describe the H3 prompt format.
- `docs/`: handoff notes and research behind design choices (for example, grid reference research).

Personal (review before sharing outside your own machines):
- The owner's global Claude instructions file (`~/.claude/CLAUDE.md`): production loop, approval rules and
  helper-agent rules.
- The owner's memory folder (`~/.claude/projects/.../memory/`): production lessons such as "H3 speech fills
  the clip", "H3 FULL VRAM limit" and per-project rules.

Not in the repository (install separately on the new machine):
- ComfyUI models and custom nodes that the workflows name: Easy-Media (segment projects, combine node),
  ComfyUI-OpenH3-Regenerate2K and ComfyUI-OpenH3-VideoTools (2K finish), the Mel-Band RoFormer music-removal
  model (voice samples), RTX video super-resolution, the ref2va and t2va H3 models, the speed LoRAs, and the
  Z-Image Turbo models. Check each workflow's node list.
- The local TTS service folder (narration: IndicF5 and Qwen3-TTS) and the background-music library.
- `.env.local` (keys). Never share it or commit it.

## 1. Stack and storage

- Next.js (App Router) + React + TypeScript, Node.js server. Serve on port 38217, bound to 0.0.0.0 so other
  devices on the LAN can open it by computer name or LAN IP.
- No database. Store everything as JSON files under a `data/` folder:
  - `data/stories/<id>.json`: one file per story (the full Story object, section 3).
  - `data/projects.json`: projects (section 3).
  - `data/story-codes.json`: the last story number given (numbers start at #10001 and are never reused).
  - `data/story-costs/<id>.json`: AI cost per story, split by step, plus the number of calls.
  - `data/app-settings.json`, `data/custom-models.json`, `data/spend-reset.json`, `data/stop-after.json`,
    `data/branding/`, `data/narration/<story id>/`, `data/comparisons/<story id>/`, `data/joins/<story id>/`,
    `data/published/<story id>/`, `data/shorts/<story id>/`, `data/production/...`, `data/segment-clips/<story id>/`.
  - Write files atomically (write a temp file, then rename). Autosave only the fields the page changed, so two
    open tabs do not overwrite each other. Prompt sets, takes and joins added from another tab are kept.
- Environment (`.env.local`):
  - `OPENROUTER_API_KEY`: all text AI calls go through OpenRouter (an OpenAI-compatible chat API).
  - `OPENROUTER_MODEL`: default model, may be a comma-separated fallback chain of up to 3 ids.
  - `COMFYUI_URL` (default http://127.0.0.1:8188), `COMFYUI_OUTPUT_DIR` (ComfyUI's output folder; when set,
    images and videos are read straight from disk, because ComfyUI's own file serving can stall),
    `COMFYUI_PATH` (ComfyUI folder), `COMFYUI_LOG_PATH` (override for its log file),
    `INDIC_TTS_URL` (local TTS service, see section 9), `BGM_DIR` (background music library).
- Start script `start.ps1` for Windows PowerShell: installs dependencies if missing, frees port 38217 if
  another process holds it, starts the app, and prints the local and LAN addresses. A `-Prod` flag builds and
  runs without hot reload. A `start-tunnel.ps1` starts production mode and a Cloudflare quick tunnel
  (`cloudflared tunnel --url http://localhost:38217`). Allow `*.trycloudflare.com` and private LAN addresses
  in the dev-server origin config.
- External tools: ffmpeg (compare, join, shorts, published versions, subtitles), ComfyUI (image, video, voice
  cleaning, finishing), a local TTS HTTP service (narration), optional Whisper (transcripts of voice samples).

## 2. Global UI

- Top bar, fixed while scrolling: app name and link home; "Spent: $X.XX" badge (from the OpenRouter key
  endpoint, cached 60 s, refreshed every minute while the tab is visible, with a reset button that starts a
  count from zero and keeps OpenRouter's total in `spend-reset.json`); a live list of videos in progress from
  ANY story (`#10012 Title 2/5 · 7m` while running, `queued 1` while waiting, `+N other ComfyUI jobs`), each
  clickable to open that story's Video step; links to Compare (text diff), Settings (branding), Projects.
- ComfyUI log dock at the bottom of every page: last lines of ComfyUI's log, dockable bottom-left / center /
  right, minimizable, maximizable, Refresh, Auto-reload (5/10/30 s, paused while minimized), Lines 5 or 10.
  Strip colour codes and collapse redrawn progress bars. Settings saved on the server.
- Debug log bar at the bottom of every page (server log for the app's AI and ComfyUI calls).
- Sticky note widget (free text, saved to `data/`).
- Picture viewer (lightbox): click any image to view large; ← / → step through a story's images or a
  storyboard grid's panels; Esc closes.

### Home page: projects and stories
- Project cards at the top: name, number of stories, how many have a video, total AI cost, last change,
  character list and video seed if set. Click to open a project. Actions: New project, Rename, Archive,
  Mark complete. Filter: All / Open / Completed / Archived, with counts. An "unknown" project holds old stories
  and cannot be archived.
- Story list (for the open project): one row per story with number (#10001...), title, type tag
  (regular / type-1), current step, frame and segment counts, AI model (or "default"), AI cost, the newest
  finished video (playable, picture-in-picture button, stars), dates, a note box (saved automatically a moment
  after typing, "Saved" indicator; saving does not reorder the list), and buttons: open, duplicate, move to
  another project, archive, mark complete, delete (delete asks first).
- Tabs Open / Completed / Archived. "Best rated" sort for videos.
- New story: a paste box for the gist, type choice (default type-1), and optional "Frames model" and
  "Prompts model" pickers (remembered in the browser).
- Story URLs: `/stories/<number>/<step>` (number shown, old UUID links redirect). Steps: gist, cast, image,
  frames, prompts, export, video (and a review view). Tab title: "<project> | #<number> | H3 Story Prompt
  Workshop"; while a video renders, show progress first, e.g. "42% Video · ...".
- Several stories can be open in tabs.

### Story page
- Left sidebar: this project's stories only (click to switch; hover shows the note), a "back to project"
  link, a panel-toggle to hide the sidebar to a thin strip, the story's AI model picker (free text with a
  suggestion list, shows price per million tokens, accepts any OpenRouter id, up to 3 fallback ids), the Shorts
  badge (section 6.9), the story's AI cost (hover shows the per-step split), and its note.
- Step tabs across the top. Tabs show a warning colour when the step needs attention (e.g. frames not
  approved, prompts not reviewed).
- Title row with the story's title (editable), number, project name, and model line (e.g.
  `google/gemini-3.7-flash · Frames: openai/gpt-5-mini`).
- Narrow windows (below 1280 px) stack side-by-side panels and make text smaller.

## 3. Data model (keep these fields; names matter for the API)

Project: id, name, createdAt, characterText (pasted character designs), characters (cards, see 6.2),
voices (per character card number, a voice sample), videoSeed, archived, completedAt, production (section 6.11).

Story: id, code (number), projectId, type ("regular" | "type-1"), step, title, titleEdited, gist,
useOriginalGist, analysis, shortsCheck, reviewNotes, characters[], location (L1), moreLocations[] (L2...),
props[] (P1...), imagePrompt, imageNegative, imageLayout, imageSettings {aspectRatio, megapixels, seed},
referenceImages[] (each with prompt, seed, aspect, megapixels, optional storyboard grid of panels, optional
source "upload"), selectedImageId, videoSettings, videos[] (takes), comparisons[], joins[] (joined videos,
bridges, assembled videos), frames[], segments[] (the active prompt set), promptRevisions[] (every prompt set),
activeRevisionId, promptStyle ("long-take" | "story-v2"), h3Tips (bool), aiModel, stepModels {frames,
prompts}, gridFeed ("whole" | "panels"), narrationOutside (bool), fullTakeMark, archived, completedAt, devDone,
hqDone, imported (for stories made from a video file), segmentImages{}, noReference[], segmentPicks{},
voiceSamples{}, reviewedPrompts{}, promptNotes{}, promptNoteHistory{}, framesApproved, promptsReviewed,
frameInstructions, note, createdAt, updatedAt.

Character: id (S1...S99), name, look, voiceOnly (a narrator-type voice with no on-screen body).
Location: id (L1 main; L2, L3... more), name, description, generated, images[] (view: master, reverse, left45...).
Prop: id (P1...), name, look.
Frame: id, title, summary, duration (4-15 s; new frames up to 11 s), panel (storyboard panel number),
join ("cut" | "continuous"), cameraShot, cameraMove, location (id).
PromptSegment: id, duration, prompt (text), panel, join.
PromptRevision: id, createdAt, segments[], promptStyle, language (if translated), variant (e.g. "no narrator").
VideoSettings: devMode, ultraFast, devPlus, twoPass ("" | "fast" | "sharp"), devTwoPass, seed, engine,
v2Megapixels/v2Steps/v2DevMegapixels/v2DevSteps, loras[] {name, strength -2..2, enabled}, sampler, scheduler,
onlyFrom, onlyFirst (test range), continueInto {storyId, segments}, startFrom {storyId, segments}, notifySound,
autoPlay, autoPlayPip, autoFinish720, autoFinishSize, useVoiceSamples, keepTakeSegments (default on).
VideoRun (a take): id, promptId, promptIds[] (several ComfyUI jobs for a re-render), project (ComfyUI project
folder), status (queued | running | done | error | cancelled), segmentsDone, segmentCount, totalSegments,
durations[], seed, engine, megapixels, width, height, steps, promptStyle, imageId, imageFilename, gridFeed,
loras[], voices[], sampler, scheduler, rating (1-5), note, collapsed, video {filename, subfolder}, error,
createdAt, finishedAt, runningSince, notifySound, autoPlay, basedOn {runId, resumed}, rerendered[],
continuedInto, startedFrom, finish (2K/720p finish), production (backup folder).
Quality word shown for a take: ULTRA FAST, DEV-PLUS 1.5, DEV 1.5, DEV+, DEV, or FULL.

## 4. Projects and story numbers

- Every story has a number #10001 and up, shown everywhere, never reused after deletion.
- Stories belong to a project. Moving a story moves everything it has.
- Duplicate: choose how far to copy (Gist / Cast / Image / Frames / Prompts / Video). Later steps start empty,
  and the copy opens on the next step. Settings are always copied. Copied videos point to the same files.
  Comparisons are never copied. The copy's cost starts at the cost of the copied steps.
- Project-level video seed: new stories start with it; "Apply to all N stories" sets it on the rest.
- Project characters: paste character designs; each numbered heading becomes a card (S number, name, look).
  Copy characters from another story or project into this one, with a list of stories showing their pictures.
- Project production: a long video made of the project's stories as chapters (section 6.11).

## 5. Story types

- regular: every step (Gist, Cast, Image, Frames, Prompts, Export, Video).
- type-1: no Cast and no Export step. Gist goes straight to the reference image. The Prompts step's "Progress:
  video" goes straight to Video. Frames from grid is hidden. A hand-typed title is kept.
- imported: created by importing a video file. Only the Video step exists; it shows the file's details and
  allows rendering again with new settings.

## 6. Features, step by step

### 6.1 Gist step
- Text box for the gist. "Analyse story" (AI) returns: format (one of: dialogue_reversal, logic_twist,
  visual_gag, misunderstanding, escalation, callback, narrative, emotional_moment) and why, premise, payoff,
  logicOk and logicIssue, suggestedGist (a corrected gist if the logic fails; the user can keep the original
  with useOriginalGist), narrator (true if a narrator voice is needed), tone, sensitivity notes, beats[]
  (purpose, delivery, content, seconds), and a quick Shorts estimate.
- Checkbox "narration added outside" (narrationOutside): no narrator voice in the video.
- Story analysis chips show: format, narrator, tone, Shorts estimate.
- Warn when the story gives 0-1 Shorts (see 6.9).

### 6.2 Cast step
- "Extract cast" (AI): characters (S numbers, name, look, voiceOnly), main location L1 (invented if the gist has
  none), more locations L2+ (only if the story really moves), props P1+ (recurring objects that must look the
  same every time).
- Edit each character and location by hand. Edit S numbers: renumber characters S1-S99 (each number used once)
  and rewrite every S number in frames and analysis at once, without AI. With project character cards, offer
  each character a card and optionally take its name and description.
- Add or remove locations and props. Each location can have pictures (Image tab).
- Cast comment box: a comment sent to the AI to adjust the cast.

### 6.3 Image step (reference picture)
- Image prompt: "Write image prompt" (AI) writes a Z-Image Turbo prompt that shows every character in the
  location together. Fields: prompt, negative prompt, layout (who stands where; edit it to match an uploaded
  picture), aspect ratio (choose from: 16:9 Widescreen, 9:16 Portrait Widescreen, 1:1 Square, 4:3, 3:4, 3:2,
  2:3, 21:9 Ultrawide), megapixels (default 0.6), seed (default 42). The box starts closed, showing one line
  with its settings; click to open.
- "Generate image": runs a ComfyUI text-to-image workflow (Z-Image Turbo, template `z-image-turbo-t2i`), saves
  the output under the ComfyUI output folder `h3-story/<story id>/`, and adds it to the gallery. Keep
  generating with new seeds; select the best (it becomes the story's reference image).
- "Upload image": the browser converts the picture to PNG, scales it to at most 4 MP, and stores it as
  `h3-story/<id>/upload_<timestamp>.png` in ComfyUI's output folder. Its aspect ratio is matched to the nearest
  supported one.
- Storyboard grid: when uploading, tick "Storyboard grid of scenes" and set rows x columns (remember the last
  values). The browser cuts out the panels (trimming white gutters) and stores each panel. Panel aspect ratio
  becomes the video's. Use clean panels, no captions.
- Pick from grid: detect scenes from the plain white or black lines between them (works for uneven layouts and
  unmarked sheets), or split evenly (2x2, 2x3, 3x2, 3x3, 4x4). Show numbered tiles in reading order; click one
  to save it as a segment's picture. Multi-select joins several scenes into ONE picture (side by side, stacked,
  grid, or auto) with thin white gutters; longest side at most 4096 px.
- Location pictures: upload one or more pictures per location with a view name (master, reverse, left45...). The
  AI never receives them; they are for the Prompts step's picture picker.
- Gallery of all reference images with prompt, seed, aspect; full-screen view.
- Reference picture gives every segment's start frame (section 6.5).

### 6.4 Frames step
- "Break into frames" (AI): splits the story into frames. Each frame: title, summary (contains its spoken lines
  word for word, in order), duration 4-11 s (new frames cap at 11 s; hand-made up to 15 s; the summary's
  quoted lines lengthen a frame if needed), join (cut / continuous), camera shot and move, location, and panel
  (storyboard stories). Editing a frame clears the current prompts (earlier prompt sets stay).
- Extra instructions box for the AI ("keep frames under 10 s", "no narrator"), saved with the story and sent on
  every run. Spoken lines still stay word for word.
- Frames from grid (AI, needs a vision model): one frame per storyboard panel in reading order, all cuts, looks
  read from the panels.
- Character and location lock: frames must keep the cast and location names and looks.
- Approval: after an AI run the frames are marked "unapproved" with a reminder; the tab blinks amber until the
  user presses Approve frames (or edits, adds, moves, removes or splits a frame, which counts as a review).
  Moving to prompts asks to confirm if still unapproved.
- Split a frame: choose Auto (AI picks 2-4) or 2, 3, 4. Each spoken line goes into exactly one new frame, in
  order. Optional "Split the dialogue too": long spoken lines may be cut at natural breaks, each piece quoted on
  its own and said by the same speaker. Check the result: every spoken word still present exactly once, in
  order (punctuation at a cut may change); ask the AI once more if not. The first part keeps the frame's panel
  and join; others continue it.
- Camera per frame: shot (wide, full, medium, medium close-up, close-up, extreme close-up, two-shot, over the
  shoulder, eye level, low angle, high angle, from above, a character's eyes) and move (still, slowly closer,
  slowly back, pan, tracking, circle, handheld), each with a one-line explanation. Used when prompts are written.
- Location per frame (when there are several locations).
- Prompt style choice shown with H3 tips toggle (comedy, continuity, emotion tips included in the AI prompt).

### 6.5 Prompts step (the core)
Generating prompts:
- "Write H3 prompts" (AI): one prompt per frame. Creates a NEW prompt set (revision) and makes it active; the
  earlier sets stay. It marks frames approved and needs a selected reference image unless "text only" is allowed.
  - Long-take style: timestamped beats per segment (mm:ss times for each spoken line), with `<Subject N>`
    references to characters, `<Picture 1>` references to the segment's picture, camera names in the prompt,
    spoken lines in `<d>[Speaker] words</d>` tags.
  - Story V2 style: no timestamps (that workflow was only proven without them).
  - Conversations are kept in one continuous two-shot with every speaker in frame. A prompt that breaks this
    is sent back to the AI once. A long-take prompt whose line runs past its clip is sent back once to re-time.
  - Each segment keeps every character's look and location's look in the same words every time it returns.
- Review reminder right after writing: blink until the user opens Dialogue view and presses Review (or Skip).
- Language version: copies the set and translates only the spoken lines into a language (e.g. Gujarati, Hindi),
  in its own script, keeping length and emotion. Everything else stays identical.
- Update with comment (AI): the user types a change; the app shows a preview of the changed lines (the diff),
  then makes a new set. Camera choices are kept unless the comment asks for another.
- Split a single segment (AI): splits one segment's frame and writes prompts only for the new parts; other
  segments unchanged; saved as a new set; the segment's picture is copied to each part.
- Fix timing (AI, in Dialogue view): tight segments get longer and their lines are re-timed.

Viewing and editing:
- Each block: number rail (reviewed marks in green), picture thumbnail (80 px) of the picture the segment starts
  from, the title, duration box (4-15 s), the prompt in an editable box (spoken lines shown in yellow).
- Edits are not saved as you type. An edited block is outlined; a bar shows the count, with Discard and
  Review & save. Review & save shows saved vs edited text (changed lines marked) and the choice to re-run video
  (see below). "Confirm & save" makes a new set.
- Unsaved edits are kept when switching blocks; leaving or reloading the page asks first.
- Per block: copy prompt, copy spoken lines only (a speech-bubble button), Duplicate (a copy right below, marked
  "New, not saved"), Delete (marked "Deleted, not saved", Undo available), Move up / Move down (marked
  "moved, was N" in review), Reviewed up to here (double tick: marks this block and everything above as
  reviewed, saved per prompt text, so an edited prompt drops out of the reviewed state), note button (internal
  note, never sent to any AI or video; a current note plus Past notes with dates, delete asks first), picture
  button (choose an image or pick from the story's pictures: this segment's location pictures, storyboard
  panels, reference images, other segments' pictures; undo clears), "No reference image" (crossed picture button:
  the segment starts only from the previous segment's last frames; the box reads "text only" when there is
  nothing to continue from), "Start from another story's ending" (film button: picks the last frame of another
  story's finished take and uses it as this segment's picture).
- Re-run video for segments (ticked by default in Review & save): covers the segment before the first changed
  one up to the last changed one (e.g. segment 5 of 10 changed gives 4-5). The range is editable (e.g. `3-6`,
  `4`, `5-`). On Confirm & save, those segments are rendered as a Veda Turbo DEV Ultra-fast take for this run only,
  the Video step opens with the generate box closed, and the new take never auto-plays. Option: re-render the
  changed segments into the SAME take instead (updates the Latest FULL take, or the newest finished whole-story
  DEV take), reusing every other segment.
- Update in prompts (no AI): edited lines get the user's words, with the same speaker, language tag and timing,
  and a seconds box per line sets its time (the segment length follows, up to 15 s).
- Dialogue view (toggle; Ctrl+Shift+Q): shows only the spoken lines per segment, with speaker names, estimated
  times (2.2 words per second), amber where a line runs past the clip, a checkbox per line (debug), "Hide
  unselected", "Full prompt" per segment to switch to the full card, "Wrong-speaker risk" marks on older prompts.
  Edit spoken lines directly, then "Update in prompts (N)". Lines spoken from a start past the clip's end show amber.
- Prompt sets: step through with the arrows or a list (newest first, with time and language); a badge "N of M
  segments changed" and a link "vs set 5: 3 added, 2 removed, 4 updated" opening a side-by-side diff with changed
  words highlighted (unchanged lines folded; "Show unchanged lines" button).
- Export prompts (JSON file: instructions, segments with id, number, title, duration, image and prompt; images
  list with file names, kind, and path) and Import prompts (matches by id; only prompt and duration are read;
  durations rounded and kept in 4-15 s; a segment missing from the file stays as it is; a file with another
  number of segments can be imported as a new cut of N segments into a copy of the story).
  Import asks where the changes go: this story, or a copy titled "... · imported".
- Notes, reviewed marks and pictures are per segment id and stay across sets.

Copy to another AI tool (every AI step, including this one): a dashed button "with another AI tool" opens a
panel: Copy prompt (shows its size), paste it into any chat tool, paste the whole reply back, "Use this answer".
The reply goes through the same checks and saving as the app's own AI (any text around the JSON is fine). For a
step that asks the AI more than once (Write H3 prompts: once per segment), the panel opens once per prompt. A
"Short: same chat" option (the second and later prompts only send the new parts) and "Full: new chat" option.
A step whose latest answer was pasted by hand shows an amber badge on its tab naming the tool.

### 6.6 Export step (video package)
- "Export video file": downloads `<story>.video-package.json`: prompt set, video settings, gist, cast and
  location, reference image embedded as PNG (with panels for a grid). Format: `h3-video-package` version 1,
  lists of sources and images, every segment names its own image and source (so files can be merged later).
  Importing a file with more than one image is refused for now.
- "Import video file" (story list, Export step or Video step): creates a new story marked Imported with only the
  Video step. Needs ComfyUI (images are stored in its output folder). Nothing renders on import.
- A small `{ duration, prompt }` JSON export/import for moving prompts between devices.

### 6.7 Video step (rendering)
Engines (one per workflow; all run in ComfyUI from workflow templates in `comfy/`, with node ids kept stable):
- Veda Turbo (default): ref2va w4a8 mixed model, a 3-step speed LoRA, sparse attention, 4 steps; DEV canvas
  544x960 (9:16) or 960x544 (16:9); FULL 768x1344 or 1344x768; other ratios use the same pixel count.
- Veda Turbo MT: same with a different text encoder and a faster video decoder.
- Veda Turbo8: 8 steps with a different speed LoRA.
- Singularity Veda: a fine-tune of the same model, 3 steps.
- Sage SLA: 8-step ref2v speed LoRA, Sage attention with SLA 0.85, 10 steps.
- Pika H3 Flex: a rank-55 LoRA with fixed 6-step sigmas, MT encoder and VAE.
- Long take: first-last-frame (fl2va) model, single pass, RTX video super-resolution; DEV = draft, off = final;
  timestamped prompts; does not take grids or segment pictures.
- Story V2: ref2va with a dual pass (x1.25 latent upscale); 3-8 s segments only.
- Ref2va engines take a grid (whole or per panel), a per-segment picture, and an ordered set of voice references.

Quality modes:
- DEV (draft canvas), FULL (full canvas), ULTRA FAST (256x448 at 9:16, about a fifth of DEV's pixels; Sage 6
  steps, others unchanged; expect a rough picture).
- DEV+ (fast workflows: a larger draft canvas, about 1152x640 at 16:9, good enough to finish to 1080p).
- Two-pass: "DEV 1.5" (DEV with a second pass x1.5 and refine), "DEV-PLUS 1.5" (DEV+ with the second pass),
  FULL "fast" and "sharp" second-pass modes.
- FULL canvas rule: picture size x longest segment length must fit a 16 GB GPU. Past that the GPU spills into
  system RAM and sampling stalls. So FULL shrinks to fit the longest segment (e.g. a 15 s clip gives 1152x640 at
  16:9; about 10 s keeps 1344x768). Say so on the Video tab.
- Portrait/landscape twin: on a finished take, render the same video again with the canvas turned (same pixel
  count, same prompts, same pictures and seed). Not a crop.

Generate:
- Generate video box: opens when the Video step opens, closes with its heading (one line: workflow, quality,
  segments, seed). "Queue another video" stays available while others run.
- Settings in the box: engine, DEV / FULL, DEV+, two-pass, Ultra fast, seed (with "Use project seed"),
  sampler and scheduler dropdowns (ComfyUI's own lists, from `/object_info`; "Workflow's own" resets), LoRAs
  (popup: lists what ComfyUI has in its minimax-h3 LoRA folder, scanned fresh each time; strength -2..2; speed
  LoRAs hidden by default; enabled ones chained after the model loader in order), test range
  ("only segments": `3-6`, `4`, `3-`, `-4`), continue into another story of the same project (its first N
  segments join this story's take), start from another story (its last N segments come first), sound-when-done,
  auto-play (in a small floating picture-in-picture window), hibernate-when-done (see 6.13), finish in 720p when
  done, use voice samples, keep each take's segments (default on).
- Time estimate: from earlier finished takes of the same workflow in the story (seconds per segment), shown
  before rendering.
- Each take is a ComfyUI job; all takes share one ComfyUI queue; the app shows position in the queue, progress
  per segment, minutes running (the timer starts when the take starts, not when queued), and the segment lengths
  as green chips.
- Cancel (Stop) and "Stop after segment N" (lets the current segment finish, then stops, so ComfyUI frees up at a
  boundary). Resume (a stopped or failed take continues from its first missing segment with its seed).
- Track ComfyUI state by polling `/queue` and `/history`; a status endpoint the page polls (every 5 s while
  something runs, 20 s otherwise). Server-side status so a closed page still advances the take.

Takes and review:
- Takes list (newest first; sort, "Best rated"): quality word, seed, engine, canvas, segment count, duration,
  created/finished times, status, rating (1-5 stars + note), collapsed/expanded, Play, download, delete
  (delete removes the take from the story; the file stays on disk), the workflow's details (LoRAs, sampler,
  scheduler, voices used, test range, re-render/resume source).
- Latest FULL: the newest finished FULL take of the whole story, pinned on top; "Make Latest FULL" moves the
  badge; the owner's choice is kept until a FULL take finishes after it.
- Re-render segments (ref2va engines): renders only the ticked segments again into a new take (copies the
  take's project folder to a new one, queues one job per range using segment_start_number / segment_count, the
  combine node joins every segment's active generation). Other segments reused. Needs the take to have been
  saved with its segments (keep-segments on).
- Segment studio: one row per segment: prompt on the left (spoken lines in yellow), that segment's clip (cut
  from the take's MP4 at the recorded cut points, snapped to the nearest hard cut, saved per take) on the right.
  Lists every take that rendered the segment (newest first; the pick is saved as segmentPicks). Update with AI
  for one segment (shows an inline diff; Accept makes a new set). Re-run segment N (a new take of that one
  segment, with a new seed unless unticked). Assemble picked takes (one video from each segment's picked take,
  in order; segments without a take are left out after a confirm). Voice buttons on each spoken line to make a
  voice sample.
- Review (a player for any finished take): pause, tick checklist items (dialogue & voice, characters, bodies,
  props, action, camera & scene, other), type a note with @-mentions of the story's characters (in shot first),
  "Add at 0:42.3" stores a ReviewNote with the time and segment (from the take's cut points). Issues list
  (jump to time, mark fixed, delete). "Report for AI": a markdown fix list (story, take, each open issue with
  time, segment, checklist ids, note; which segments to change and how), copy or download.
- Ratings block quality checks: 4+ stars are refused while the take has open hard review issues unless forced
  (via MCP).
- Compare: tick 2-4 finished takes (A, B, C, D), choose whose audio to keep, "Create comparison". ffmpeg
  stitches them side by side (2x2 for four) with a header per clip (workflow, quality, prompt set, length, seed,
  LoRAs); shorter clips hold their last frame. Saved per story; a note; delete (removes the file).
- Joined videos (a list under the Video step): "Join with another story's take": pick a story in the same
  project (the next by number by default) and one of its takes; ffmpeg plays them one after another at 24 fps.
  Smooth bridge (default ticked): renders a short first-last-frame clip between the two takes (about 3 s, 8
  turbo steps for DEV/ULTRA, 14 for FULL), pinning the last 22 frames of the first take and the first 22 of the
  second; the join is assembled when the bridge finishes. Assembled videos: one part per segment (segment N label).

Voice:
- Voice samples: a short clean sample of each character's voice (up to 15 s, mono, loudness-matched), from a
  spoken line of a take or an upload. Optional music removal first (Mel-Band RoFormer, queued in ComfyUI
  ahead of renders; wait up to 4 minutes, then give up with a message). Stored in ComfyUI's input folder
  `h3-voices/<story id>/`. With "Use in new videos", each character gets an audio track with one clip under every
  segment where that character speaks (at most 3 audios per segment); the segment's prompt gets matching
  `<Audio k> is the voice-timbre reference for <name> (Sk)` lines at render time (saved prompts do not change).
  Shouted or laughing lines come out higher than the sample.

Story media:
- Picture per segment (section 6.5), noReference, and panel feeds: whole storyboard grid (fine on DEV; extra copies
  of characters can appear on FULL with a whole multi-scene sheet) or each segment's own panel (recommended).

### 6.8 Narration (voice-over outside the video)
For narration-driven stories, the narrator is a separate voice-over track, not spoken by H3 (H3 moves lips to any
spoken prompt line, so the narrator must be removed from prompts).
- Narration flag (story): no narrator voice in the video. Write H3 prompts then moves the narrator's lines out
  into narration lines (with segment, seconds, and tone), a new active set "(no narrator)" has none, and each
  narration window reads "Everyone on screen keeps their mouth closed". Renders with narrator lines are refused.
- Make prompts without narrator (cleans an existing set).
- Lines: from the prompts (narrator lines with timing), written by AI into gaps (language and an optional note),
  or by hand. Each line: segment, seconds after the segment starts, text, tone, max seconds (until the next line
  or character line). Edit, then save; out-of-date lines are flagged.
- Engines (Auto picks by language): IndicF5 for Hindi, Gujarati and 9 more Indian languages; Qwen3-TTS for
  English and others. Both run in a local TTS HTTP service (its health is shown in the header). "Speak N lines"
  one by one; redo one; upload your own recording instead; pace 0.7-1.4.
- Narrator voice library (shared across stories): add from a file, a character's voice sample, or seconds of a
  take (4-12 s clean speech); a transcript (Whisper if blank).
- Copy in English letters (rule-based, not translation, for Hinglish-style spelling of Indian-script lines; free).
- Translate all lines into a language in ONE AI call so the narration reads as one text; names written in the new
  script; each line keeps its timing and word budget; Undo translation restores the old lines.
- Mix narration onto a finished take: each line starts at its segment's real cut point + its seconds; overlapping
  lines wait (listed as "waited"); the take's sound dips by a set number of dB under each line with ramps; the last
  frame holds if narration runs past the end. Downloads: the mixed video, narration WAV, subtitles (SRT).
- Review the mix: same pause-and-note tool as Video review, with narration-specific checks; "Report for AI".
- Narration script (Markdown or JSON, for an external TTS): per line a file name, start time, max seconds,
  shot, tone, text, narrator voice description and library recording, pace, output format, and how to hand the
  WAVs back. Also a "kit" folder for an external editor: the take, one WAV per line, an SRT, and placement.json.

### 6.9 Shorts potential (monetisation)
- YouTube monetisation needs many Shorts views, so every story should give at least 3 strong Shorts / Reels.
- Badge on every step: "Shorts: not checked" (grey), "No Shorts" (red), "1 Short only" (amber), "2 Shorts"
  (blue), "3+ Shorts" (green); marked "(estimate)" or "old" when stale. Click opens the Shorts panel.
- Warning under the header when the story gives 0-1 Shorts; "Hide" keeps it hidden until the next check.
- Analyse (Gist step) returns a quick estimate in the same AI call (moments that stand alone, one tip).
- "Check Shorts" (AI): lists candidates with score 1-10 (7+ counts), segment or beat range, hook in the first 1-2
  s, payoff, stands alone, loops, why, smallest fix; overlapping candidates are shown greyed and not counted;
  "Shorts-ready version of the story" when fewer than 3 (Copy or Use as gist).
- "Cut the Shorts" (needs a finished take of all segments): pick take, framing and cut candidates. Default
  portrait 1080x1920 with the whole frame on a blurred background (or centre crop; or landscape 1920x1080).
  Whole segments on the take's real cut points, 0.25 s fade in, 0.4 s fade out, -14 LUFS. Listed with a player
  and Download. Files in `data/shorts/<story id>/`.

### 6.10 Publishing and settings
- Settings page (global): intro and outro pairs, one for landscape (3:2, 16:9, 4:3) and one for portrait
  (2:3, 9:16, 3:4): each a video or an image (PNG/JPG/WebP); image duration (0.5-60 s, default 3); fade in and
  fade out from black (0.1-10 s, default 1 s, over the whole published video including sound); outro loop count
  (1-20, per orientation). Upload with a progress bar, drag and drop, replace, remove.
- Make published version (per finished take): "This generation, as rendered" or "A version edited outside the app"
  (upload or drop the edited video). Intro and outro: from Settings, none, or another file for this video only.
  Output: intro + video + outro as one MP4 (about seconds for DEV, about a minute for FULL), no ComfyUI needed.
  Play, download, delete, Remake (remembers the last choices), and an amber note when Settings changed since.
  Files in `data/published/<story id>/`. Not offered for square videos.
- Published versions use the size of the intro/outro video (or the image, max 1920 px on its long side); the video
  is scaled to fit with bars; 24 fps; silence where a part has no sound.

### 6.11 Production (a long video of chapters)
- A project can have a production: chapters (one story each, with a YouTube chapter title and the take to use;
  default: the Latest FULL take, else best rated, else newest finished).
- Actions: status (one line per chapter), set (title, folder, finish size, chapter list), finish (queue a finish
  size for every chapter lacking it), join (plays all chapter finals into one video with a YouTube chapter list,
  copied to the production folder; open hard review issues block the join), background music (a music library;
  one track per chapter section, looped with cross-fades, ducked under dialogue, quieter at the end), publish
  (adds the channel intro and outro, writes the final MP4 and `chapters.txt` with times moved by the intro).
- Production page at `/projects/<id>/production`.

### 6.12 2K finish and 720p finish (optional GPU post step)
- Finish a take at 720p (Open-H3 Regenerate, segment by segment; each refined segment kept; the join is redone
  when a segment changes), 1080p (720p plus RTX super-resolution), or 1440p (untested; big RAM need). Output
  `output/h3-story/<story id>/finish_<size>_<run id>...mp4` with sound kept. Re-finish one segment with a new seed.
  Auto finish when a DEV take is done. Earlier finish stays visible while a new one runs.

### 6.13 Production helpers
- Prepare production files (per finished generation): copies the video, the story's exact prompt set (JSON and
  readable Markdown), the reference image and panels, the ComfyUI workflow that ran, its models list, its outputs
  and log, and a README into `data/production/<code>-<title>/<date>_<dev|final>_<generation id>/`. Can be updated.
- Hibernate-when-done: per video tick; after a finished ticked video (and no other video of this app running), a
  60 s countdown with Cancel; then the PC hibernates once ComfyUI has no jobs left (any story). Ticks live in the
  browser tab only. Make it optional and easy to disable.
- Sound when done: plays a sound file when a queued video with the tick ends (unless cancelled).

### 6.14 Delete and archive
- Delete (bin icon) on a finished, failed or cancelled take: confirm first; the file stays on disk.
- Archive hides a story (Archived tab) and can be undone. Completed stories are listed under Completed.

## 7. AI (text) tasks

All text AI calls go to OpenRouter's chat completion endpoint with the story's model (or the step's model, or
the default), with JSON output expected and parsed. Validate each JSON reply; if it fails, ask once more with the
error. Every call records its cost (from OpenRouter's usage data), per story and per step. Prompt caching: put the
long shared story context first and the per-segment instructions last, so repeated requests can use the provider's
cache (setting: "Enable AI prompt caching", default on).

Tasks: analyse story, extract cast, write image prompt, break into frames, split frame, frames from grid (vision),
write H3 prompts (one call per segment with a correction retry), fix timing, language version (translate spoken
lines only), update with comment, update one segment, shorts check, narration lines (write, translate in one call),
review check, and the cast/location/prop extraction. Each has a system prompt file under `prompts/`; keep the
system prompts in files, not code.

Model choice: a text box with a suggestion list (price per million tokens shown); any OpenRouter id; up to 3 ids as a
fallback chain; models not in the list are added after the first successful call. Frames and Prompts steps may use
their own model. Recommended default for new stories: google/gemini-3.7-flash (fast, about a cent per call).
Vision steps need a model that accepts images.

## 8. MCP server (for AI tools such as Claude Code)

Endpoint `/api/mcp` (Streamable HTTP, JSON-RPC). Refuse calls from other sites' browsers (check Origin).
Tools, all returning compact plain-text or JSON replies:
- h3_what_next {id}: what is done, what blocks the story, and the exact next tool call.
- h3_list_stories: one line per story (#code title | step | frames/segments | newest take | id); filters query,
  projectId, step; completed and archived only when asked.
- h3_get_story {id, fields?, view?}: a short brief by default; `fields` for full data; `view: "detail"`.
- h3_wait {runs: [{id, runId}], until: any | all}: follow several takes in one call.
- h3_guide {topic, section}: handoff docs by section.
- h3_list_projects; h3_production {projectId, action: status|set|finish|join|publish|music|bgm}.
- h3_replace_panels {id, panels, runId?}: swap storyboard panel pictures (re-render affected segments when runId given).
- h3_create_story, h3_update_story (any story field).
- h3_run_step {id, step: analyze | cast | image_prompt | frames | prompts | translate | frames_from_grid | shorts | script_check}.
- h3_generate_image {id, prompt, ...}: text-to-image reference, added and selected.
- h3_start_video {id, runId?, engine, devMode, ultraFast, devPlus, twoPass, devTwoPass, seed, segments, settings, onlyThisRun}.
- h3_video_status {id, runId?, wait?}: polls ComfyUI; returns the finished file's URL and path.
- h3_cancel_video {id, runId, afterSegment?, keepGoing?}, h3_resume_video {id, runId}, h3_rerender_segments {id, runId, segments, seed?}.
- h3_rate_video {id, runId, rating, note, latestFull?, force?}.
- h3_review_report {id, runId?}: the review list with a verdict and a prompt patch per failed check.
- h3_set_storyboard {id, grid picture, panels, feed}: make a storyboard grid the reference.
- h3_segment_picture {id, segment, picture: "L2", "L2:reverse", "panel:3", "ref:2", "none"}.
- h3_location_pictures {id, action}, h3_narration {id, action: get|pull|write|save|speak|mix|kit|strip|narrator_out|script|upload_line|translate|undo_translation|review_report|voices|add_voice}.
- h3_script_check {id}: free check that every line is spoken once in its own segment, nothing invented or repeated,
  no narrator line inside a prompt when narration is outside, cut-off risk, speaker problems.
- h3_cut_short {id, from, to, runId?, mode?}.
- h3_api_catalog, h3_api {method, path, body}: every other endpoint.
The MCP tools and the UI buttons must call the same functions (one code path for both).

## 9. ComfyUI and local services (integration rules)

- Workflows are stored as ComfyUI API-format JSON templates in `comfy/`. Patch node inputs per run (prompt text,
  reference image filename, seed, width, height, steps, sampler, scheduler, LoRA chain, segment ranges, output
  prefix). Keep node ids stable; document which node is which.
- Submit with POST `/prompt` (a client id and the patched graph); read queue state from GET `/queue`; read results
  from GET `/history/<id>`; download files with GET `/view`. Upload images with POST `/upload/image`. Read node
  lists from GET `/object_info` (for samplers, schedulers, LoRA lists).
- Video output: each take renders into a project folder (per workflow, per take); segments are kept as files there
  so they can be re-rendered later.
- Images and videos are read from the ComfyUI output folder directly when `COMFYUI_OUTPUT_DIR` is set; otherwise
  through `/view`.
- Background jobs: a server loop watches running takes every few seconds (and a "stop after segment N" request
  file survives restarts).
- TTS service (local HTTP, separate process): synthesise a text with a voice reference and language; health check.
- Music removal and finishing use ComfyUI node packs; treat them as optional (the app must work without them).

## 10. Acceptance checks (use these to verify the build)

1. Create a story with a gist. Analyse it. Check the format, beats and Shorts estimate appear.
2. Extract the cast: characters S1..., one location L1; edit one name; renumber S1 to S5 and confirm every S number in frames updates.
3. Write the image prompt, generate a reference image in ComfyUI, select it. Upload a second picture: it is converted to PNG and stored in the output folder.
4. Break into frames: each frame has a summary with its spoken lines word for word; split one frame with Auto; check no line is lost.
5. Write H3 prompts: one prompt per frame, a new prompt set appears; Dialogue view lists the spoken lines.
6. Edit one prompt, see the amber edited state, Review & save shows the diff, Confirm & save creates a new set; the earlier set still opens.
7. Move a block up, duplicate one, delete one: Review & save lists them as moved, new and deleted.
8. Generate a DEV video of 2 segments (test range `1-2`) with Veda Turbo: a take appears with status, progress, time estimate; it ends as done and plays.
9. Queue a second video from another story: the top bar shows it as queued with its position.
10. Rate the take 4 stars with a note. Make a Latest FULL. Create a comparison of two takes; check the file plays.
11. Export a video package, delete the story, import the package: a new Imported story appears with the same prompts.
12. Call the MCP tool h3_what_next on the story; it returns the next step; h3_list_stories lists it.
13. Settings: upload an intro image, make a published version: one MP4 with the intro, the video and the outro.
14. Restart the app: stories, takes and settings are still there; a running take still completes.

## 11. Build order

1. Storage layer, projects, stories, story numbers, home page and story page shell with steps.
2. AI layer (OpenRouter client, JSON validation, cost tracking, model picker, copy-to-other-AI panel).
3. Gist, Cast and Image steps; ComfyUI client; reference image gallery and upload.
4. Frames step (AI, approval, split, camera, location, storyboard grid).
5. Prompts step (writer, prompt sets, editing, Dialogue view, diffs, import/export, notes, pictures per segment).
6. Video step (workflow patching, queue, status polling, takes, details, rating, cancel/stop/resume, test ranges,
   LoRAs, sampler/scheduler, time estimate, Latest FULL).
7. Advanced video: re-render segments, segment studio, review tool, compare, joins and bridges, voice samples,
   2K/720p finish, portrait twin.
8. Narration, Shorts check and cut, published versions and settings, production join.
9. MCP server with the tools in section 8, and the acceptance checks in section 10.
10. Start script, LAN access, production mode, tunnel script, logs dock, spend badge.

Keep every long prompt, system instruction, and AI reply schema in files under `prompts/`. Keep this document
in the project so the next person can read it.
