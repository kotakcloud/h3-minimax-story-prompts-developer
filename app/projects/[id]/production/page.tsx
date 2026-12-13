import { notFound } from "next/navigation";
import { ProductionPanel } from "@/components/production-panel";
import { SeriesTrailer } from "@/components/series-trailer";
import { readProject } from "@/lib/project-store";

export default async function ProductionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await readProject(id);
  if (!project) notFound();
  return (
    <>
      <div className="mx-auto max-w-5xl px-4 pt-6">
        <SeriesTrailer projectId={project.id} />
      </div>
      <ProductionPanel projectId={project.id} projectName={project.name} />
    </>
  );
}
