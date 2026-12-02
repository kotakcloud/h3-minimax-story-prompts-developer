import { notFound, redirect } from "next/navigation";
import { Workshop } from "@/components/workshop";
import { readStoryByRef } from "@/lib/story-store";
import { isStoryStep, storyPath, storySteps } from "@/lib/types";

// The address names the story by its number (/stories/10078/video); an old address with the id redirects to it.
export default async function StoryStepPage({
  params,
}: {
  params: Promise<{ id: string; step: string }>;
}) {
  const { id: ref, step } = await params;
  const story = await readStoryByRef(ref);
  if (!isStoryStep(step)) redirect(storyPath(story || ref, story?.step || "gist"));
  if (!story) notFound();
  // Imported stories only have the Video step.
  if (story.imported && step !== "video") redirect(storyPath(story, "video"));
  // type-1 stories have no Cast or Export step (an old link to Export opens the Video step).
  if (!storySteps(story).includes(step)) redirect(storyPath(story, step === "export" ? "video" : "image"));
  if (story.code && ref !== story.code) redirect(storyPath(story, step));
  return <Workshop storyId={story.id} step={step} />;
}
