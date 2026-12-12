"use client";

import type { StorySummary } from "@/lib/types";

// The story numbers as pills in one row, in the list's header: each scrolls to that story's row in the list. Sorted high to
// low. Shown only when the list has more than two stories (the same as the strip at the left edge).
export function StoryPills({ stories }: { stories: StorySummary[] }) {
  if (stories.length <= 2) return null;
  const sorted = [...stories].sort((a, b) => (Number(b.code) || 0) - (Number(a.code) || 0));
  return (
    <nav aria-label="Stories in this project" className="flex w-full gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
      {sorted.map((story) => (
        <button
          key={story.id}
          type="button"
          title={story.title}
          onClick={() => document.getElementById(`story-${story.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="shrink-0 rounded-full border border-line px-3 py-1 font-mono text-xs text-muted hover:border-accent hover:text-foreground"
        >
          {story.code || story.id}
        </button>
      ))}
    </nav>
  );
}
