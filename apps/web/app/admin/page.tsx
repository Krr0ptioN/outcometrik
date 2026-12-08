'use client';

import { RosterCsvImportPanel } from '@outcometrik/academic';
import { AdminDashboard } from '@outcometrik/access';

export default function AdminPage() {
  return (
    <AdminDashboard
      renderRosterImport={(offering) => (
        <RosterCsvImportPanel
          key={offering.id}
          offeringId={offering.id}
          offeringLabel={offering.label}
        />
      )}
    />
  );
}
