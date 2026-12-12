"use client";

import Link from "next/link";
import type { StorySummary } from "@/lib/types";

// The project's story numbers as standing pills in one row, in a story's view: each digit stands under the one before it.
// Clicking one opens that story (at the same step). Sorted first to last (low to high). Shown only when the project has more than two stories.
export function StoryPills({ stories, currentId, step }: { stories: StorySummary[]; currentId: string; step: string }) {
  if (stories.length <= 2) return null;
  const sorted = [...stories].sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
  return (
    <nav aria-label="Stories in this project" className="flex flex-wrap gap-1.5 pb-3">
      {sorted.map((story) => {
        const current = story.id === currentId;
        return (
          <Link
            key={story.id}
            href={`/stories/${story.id}/${step}`}
            title={story.title}
            aria-current={current ? "page" : undefined}
            className={`flex flex-col items-center rounded-full border px-2 py-1.5 font-mono text-[11px] leading-[1.15] ${
              current ? "border-accent text-foreground" : "border-line text-muted hover:border-accent hover:text-foreground"
            }`}
          >
            {(story.code || story.id).split("").map((digit, index) => (
              <span key={index}>{digit}</span>
            ))}
          </Link>
        );
      })}
    </nav>
  );
}
