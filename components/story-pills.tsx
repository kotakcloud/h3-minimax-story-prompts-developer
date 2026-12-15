"use client";

import Link from "next/link";
import { MilestoneChip } from "@/components/milestone-chip";
import type { StorySummary } from "@/lib/types";

// The project's story numbers as standing pills in one row, in a story's view: each digit stands under the one before it.
// Clicking one opens that story (at the same step). Sorted first to last (low to high). Shown only when the project has more than two stories.
// A story marked DEV done shows one ✓ on its pill; HQ done shows ✓✓. The row's header counts both over the project's open stories.
export function StoryPills({ stories, currentId, step }: { stories: StorySummary[]; currentId: string; step: string }) {
  if (stories.length <= 2) return null;
  const sorted = [...stories].sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
  const devCount = sorted.filter((story) => story.devDone).length;
  const hqCount = sorted.filter((story) => story.hqDone).length;
  return (
    <nav aria-label="Stories in this project" className="flex flex-wrap items-center gap-1.5 pb-3">
      {sorted.map((story) => {
        const current = story.id === currentId;
        const mark = story.hqDone ? "✓✓" : story.devDone ? "✓" : "";
        const markTitle = story.hqDone ? "HQ done" : story.devDone ? "DEV done" : "";
        return (
          <Link
            key={story.id}
            href={`/stories/${story.id}/${step}`}
            title={[story.title, markTitle].filter(Boolean).join(" · ")}
            aria-current={current ? "page" : undefined}
            className={`flex flex-col items-center rounded-full border px-2 py-1.5 font-mono text-[11px] leading-[1.15] ${
              current ? "border-accent text-foreground" : "border-line text-muted hover:border-accent hover:text-foreground"
            } ${story.hqDone ? "border-emerald-500 bg-emerald-900/30 text-emerald-200" : story.devDone ? "border-emerald-700 text-emerald-300" : ""}`}
          >
            {mark && <span className="text-[10px] leading-none text-emerald-400">{mark}</span>}
            {(story.code || story.id).split("").map((digit, index) => (
              <span key={index}>{digit}</span>
            ))}
          </Link>
        );
      })}
      <span className="flex flex-wrap gap-1.5 pl-1">
        <MilestoneChip mark="✓" label="DEV" done={devCount} total={sorted.length} />
        <MilestoneChip mark="✓✓" label="HQ" done={hqCount} total={sorted.length} />
      </span>
    </nav>
  );
}
