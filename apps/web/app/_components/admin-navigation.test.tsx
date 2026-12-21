import { describe, expect, it } from 'vitest';

import { buildAdminRoleNav } from './admin-navigation';

describe('buildAdminRoleNav', () => {
  it('groups catalog subpages and marks the current offering as active', () => {
    const nav = buildAdminRoleNav('/admin/academic/offerings');

    expect(nav.map((item) => item.href)).toEqual([
      '/admin',
      '/admin/academic/departments',
      '/admin/academic/programs',
      '/admin/academic/terms',
      '/admin/academic/courses',
      '/admin/users',
      '/admin/audit',
    ]);
    expect(
      nav.find((item) => item.id === 'academic-courses')?.children,
    ).toMatchObject([
      { href: '/admin/academic/offerings', active: true },
      { href: '/admin/academic/enrollments', active: false },
    ]);
  });
});
