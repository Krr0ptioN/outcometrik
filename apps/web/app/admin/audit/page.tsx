import type { Metadata } from 'next';
import { AdminAuditLog } from '@outcometrik/access';

export const metadata: Metadata = {
  title: 'Audit log | Administration',
};

export default function AdminAuditPage() {
  return <AdminAuditLog />;
}
