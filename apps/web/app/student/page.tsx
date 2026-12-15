import type { Metadata } from 'next';
import { StudentDashboard } from '@outcometrik/academic';
import { StudentOutcomesSection } from './student-outcomes-section';

export const metadata: Metadata = {
  title: 'Program Outcome Profile | Outcometrik',
};

export default function StudentPage() {
  return (
    <StudentDashboard>
      <StudentOutcomesSection />
    </StudentDashboard>
  );
}
