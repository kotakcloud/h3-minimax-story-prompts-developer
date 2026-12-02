import { redirect } from "next/navigation";
import { readStoryByRef } from "@/lib/story-store";
import { storyPath } from "@/lib/types";

export default async function StoryIndexPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: ref } = await params;
  const story = await readStoryByRef(ref);
  redirect(storyPath(story || ref, story?.step || "gist"));
}
