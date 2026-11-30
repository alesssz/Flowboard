// Accounts in the browser: sign up, sign out, a wrong password, sign in. The only tests that use the sign-up
// and sign-in forms; every other test starts signed in.
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('signs up, lands on the first board page, signs out, and signs in again after a wrong password @phone', async ({ page }) => {
  const email = `${randomUUID()}@example.com`;
  const password = 'a long passphrase for the end-to-end tests';
  await page.goto('/');

  await page.getByRole('tab', { name: 'Create account' }).click();
  await page.getByLabel('Name').fill('Ada Okafor');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Create your first board' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('not the passphrase at all');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password');

  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Create your first board' })).toBeVisible();
});
