import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';

const SHOT_DIR = path.resolve(process.cwd(), '..', 'evidence', 'screenshots');

async function snap(page: import('@playwright/test').Page, name: string) {
  await fs.mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false });
}

test('full end-to-end walkthrough across all 6 distinct role workspaces and billing', async ({ page }) => {
  // 1. Public Search & Geo Proximity Map
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Find your next home' })).toBeVisible();
  await expect(page.getByText('Sunlit Courtyard 1BR off South Congress')).toBeVisible({ timeout: 15_000 });
  await snap(page, '01-explore-listings');

  // Filter by Austin & click listing
  await page.locator('select').first().selectOption('Austin');
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('button', { name: 'Submit rental application' }).click();
  await expect(page.getByText('Rental application submitted')).toBeVisible();
  await snap(page, '02-prospect-applied');

  // 2. Prospective Tenant Applications & Sandbox E-Sign Activation
  await page.getByRole('link', { name: 'My applications' }).click();
  await expect(page.getByRole('heading', { name: 'My applications & tours' })).toBeVisible();
  await page.getByRole('button', { name: /Review & sign lease/i }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Sign & activate lease/i }).click();
  await expect(page.getByText('Lease signed and activated')).toBeVisible();
  await snap(page, '03-lease-signed');

  // 3. Active Tenant Billing Confirmation & Receipt + Maintenance Ticket
  await page.getByRole('button', { name: 'Resident', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My home & payments' })).toBeVisible();
  await expect(page.getByText('Rent schedule & billing')).toBeVisible();
  await snap(page, '04-tenant-billing');

  // Click Pay on overdue December rent -> 2-step confirmation modal -> verified receipt
  await page.getByRole('button', { name: /Pay \$2,525\.00/ }).click();
  await expect(page.getByRole('heading', { name: 'Confirm payment' })).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Confirm & pay \$2,525\.00/ }).click();
  await expect(page.getByRole('heading', { name: 'Confirm payment' })).toBeHidden();
  await expect(page.getByText('Verified payment receipt', { exact: true })).toBeVisible();
  await snap(page, '05-payment-receipt');

  // Submit a repair request
  await page.getByPlaceholder(/Short summary/i).fill('Bedroom window latch loose');
  await page.getByPlaceholder(/Describe the issue/i).fill('Latch requires tightening before rain.');
  await page.getByRole('button', { name: 'Submit repair ticket' }).click();
  await expect(page.getByText('Repair request submitted')).toBeVisible();

  // 4. Property Owner Portfolio & Yield Chart
  await page.getByRole('button', { name: 'Property Owner', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Owner portfolio & yield' })).toBeVisible();
  await expect(page.getByText('Occupancy and gross rental yield by property')).toBeVisible();
  await expect(page.getByText('Cedar Courtyard Residences').first()).toBeVisible();
  await page.waitForTimeout(600);
  await snap(page, '06-owner-portfolio-chart');

  // 5. Broker CRM & Showings
  await page.getByRole('button', { name: 'Leasing Broker', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Broker CRM & showings' })).toBeVisible();
  await expect(page.getByText('Maya Lin · Barton Creek Townhomes Unit 2B')).toBeVisible();
  await snap(page, '07-broker-crm');

  // 6. Facility Manager Repairs & Readiness
  await page.getByRole('button', { name: 'Facility Manager', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Facility & repair operations' })).toBeVisible();
  await expect(page.getByText('Bedroom window latch loose')).toBeVisible();
  await snap(page, '08-facility-ops');

  // 7. Administrator Governance & Overlap Check
  await page.getByRole('button', { name: 'Administrator', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Platform governance' })).toBeVisible();
  await expect(page.getByText('Zero conflicts')).toBeVisible();
  await expect(page.getByText('Compliance & audit trail')).toBeVisible();
  await page.waitForTimeout(500);
  await snap(page, '09-admin-governance');
});
