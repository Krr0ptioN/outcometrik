import { expect, test } from '@playwright/test';

test('shows the product story and role entry points', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Outcometrik' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Every number traceable' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Choose your role' }),
  ).toBeVisible();
  for (const role of [
    'Institution administrator',
    'Program coordinator',
    'Instructor',
    'Student',
  ]) {
    await expect(
      page.locator('#roles').getByRole('heading', { name: role }),
    ).toBeVisible();
  }
  await expect(
    page.locator('#roles').getByRole('link', { name: 'Sign in' }),
  ).toHaveCount(4);
});

test('supports keyboard navigation', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'Skip to main content' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});
