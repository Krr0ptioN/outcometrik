'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AcademicCatalogDashboard } from '@outcometrik/academic';

function AcademicSetupContent() {
  const record = useSearchParams().get('record') ?? undefined;
  return <AcademicCatalogDashboard initialResource={record} />;
}

export default function AcademicSetupPage() {
  return (
    <Suspense>
      <AcademicSetupContent />
    </Suspense>
  );
}
