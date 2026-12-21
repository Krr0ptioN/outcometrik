import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import { WorkspaceLoadingSkeleton } from '../_components/route-boundaries';

const AdminPageClient = dynamic(
  () => import('./admin-page-client').then((module) => module.AdminPageClient),
  { loading: () => <WorkspaceLoadingSkeleton /> },
);

export const metadata: Metadata = {
  title: 'Admin Overview | Outcometrik',
};

export default function AdminPage() {
  return <AdminPageClient />;
}
