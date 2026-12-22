# H3 Story Prompt Workshop

Local workshop for turning a story gist into MiniMax H3 prompts and rendering them as videos in ComfyUI.

## What it looks like

| | |
|---|---|
| ![Story list](docs/screenshots/stories.png) | ![Image tab with a storyboard grid](docs/screenshots/image-storyboard-grid.png) |
| **Stories**: every story with its step, frames, prompts and dates; open, duplicate, archive or delete. | **Image**: generate a reference with Z-Image Turbo or upload one, here a 2x2 storyboard grid. |
| ![Frames read from the grid](docs/screenshots/frames-from-grid.png) | ![Prompts](docs/screenshots/prompts.png) |
| **Frames**: one frame per panel, with panel and cut/continue join; prompt style and H3 tips. | **Prompts**: paste-ready H3 prompts, prompt sets (1, 2, 3 = Gujarati), language versions and updates. |
| ![Video tab](docs/screenshots/video.png) | ![Comparison](docs/screenshots/comparison.png) |
| **Video**: workflow, DEV/FULL, LoRAs, test with a range of segments (e.g. 3-6), and every generation with its details. | **Comparisons**: generations stitched side by side with their settings, here English vs Gujarati. |


Stories are saved as JSON files under `data/stories/` on this machine. Each story has its own URL with an id and step:

```text
/stories/<id>/gist
/stories/<id>/cast
/stories/<id>/image
/stories/<id>/frames
/stories/<id>/prompts
/stories/<id>/export
/stories/<id>/video
```

Open one story, or open several in new tabs. The home page lists all of them.

1. Create a story and paste a gist.
2. **Progress: cast & location** extracts the characters and the main location (invented if the gist has none). Both are editable.
3. **Progress: reference image prompt** writes a Z-Image Turbo prompt for one still that shows every character in the location.
4. **Generate image** runs `comfy/z-image-turbo-t2i.json` in ComfyUI. Keep generating with new seeds and select the best one; it becomes the H3 reference image (`ComfyUI/output/h3-story/<id>/`). The Generate image box (prompt, negative, layout, aspect, megapixels, seed) starts closed, showing one line with its settings and the start of the prompt; click it to open. Write image prompt opens it to show what was written.
5. **Progress: frames** breaks the story into editable clips (4–11 s each), keeping the cast and location locked. New frames (from the AI, from beats, Split or a storyboard grid) are planned at most 11 s (`MAX_FRAME_SECONDS` in `lib/dialogue.ts`): longer clips cost much more time and GPU memory, and H3 stretches speech to fill the clip anyway. A frame or prompt can still be set up to 15 s by hand.
6. **Progress: H3 prompts** writes one paste-ready prompt per frame.
7. **Export** downloads `{ duration, prompt }` JSON for the other device.
8. **Export** (step) writes the video file, see [Video files](#video-files-export-and-import).
9. **Video** renders the prompt set with the selected reference image in ComfyUI. Pick a workflow:
   - **Veda Turbo** (default for new stories, `comfy/h3-story-veda-turbo.json`) and **Sage SLA** (`comfy/h3-story-sage-sla.json`): the fast "Story Speed Tests" workflows from ComfyUI (`user/default/workflows/MiniMax H3/Story Speed Tests`), converted to API format with ComfyUI's own frontend. Both use the ref2va w4a8 mixed model in a single pass, every segment a `ref` task (`ref_image_size: max`). Veda Turbo: Taomate 3-step LoRA, Veda sparse attention, 4 steps. **Singularity Veda** (`comfy/h3-story-singularity-veda.json`, same layout): the Singularity v2 ref2va w4a8 fine-tune with the Taomate 3-step LoRA and Veda sparse attention, 3 steps; project folders `h3s_<id>_sveda[_dev]`. Sage SLA: ref2v turbo 8-step LoRA, Sage + H3 SLA 0.85, 10 steps. DEV renders 544×960 (FULL 768×1344) for 9:16, 960×544 (1344×768) for 16:9, and a custom size with the same pixel count for other ratios. Project folders `h3s_<id>_veda[_dev]` / `h3s_<id>_sage[_dev]`. The time estimate comes from earlier finished runs of the same workflow in the story. If you change the ComfyUI files, re-export them to `comfy/` (same node ids).
   - **Veda Turbo MT** (`comfy/h3-story-veda-turbo-mt.json`): Veda Turbo with the qwen3vl `w4a8_convrot` text encoder and Kijai's `minimax_h3_mt_video_vae_int8_convrot` video VAE (decode ~87 s -> ~33 s per FULL segment; same look in the test). **Veda Turbo8** (`comfy/h3-story-veda-turbo8.json`): MT with the ref2v turbo 8-step LoRA instead of Taomate, 8 steps, no sigma shift. Veda Turbo itself is unchanged. **Pika H3 Flex** (`comfy/h3-story-pika-flex.json`): ref2va w4a8 mixed + Pika's H3 Flex LoRA (Kijai's avg-rank-55 cut `minimax-h3\pika_h3_flex_ref2va_v1_avg_rank_55_bf16.safetensors`, strength 1.0), Pika's fixed 6-step sigmas with lcm (from ComfyUI's `video_pika_h3_flex_ref2va` template), sigma shift 12/3 and Veda sparse attention, MT text encoder + VAE; no other speed LoRA (Pika: stacking corrupts the output). Without Veda it was 4x slower per step on 16 GB (207 vs 48 s/it); with it, 10 s FULL = 6.1 min vs Veda Turbo 5.5 min. Full 2 GB LoRA: same speed and look.
   - **Long take** (`comfy/h3-long-take-ref.json`): fl2va model, single pass, RTX VSR. DEV = draft, off = final.
   - **Story V2** (`comfy/h3-story-v2-ref2va.json`, from the Themed Transformation Pipeline): ref2va model, every segment a `ref` task on the same image, dual pass with a x1.25 latent-upscale refine. DEV and FULL each have their own megapixels / steps (default 0.3 MP / 10 steps) and project folder (`h3s_<id>_v2_dev` / `h3s_<id>_v2`). Proven with segments of 8 s or less; the Workshop's timestamped prompts are not yet tested with it. Details: `docs/handoffs/h3-story-v2-for-workshop-app.md`.

Image generation needs ComfyUI running with the Z-Image Turbo models from the template. Set `COMFYUI_URL` in `.env.local` if ComfyUI is not at `http://127.0.0.1:8188`.

Set `COMFYUI_OUTPUT_DIR` in `.env.local` to ComfyUI's output folder when the app runs on the same machine: images and videos are then served straight from disk. ComfyUI's own file serving can stall, and videos then spin forever in the player.

On the Image tab you can also **upload your own picture** (Upload image, or drop a file on the image area). The browser converts it to PNG (scaled down to at most 4 MP) and the app stores it in ComfyUI's output folder next to the generated ones (`h3-story/<story id>/upload_<time>.png`), so both video workflows use it the same way. Its aspect ratio is matched to the nearest supported one. The **Layout** box under the prompt (who stands where) feeds the H3 prompts: edit it to match an uploaded picture.

### Projects

Stories belong to projects. The story list shows the projects at the top (with how many stories each has); click one to
see its stories below. *+ New project* makes one, *Rename* renames the open one, and *Move to…* on a story moves it to another project (with
everything it has: prompts, videos, comparisons, cost). New stories and imported video files go
into the open project, and a duplicate stays in its story's project. Stories made before projects existed are in
**unknown**, which can be renamed too. The list remembers the last project you opened (`/?project=<id>` opens one
directly). On a story's page the sidebar lists only that project's stories, and its top link goes back to the project.
The panel icon at its top hides the sidebar to a thin strip with a ← (back to the project) and the same icon to bring it back. It starts open on windows
at least 1280 px wide and hidden on narrower ones; your choice is remembered in this browser, separately for wide and
narrow windows. Narrower windows also stack the Video and Image steps' two halves.
Under each story title (in the list, on the story page and in its sidebar) is the AI model that writes the story's text; the list and the sidebar also show each story's AI cost, and the list the stars of its latest video
(google/gemini-3.7-flash), with "(default)" when the story uses the .env default. Each story in the list has a **note** box, saved automatically a moment after you stop typing ("Saved" shows under it);
saving a note does not move the story up the list, and a page with the story open cannot overwrite it. On a story's page,
hovering a story in the sidebar shows its note. Each story in the list shows its
latest finished video on the right, ready to play (with picture in picture). Projects are kept in `data/projects.json`.

### Story types

Pick the type next to the New story button (type-1 is preselected); it is set when the story is created and shown in the list (*type-1*).

- **regular**: every step, as described above.
- **type-1**: no Cast step, so the Gist step goes straight to the reference image, and *Write image prompt* and the frames
  work from the gist. No Export step either: *Progress: video* on the Prompts step goes straight to the Video step (an
  old link to Export opens it too; *Import video file* is still on the Video step). A title you type by hand is kept (AI steps may still set it until you do). *Frames from grid* is
  hidden, and so is the note that Story V2 is proven only up to 8 s. A duplicate or an imported video file keeps the type.

### Video files (export and import)

Rendering can be split in two: export what a video needs into one file, then import that file to see the details and
generate.

- **Export** step: *Export video file* downloads `<story>.video-package.json` with the current prompt set, the video
  settings (workflow, DEV/FULL, seed, LoRAs, segment limit, grid feed), the gist, cast and location, and the reference
  image embedded as a PNG (with its panels for a storyboard grid). A grid story makes a file of about 20 MB.
- **Import video file** (story list, Export step or Video step): needs ComfyUI running, since the images are stored in its
  output folder (`h3-story/<new id>/`). It creates a new story marked *Imported* and opens it. Nothing renders yet.
- An imported story only has the **Video** step: the details from the file on top (segments open to show their prompts),
  then the usual settings, *Generate video*, generations, rating and comparisons. Settings can be changed before
  generating; the file stays as it was. LoRAs must exist in that ComfyUI, otherwise Generate names the missing one.
- A normal story's Video step still generates directly, without a file.

The format (`lib/video-package.ts`, `format: "h3-video-package"`, `version: 1`) is ready for merging files later: `sources`
and `images` are lists, and every segment names its own `image` and `source`, so a merged file is the segments of several
files in order, with all their images and sources. Importing a file whose segments use more than one image is refused for
now, because a run takes a single reference image.

### Testing, LoRAs and rating (Video tab)

- **FULL size follows the longest segment**: picture size x clip length has to fit in the GPU's 16 GB. Past that H3 spills
  into system RAM and sampling stalls (1344×768 with a 15 s clip made no progress in 21 minutes, 1152×640 sampled it in 4.5
  minutes). So the fast workflows shrink FULL to fit the story's longest segment and say so on the Video tab: 15 s gives
  1152×640 at 16:9, while segments of about 10 s keep 1344×768. DEV and Ultra fast are small enough already.
- **Ultra fast** (next to DEV MODE, fast workflows only): for checking that a story works before a real render. It uses a
  small canvas (256×448 at 9:16, about a fifth of DEV's pixels) and Sage SLA runs 6 steps instead of 10 (Veda Turbo
  stays at 4 and Singularity Veda at 3). Expect a rough picture and weaker lip-sync. Files go to the project folder
  `h3s_<id>_<tag>_ultra`, and the run is marked ULTRA FAST.
- **Duplicate** (copy icon in the story list) makes a copy named "… (copy)" with everything except the generated
  videos and comparisons: gist, analysis, cast, reference images, frames, all prompt sets and the video settings.
- **Tab title**: a story's page is titled *Project name | #code | H3 Story Prompt Workshop*, so several open stories
  are easy to tell apart; while a video renders the progress goes in front (*⏳ 42% Video · …*).
- **Queue several videos**: *Generate video* stays available while others render (*Queue another video*); ComfyUI
  runs them one after another and each card shows its own place in the queue and progress. A queued video's timer and
  progress bar stay at zero until its turn comes; the time shown (and the time estimates) count from when it started.
  In the card's details, the segment lengths of the segments already rendered (*7 + 6 + 6 …*) show as green chips while it
  runs, and stay green on a video that was cancelled or failed part way, so you can see where it stopped.
- **When done**: *Play a sound when done* is a setting saved with the story: every video queued while it is ticked plays
  `public/notify-2.mp3` when it ends, unless you cancelled it. Each video in progress shows both ticks again under its progress bar: change them
  there while it runs, and what happens when it ends uses the ticks as they are then. *Hibernate this machine when
  done* works per video too, like Auto-play: the tick under Generate video goes onto each new video, and each video's
  card has its own tick (ticking one card leaves the others alone). When a ticked video is done (not cancelled) and no
  other video here is still in progress, a 60 s countdown with a Cancel button starts at the top of the page; if others
  are still running, it waits for them. Then the computer running the app hibernates once ComfyUI has no jobs left,
  including jobs from other stories. The ticks live in this browser tab only, never in the story, and are used once:
  hibernating or Cancel clears them all. Keep the page open: the browser tab runs both, and a background tab can add up
  to a minute.
- **Auto-play / Auto-play in picture in picture**: settings saved with the story, copied onto each new video (and
  changeable per video while it runs). When a video with the tick is done and this story is open, the Video step opens
  and the video plays (with sound when the browser allows, else muted). With *in picture in picture* it also goes into
  the floating window and the page switches to the Prompts step, so you can read the prompts while it plays. Browsers
  only open that window right after a click or key press: then its button blinks *Click anywhere for picture in
  picture*, and the next click or key press anywhere on the page opens it (in the Claude app's browser pane it takes two).
- **Generate video box**: opens and closes with its heading (closed it shows one line: workflow, quality, segments,
  seed). It is open whenever you open the Video step, except right after the Review & save re-run.
- **Only segments**: tick it and type a range to render only those segments of the prompt set, to try a look or redo
  a part before rendering a long story: `3-6` renders segments 3 to 6, `4` only segment 4, `3-` from 3 to the end, `-4`
  the first four. The time estimate follows the range, and the run's details say "test: segments 3–6 of M" (or
  "first N of M").
- **Video shape** (ref2va workflows): *Picture's* (default: the reference picture's or storyboard panel's shape),
  *Landscape 16:9* or *Portrait 9:16 (Shorts)*. The pictures are references, not first frames, so H3 frames each shot
  anew for the shape. Saved with the story like the other settings (blue border when not the picture's). Sharp from a
  take, segment re-rolls and re-renders keep that take's own shape; the Review & save quick check uses the picture's.
- **LoRAs · edit** opens the enhancement-LoRA popup. It lists what ComfyUI has in `models/loras/minimax-h3`, scanned
  fresh every time it opens (new files show up without a restart). Tick a LoRA and set its strength (-2..2); speed
  LoRAs are marked and hidden by default (*Hide speed LoRAs*; an enabled one stays visible), since the fast
  workflows already carry their own. Enabled LoRAs are chained right after the
  workflow's model loader (`LoraLoaderModelOnly`), in list order, for every workflow; the server rejects names ComfyUI
  does not know. Each run's details list the LoRAs and strengths it used.
- **Sampler** (next to Seed) is for experimenting with the first-pass sampler. Every video workflow ships with `euler`
  in the `KSamplerSelect` node feeding Easy-Media's `sampler` input; pick another and new videos use it instead. The
  list is ComfyUI's own (`/object_info/KSamplerSelect`, loaded when the Video step opens), the choice is kept per story,
  and *Workflow's own (euler)* goes back to the template. Only the first pass changes: the fast workflows are single
  pass, and Story V2's second pass takes its sampler from the `light` preset. Each run's details, its header line in
  comparisons and its collapsed summary show the sampler when it was not the workflow's own.
- **Scheduler** (next to Sampler) works the same way for the first-pass `BasicScheduler` (the one feeding Easy-Media's
  `sigmas` input), which every video workflow ships with set to `beta`. The list is ComfyUI's
  (`/object_info/BasicScheduler`: simple, karras, exponential, …); *Workflow's own (beta)* goes back to the template.
  Steps stay as they are. The second pass's fixed `ManualSigmas` are not touched.
- **Sharp 1.5x from a DEV take** (buttons on a finished, kept DEV take of a fast engine):
  *Sharp 1.5x from this take* renders the whole story again on the take's own canvas (960x544 -> 1440x816) with
  each segment's own seed from its project folder, so the first pass repeats the approved take (no new roll, no
  extra characters). *Sharp 1.5x · 2nd pass only* goes further: Easy-Media's `first_pass_source` loads each approved
  clip, encodes it as the first-pass latent and runs only the 2nd pass, so the result is the exact DEV take, sharper,
  about 20% faster. A segment whose clip is missing or does not fit (other canvas, length, continuation) renders its
  first pass as usual. Older Easy-Media without that input ignores it. Since 2026-12-18.
  **Factor picker** (*Sharp 1.5x | 1.7x | 2x* before the two buttons, also the x-select next to *2nd pass* in the
  settings; saved with the story, default 1.5x): from DEV 960x544, 1.5x = 1440x816, 1.7x = 1632x928 (about +24% time),
  2x = 1920x1088 (about +64%, 3 tiles). Larger factors give finer fur and edges but drift a little more from the DEV
  take. Takes show as DEV 1.7 / DEV 2; kept folders end in `_dev2p17` / `_dev2p20`. MCP: `h3_start_video devUpscale`.
  Since 2026-12-19.
- **Rating**: give each finished video 1-5 stars (click the same star again to clear) and a short note; **Best rated**
  sorts the list by stars. Rated videos collapse to a one-line summary (stars and note stay visible); the ▸ / ▾
  title button expands or collapses any card, and that choice is kept.
- **Segment studio** (button next to *Import video file*; open/closed is remembered in this browser): one row per
  segment of the current prompt set, the prompt on the left (spoken lines in yellow) and that segment's clip on the
  right, so you can read a prompt while watching what it gave.
  - **Takes**: every finished video that rendered the segment, newest first (*Take 3*, *Take 2*…; stars show; *old
    prompt* = made from a prompt that has changed since). Click one to pick it; the pick is saved with the story
    (`segmentPicks`). Without a pick the row shows the newest take made from the current prompt.
  - **Clips** are cut from the take's MP4 (`/api/segments/clip`): the recorded segment lengths, scaled to the file's real
    length and snapped to the nearest hard cut, so they line up even when H3 adds a few frames. Each clip is cut once
    and kept in `data/segment-clips/<story id>/`.
  - **Update with AI**: type what to change in that segment and press the button. The same AI update as *Update
    prompts with a comment*, for this one segment: the changed lines show inline, **Accept (new prompt set)** saves them
    (the earlier set stays), *Discard* drops them.
  - **Re-run segment N**: renders only that segment again as a new take, with the workflow and quality of the shown take
    (or *Ultra fast check*, picked at the top) and a new seed unless *Re-run with a new seed* is unticked. The Video
    step's own settings stay as they are. The new take becomes the segment's pick and shows in its row when done.
  - **Assemble picked takes**: one video from the shown take of every segment, in order (segments without a take are
    left out after a confirm). It is listed under *Joined videos* as *Assembled · #code · N segments*, with the take
    used for each segment.
  - **🎙 buttons** under each clip: one per spoken line of the shown take (speaker and seconds from its prompt). Click
    one to make that line the speaker's voice sample (see below).
- **Latest FULL** (badge on a take): the newest finished FULL take of the whole story (no test range), pinned on top of
  the takes whatever the sort. A re-render of it finishes later, so it becomes the Latest FULL in turn. **Make Latest
  FULL** on any other whole FULL take moves the badge there (e.g. back to an older FULL); a FULL take that finishes after
  that takes over again. Prompts › Review & save can update its segments directly (see Editing prompts).
- **Re-render segments…** (button on a finished take, ref2va workflows): renders only the ticked segments again and
  reuses every other segment of that take as it is, so fixing one shot of a 78 s FULL video renders ~8 s instead of
  78 s. The result is a new take of the whole video ("Re-render" row in its details: which segments are new, which take
  the rest came from).
  - The dialog ticks the segments whose prompt changed since the take; tick or untick any. A segment whose next one
    continues from it (join *continuous*) takes that one along (shown as *also: continues from N*), since that one starts
    from its ending. *New seed* is ticked by default (the same seed and prompt give much the same shot).
  - Uses the current prompts and pictures for the re-rendered segments, and the take's workflow, DEV/FULL quality,
    canvas, sampler and scheduler. The story must still have the take's segment count and lengths.
  - How: Easy-Media keeps every segment of a take in its project folder (video, the latent it ends on, `project.json`
    naming each segment's active generation). The server copies the take's folder to a new one
    (`<project>_k<6 hex>`) and queues one job per range with `segment_start_number` / `segment_count`; a segment that
    continues from the one before starts from that one's stored latent. Easy-Media's combine node then joins the active
    generation of every segment into the whole video. Several ranges (e.g. 2–4 and 6–8) are one take with several
    ComfyUI jobs in a row (`promptIds`; *Stop* stops them all).
  - **Keep each take's segments** (Video settings, on by default): each take renders into a folder of its own, so it
    stays re-renderable after later renders. About 50 MB per DEV take and 110 MB per FULL take of ~75 s; deleting a take
    deletes its folder (unless a duplicated story still uses that take). Takes from before this, or with it off, share
    one folder per workflow: they can be re-rendered only while no later render replaced their segments (the server
    checks and says so).
  - Needs `COMFYUI_OUTPUT_DIR` (the server copies folders). MCP: `h3_rerender_segments {id, runId, segments: "6" or
    "2,6-7", seed?}`; `runId: "latest-full"` = the Latest FULL take.
- **Stop after segment N** (button next to *Stop* on a running ref2va take): lets the segment rendering now finish, then
  stops the take, so ComfyUI is free for another story at a segment boundary and no finished work is lost (*Stop* cuts
  the segment in progress). The server watches the take (`lib/stop-after.ts`, every 4 s, requests in
  `data/stop-after.json`, so they survive a restart of this app); *keep going* cancels it. MCP:
  `h3_cancel_video {id, runId, afterSegment: true | N}`, `keepGoing: true` to cancel.
- **Resume…** (button on a stopped or failed take of the whole story, ref2va workflows): renders only the segments the
  take did not finish, with its seed, quality and workflow, and reuses the finished ones (a re-render of segments
  N+1..end through the same folder copy; GET `/api/video/stored` counts the stored segments). The result is a new take
  of the whole video ("Resumed" row in its details). Uses the current prompts for the resumed segments (the dialog says
  when they changed); the story must still have the take's segment count and lengths. MCP: `h3_resume_video {id, runId}`.
- **Voice samples** (card on the Video step): every segment is rendered on its own, so H3 invents each character's
  voice again in every cut (a ghost measured 136–516 Hz across one story). A few seconds of each character's voice,
  given to every segment as a voice-timbre reference, keeps one voice per character (same ghost: 231–278 Hz).
  - **Make one** with 🎙 in the Segment studio (the line's seconds, padded a little) or **Upload** a recording (its
    first 15 s). *Remove the music* (on by default) runs Mel-Band RoFormer in ComfyUI first, at the front of the queue;
    if a video is rendering it waits up to 4 minutes, then gives up with a message. The sample is loudness-matched,
    mono, at most 15 s, and stored in ComfyUI's input folder `h3-voices/<story id>/`; the card plays it and says where
    it came from. Listen to it: prompt timings are a guide, so a line can catch a word of the next speaker.
  - **Use in new videos** (the first sample ticks it, removing the last unticks it): ref2va workflows only (Veda
    Turbo, Singularity Veda, Sage SLA, Story V2). Each character with a sample gets an audio track with one clip under
    every segment where that character SPEAKS (`segmentVoices`, lib/comfyui.ts: the `(SN)` label before a `<d>` line),
    at most 3 per segment (H3's reference mode takes at most 3 audios: Easy-Media `MAX_REF_AUDIOS`, MiniMax's own
    limit). That segment's prompt gets `<Audio k> is the voice-timbre reference for <name> (Sk)` lines in the same
    order at render time (the saved prompts do not change). Segments where nobody with a sample speaks get no voice:
    H3 speaks a sample's own words in a segment that has no line for it (seen on 4 silent shots, 2026-12-10, when
    every voice went to every segment as a shared reference). The take's details say which voices it used.
    Character ids (S1, S2…) must mean the same character in every segment's prompt.
  - Shouted lines and laughs still come out higher than the sample; write their delivery as "booming, low, never
    shrill" if that matters.
- **Narration** (card on the Video step): for a narration-driven story, the narrator as a separate voice-over track
  instead of spoken by H3 (H3 invents the narrator's voice again in every segment and squeezes the line into the clip).
  - **Narration added outside** (story flag: checkbox under the story text on the Gist step, next to the analysis' *narrator* chip on the Cast step, and at the
    top of the Narration card; MCP `h3_create_story {narrationOutside: true}` or `h3_update_story`): no narrator voice
    may be in the video, because H3 moves on-screen lips when the prompt has speech, so characters seemed to talk
    along with the narrator. Then:
    - *Write H3 prompts* (page or `h3_run_step prompts`) moves the narrator out by itself: the new set's narrator lines
      become the narration lines (segment, seconds, and **tone** from how the prompt describes the delivery), and a new
      active prompt set "(no narrator)" has none, with "Everyone on screen keeps their mouth closed; no one speaks" in
      each narration window. The Prompts step opens on it with a note.
    - A render (Generate video, re-render, MCP) whose prompts still have narrator lines is **refused** with a message.
    - Every later prompt change keeps it: *Write H3 prompts* tells the AI the narrator is moved out and mouths stay
      closed while it speaks; *Update with AI* (Prompts step and Segment studio) tells it never to add a narrator, and
      any narrator line it adds anyway is taken out before you see the update (a note says so). A hand edit that brings
      the narrator back shows an amber note on the Prompts step with the segment numbers and *Move narrator out*.
  - **Narration script** (*.md* / *.json* by *Narration script*; MCP `h3_narration {action: "script", runId?}`): for any
    AI tool or person with TTS. Per line: file name to make (`line01-seg1.wav`), when it starts in the video, its **max
    seconds** (until the next character line or narration line, or the end), the shot, the tone and the text; plus the
    narrator voice (description and the library recording to clone), pace, output format, and how to hand the WAVs
    back (Upload on each line, or `h3_narration {action: "upload_line", lineId, path}` with the WAV's absolute path).
    With a take picked under *Mix onto take* the times are its real cut points, else the planned segment lengths.
    Saved in `data/narration/<story id>/script/`.
  - **Lines**: *From the prompts* takes the narrator's `<d>` lines (a voice-only character named Narrator) with their
    timing; *Write with AI* writes lines into the gaps between the characters' own lines (for prompts without a
    narrator; language box + an optional note); *+ Line* by hand. Each line has a segment and the seconds after that
    segment starts. Edit freely, then *Save lines*; a line whose text changed shows *out of date*.
  - **Copy in English letters** (by *Save lines*, shown when a line is in Hindi or another Indian script): the same
    words written in English letters, Hinglish style ("मैं हूं कालू भूत!" -> "Main hoon Kalu Bhoot!"), **not** a
    translation. One narration line per line, copied to the clipboard and shown in a box below (*Copy again*, *Hide*;
    click the box to select it if the browser refused the copy). Rule-based in the browser (`lib/romanize.ts`, no AI
    call, free): silent "a" dropped (kamla, samajhna), long vowels doubled only in short words (bhoot, baat, but Kalu,
    pani), a few common words fixed (nahi, yeh, woh, maa); sentence starts and the story's character names get capitals;
    English words, numbers and punctuation stay as they are, । becomes a full stop. Gujarati, Bengali, Punjabi and
    southern scripts work too, a little rougher. Shows the saved and unsaved text alike.
  - **Make prompts without narrator** (shown while the active prompt set still has narrator lines): a new active prompt
    set with the narrator's lines taken out (visuals, camera and other speakers word for word; "During the voiceover,"
    framing removed; the soundscape says no speech when none is left). Spots it could not clean are listed. Review it
    in the Prompts step, then render. The set shows as "(no narrator)".
  - **Narrator voice**: a shared library (`data/narration/voices/`), so a series keeps one narrator. *Add a voice…* from
    a file, a character's voice sample, or seconds of a take: 4-12 s of clean speech, trimmed, mono. *Recording says*
    is its transcript (Whisper writes it when left blank; fix wrong words, the engines follow it closely).
  - **Engines** (*Auto* picks by the line's language): **IndicF5** for Hindi, Gujarati and 9 more Indian languages, in
    the local TTS service (`my\indic-tts\start.ps1`, port 49430, `INDIC_TTS_URL`); **Qwen3-TTS** 1.7B Base in the same
    service for English and other languages (IndicF5 cannot speak English). No ComfyUI queue: it runs on the GPU when
    there is room, else on the CPU. The header shows whether the service is up. *Speak N lines* speaks the lines that need audio one by one (~10 s a line on the GPU); *Again* redoes
    one; *Upload* uses your own recording. *Pace* changes the speed (0.7-1.4).
  - **Mix narration** onto a finished take: each line starts at its segment's real cut point + its seconds; a line
    that would overlap the one before waits for it (listed as "waited", shorten it or raise the pace); the take's own
    sound dips by *Dip video sound* dB (default 10, 0.3 s ramps) under each line; the last frame holds when the
    narration runs past the end. Downloads: the video, the narration alone (WAV, the result's full length, for an
    outside editor) and subtitles (SRT). Files: `data/narration/<story id>/` (`narration.json`, `lines/`, `mixes/`).
    For Publish, upload the mixed video as the main part.
  - **Review the mix** (under the mixed video, like Video › Review): pause on a problem, tick what is wrong (checklist
    section N: narrator voice in the video, lips move during narration, words unclear / name said wrong, talks over a
    character line, off its shot, voice / pace / tone off, balance, ending, other) and/or type a note, then **Add at
    0:14.2**. The note keeps the narration line playing there and its segment; the line plays under the player as you
    scrub. Notes are per take's mix (a note made before the mix was redone says so), can be ticked *fixed*, and are
    saved in `narration.json` (`reviewNotes`). **Report for AI** (Copy / Download .md, *include fixed*) tells an AI
    which line to fix, its text, tone, where it plays and how long it may run, and how to fix each check (text and
    speak again, `at`, duck / gain, or a video re-render for N1-N2). MCP: `h3_narration {action: "review_report", runId?}`.
  - **Files for an editor**: a folder `data/narration/<story id>/kits/<number>-take-<id>/` with the take, one WAV per
    line (`line01-seg1.wav`, …), `narration.srt` and `placement.json` (each line's start, and volume points that dip the
    take's sound). For OpenReel: drag the files into a project (its MCP cannot import local files), then an AI with
    OpenReel's MCP places them from placement.json (`add_track`, `add_clip` at each start, `add_audio_automation` on the
    take clip, `import_srt`). The folder path is copied to the clipboard.
  - **Translate all into** <language> (any language; Hindi, English, Gujarati… suggested): every line goes to the AI in
    ONE call with the story, so the narration reads as one text (connections, build-up, the moral) instead of separate
    translations. Each line keeps its segment, timing and tone and gets a word budget from its max seconds (the take
    picked under *Mix onto take*, else the planned lengths); names are written in the new script (छोटू). The lines then
    show *out of date*: Speak them again (Auto picks the engine for the new language). **Undo translation** puts the
    previous lines back, with their audio if you have not spoken the new ones. MCP: `h3_narration translate
    {language, instructions?, runId?}` / `undo_translation`.
  - Each line also has a **Tone** box (how to say it); *Write with AI* fills it too. *Move narrator out of the prompts*
    (amber box, when the active set still has the narrator) = pull + strip in one, opening the Prompts step.
  - MCP: `h3_narration {id, action: get|pull|write|save|speak|mix|kit|strip|narrator_out|script|upload_line|translate|undo_translation|review_report|voices|add_voice}`.
- **Compare**: press *Compare*, tick 2-4 finished videos (they become A, B, C, D in pick order), choose whose audio to
  keep and press *Create comparison*. ffmpeg stitches them side by side (2x2 for four), each under a header with its
  workflow, quality, prompt set, length, seed and LoRAs; shorter clips hold their last frame. Comparisons get their own
  section with the video, the full info of each side (with its stars and note), a note box and a delete button that
  also removes the file. Files: `data/comparisons/<story id>/<id>.mp4`. With `COMFYUI_OUTPUT_DIR` in `.env.local` the
  videos are read straight from ComfyUI's output folder (seconds instead of a minute through ComfyUI's /view).
- **Start from** (next to it, same workflows): the other way round. Pick an earlier story and how many of its *last*
  segments to put first: they are rendered, then this story's segments (all or the *Only segments* range), in one take
  that is kept on this story, labelled e.g. "#10037 segments 14–15 + first 3 of 21" (`startedFrom` on the run). This
  story's first rendered segment continues the take. Start from and Continue into can be used together.
- **Continue into** (Generate video box; Veda Turbo, Singularity Veda, Sage SLA and Story V2): pick another story of
  the project and how many of its first segments to add. The render sends this story's segments (all, or the *Only
  segments* range) and then those, in one take, so the workflow joins the two stories exactly as it joins any two
  segments: same engine, quality, seed and LoRAs, and the first added segment continues the previous one. Each added
  segment keeps the picture its own story gives it (its own picture, else its storyboard panel, else that story's
  reference image). Typical use: *Only segments* = this story's last one or two, *Continue into* = the next story,
  first 1-2 segments, to see and keep the join; or no range and all of the next story for one long take. The take is
  labelled e.g. "segment 15 of 15 + #10038 segment 1" (`continuedInto` on the run). The choice stays in the Video
  settings until set back to *no other story*. Tested (10 Nov 2026, #10037 segment 15 + #10038 segment 1, Ultra fast,
  about a minute): one take, the people, looks and voices carry over, but where the next story opens somewhere else
  (#10038: morning courtyard after #10037's evening garden) the picture cuts to it, because each segment follows its
  own reference picture. It flows without a cut only when the next story opens in the same place and light.
- **Landscape / portrait**: every video card shows its orientation (▭ Landscape, ▯ Portrait or □ Square, from its
  canvas). On a finished Veda Turbo, Singularity Veda, Sage SLA or Story V2 video, **Make portrait version** (or **Make
  landscape version**) renders the same video again with the canvas turned: 3:2 ↔ 2:3, 16:9 ↔ 9:16, 4:3 ↔ 3:4, at the
  same pixel count (FULL 1248×832 → 832×1248). It is a new render, not a crop: the same prompt set as that video (also
  an older one; the current prompts only if its set was deleted), the same reference picture and segment pictures,
  seed, workflow, DEV/FULL, sampler, scheduler, LoRAs, segment range and other story's segments. Those settings are for
  this one video only; the Video settings stay as they are. The pictures are references, not first frames, so H3 frames
  each shot anew for the new shape. A confirmation says how long the original took. Not offered for the long take, a
  square video or 21:9 (no portrait twin).
- **Published version** (the box under every finished video): *Make published version…* opens a panel that starts
  from **Settings** (below): for the video, *This generation, as rendered* or *A version edited outside the app*
  (choose or drop the video you edited elsewhere; it plays in the middle instead, and its own shape picks the landscape
  or portrait intro and outro); for the intro and the outro, *From Settings*, *None*, or *Another file, for this video
  only* (choose or drop a video or image; it is kept with this published version, Settings stay as they are), the
  seconds of an image, how many times a video outro plays, the fades, the **mascot** and **logo** (on/off), the **disclaimer** (on/off, its seconds) and the **speed** of the
  story video. Its *Make published version* plays intro,
  video and outro as one MP4. It takes a few seconds (DEV) to about a minute (FULL); nothing goes to ComfyUI. Then
  *Play* shows it here, the arrow downloads it, the bin deletes it, and *Remake…* opens the panel again with what it
  last used. The line above says what it was made with ("own choices" when they differ from Settings). A line in
  amber says when Settings changed since (only for one made with Settings' choices). Deleting the generation deletes
  its published version too. Not offered for square videos. Files: `data/published/<story id>/<generation id>.mp4`,
  its own files in `<generation id>-parts/` (deleted with the story).
- **2K finish** (under every finished video): refines the take at 1080p or 1440p with Open-H3 Regenerate 2K
  (`lib/finish2k.ts`, template `comfy/openh3-2k-finish.json`, `/api/video/finish` + `/api/video/finish/status`). The take
  is latent-upscaled and refined in 2 tiled steps on the same ref2va pruned w4a8 model with the 12.5 GB Open-H3 LoRA and
  Sharp curve branches; its sound is kept. Needs the ComfyUI packs ComfyUI-OpenH3-Regenerate2K and
  ComfyUI-OpenH3-VideoTools. Measured on the 16 GB card: 13 s 768x1344 -> 1088x1920 in 27:30 (sharper hair, lashes,
  skin and lace; same identity and motion). 1440p is untested (needs much more RAM). Output:
  `output/h3-story/<story id>/finish_<size>_<run id>_NNNNN-audio.mp4`; the latest finish is saved on the take (`finish`).
  - **720p** and **1080p fast** (720p + RTX VSR) run **segment by segment**: refined segments are kept in
    `output/h3-story/<story>/finish_<size>_<take>/seg_NN_*.mp4` and joined into `finish_<size>_<take>.mp4` (with
    `finish_<size>_<take>.json` recording which segment files were joined; the join is redone whenever they change).
  - **Fixing one segment**: after *Re-render segments*, finish the new take as usual: segments the re-render kept
    unchanged reuse the refined file of the nearest earlier take with that finish (copied as `seg_NN_reused.mp4`, "-" in
    `promptIds`), so only the re-rendered segments go to ComfyUI. Auto finish ("DEV + Open-H3 Regenerate when done")
    does the same. The finish line says e.g. "1080p fast ✓ · segment 6 refined anew, 14 reused".
  - **Re-finish segment** (on a done segment finish): refines just that segment again with a new seed and re-joins,
    for when the DEV segment is fine but its refined version is not (`segments: [n]` on `/api/video/finish`).
  - The last completed finish stays visible ("earlier finish") while a new one runs, or after it is stopped or fails
    (`finish.previous`).
- **Release chunks** (under every finished take, next to *Latest FULL*): two checkboxes, *Dev release* and *Prod release*, mark
  a take as a chunk of the project's dev or prod release (`VideoRun.release`). The project's **Release** page
  (`/projects/<id>/release`, link on the project row) lists each section's takes as playable clips in their order: move up or
  down (saved as `Project.releaseOrder`), take one out of the section, or *Join all clips* to build the section's full video
  (`data/releases/<project>/<dev|prod>.mp4`, served by `/api/projects/<id>/release/file`). The clips are joined the same way
  as the Join step (`lib/join.ts`): every clip scaled to the first clip's size, sound kept.
- **Prepare production files** (under every finished video): copies everything behind that generation into one backup
  folder, `data/production/<code>-<title>/<date>_<dev|final>_<generation id>/`: `video/` (and `published/` if made),
  `story/` (the story now, this generation's record, its exact prompt set as JSON and readable `prompts.md`, and
  `<code>.h3video.json`, this generation as a video file that *Import video file* renders again), `reference/` (the
  reference image and storyboard panels), `comfyui/` (the API workflow ComfyUI ran, the models it names, its other
  outputs, the Easy-Media project's segment videos and context latents, and ComfyUI's log of the run) and a
  `README.md`. The card then shows the folder with *Open folder* and *Copy path*; pressing *Update production files*
  makes it again. Notes in amber say what could not be included (e.g. the project was rendered again later, or
  ComfyUI restarted and lost the job's workflow, in which case the one embedded in the video is used).
- **Join with another story's take** (the two-boxes button on a finished video): pick a story in the same project (it
  opens on the next story by code) and one of its finished takes (the one that runs to its last segment first, then
  the best rated, then the newest; the preview shows its end). *This story's take plays first* is ticked by default.
  ffmpeg plays the two one after the other as one video, at the first one's size (the second is fitted, with bars if
  its shape differs) and 24 fps; a take without sound gets silence. Nothing is rendered again. It is listed under
  **Joined videos** on this story's Video step with both parts, a download button, a note box and a delete button that
  also removes the file. Files: `data/joins/<story id>/<id>.mp4` (deleted with the story).
- **Smooth bridge** (ticked by default in the join window): instead of a hard cut, ComfyUI renders a short H3 clip
  between the two takes with the first/last-frame model (`minimax_h3_fl2va_pruned_w4a8_mixed` + the fl2v turbo 8-step
  LoRA at 0.85, sigma shift 12/3, euler, built in `lib/bridge.ts` from ComfyUI's core MiniMax H3 nodes; nothing in the
  story workflows changes). The first take's last 22 frames (just under a second, picture and sound) are pinned at the
  bridge's start and the second take's first 22 frames at its end (*Add Guide for MiniMax H3*); H3 fills the *New
  seconds* between (1-8, default 3). The prompt box can stay empty: it is then written from the first story's last
  frame and the second story's first frame, without their spoken lines, asking for one continuous shot. Nothing else
  to set: the bridge follows the first take. Its size, its seed, and its quality: an ULTRA FAST or DEV take gets 8
  turbo steps, a FULL take 14. The takes' own step counts cannot be copied, because the bridge runs on the
  first/last-frame model rather than the takes' reference model. The joined video appears under Joined videos at once with
  the bridge's state (queued, rendering, joining, Stop) and is made when the render ends: first take, the bridge without
  its pinned frames, second take (`/api/bridges`, `/api/bridges/status`, `/api/bridges/assemble`). The clips sent to
  ComfyUI land in its input folder (`h3bridge_<id>_from.mp4` / `_to.mp4`), renders in `output/h3-bridge/`.
  Tested (10 Nov 2026, 448×256, 8 steps, about 40 s per bridge): the seam into the bridge is seamless, motion and
  sound carry on. When the second take opens on a quite different framing, H3 still tends to cut just before the
  pinned end rather than move the camera there; ending on the second take's first frame only (`endPin: "frame"`)
  made it cut and then hold still, so the clip end is the default. The plain fl2va model with res_multistep at 15 steps
  (`quality: "full"` in `/api/bridges`, not in the window) cut at the same place and took 56 s instead of 40 s. So the
  second seam is smooth only when the second take opens close to where the first one ended. **Recipe for two smooth
  seams** (tested the same day, both seams without a cut): on the next story's Prompts step, start segment 1 from the
  first story's last frame (*Start from another story's ending*, picking the same take), render it, then join that
  take with the first one with *Smooth bridge* ticked.
- **Picture in picture**: the button under a generation or comparison video plays it in a small floating window that stays
  on top while you scroll, switch browser tabs or use another app, and the page switches to the Prompts step so you can
  read the prompts while it plays (close the floating window to stop it). Chrome,
  Brave and Edge open it as a window of its own; elsewhere the video's own picture-in-picture is used, and Firefox does not show it. For a test render (only some segments), the Prompts step scrolls to its first segment. **Generate video** /
  **Queue another video**, and the re-run from Review & save, close a floating video from before.
- **Playback speed and player size**: the 1× / 1.5× / 1.75× / 2× buttons under every video set how fast it plays (the
  floating window too), and 100% / 75% / 50% shrink the player. A pick applies to every video on the page and is
  remembered in this browser. The size is kept separately for a single-column player (the Generate video form closed,
  a narrow window, joined videos and comparisons: 50% unless changed) and one beside the open form on a wide window
  (100% unless changed). A speed chosen in the video's own menu changes only that video, and lights no button
  unless it is one of these.
- **Full-screen view**: click a generation's reference thumbnail (or the big image on the Image tab) to open it full
  screen; ← / → step through the story's images and a storyboard grid's panels, Esc or a click outside closes.
- **Delete** (bin icon on a finished, failed or cancelled video) removes it from the story after a confirmation; the
  video file stays in ComfyUI's output folder (ComfyUI has no delete call).

### Spend (top right)

The top bar shows what the OpenRouter key has spent. **↺** next to it resets the shown spend to 0 (after a confirm): it
then shows *Spent since reset*, counted from that moment. OpenRouter's own total cannot be reset, so the app keeps the
key's total at the reset in `data/spend-reset.json` (delete it to go back to the full total); hover the badge for the
key's full total and when it was reset.

### Videos in progress (top bar)

Every video goes into ComfyUI's one queue, so videos queued from different stories run one after another. The top bar
shows each video in progress, from any story: `#10012 Title 2/5 · 7m` while it runs (segments done, minutes running),
`queued 1` while it waits (its place in ComfyUI's queue), and `+N other ComfyUI jobs` for jobs that are not a story's
video. Click one to open that story's Video step; the story you are on is outlined. It is checked live against ComfyUI
every 5 s while something runs (20 s when idle), so it is right even when the story's own page is closed.

### ComfyUI queue (Queue in the top bar)

The Queue page lists ComfyUI's queue live (refreshes every 3 s): the job running now, then the waiting ones in run order,
each with its story (`#10012 Title`) or `Other ComfyUI job`. For a waiting job: **Top** runs it next, **↑** and **↓**
swap it with its neighbour, and **Cancel** removes it. For the running job, **Stop** interrupts it (its progress is lost).
Cancelling a story's job stops all of that video's jobs, as its Video step does. A move keeps the job's prompt id, so the
take that waits on it still finds it. ComfyUI has no reorder call: a move takes the jobs out and queues them again with new
numbers, and if ComfyUI refuses one, the queue is put back as it was.

### ComfyUI Logs (bottom of every page)

A small dark window just above the Debug logs bar shows the last lines of ComfyUI's own log, the same text as its console.
In its title bar:
- the three dock buttons move it bottom-left, center or right (on a phone it is always full width);
- **–** minimizes it to the title bar (click the bar to bring it back);
- **□** maximizes it.

Below that:
- **Refresh** reads the log again.
- **Auto-reload** (off at first) reads it every 5, 10 or 30 s. A green dot in the title shows it is on. It pauses while the window is minimized.
- **Lines** shows 5 or 10.

Colour codes and redrawn progress bars are cleaned up, as a terminal would show them.

- **Which file:** it reads `<ComfyUI>/user/comfyui.log`, the folder next to `COMFYUI_OUTPUT_DIR` from `.env.local`.
  `COMFYUI_LOG_PATH` (the file itself) or `COMFYUI_PATH` (the ComfyUI folder) override that. If the file is missing,
  the window says so in red.
- **Settings:** dock, size, auto-reload, interval and lines are kept on the server in `.data/comfy-log-viewer.json`,
  so every device sees the same. Delete that file to go back to the defaults.
- **Read-only:** the browser can't choose which file is read. Through a public tunnel, anyone with the address can read
  the ComfyUI log too.

The code is `features/comfy-log-viewer/`, ported from the Story Scene Prompter app (its `PORTING_PROMPT.md` and
`README.md` there describe it in full). In this app it sits above dialogs, under the sticky note and the picture
viewer (z-index 75). Its right dock clears the sticky-note icon (`--clv-right-margin` in `app/globals.css`), and the
Debug logs bar sets `--clv-bottom` to its own height, so the window always sits just above it.

### Duplicating a story

The copy button on a story in the list asks **Copy up to**: Gist (the gist and its analysis), Cast (+ characters and
location), Image (+ image prompt and reference images), Frames (+ frames), Prompts (+ prompt sets; the default, as
before) or Video (+ its generated videos). Later steps start empty, and the copy opens on the step after the last one it
kept. Settings (models, image and video settings) are always copied. Copied videos point to the same files as the
original (removing a video from a story never deletes its file); comparisons are never copied. The copy's AI cost starts
with what the kept steps cost in the original (counted per step from 5 Nov 2026).

### Review a take (report for an AI)

**Review** (Video step, next to *Segment studio*; shows "(n open)" when there are open notes) opens a player for any
finished take (pick it at the top; each lists its open notes). Pause where something is wrong, tick what it is (the
check ids of `ai-handoffs\AI-CHECKLIST-video-review.md`: dialogue & voice, characters, bodies, props, action, camera &
scene, other) and/or type a note, then **Add at 0:42.3** (Enter in the note box works too). The time and the segment are
taken from the player: the segment comes from the take's real cut points (`GET /api/segments/bounds`), so a note
just after a cut lands in the right segment. ±1 s / ±0.1 s buttons step through the video.

**@ mentions in the note box:** type `@` and a list of the story's characters opens (`story.characters`: id + name); the
ones in the segment under the playhead (its prompt's `<Subject N>`) come first, marked *in shot*. Keep typing to filter
(`@sha`), pick with a click, Enter or Tab (↑/↓ to move, Esc to close): the name is written in place of `@…`, so names
are never retyped or misspelt. Enter with the list closed still adds the note (`components/mention-input.tsx`).

The issues list (sorted by time): click a time to jump there, tick **fixed**, or ✕ to delete. **Report for AI** builds
a Markdown fix list: story and take, every open issue as time · segment (its time range and title) · check ids · note,
the segments to fix, and how (change only those prompts, new prompt set, re-render only those segments, check again).
**Copy** or **Download .md** and give it to the AI tool; *include fixed* adds the fixed ones. Notes are saved on the story
(`story.reviewNotes`); an AI tool reads the same report with MCP `h3_review_report {id, runId?}`.

### Post-render check (local model + continuity)

Every finished take card has a model picker, **Check now** and a **Reviewed** box (ticked by hand). *Check each finished
take* in the generate settings runs the check by itself when the open page sees a take finish (not with the page closed).
One check (`POST /api/video/check {storyId, runId, model}`, about 1 minute for a 37 s take with the 4B: the continuity
measure on the CPU sets the pace) does two things side by side. **Cancel** (shown while a check runs;
`POST /api/video/check/cancel {runId}`) stops it within a few seconds: its ComfyUI job is taken off the queue or
interrupted by its id (a render that is running is not touched; the node stops at the next token, but a model that is
still loading finishes loading first), the ffmpeg and CLIP processes are killed, and no report is saved.

- **Quick look:** four frames go to a local vision model in ComfyUI, which lists the characters and visible faults and
  says OK / NEEDS REVIEW (no Ollama, no downloads). It looks at single frames, so it misses things that change between
  frames. It runs in our own node **H3 Vision Check** and is freed right after by **H3 Vision Unload**, so the next
  render gets the GPU back. Both are in `comfy/custom_nodes/h3_workshop_nodes`: copy that folder into ComfyUI's
  `custom_nodes` and restart ComfyUI. The node returns the whole answer and fails with the real error (the earlier
  `VRGDG_GeneralVLM` kept only the last paragraph and hid errors). The same folder also speeds up the Qwen-VL patch embed:
  on the RTX 5060 Ti that bf16 Conv3d took 21–50 s per picture; it now runs as the identical matrix multiply.
  Models in the picker (`lib/vlm-models.ts`; `path` inside ComfyUI's models folder or absolute, `fourBit` quantizes on
  load). Times are for the model part on a 37 s take:
  - **Qwen3-VL 4B** (default): about 17 s.
  - **Qwen3-VL 8B FP8**: about 65 s (FP8 runs slowly on this card). Needs the `kernels` package (installed 2026-12-22);
    the node trusts Hugging Face's `kernels-community` kernels and trims a broken user-agent header so they load.
  - **Gemma 4 E4B**: loaded from the E: archive (bf16, 16 GB; no room on C:) and quantized to 4-bit on load, about
    4 minutes, nearly all of it reading from E:.
  Tried on 2026-12-22 with before/after pairs (also Qwen3-VL 2B and InternVL 3.5 8B): none caught the table at 31 s in
  story 10164, so the continuity pictures below stay the real catch for such jumps.
- **Continuity** (`lib/continuity.ts`): measured, not guessed. Frame-to-frame change finds *sudden changes* (something
  pops in, grows out of the floor or morphs; a fast camera move also counts), *stills* and *repeated shots*; CLIP image
  embeddings (`scripts/continuity-embed.py`, `clip_vision_h` on the CPU) find *drift* (a character, outfit or place that
  looks different from 4 s earlier). Hard cuts are listed for reference only, since every segment join is one. Each flag
  has a before/after picture (left/right), so a glance tells a fault from a camera move. Thresholds were set on a few
  takes (story 10164: the table that appears at 31 s) and should be tuned on takes you approve and reject.

Frames and pictures go to ComfyUI's `input/h3check/`; a new check of the same take with the same model overwrites them.
Reports are saved with the take (`run.checks`, one per model). Each report line says **local · ₹0 · took N m N s**: the
check runs on this PC only and makes no OpenRouter call, so it adds nothing to the AI cost shown for the story.

### Shorts potential (monetisation)

YouTube monetisation needs 10 M Shorts views in 90 days (20 M for new channels from February 2027) as the alternative to
4,000 watch hours, so every story should give **3 or more** strong Shorts / Reels, not one long video only.

- **Badge** under the story title on every step: *Shorts: not checked* (grey), *No Shorts* (red), *1 Short only*
  (amber), *2 Shorts* (blue), *3+ Shorts* (green); "(estimate)" when it comes from the analysis, "· old" when the check
  was made on the gist before the prompts existed. Click it to open the **Shorts potential** panel.
- **Warning** under the header (every step) when the story gives 0 or 1 Short, with *How to get more*; *Hide* keeps it
  hidden for this story until the next check or analysis.
- **Analyse** (Cast step) now also returns a quick estimate in the same AI call: how many moments could stand alone as
  a Short, which ones, and one tip. Shown as the *Shorts* line of the story analysis.
- **Check Shorts** (in the panel; one AI call, `prompts/shorts-check-system.md`, a few cents) lists every candidate:
  score 1–10 (7+ counts), the segments and time range to cut (exact once prompts exist; beats before that), the hook in
  the first 1–2 s, the payoff, stands alone / loops, why, and the smallest fix. Then what limits Shorts, suggestions, and
  a **Shorts-ready version of the story** when it finds fewer than 3 (*Copy* or *Use as the gist*). A candidate mostly
  inside a better one is the same Short cut differently: shown greyed and not counted. Saved as `story.shortsCheck`.
- The AI's scores vary a little between runs; treat 1 vs 2 as "too few", aim for 3+.
- **Cut the Shorts** (in the panel, once the check ran on written segments and the story has a finished take of all
  its segments): pick the take, the framing and click **Cut** on a candidate or **Cut all Shorts-worthy**. Shorts are
  **portrait 1080×1920 by default, also from a landscape take**: *whole frame on a blurred background* (default for
  landscape takes, nobody is cut off) or *centre crop* (bigger, but people at the side edges get cut). *Landscape 16:9*
  (1920×1080) only when you pick it. Whole segments (cut on the take's real segment boundaries), 0.25 s fade in, 0.4 s
  fade out, loudness −14 LUFS. The cuts are listed with a player and **Download**; files in `data/shorts/<story id>/`.
  Subtitles and an end card are not added: do that in your editor before posting.
- **Generate 9:16** (next to Cut on each candidate): opens the Video step's **Generate video** set to that Short's
  segments (Only segments) and **Video shape: Portrait 9:16**, with a blue banner naming the Short. Pick the workflow and
  quality there as for any video (the button shows the time estimate), then Generate video: H3 renders the segments
  anew on a portrait canvas (framed for mobile, not a crop). The take is marked `short {title, from, to}` (card label
  "Short 9:16: …"); once it is queued, Only segments and the shape go back to what they were (**Back to the full story**
  does that without rendering). The Shorts panel lists it under **Shorts generated in 9:16**; once done **Make Short**
  turns it into the 1080×1920 file (fades, loudness) in the Cuts list. A new canvas is a new roll: watch it for
  duplicates. `POST /api/shorts/cut` also accepts such a range take (from/to = story segment numbers).
- MCP: `h3_run_step` step `analyze` returns `shortsWarning` when the estimate is under 2; step `shorts` runs and saves
  the check; `h3_cut_short {id, from, to, runId?, mode?}` cuts one (default portrait). API: `POST /api/shorts`
  `{text, source, unit, model}` (body from `lib/shorts.ts` `shortsInput`); `POST /api/shorts/cut`
  `{storyId, runId, from, to, mode: blur|crop|landscape}`, `GET /api/shorts/cut?storyId=`, `GET /api/shorts/file?storyId=&name=`.

### Story numbers

Every story has a short number, #10001 and up, shown in the story list, the story header and the sidebar (hover it for
the full id). New stories and copies get the next number; a deleted story's number is never given again (the last one
given is kept in `data/story-codes.json`). Stories made before numbers got theirs in the order they were created.

### A different AI model for Frames or Prompts

Next to the Frames and H3 prompts headings, *AI model* starts on "Story model (…)", the model chosen in the sidebar. Pick
another one there and every AI action on that step uses it (Frames: Break into frames, Frames from grid, Split; Prompts:
write, Update with comment, Fix timing, Language version); the other steps keep the story's model. The model line under the
story title then names it too: `google/gemini-3.7-flash · Frames: openai/gpt-5-mini`. Pick "Story model" again to undo.

You can also pick both before the story exists: next to *New story type* in the story list, **Frames model** and
**Prompts model** start on the defaults (Frames: the story model, google/gemini-3.7-flash; Prompts:
google/gemini-2.5-flash-lite); the new story is created with them, and the last choice is remembered in this
browser for the next new story.

Changing the Prompts model on a story that already has frames asks first:
- *Create a new story from here*: a copy with the gist, characters, images and frames (no prompts, no videos, no note),
  titled "… · <model>", in the same project, opened on its Prompts step with the new model. The story you were on stays
  as it is, so you can try several models on the same frames and compare the stories.
- *Update this story only*: just changes this story's Prompts model.

The new story's AI cost starts with what the original's Gist, Cast, Image and Frames steps cost (not its prompts),
so it shows what that model's version really cost. Costs are split by step from 5 Nov 2026; calls before that are
only in the original's total and are not carried over. Hover the AI cost in the story header to see the split.

### AI prompt caching (Settings)

*Write H3 prompts* sends one request per segment, each with the same long story context (about 8,000 tokens on a
25-segment story). **Settings → AI → Enable AI prompt caching** (on unless changed, saved in `data/app-settings.json`)
puts that shared context first and the segment's own instructions, storyboard lines, frame and camera last, so every
segment's request, and its correction, starts with the same text. Providers that cache a repeated start of a request
then charge less for that part and answer sooner. The content is the same either way; off restores the old order
(segment instructions first).

What it saves depends on where OpenRouter sends the request. Measured on 24 Nov 2026 with
`deepseek/deepseek-v4-flash-0731` (served by "Cohere"): a request sent again identically had 7,936 of 7,994 input
tokens cached and cost $0.00041 instead of $0.00088, but two *different* segments sent one after the other (with or
without a pause) got no cache hit, and neither did `google/gemini-3.7-flash`. So with those routes the saving shows
up on repeated requests (a re-run, a backup request), not yet across segments. The server log shows each call's
cached tokens and cost: `[openrouter] … · input 7994 tokens, 7936 cached · $0.00041`.

### With another AI tool (copy and paste)

Every AI step can be answered by hand in any chat tool (ChatGPT, Gemini, Claude…) instead of the app's OpenRouter
model: to try another model on the same prompt, use a chat subscription instead of API credit, or get past a model
that refuses or times out. Nothing is spent through the app's key.

- **Where:** a dashed **↗ … with another AI tool** button next to each AI button, named after its step (e.g. *↗ Language
  version with another AI tool*, *↗ Regenerate prompts with another AI tool*): *Analyse & extract* and *Analyse story*
  (Cast step; the Gist step for regular stories), the cast comment box, *Write image prompt*, *Break into frames*,
  *Frames from grid*, *Write H3 prompts* / *Regenerate*, *Language version*; **↗ Preview with another AI tool** in
  *Update with comment*; and a **with another AI tool** tick in a frame's *Split into* row.
- **Three steps** in the panel that opens: *Copy prompt* (its size is shown; some chats have limits), paste it into any
  chat, paste the whole reply back into *Its answer* and click *Use this answer*. *Which tool answered* is optional and
  remembered in this browser.
- **Pictures:** *Frames from grid* sends the grid picture. The panel lists it under "Also attach this picture" (click
  to download) and the copied text names it; every other step says "No pictures to attach".
- **Several prompts in a row:** a step that asks the AI more than once opens the panel once per prompt, titled with
  what it is ("Segment 3 of 12", "(a correction)" when the app asks again after a reply that fails its checks, as it
  does with its own AI). *Write H3 prompts* asks once per segment, so a long story means many pastes. The replies so
  far are kept while the step runs; *Cancel* stops it with "Cancelled." and nothing is saved.
- **Short prompts in the same chat:** from the second prompt of *Write H3 prompts* on, the panel offers **Short: same
  chat** (picked by default) and **Full: new chat**. Short leaves out the rules and the story context already sent in
  the first prompt (title, gist, character lock, location, layout, analysis, all frames: it names them) and keeps only
  what is new: that segment's own instructions, storyboard lines, frame and camera (about 900 characters instead of
  about 29,000 for a 25-segment story). A correction sends just the fixes with the segment's instructions and frame.
  The corrections of *Split* and *Update with comment* are short too. Paste Short only in the chat that already has
  the step's earlier prompts; in a new chat, use Full.
- **The reply** goes through exactly the same checks and saving as the app's own AI. Chat text around the JSON and
  ```json fences are fine; a reply with no JSON gives "The answer pasted has no complete JSON object in it" and nothing
  is saved. No AI cost is recorded for it.
- **Step tab badge:** a step whose latest AI answer was pasted by hand shows an amber clipboard badge on its tab (top
  row); hovering the tab names the tool (*Which tool answered*) and when. Running that step again with the app's own AI
  removes the badge. Kept per story in `data/story-costs/<id>.json` (`manualByStep`) and carried over by *Duplicate*.

Code: `lib/other-ai.ts` (server: `withOtherTool` wraps each AI route, `chatJson` uses the pasted reply for the exact
prompt it was given) and `components/other-ai.tsx` (the panel and the button).

### Model boxes and models you add

Every model box (the sidebar's, the Frames and Prompts ones, and the two next to *New story type*) is free text with a
list: pick a model (each shows its price per million tokens in ₹ and $) or type any OpenRouter id. The Frames and Prompts
boxes apply a typed model on Enter or when you leave the box; blank (or *× story model*) means the story's model. A model
that is not in the built-in list is added to every list after the first AI call with it succeeds, with its OpenRouter
price (kept in `data/custom-models.json`; delete an entry there to drop it).

### Extra instructions for the frames

At the top of the Frames step, *Extra instructions for Break into frames* takes your own instructions for the AI ("keep every
frame under 10 s", "do not add a narrator"). They are saved with the story and sent with every Break into frames (and
again); the AI follows them over its usual frame rules, but spoken lines still stay word for word.

### Approving AI frames

After *Break into frames* or *Frames from grid*, the Frames step shows a reminder: the AI wrote these frames and nobody
has changed them yet, so read them through. Until you press **Approve frames** (or edit, add, move, remove or split a frame,
which counts as a review), the Frames tab blinks amber on every step, and moving on to the prompts asks whether you are sure
no changes are required (yes approves them).

### Splitting a frame

On the Frames step every frame has a **Split** button: choose *Auto* (the AI picks 2 to 4) or 2, 3 or 4 frames. The AI
divides the action at natural moments and puts each spoken line, word for word and in order, into exactly one of the new
frames; the app checks that and asks once more if a line went missing. Each new frame gets a length that fits its lines.
The first part keeps the frame's panel and join, the others continue it. Like any frame edit it clears the current prompts
(earlier prompt sets stay), so write the prompts again afterwards.

Tick **Split the dialogue too** (off each time) when one long spoken line is what makes the frame too full: the AI may then
cut lines into pieces across the new frames, at a natural break (a sentence end, a comma, a breath), each piece quoted on
its own and said by the same speaker. The app checks that the spoken words are all still there, exactly once and in order
(punctuation at a cut may change), and asks once more if not.

### Project list

Each project is a card: its stories (and how many are archived), how many have a video, what their AI calls cost, when
one last changed, and its character list and video seed if it has them. Click a card to open the project. **Archive**
(next to Rename) moves the open project to the Archived filter, where it can be opened and **Unarchive**d; its
stories stay as they are. "unknown" cannot be archived (new stories without a project go there).

**Mark complete** works the same way for finished work: the project gets a green "✓ completed" tag and moves to the
Completed filter; **Mark not complete** brings it back. Above the project cards, the filter **All / Open / Completed /
Archived** (with counts) picks which cards show; **Open** is selected when the page opens (the project you have open
stays visible under Open until you open another). To bring an archived or completed project back, pick its filter,
click its card, then Unarchive / Mark not complete. Each story has a ✓
button next to Archive: a completed story leaves the open list for the **Completed (N)** tab (tabs Open / Completed /
Archived above the list) and shows "✓ Completed <date>". Marking complete keeps the story's Updated date and place, and
an open editor's autosave cannot undo it. An archived story shows only under Archived, even if it was completed. API:
`POST /api/stories/<id>/complete {completed}`, `PATCH /api/projects/<id> {completed}`; stories and projects carry
`completedAt`.

### Project video seed

Under the project buttons, **Video seed** sets the seed new stories in the project start with (Enter or leaving the box
saves it; *New seed* picks a random one; empty = none, so new stories keep the usual default). Each story can still change
its own seed on the Video step, where **Use project seed (N)** shows when it differs. **Apply to all N stories** gives the
project's seed to every story already in it, for their next videos (videos already made keep theirs). Close the stories'
pages first: a page left open saves its own settings back.

Story addresses use the story number: `/stories/10081/video` (the tab title reads `<project> | #10081 | H3 Story
Prompt Workshop`). An old address with the story's id (`/stories/<uuid>/<step>`) redirects to the number.

### Project characters

Under the project buttons, **Characters of <project>** takes the project's character designs: paste them, and every
numbered heading (`### 1. ADHIYO BRAHMAN`, `1. NAME`) becomes a card whose number is its S number (S1, S2…) and whose
description is the text under it (a heading with nothing under it, like a title, is skipped; no AI). **Save N characters**
keeps the text and the cards with the project. In the project's stories, *Edit S numbers* then offers these cards.
**Copy from a story or project…** opens a dialog: pick a project (this one by default; archived stories with a tick),
and its stories are listed newest first with their picture (the selected reference image or storyboard), last update
and number of characters, plus the project's own list for other projects. Click one: its characters show as cards
(S number, name, look) next to the story's pictures; tick the ones to copy (names already in this list start unticked
and are flagged; an S number already used here moves to the next free one). **Add N to the list** appends them to the
box, **Replace the list** swaps it; either way check the box, then Save (or Cancel). The lists stay separate after that.

### Project cast (sheet, voice, look for every story)

The project's cards are the one source for its stories (since 2026-12-19, `lib/project-cast.ts`). A story's character
is a card when it has the same S number and the same name (names match loosely: "Guruji" is "GURUJI / SAINT").
- **Look follows the card:** saving the cards gives every story character that still has the card's old look the new
  one. A look the story changed itself stays its own.
- **Reference sheet per card:** *Upload sheet* (PNG, JPG, WebP) on each card; kept in ComfyUI's output folder
  `h3-cast/<project id>/`. (Using the sheets in the Image step and storyboards comes later, after GPU tests.)
- **Voice per card** (as before): relayed to the stories with that S number and name.
- **Import from cast library…** lists the channel cast library (FableYatra HQ `cast/cast.json`, or `CAST_LIBRARY_JSON`):
  tick characters to add them as cards with their look, sheet and voice (a name the project has keeps its card and
  gets the sheet and voice).
- **Auto voice** (per card, or *Auto voice for N without a voice*): finds the character's first segment, in story
  number order, where only that character speaks, on screen, for 3 s or more (else the longest one over 1.5 s),
  shows the lines to confirm, renders that one segment ULTRA FAST, cuts the voice out (music removed, loudness
  matched, at most 15 s), sets it on the card (relayed to the stories) and deletes the throwaway take and its output
  file. Cards run one after the other; the card shows the job (queued, rendering, extracting, done or the error).
  Check the confirm list: a story whose prompt gives a line to the wrong S number gives the wrong voice.
- **Cast check** (story's Video step, above voice samples): where the story differs from the cards: another name on
  that S number (old stories numbered their cast themselves), a look of its own (*Use the project's look*), the
  project's voice not used (*Use the project's voice*), no voice yet for a speaking character, no sheet.
- MCP `h3_project_cast {action: check | voice_line | auto_voice, projectId, cardId}`.

### Character numbers (S1, S2…)

When the project has character cards, **Edit S numbers** shows a list per character with the project's cards, already
set to the card with the matching name; pick another, *Keep* the current number, or *Type a number…*. With *Also use each
picked card's name and description* (on), the characters also take the card's name and description.

Without cards: to keep the same person on the same number across the parts of a story, press **Edit S numbers** above the characters on
the Frames step and type any number from S1 to S99 for each character (S11 is fine in a story with four characters; each
number can be used once). **Save numbers** changes the characters, every S number in the frames and the story analysis at
once, without the AI (changing S1 and S2 into each other works too). The characters are then listed by number. S numbers
are the <Subject N> of the prompts, so the current prompts are cleared; earlier prompt sets stay.

### More locations and props (Cast step)

Under the main **Location** (L1, the place of the reference image), the Cast step has:
- **More locations** (L2, L3…): other places the story really moves to. *Extract cast* fills them from the gist (a story
  set in one place has none); **+ Add location** adds one by hand, ✕ removes it (frames in a removed place go back to L1).
- **Props** (P1, P2…): objects that recur and must look the same every time (a magic watch, a gift box), each with a look.

With props, the frames and prompts name a visible prop with its exact name and look. With more than one location:
- **Break into frames** and **Frames from grid** give every frame a place; each frame card shows a **Location** list to
  change it (changing it clears the prompts, like any frame edit; a split keeps it on every part).
- **Write prompts** tells each segment where it plays and asks the AI to restate that place's look in the same words every
  time the story returns there. A segment in L2+ without a storyboard is told the place is NOT the one in `<Picture 1>`
  (people from the picture, place from the words); with a storyboard its panel shows the place.
Stories with one location and no props send exactly what they sent before. Over MCP: `h3_update_story` with
`moreLocations` / `props` / `frames[].location`, and `h3_run_step cast` returns them.

### Location pictures (Image tab)

Under the reference image, **Location pictures** lists the story's places (L1 and the Cast step's more locations).
**+ Add pictures** uploads one or more pictures of a place (stored in the story's ComfyUI folder); the box under each
names its view (master, reverse, left45…; the first picture of a place is "master", and a file named like a view
gets that view). ✕ removes a picture. **New location** with a name and **Add with pictures** makes a new place (L2,
L3…) from pictures; describe it on the Cast step so frames and prompts know it. The Cast cards show each place's
pictures small. Pictures are kept when Cast runs again (matched by place name), and the AI steps never get them:
they are for the Prompts tab's picture picker. Over MCP: `h3_location_pictures` (add files with views, remove,
`create` a new place).

### Camera for a frame

Under each frame's text, **Camera** has two lists, both starting on *Let the AI choose*:
- **Shot**: how much we see (wide, full, medium, medium close-up, close-up, extreme close-up, two-shot, over the
  shoulder) or where the camera is (eye level, low angle looking up, high angle looking down, from straight above,
  through a character's eyes).
- **Move**: still, slowly move closer, slowly move back, turn to follow (pan), walk along (tracking), circle around,
  handheld.

Each choice shows a one-line plain explanation under the lists. They are used when the prompts are written (and kept by
Update with comment unless the comment asks for another camera): the AI must name them in the prompt, and is asked once
more if it left one out. A segment that has to open on the reference image or the previous shot reaches the chosen shot
through a camera move in its first second or two. Every on-screen speaker's face still stays in frame while they speak.
Weak models (e.g. gemini-2.5-flash-lite) follow moves well but can skip a close framing; gemini-3.7-flash followed both.
Changing the camera clears the current prompts, like any frame edit; a split keeps the frame's camera on every part.

**Split a single segment (Prompts step).** Each prompt segment card has a **Split** button with the same choices as on
Frames (Auto / 2 / 3 / 4, "Split the dialogue too", "with another AI tool"). The AI splits that segment's frame, then
writes prompts only for the new parts (the other frames go along as context). The result is saved as a new prompt set
with every other segment unchanged, so earlier sets stay; the segment's own picture is copied to each new part. Over
MCP: `POST /api/frames/split`, then `POST /api/prompts` with `only` = the new frame ids.

### Reviewed up to here

Each prompt block on the Prompts step has a double-tick button, **Reviewed up to here** (the name shows on hover): it
marks that prompt and every one above it as reviewed (green, with ✓ Reviewed); the ones below stop being marked. On a
reviewed block the button is green and means **Unmark from here** (that one and the ones after it). Reviewed
prompts are green in the numbered rail at the left too. The marks are saved with the story (`reviewedPrompts`: segment id → the
prompt it had), so a prompt whose saved text changes later (an edit, an update, another prompt set) drops out on its
own while the others stay reviewed.

### Picture on prompt blocks

Each prompt block shows a thumbnail (80 px tall) of the picture its video segment starts from: its own storyboard panel when
the grid feed is "one panel per segment", otherwise the selected reference image (the whole grid). Click it to see it
large in the viewer. No thumbnail shows until a reference image is selected.

The picture button next to it changes the picture for that segment only: pick an image and it is uploaded (like a
reference image, into the story's ComfyUI folder) and saved with the story right away, no Review & save needed. The
thumbnail then has an amber border, and every video render starts that segment from it instead of its panel or the
reference image (`segmentImages`: segment id → the uploaded image). The ↩ button under it removes it again. It works
with Veda Turbo, Singularity Veda, Sage SLA and Story V2; the long take refuses a render that has one. The video keeps
the reference image's aspect ratio, so use a picture of the same shape.

The stacked-pictures button, **Choose from the story's pictures**, opens a picker with the pictures the story already
has: this segment's place pictures first (from the Image tab's Location pictures), then the storyboard panels, the
reference images, the other places' pictures and other segments' own pictures. Click one and it becomes the segment's
picture at once (nothing is uploaded again; amber border, ↩ removes it). Over MCP: `h3_segment_picture` with picture
`L2` / `L2:reverse` / `panel:3` / `ref:2` / `none`.

The grid button under it, **Pick from grid**, takes the segment's picture from a storyboard sheet instead. A dialog
opens on the story's selected reference image (any of its reference images can be chosen) and finds the scenes by
themselves, from the plain white or black lines between them. That works for uneven layouts too, like a wide panel
under two narrow ones or a tall one beside two rows, and for sheets that were uploaded as a plain picture and never
marked as a grid. The scenes show as numbered tiles in reading order; click one and it is cut out at full size and
saved as the segment's picture, named "scene N of …" (same as an upload: amber border, ↩ removes it). A sheet without
lines between its scenes shows as one picture; the even 2×2, 2×3, 3×2, 3×3 and 4×4 splits cut it instead.

For a segment that covers more than one scene, tick **Pick several scenes and join them into one picture** (remembered
in the browser). Clicks then tick tiles (the badge shows the order), and the ticked scenes are joined in that order
into ONE picture with thin white gutters: **Side by side** (same height), **Stacked** (same width), **Grid** (cells of
the largest scene) or **Auto** (the layout whose shape is closest to the video's, from the selected reference image).
A preview shows the result, its size and shape; a warning shows when it is much wider or taller than the video.
**Use these N scenes** saves it like a single scene, named "scenes 3+4 of …". Longest side is capped at 4096 px.

Why it matters: a whole multi-scene sheet as every segment's picture can put extra copies of a character into FULL
renders, while DEV looks fine. Measured on #10041 (Veda Turbo, 1248×832): with the whole 7-scene sheet a second mother
appeared from about 2 s; with only its first scene, same seed and prompts, there was one mother throughout.

The film button, **Start from another story's ending**, does the same with the very last frame of another
story's finished take: pick the story (it opens on the previous one by code, e.g. #10037 for #10038) and the take,
and that frame becomes the segment's picture (`h3-story/<story id>/upload_<time>_last.png`, named "last frame of
#…"). Use it on segment 1 so the story picks up where the previous one stopped: same people, place and light. It is a
new shot from that picture, not a continuation of the other render (motion and voice do not carry over), so give
segment 1 a prompt that starts from that moment. Pick a take that runs to the previous story's last segment; one that
covered only some segments ends wherever that range ended.

The crossed-out picture button, **No reference image**, gives that segment no picture at all (`noReference`: a list of
segment ids, saved right away; click again to bring the picture back; choosing a picture also turns it off). The
thumbnail becomes a dashed blue box. A continuing segment then starts only from the previous segment's last frames
(Easy-Media's context_swap copies the previous segment's latent tail), so whatever moved stays where it ended: if
segment 1 walks Kalu from left to right, segment 2 starts with Kalu on the right instead of being pulled back towards
the picture's layout. The cost: nothing re-anchors faces and clothes, so they can drift a little over long runs. On
segment 1 or after a cut there is nothing to continue from, and H3 works from the text alone (the box says "text
only"). Take the `<Picture N>` mentions out of that segment's prompt (Segment studio's Update with AI can do it), since
there is no picture for them to point at. Same workflows as an own picture; the long take refuses it. The prompts
export lists no picture for it.

### Notes on prompt blocks

Each prompt block has a note button (a page icon) for internal notes. It opens a note box above the prompt; the note
saves with the story as you type and is never sent to a model, a video or an export. A block with a note shows its
icon in amber, the note text under its title (click it to edit) and the note in the icon's tooltip. Clearing the text
removes the note.

The box keeps a history, for internal findings (issue found, issue fixed, what to try next):

- **Current note:** the note you are working on.
- **Move to past notes:** files the current note under **Past notes** with the date and time, and clears it for the next one.
- **Past notes:** newest first, each with a delete button. Deleting asks first and can't be undone.
- **When the box is closed:** the block shows the current note, plus how many past notes there are and the first line of the latest one.
- **Only past notes:** if a block has past notes but no current note, its icon is a fainter amber.

Notes are saved per segment (`promptNotes`: segment id → current note; `promptNoteHistory`: segment id → past notes), so
they stay through new prompt sets and updates. A copy of the story made without its prompts starts with no notes.

### Export and import prompts (edit outside the app)

The two icons after **Update with comment** on the Prompts step take the prompts out of the app and bring them back, for
example to rework them in bulk in an AI chat.

**Export prompts** (download icon) saves the current prompt set as one JSON file, `<code>-<title>-prompts.json`. The file has:
- `instructions`: short rules for the AI tool. Change only `prompt` and `duration`; keep the ids, order and prompt structure.
- `segments`: one entry per segment, with `id`, `number`, `title`, `duration`, `image` and `prompt`.
- `images`: every picture used, once each, with the segments that use it.

Each segment's `image` is the picture its video starts from:
- `file`: the file name;
- `kind`: own picture, storyboard panel N, or reference image;
- `path`: where the file is on this PC.

After exporting, a note under the toolbar lists the pictures to send along with the file and the folder they are in. They
are usually in `ComfyUI\output\h3-story\<story id>\`. Uploaded pictures live in ComfyUI's `input` folder, found next to
`COMFYUI_OUTPUT_DIR`.

**Import prompts** (the upside-down icon) reads a file of the same shape:
- **Matching:** segments are matched by `id`. Only `prompt` and `duration` are read; everything else in the file is ignored.
- **AI wrapping:** a ```` ```json ```` fence or a sentence before the JSON, as AI chats often add, is fine.
- **Lengths:** rounded to whole seconds and kept within 4 to 15 s, with a warning.
- **Skipped entries:** a segment that isn't in the current prompt set is skipped. A segment missing from the file stays as it is.
- **A file with more or other segments** (a re-cut, e.g. 12 shots for an 8-segment story): the panel also offers
  **Import as a new N-segment cut**. It copies the story up to its prompts and gives the copy exactly the file's
  segments, in its order: one frame each (title from the file, summary from the prompt's `summary:` line, joined by
  cuts), saved as the copy's first prompt set (the copy is titled "… · N-segment cut"; this story stays as it is).
  - **Pictures:** *Pick the pictures (optional)* takes the PNGs the file names (each segment's `image.file`), matched by
    file name; the panel says how many matched. A segment without one gets the file at its `image.path` when that is
    a picture on this PC. Otherwise it starts from the reference image (the whole storyboard on a grid story) until you
    give it a picture on its prompt block; the note after the import names the pictures not found.
  - Code: `cutSegments` in `lib/prompt-exchange.ts`, `app/api/stories/[id]/import-cut/route.ts`.
- **Wrong story:** a file from another story asks first.

When the file changes anything, a panel asks where the changes go:
- **Update this story:** they become ordinary unsaved edits here.
- **Import into a copy:** the story is copied up to its prompts (saved prompts, pictures and notes included, titled
  "… · imported") and the copy opens on its Prompts step with the changes as unsaved edits there. The story you were
  in stays as it is, unsaved edits included.

Either way **Review & save** opens on them, with *Re-run video* ticked (as always). Nothing is saved until you confirm there, and
confirming makes a new prompt set as usual. A note says how many segments changed, what was skipped and any warnings.

### Prompt sets

Every write, update or saved edit makes a new prompt set; the earlier ones stay. Next to the Prompts model, **‹ ›** step
to the previous or next set and the list picks any of them (newest first, with when it was made and its language). The
link after it says what changed from the set before, and opens the side-by-side view. It starts with a yellow badge, *N of M segments changed*
(any change: lines, length, moved, added or removed, which is roughly what a re-render costs), then the line counts;
the same badge leads the side-by-side view, the link on each video card and Review & save.

### Editing prompts by hand

On the Prompts step (outside Dialogue view) every prompt is an editable box. Its text is smaller (13 px) on windows narrower than 1280 px. The spoken lines in it (`<d>…</d>`, tags included) show in yellow, so they stand out from the scene description; this is only colour, the text and editing are as usual. Edits are not saved as you type: an edited
prompt is outlined (*Undo* drops its edit), and a bar says how many are edited, with **Discard** and **Review & save**.
Review & save shows the saved prompts next to your edits, changed lines marked; **Confirm & save** turns them into a new
prompt set (the earlier set stays), *Keep editing* goes back. Opening another prompt set asks before dropping unsaved
edits, and so does leaving or reloading the page. Each prompt's **Duration** box (4–15 s) is edited the same way: a changed length
is saved with the prompt edits through Review & save, which shows it as `8s → 10s`.

Next to each prompt's copy button, **Duplicate** puts a copy of the block (with its unsaved edits) right below it, marked
*New, not saved*, to change as you like; **Delete** marks a block *Deleted, not saved* (*Undo* brings it back), and on an
unsaved copy just removes it. Both are saved with the other edits through Review & save, which lists the copy as *new
segment* and the removed one as *deleted*. A copy keeps the title, panel and join of the frame it came from (shown as
"(copy)"); no frame is added or removed. The re-run range counts a copy as changed, and a deleted block as a change to
the segment that now follows it.

**Move up** and **Move down** (the arrows before Duplicate) swap a block with its neighbour. Blocks marked deleted are
skipped, and the arrows are greyed out at the top and bottom.

- **Saving:** a move is an unsaved edit like the others. The bar counts it (*1 moved*), and moving it back to where it
  was clears it.
- **On screen:** the block stays where it is, and the list moves around it.
- **Review & save:** marks it *moved, was N*. Only the segments that really changed place are marked, so moving segment
  10 up to 3 marks that one, not everything in between.
- **Re-run range:** covers the moved segment and every segment that now follows a different one than before, since each
  one's take starts from what comes before it. The title, panel and picture stay with the segment.

When a reference image is selected, Review & save also offers **Re-run video for segments 4-5 after saving** (ticked by
default): it covers the segment before the first changed one up to the last changed one (segment 5 of 10 changed →
4-5). The segment numbers are an editable box: type another range to override (e.g. `3-6`, `4`, or `5-` for 5 to the
end) and Confirm & save renders that range instead; **Reset** goes back to the worked-out one. On **Confirm & save** the new prompt set is saved, those segments are sent to ComfyUI as a Veda Turbo DEV Ultra fast
video (for this run only; the Video step's settings stay as they are), and the Video step opens with the Generate
video box closed, so the new take is in view. It never auto-plays,
whatever the Auto-play ticks say. Untick it to only save.

**Re-run video for segments** also has a sub-option under it: **Re-render segment(s) N in the same take** (unticked by
default; it needs the re-run ticked). It updates the take to update: the **Latest FULL** take when there is one, else the
newest finished whole-story DEV or Ultra fast take. Ticked, Confirm & save saves the prompts and runs *Re-render segments*
on that take for just the changed segments (plus any that continue from them): the take's own workflow, quality and seed,
every other segment reused. The DEV Ultra re-run is not made then, and its segment range is not used; the re-run box stays
ticked. The result is a new take of the same quality, and it becomes the one the next fix updates (only a FULL take
becomes the Latest FULL). When the edits cannot go into that take (segments added, removed or moved, or an unchanged
segment's length changed), or the story has no finished take yet, the sub-option is greyed out with the reason. Either
way, with the re-run ticked, Confirm & save opens the Video step; unticking the re-run only saves.

### Editing spoken lines (Dialogue view)

In Dialogue view, **✎** next to a line opens its words for editing (✎ again drops the change; *Discard line edits* drops
all). **Update in prompts (N)** then makes a new prompt set without the AI: edited lines get your words, with the same
speaker, language tag and timing (line breaks become spaces), together with any seconds typed for lines. Only the words
inside the prompt change, so the frames keep the old wording until you edit them too.

### Reviewing new prompts

Right after **Write H3 prompts**, the Prompts step shows a blinking reminder to review the new prompts in Dialogue view
(who says each line, the exact words, and whether each line fits its segment), and Dialogue view turns on. The Prompts tab
blinks too. **Review** scrolls to Dialogue view and ends the reminder; **Skip** just ends it. Until one is pressed the
reminder stays, also after leaving the page (it opens in Dialogue view again).

### What changed between prompt sets

Each generation's *Prompts* row and the Prompts tab show a link like *vs set 5: 3 added · 2 removed · 4 updated*, comparing the
set with the one before it. Click it for a side-by-side view, segment by segment, with the changed words highlighted and
unchanged lines folded away (*Show unchanged lines* brings them back). Lines are compared by text, with no AI involved.

### Compare text

**Compare** in the top bar opens `/compare`: two full-height boxes, Left (older) and Right (newer). **Compare** shows them
side by side like the prompt-set diff: added, removed and updated lines, with the changed words marked (blank lines are
ignored; *Show unchanged lines* shows everything). **Swap** switches the two sides, **Clear** empties them. The texts are
kept in this browser until cleared. Nothing is sent anywhere.

### Settings (intro and outro)

**Settings** in the top bar opens `/settings`, for every project and story:

- **Intro and outro**, one pair for landscape videos (3:2, 16:9, 4:3) and one for portrait videos (2:3, 9:16, 3:4),
  each a video (MP4, MOV, WebM, M4V, MKV) or a still image (PNG, JPG, WebP). *Upload*, or dropping a file on its box
  (with an upload percentage), sets one; *Replace* and *Remove* change it. Each shows its player or picture, length,
  size and file size, with a warning when its shape does not match its column. An image has **Show for N seconds**
  (0.5-60, 3 unless changed). A published version needs at least one of the pair; one that is missing is left out.
- **Fade in from black** and **Fade out to black** (off by default, 0.1-10 s, 1 s unless changed): over the whole
  published video, from the start of the intro to the end of the last outro, sound too.
- **Play the outro N times** (1-20, per orientation): for video outros made as loops. The total length is shown beside
  it. An image outro shows once, for its seconds.
- **Mascot** (off by default): the channel mascot at the bottom right of the story video only (not the intro or outro).
  *Picture* is a PNG or WebP on this PC (default `G:\My Drive\Obsidian Locations\default vault - mac\brands\FableYatra
  brand\youtube\FableYatra-watermark-150.png`). It keeps its own pixels at 1080 on the short side (150 px for the default
  file) with a margin of 3% of the short side; a missing picture stops the publish with a message.
- **Logo** (off by default): a second picture, e.g. a sponsor's logo, at the top left of the story video only. *Logo
  picture* is a PNG or WebP on this PC (transparent background; none until set). Its width is a share of the video's
  short side (5-40%, 15% unless changed), whatever its own pixels, with the mascot's 3% margin. Each publish has its own
  *Logo* checkbox; a missing picture stops the publish with a message.
- **Speed of the story video** (0.5-2, 1 unless changed; e.g. 1.2 or 1.35 for a faster cut): picture and sound faster or
  slower, voices keep their pitch (`atempo`). The intro and outro keep their own speed; fades and the total length
  follow the new length, and a production's chapter times are divided by it.
- **Disclaimer** (off by default): a short text (up to 600 characters; default a health-awareness notice) written once
  in Settings, shown in small white centred lines on a dark band at the bottom of the story video for its first N
  seconds (1-60, 6 unless changed), fading in and out. It sits above the mascot, and in portrait above the Shorts
  buttons (16% from the bottom). The Settings tick only sets whether new publishes start with it on; each publish has
  its own *Disclaimer* checkbox and seconds. Font: Windows' Segoe UI (`DISCLAIMER_FONT` to change it).

The published version takes the size of the intro or outro video (else of the image, at most 1920 on its long side), so
all published videos of one orientation share it; the video is scaled to fit, with black bars when its shape differs (a
3:2 video inside a 16:9 intro gets bars at the sides). It plays at 24 fps; an image or a part without sound gets
silence. Files: `data/branding/` (the clips, `branding.json`,
`publish-options.json`).

### Dialogue view

On the Prompts tab, tick **Dialogue view** (or press **Ctrl+Shift+Q**, also while typing in a box; the checkbox stays at the top
while you scroll, with the unsaved-edits bar under it) to see only the spoken lines of the current prompt set, segment by segment.
Switching keeps your place: the segment at the top of the screen stays where it was (or comes just under the pinned bar if
its top was hidden), and switching straight back returns exactly where you started. What it shows:
who says what, or *No dialogue*. Nothing is sent to the AI: the lines are read from the `<d>` tags in the prompts
(`lib/dialogue.ts`). Times are estimates at 2.2 words per second. Long-take prompts also show the start and end times they
give the line; a line and its segment turn amber when the line, spoken from its start, runs past the end of the clip, which
is what gets cut off in the video. Prompts without times (Story V2) turn amber when the words need longer than the segment
(speech plus about 2.5 s of silence). Each line has a checkbox for internal debugging, and **Hide unselected** narrows the view to
the ticked lines; ticks are not saved and clear on reload. Each segment also has **Full prompt**, which swaps that one
segment to its full prompt card, exactly as with Dialogue view off (picture, note, reviewed mark, editable prompt, duration,
copy, duplicate, delete); **Dialogue** on that card switches it back. Edits made there show in the *edited, not saved* bar
and are saved with **Review & save**, as usual. Which segments are switched is not saved. Each segment card in Dialogue view also has the same picture (with its picture buttons) and the same
button row as the full card: reviewed, note (the note box opens under the title), copy prompt, copy dialogue, move up
and down, duplicate and delete, all kept as unsaved edits until Review & save like outside Dialogue view. Moved,
duplicated and deleted segments show in their new place (a deleted one as its *Deleted, not saved* strip with Undo).
The copy button copies the whole prompt, like the one in the prompt view, and a speech-bubble button that copies only its spoken
lines, one `Name: words` per line. The speech-bubble button is on each prompt outside Dialogue view too (there it copies the
lines of the edited, unsaved text); it is greyed out when the segment has no dialogue.

Long lines get the time they need, at three points. Frames are lengthened to fit the quoted lines in their summary (up to
11 s for new frames, 15 s later) when they are created and again when prompts are written, so an edited frame counts too. After writing, a long-take
prompt with a line that would run past the end of the clip is sent back to the AI once to re-time it. For prompts already
written, **Fix timing** in Dialogue view makes a new prompt set: tight segments get longer and their lines are re-timed by
the AI (Story V2 prompts have no times, so only the length changes). If a segment's words need more than 15 s it stays
amber: split that frame on the Frames step.

On long-take prompts every line also has a seconds box (it shows the current slot). Type a value and press **Update in
prompts** to make a new prompt set, with no AI: the line keeps its start, everything after it moves, and the segment length
follows (up to 15 s, or an error if it no longer fits). H3 does not follow timestamps exactly, so listen to the result.

### Who speaks on screen

H3 moves the mouth of whoever is on screen, whatever the prompt's labels say, so a line spoken over the other person comes
out of the wrong mouth. Cuts between speakers cause this, and so do off-screen lines and a segment opening on a different
framing than the previous one ended on. Prompts therefore keep a conversation in one continuous two-shot with every
speaker in frame, and a prompt that breaks this is sent back to the AI once. Dialogue view marks older prompts with a
*Wrong-speaker risk* note: write the prompts again to fix them.

### Dialogue in another language

On the Prompts tab, type a language (Gujarati, Hindi, ...) and press **Language version**: the app copies the current
prompt set and translates only the spoken lines (`<d>[Language] ...</d>`), in the language's own script, keeping their
length and emotion. Everything else (shots, camera, panels, looks) stays identical, so rendering it with the same seed
gives the same film in the other language. The new set is marked with its language on its set button.

### Storyboard grids

A reference picture can be a **storyboard grid** of scenes. Tick *Storyboard grid of scenes* and set rows x columns before
uploading (the last rows x columns used in this browser come back next time): the browser also cuts the panels out (trimming white gutters) and the panel aspect ratio becomes the video's.
Use clean panels without captions or numbers, the same characters in every panel. Then:

- **+ next to a frame's Panel** gives the frame the next panel (after its own, or after the previous frame's when it has
  none) and fills that panel into the following frames that have none, up to the first frame whose panel you chose
  yourself; panels filled this way follow a later **+** on an earlier frame. With *+ switches the frame to a Cut when it
  moves to a later panel* ticked (the default, remembered in this browser), that frame's join becomes **Cut** when its
  panel is later than the previous frame's; the following frames keep their joins.
- **Frames > Frames from grid** sends the picture to the story's AI model (needs one that can see images, e.g.
  `google/gemini-3.7-flash`) and writes one frame per panel (reading order), each with its panel and a *Cut* join, and
  updates the character looks to what the panels show. Panel and join can be changed per frame.
- **Image tab**: choose what H3 gets on each segment: the **whole grid**, naming the segment's panel (default), or **only
  the segment's own panel** (faster; the default for new type-1 stories). Both were tested on Veda Turbo: H3 opens each segment on the right panel with no grid
  borders in the video (`docs/RESEARCH_grid_reference_image.md`, section 6).
- **Prompts** name `<Picture 1>` as the storyboard reference for the segment's panel; cut segments start fresh (no
  continuation opener or +0.92 s timing).
- **Video**: every cut is a fresh shot (`continuity_mode: shot`), the reference keeps its detail (`ref_image_size: max`),
  and grids need a ref2va workflow (Veda Turbo, Sage SLA, Story V2), not the long take.

### AI cost per story

Under the story title: *AI cost ₹4.20 $0.042*, what that story's AI calls have cost so far, as OpenRouter reports each
call (backup and retry calls included). Pages of a story send its id with every request, and the server adds each call's
cost to `data/story-costs/<id>.json`. Counting started on 3 Nov 2026, so older calls are missing; hover for the number of
calls. A duplicate starts at zero, and deleting a story deletes its count. Amounts show rupees first (green), with
the dollars small and dim after them, at a fixed 1 USD = 100 INR (`lib/money.ts`); the model list, which cannot be
styled, reads ₹75 ($0.75).

### Spend badge

The top bar shows `Spent: $X.XX` (plus ` / $LIMIT` when the key has a limit): the total spend of the OpenRouter key, read from OpenRouter's `GET /api/v1/auth/key` by the server route `/api/openrouter-usage`. Only `usage` and `limit` reach the browser, never the key. The server caches a good answer for 60 s; the badge refreshes every minute while the tab is visible and stays hidden on any failure. It counts every project that uses the same key.

### Fixed header

The top bar (`components/top-bar.tsx`) stays fixed while scrolling; its height is `--nav-h` in `app/globals.css`, used for the content's top padding and for the story page's pinned block (title row + step tabs) right under it. Keep their ancestors free of `overflow: hidden/auto`, or sticky stops working.

## Setup

Install Node.js and npm, then from PowerShell run:

```powershell
Copy-Item .env.example .env.local
```

Add your OpenRouter key to `.env.local` to enable story breakdown and prompt generation. Then start the app:

```powershell
.\start.ps1
```

The launcher installs dependencies when needed and frees port `38217` if it is already in use. Open the local app at:

```text
http://localhost:38217
```

The app binds to `0.0.0.0:38217`, so another machine on the same Wi-Fi can open:

```text
http://<this-computer-name>:38217      e.g. http://desktop-9kl9gur:38217
http://<this-computer-lan-ip>:38217    e.g. http://192.168.1.106:38217
```

`start.ps1` prints both when it starts. Prefer the computer name: the router can give the PC a new address (it renews
it about once a day), and the name follows it. If the name does not resolve on the other machine, use the address from
`start.ps1` (or `ipconfig`), or reserve a fixed address for this PC in the router. Open that URL on the other machine. Do not start a second copy of the app there, or you will see an empty story list. If the other machine cannot connect, allow Node.js through Windows Defender Firewall on private networks.

The same story can be open in several places (tabs, this PC and the phone): each page saves only what was changed on
it, and prompt sets, takes and joins added on another page since it loaded are kept. A page left open still shows
its old copy until reloaded, so reload it before editing the same thing there.

If the page opens but stays empty (no projects, no stories, buttons do nothing), its scripts were refused: the dev server only lets in addresses allowed in `next.config.ts`. Any private address (`192.168.*.*`, `10.*.*.*`, `172.*.*.*`) is allowed, so this should not happen on a home Wi-Fi; for any other address, add it there (the dev server restarts by itself).

Away from home, a Cloudflare quick tunnel works too: `cloudflared tunnel --url http://localhost:38217` prints a
`https://<random>.trycloudflare.com` address, and `*.trycloudflare.com` is already allowed in `next.config.ts`. Point
it at `localhost` (not the Wi-Fi address), so it keeps working when the router gives this PC a new address. Anyone
with that address can open the app, so stop the tunnel when you are done.

Over a tunnel, prefer **production mode**: `powershell -ExecutionPolicy Bypass -File start.ps1 -Prod` builds the app
once (about a minute) and runs it without hot reload. It is much faster over the internet and has no live-reload
connection for the tunnel to break. Code changes need a restart (it builds again each start). Same port, same data;
the tunnel command stays the same.

Both in one go: `powershell -ExecutionPolicy Bypass -File start-tunnel.ps1` starts the app in production mode in its
own window (stopping a running dev server first), waits until it answers, then starts the tunnel and prints the
`https://<random>.trycloudflare.com` address. The address changes every time. Close the tunnel window to stop the
tunnel, the server window to stop the app. It needs `cloudflared` (`winget install Cloudflare.cloudflared`).

Over plain `http://` from another machine the browser holds back a few https-only features (random ids, the clipboard, the floating video window). The app falls back for each: saving, Duplicate and Copy prompt work the same, and Picture in picture uses the video's own picture-in-picture instead of the floating window.

Default model: `deepseek/deepseek-v4-flash-0731` (`OPENROUTER_MODEL` in `.env.local`, may be a comma-separated fallback chain).

### Choosing the AI model

Each story has an **AI model (OpenRouter)** field at the top of the left sidebar, used by every AI step of that story (analysis, cast, image prompt, frames, H3 prompts and updates). It is free text with a suggestion list (`lib/models.ts`): pick one, type any OpenRouter id, or comma-separate up to three ids as a fallback chain (more are cut to three). New stories start with `google/gemini-3.7-flash`, the recommended choice (fast, about a cent per call; the Use recommended link fills it back in). Blank means the `.env` default (older stories without the field also use it). The note under the field shows the model that will be used and turns amber for free/basic models. The server validates the ids (`provider/model`) and answers 400 for anything else; the dev-server log shows which model actually answered when it was a fallback. Prices in the list are approximate.

## Use it from Claude Code (MCP)

The app is also an MCP server, so Claude Code can run the workshop for you ("make a story from this gist and write its
H3 prompts"). The endpoint is `http://localhost:38217/api/mcp` and works whenever the app runs (after `-Prod`, rebuild
once so the route exists). Register it once (all projects):

```bash
claude mcp add --transport http -s user h3-workshop http://localhost:38217/api/mcp
```

`claude mcp get h3-workshop` shows whether it connects. Tools:

Built to be cheap for AI tools with small credit budgets (replies are compact JSON or plain lines):

- `h3_what_next {id}`: a few lines — what is done, what blocks the story, and the exact next tool call (~40 tokens).
- `h3_list_stories`: one line per story (`#code title | step | frames/segments | newest take | id`), default 20,
  filters `query` (title or code), `projectId`, `step`; completed and archived stories only when asked; `json: true`
  for the old objects.
- `h3_get_story`: a short brief by default (~700 tokens: step, cast, one line per prompt segment, newest takes, the
  Latest FULL take);
  `fields` for full data (e.g. `["segments"]`), `view: "detail"` for everything except long lists (~15k tokens).
- `h3_wait {runs: [{id, runId}], until: any|all}`: follows several takes in one call (any stories) instead of polling.
- `h3_guide {topic, section}`: the handoff docs in pieces — `start` (1 page), `lessons`, `narration`, `checklist`,
  `pipeline`; without `section` a long topic lists its sections.
- `h3_list_projects`.
- `h3_production {projectId, action}`: a project's stories as the chapters of one long video (page: *Production* on the
  project, `/projects/<id>/production`). `status` = one line per chapter (final take, length, open notes, finish);
  `set` title / folder / finishSize / chapters `[{storyId, title, runId}]`; `finish` queues the finish size for every
  chapter final lacking it; `join` plays all finals into `<ComfyUI output>/h3-production/<project>/<id>.mp4` with the
  YouTube chapter list (copied to the production folder's `video\`); `publish` adds the channel intro/outro and writes
  `published\<title> - PUBLISH.mp4` + `chapters.txt` (times moved by the intro). Open hard review notes block `join`.
  `music` lists the background-music library (`BGM_DIR`, default `E:\ml-appsi-assetsackground music`); `set
  {bgm: {sections: [{chapter, track}]}}` then `bgm` mixes one track per chapter section under the newest join (looped
  with cross-fades, ducked under the dialogue, quieter at the end); `publish` uses the music version.
- `h3_replace_panels {id, panels: {"11": "…png"}, runId?}`: one-step panel fix. New storyboard panels (from the Scene
  Prompter's `ssp_fix_scenes`) become the picture of every segment that plays them; with `runId` those segments are
  re-rendered at once.
- `h3_create_story`, `h3_update_story` (any story field; note, archive and move go through `h3_api`).
- `h3_run_step`: `analyze`, `cast`, `image_prompt`, `frames`, `prompts`, `translate`. Each calls the same route as the
  button and saves the result the way the page does (a new active prompt set for prompts / translate), with the AI
  cost counted on the story and step. `prompts` marks the frames approved and needs a selected reference image unless
  `allowTextOnly`.
- `h3_generate_image`: Z-Image Turbo reference image, added and selected.
- `h3_start_video`: renders the active prompt set with the selected image, exactly like *Generate video* (engine,
  DEV/FULL, Ultra fast, seed, sampler, scheduler, `segments` like `3-6`, any other Video setting), and records the take
  on the story. The settings given are saved on the story unless `onlyThisRun`.
- `h3_video_status`: reads ComfyUI for the story's queued / running takes and saves their progress, as an open Video
  step does; `wait` (up to 1800 s) keeps checking until they finish. A finished take gives its file's URL and its path
  on disk (with `COMFYUI_OUTPUT_DIR`). Without it or an open page, a take stays *queued* on the story.
- `h3_script_check {id}`: free check (no AI, no GPU) that every line quoted in the approved frames is spoken once, in
  its own segment, nothing invented or repeated, no narrator line inside a prompt when the narration is added outside;
  plus cut-off risk and speaker problems. `h3_what_next` stops at it before the first render when it finds hard issues.
- `h3_project_cast`: the project cast: `check` (stories that differ from the cards), `voice_line` (the line auto voice
  would use) and `auto_voice` (ultra take of that line -> the card's voice; see *Project cast*).
- `h3_cancel_video`, `h3_rate_video`: stop a take; stars and note (`latestFull: true` makes a FULL take the Latest
  FULL, like *Make Latest FULL*). 4+ stars are refused while the take has open
  hard review notes (A2, A3, B1, B2, B3, F1: missing line, wrong speaker, extra or missing person, hidden cut) unless
  `force: true`. `h3_review_report` ends with a verdict (BLOCKED / fixable) and a prompt patch per failed check.
- `h3_set_storyboard`: makes a storyboard grid the reference from local PNGs (the grid picture plus one panel per
  scene, up to 4x4), stored and selected exactly like *Upload image* with *Storyboard grid of scenes*; feed `panels`
  (default, each segment gets its own panel) or `whole`. Switches a long-take story to Veda Turbo.
- `h3_run_step frames_from_grid`: *Frames from grid* (one frame per panel, all cuts, looks read from the panels). It
  needs a model that sees images: the story's Frames model, else `google/gemini-3.7-flash` when the story uses the
  .env default.
- `h3_api_catalog`, `h3_api`: every other endpoint (comparisons, joins, bridges, video files…).

So a whole story goes through in one request: gist -> analyze -> cast -> image prompt -> image -> frames -> prompts ->
video -> status with wait. With one picture per scene instead of one reference image, it goes through Story Scene Prompter
first: its MCP tools write the scenes (4, 6, 8, 9, 12 or 16 of them), render them and hand over the files
(`ssp_storyboard`); then `h3_set_storyboard` -> `frames_from_grid` -> prompts -> video. Tested 17 Nov 2026 with the 12
Klein 9B scenes of "The Last Coin" (4x3): frames matched the panels, prompts carried the per-panel storyboard lines. The request and the take record come from `lib/video-run.ts`, the same code the Video step's
button and its status poll use.

Code: `app/api/mcp/route.ts`, `lib/mcp.ts` (the protocol, shared with Story Scene Prompter), `lib/mcp-tools.ts` (the
tools; they repeat `runAnalyze`, `runCast`, `runImagePrompt`, `runImage`, `runBreakdown`, `runPrompts`, `runTranslate`
and `saveRevision` from `components/workshop.tsx`, so change them together; video uses `lib/video-run.ts` directly). A story page left open saves only the
fields it changed, so it does not undo what a tool wrote; reload it to see the result. Calls from a browser on another
site are refused; the Cloudflare tunnel exposes this endpoint like the rest of the API.

## Skills in this repo

- `skills/minimax-h3-prompt-agentskill/` — copy of [benjiyaya/Minimax-H3-Prompt-AgentSkill](https://github.com/benjiyaya/Minimax-H3-Prompt-AgentSkill)
- `skills/h3-prompt-writing/` — official MiniMax H3 prompt-writing skill
- `prompts/` — compiled system prompts used by the app
