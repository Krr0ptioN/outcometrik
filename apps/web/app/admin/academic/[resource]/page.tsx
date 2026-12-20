import { notFound } from 'next/navigation';
import {
  AcademicCatalogDashboard,
  isCatalogResource,
} from '@outcometrik/academic';

export default async function AcademicCatalogResourcePage({
  params,
}: {
  params: Promise<{ resource: string }>;
}) {
  const { resource } = await params;
  if (!isCatalogResource(resource)) notFound();

  return <AcademicCatalogDashboard resourcePage={resource} />;
}
