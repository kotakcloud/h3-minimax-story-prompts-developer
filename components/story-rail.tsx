"use client";

import Link from "next/link";
import type { StorySummary } from "@/lib/types";
import { storyPath } from "@/lib/types";

// A column of story numbers fixed at the left edge (like the prompt rail in a story): each opens its story. Sorted
// high to low. Shown only when the project list has more than two stories, and only on wide screens.
export function StoryRail({ stories }: { stories: StorySummary[] }) {
  if (stories.length <= 2) return null;
  const sorted = [...stories].sort((a, b) => (Number(b.code) || 0) - (Number(a.code) || 0));
  return (
    <nav
      aria-label="Stories in this project"
      className="fixed left-2 top-1/2 z-30 hidden max-h-[80vh] -translate-y-1/2 flex-col gap-1 overflow-y-auto rounded-2xl border border-line bg-card/90 p-1 text-[11px] shadow-lg backdrop-blur md:flex [scrollbar-width:none]"
    >
      {sorted.map((story) => (
        <Link
          key={story.id}
          href={storyPath(story, story.step)}
          title={story.title}
          className="shrink-0 rounded-xl px-2 py-1 text-center font-mono text-muted hover:bg-background hover:text-foreground"
        >
          {story.code || story.id}
        </Link>
      ))}
    </nav>
  );
}
