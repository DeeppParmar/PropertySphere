export function formatUsd(cents: number | string | null | undefined): string {
  const num = Number(cents ?? 0);
  if (!Number.isFinite(num)) return '$0.00';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num / 100);
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const clean = iso.slice(0, 10);
  const dt = new Date(`${clean}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return clean;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function formatRoleLabel(role: string): string {
  const map: Record<string, string> = {
    prospective_tenant: 'Home Seeker',
    active_tenant: 'Resident',
    owner: 'Property Owner',
    broker: 'Leasing Broker',
    facility_manager: 'Facility Manager',
    admin: 'Administrator',
  };
  return map[role] ?? role;
}

export function roleDefaultPath(role: string): string {
  const map: Record<string, string> = {
    prospective_tenant: '/',
    active_tenant: '/tenant',
    owner: '/owner',
    broker: '/broker',
    facility_manager: '/facility',
    admin: '/admin',
  };
  return map[role] ?? '/';
}
