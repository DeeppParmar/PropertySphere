import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('../web/node_modules/playwright');

const ROOT = path.resolve(import.meta.dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const VIDEO_TMP_DIR = path.join(ROOT, 'evidence', 'video-raw');
const OUT_MP4_PROJECT = path.join(ROOT, 'PropertySphere_Full_Demo.mp4');
const OUT_MP4_DOWNLOADS = 'C:\\Users\\Abhi\\Downloads\\PropertySphere_Full_Demo.mp4';
const BASE_URL = 'http://127.0.0.1:3036';

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for Next.js production server');
}

async function pause(page, ms = 1100) {
  await page.waitForTimeout(ms);
}

async function main() {
  await fs.rm(VIDEO_TMP_DIR, { recursive: true, force: true });
  await fs.mkdir(VIDEO_TMP_DIR, { recursive: true });

  const nextBin = path.join(WEB_DIR, 'node_modules', 'next', 'dist', 'bin', 'next');
  const server = spawn(process.execPath, [nextBin, 'start', '-p', '3036', '-H', '127.0.0.1'], {
    cwd: WEB_DIR,
    stdio: 'pipe',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      JWT_SECRET: 'demo-video-jwt-secret-32-chars-minimum-ok',
      JWT_REFRESH_SECRET: 'demo-video-refresh-secret-32-chars-min',
      WEBHOOK_SECRET: 'demo-video-webhook-secret-32-chars-min',
      DOCUMENT_SIGNING_SECRET: 'demo-video-doc-secret-32-chars-minimum',
      PGLITE_DATA_DIR: 'memory',
    },
  });

  let browser;
  let videoPath;
  try {
    await waitForServer(BASE_URL);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      recordVideo: { dir: VIDEO_TMP_DIR, size: { width: 1440, height: 900 } },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    // 1. Public Search, Filters, Map Pins, Ask Broker, Book Tour, Apply
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByText('Sunlit Courtyard 1BR off South Congress').waitFor();
    await pause(page, 1400);

    // Filter by Austin & adjust bedrooms
    await page.locator('select').first().selectOption('Austin');
    await pause(page, 1000);
    await page.locator('select').nth(1).selectOption('1');
    await pause(page, 800);

    // Select a different listing card so viewer sees map + detail panel sync
    await page.getByText('Corner 2BR Residence with Skyline Terrace').click();
    await pause(page, 1000);

    // Ask Broker
    await page.getByRole('button', { name: 'Ask' }).click();
    await page.getByPlaceholder(/Ask about parking/i).fill('Does Unit 302 include shaded garage parking and EV access?');
    await pause(page, 700);
    await page.getByRole('button', { name: 'Send question' }).click();
    await page.getByText('Your question was sent to the listing broker.').waitFor();
    await pause(page, 1100);

    // Book a Tour
    await page.getByRole('button', { name: 'Tour' }).click();
    await page.getByPlaceholder('Notes (optional)').fill('Prefer afternoon tour to inspect terrace light.');
    await pause(page, 700);
    await page.getByRole('button', { name: 'Request site visit' }).click();
    await page.getByText('Tour request submitted.').waitFor();
    await pause(page, 1100);

    // Submit Rental Application on Barton Creek 3BR
    await page.getByText('Three-Bedroom Townhome near Zilker Park').click();
    await pause(page, 700);
    await page.getByRole('button', { name: 'Apply' }).click();
    await pause(page, 600);
    await page.getByRole('button', { name: 'Submit rental application' }).click();
    await page.getByText('Rental application submitted.').waitFor();
    await pause(page, 1200);

    // 2. Prospective Tenant Applications, Tours, Inquiries & Sandbox E-Sign Activation
    await page.getByRole('link', { name: 'My applications' }).click();
    await page.getByRole('heading', { name: 'My applications & tours' }).waitFor();
    await pause(page, 1200);

    await page.getByRole('button', { name: /Review & sign lease/i }).click();
    await pause(page, 900);
    await page.getByRole('checkbox').check();
    await pause(page, 600);
    await page.getByRole('button', { name: /Sign & activate lease/i }).click();
    await page.getByText('Lease signed and activated').waitFor();
    await pause(page, 1200);
    await page.evaluate(() => window.scrollTo({ top: 380, behavior: 'smooth' }));
    await pause(page, 1000);

    // 3. Active Tenant / Resident: Billing Confirmation, Official Receipt, Renewal, Repairs, Documents
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.getByRole('button', { name: 'Resident', exact: true }).click();
    await page.getByRole('heading', { name: 'My home & payments' }).waitFor();
    await page.getByRole('button', { name: /Pay \$2,525\.00/ }).waitFor();
    await pause(page, 1200);

    // Pay overdue rent with 2-step confirmation modal
    await page.getByRole('button', { name: /Pay \$2,525\.00/ }).click();
    await page.getByRole('heading', { name: 'Confirm payment' }).waitFor();
    await pause(page, 1200);
    await page.getByRole('checkbox').check();
    await pause(page, 600);
    await page.getByRole('button', { name: /Confirm & pay \$2,525\.00/ }).click();
    await page.getByRole('heading', { name: 'Confirm payment' }).waitFor({ state: 'hidden' });
    await page.getByText('Verified payment receipt', { exact: true }).waitFor();
    await pause(page, 1600);

    // Scroll down to Leases, Renewal, Repairs, Documents
    await page.evaluate(() => window.scrollTo({ top: 580, behavior: 'smooth' }));
    await pause(page, 1000);

    // Request lease renewal
    await page.getByRole('button', { name: 'Request lease renewal' }).first().click();
    await pause(page, 800);
    await page.getByRole('button', { name: 'Send renewal request' }).click();
    await page.getByText('Lease renewal request sent to your property owner.').waitFor();
    await pause(page, 1000);

    // Submit repair request
    await page.getByPlaceholder(/Short summary/i).fill('Bedroom window latch loose');
    await page.getByPlaceholder(/Describe the issue/i).fill('Latch requires tightening before weekend rain.');
    await pause(page, 600);
    await page.getByRole('button', { name: 'Submit repair ticket' }).click();
    await page.getByText('Repair request submitted').waitFor();
    await pause(page, 1000);

    // Open verified document
    await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'smooth' }));
    await page.getByRole('button', { name: 'Open verified copy' }).first().click();
    await page.getByText(/PropertySphere Verified Document/).waitFor();
    await pause(page, 1300);

    // 4. Property Owner: Portfolio KPIs, Graph, Add Property, Add Unit, Approve App, Approve Renewal
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.getByRole('button', { name: 'Property Owner', exact: true }).click();
    await page.getByRole('heading', { name: 'Owner portfolio & yield' }).waitFor();
    await page.getByText('Occupancy and gross rental yield by property').waitFor();
    await pause(page, 1500);

    // Add property
    await page.evaluate(() => window.scrollTo({ top: 460, behavior: 'smooth' }));
    await page.getByRole('button', { name: /Add property/i }).click();
    await page.getByPlaceholder('Property name').fill('Eastside Elm Flats');
    await page.getByPlaceholder('Street address').fill('2104 E Cesar Chavez St');
    await page.getByPlaceholder('Purchase price ($)').fill('890000');
    await pause(page, 700);
    await page.getByRole('button', { name: 'Save property' }).click();
    await page.getByText('Eastside Elm Flats').first().waitFor();
    await pause(page, 1000);

    // Approve submitted application & approve renewal
    await page.evaluate(() => window.scrollTo({ top: 820, behavior: 'smooth' }));
    await pause(page, 900);
    const approveAppBtn = page.getByRole('button', { name: /Approve & prepare lease/i }).first();
    if (await approveAppBtn.isVisible()) {
      await approveAppBtn.click();
      await page.getByText(/Application approved/).first().waitFor();
      await pause(page, 1000);
    }
    const approveRenewBtn = page.getByRole('button', { name: /Approve renewal/i }).first();
    if (await approveRenewBtn.isVisible()) {
      await approveRenewBtn.click();
      await page.getByText('Lease renewal decision recorded.').waitFor();
      await pause(page, 1000);
    }

    // 5. Leasing Broker: Reply to Inquiry, Confirm Site Visit, Pre-screen Pipeline
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.getByRole('button', { name: 'Leasing Broker', exact: true }).click();
    await page.getByRole('heading', { name: 'Broker CRM & showings' }).waitFor();
    await page.getByText('Prospect inquiry inbox').waitFor();
    await pause(page, 1200);

    const replyInput = page.getByPlaceholder('Write a helpful reply...').first();
    if (await replyInput.isVisible()) {
      await replyInput.fill('Yes, a 15-month lease starting Jan 1 is approved with covered garage included.');
      await pause(page, 600);
      await page.getByRole('button', { name: 'Reply' }).first().click();
      await page.getByText('Reply sent to home seeker.').waitFor();
      await pause(page, 1000);
    }
    const confirmTourBtn = page.getByRole('button', { name: 'Confirm tour' }).first();
    if (await confirmTourBtn.isVisible()) {
      await confirmTourBtn.click();
      await page.getByText('Tour status updated.').waitFor();
      await pause(page, 1000);
    }
    await page.evaluate(() => window.scrollTo({ top: 450, behavior: 'smooth' }));
    await pause(page, 900);

    // 6. Facility Manager: Update Work Order Cost/Notes + Toggle Unit Inspection Readiness
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.getByRole('button', { name: 'Facility Manager', exact: true }).click();
    await page.getByRole('heading', { name: 'Facility & repair operations' }).waitFor();
    await page.getByText('Bedroom window latch loose').waitFor();
    await pause(page, 1200);

    await page.getByRole('button', { name: 'Update work order' }).nth(1).click();
    await pause(page, 800);
    await page.locator('select').last().selectOption('resolved');
    await page.locator('input[type="number"]').fill('95');
    await page.locator('textarea').fill('Replaced latch mechanism and verified weather seal.');
    await pause(page, 700);
    await page.getByRole('button', { name: 'Save update' }).click();
    await page.getByText('Repair ticket updated and resident notified.').waitFor();
    await pause(page, 1100);

    await page.evaluate(() => window.scrollTo({ top: 650, behavior: 'smooth' }));
    await pause(page, 900);
    const markReadyBtn = page.getByRole('button', { name: 'Mark ready for rent' }).first();
    if (await markReadyBtn.isVisible()) {
      await markReadyBtn.click();
      await page.getByText('Unit inspection readiness updated.').waitFor();
      await pause(page, 1100);
    }

    // 7. Administrator: Platform Governance, Global Chart, Role Update & Audit Trail
    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.getByRole('button', { name: 'Administrator', exact: true }).click();
    await page.getByRole('heading', { name: 'Platform governance' }).waitFor();
    await page.getByText('Zero conflicts').waitFor();
    await pause(page, 1400);

    await page.evaluate(() => window.scrollTo({ top: 560, behavior: 'smooth' }));
    await pause(page, 1200);
    await page.getByLabel('Role for owner2@propertysphere.local').selectOption('broker');
    await page.getByText('Account role permissions updated and audit logged.').waitFor();
    await pause(page, 1400);

    const video = page.video();
    await context.close();
    videoPath = await video.path();
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }

  if (!videoPath) throw new Error('No recorded video file found');
  execSync(
    `ffmpeg -y -i "${videoPath}" -c:v libx264 -pix_fmt yuv420p -preset slow -crf 18 -movflags +faststart "${OUT_MP4_PROJECT}"`,
    { stdio: 'inherit' }
  );
  await fs.copyFile(OUT_MP4_PROJECT, OUT_MP4_DOWNLOADS);
  const stat = await fs.stat(OUT_MP4_PROJECT);
  console.log(`Full HD walkthrough video ready: ${OUT_MP4_PROJECT} (${stat.size} bytes)`);
  console.log(`Copied to Downloads: ${OUT_MP4_DOWNLOADS}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
