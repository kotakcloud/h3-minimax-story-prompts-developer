"use client";

import type { StorySummary } from "@/lib/types";

// A column of story numbers fixed at the left edge (like the prompt rail in a story): each scrolls to that story's row
// in the list. A story marked DEV done shows ✓, HQ done shows ✓✓. Sorted high to low. Shown only when the project list has more than two stories, and only on wide screens.
export function StoryRail({ stories }: { stories: StorySummary[] }) {
  if (stories.length <= 2) return null;
  const sorted = [...stories].sort((a, b) => (Number(b.code) || 0) - (Number(a.code) || 0));
  return (
    <nav
      aria-label="Stories in this project"
      className="fixed left-2 top-1/2 z-30 hidden max-h-[80vh] -translate-y-1/2 flex-col gap-1 overflow-y-auto rounded-2xl border border-line bg-card/90 p-1 text-[11px] shadow-lg backdrop-blur md:flex [scrollbar-width:none]"
    >
      {sorted.map((story) => {
        // Same marks as the story pills: ✓ DEV done, ✓✓ HQ done (lit in green).
        const mark = story.hqDone ? "✓✓" : story.devDone ? "✓" : "";
        const markTitle = story.hqDone ? "HQ done" : story.devDone ? "DEV done" : "";
        return (
          <button
            key={story.id}
            type="button"
            title={[story.title, markTitle].filter(Boolean).join(" · ")}
            onClick={() => document.getElementById(`story-${story.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            className={`shrink-0 rounded-xl px-2 py-1 text-center font-mono hover:bg-background hover:text-foreground ${
              story.hqDone
                ? "bg-emerald-900/30 text-emerald-200"
                : story.devDone
                  ? "text-emerald-300"
                  : "text-muted"
            }`}
          >
            {mark && <span className="block text-[10px] leading-none text-emerald-400">{mark}</span>}
            {story.code || story.id}
          </button>
        );
      })}
    </nav>
  );
}
