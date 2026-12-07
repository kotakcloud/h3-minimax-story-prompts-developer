import { notFound } from "next/navigation";
import { ProductionPanel } from "@/components/production-panel";
import { readProject } from "@/lib/project-store";

export default async function ProductionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await readProject(id);
  if (!project) notFound();
  return <ProductionPanel projectId={project.id} projectName={project.name} />;
}
