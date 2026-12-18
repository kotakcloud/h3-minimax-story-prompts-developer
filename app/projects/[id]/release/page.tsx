import { notFound } from "next/navigation";
import { ReleaseView } from "@/components/release-view";
import { readProject } from "@/lib/project-store";

export default async function ReleasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await readProject(id);
  if (!project) notFound();
  return <ReleaseView projectId={project.id} projectName={project.name} />;
}
