'use client';

import { RosterCsvImportPanel } from '@outcometrik/academic';
import { AdminOverview } from '@outcometrik/access/admin';

export function AdminPageClient() {
  return (
    <AdminOverview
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
