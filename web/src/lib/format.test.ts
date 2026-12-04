import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatRoleLabel, formatShortDate, formatUsd, roleDefaultPath } from './format.ts';

describe('format utilities', () => {
  it('formats cents cleanly as USD currency', () => {
    assert.equal(formatUsd(245000), '$2,450.00');
    assert.equal(formatUsd('7500'), '$75.00');
    assert.equal(formatUsd(null), '$0.00');
  });

  it('formats ISO dates and maps distinct role workspaces', () => {
    assert.equal(formatShortDate('2026-12-15'), 'Dec 15, 2026');
    assert.equal(formatRoleLabel('active_tenant'), 'Resident');
    assert.equal(roleDefaultPath('owner'), '/owner');
    assert.equal(roleDefaultPath('facility_manager'), '/facility');
    assert.equal(roleDefaultPath('admin'), '/admin');
  });
});
