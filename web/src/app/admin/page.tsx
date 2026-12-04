'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { PortfolioChart, type PropertyAnalyticsItem } from '@/components/PortfolioChart';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, type UserRole } from '@/lib/api';
import { formatRoleLabel, formatUsd } from '@/lib/format';

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
}

interface AuditRow {
  id: string;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  created_at: string;
}

function AdminWorkspace() {
  const queryClient = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);

  const analyticsQuery = useQuery({
    queryKey: ['admin-analytics'],
    queryFn: () =>
      apiFetch<{
        engine: string;
        summary: {
          total_properties: number;
          total_units: number;
          occupancy_pct: number;
          arrears_pct: number;
          overdue_rent_cents: number;
          estimated_portfolio_value_cents: number;
        };
        properties: PropertyAnalyticsItem[];
      }>('/admin/analytics'),
  });
  const usersQuery = useQuery({ queryKey: ['admin-users'], queryFn: () => apiFetch<AdminUserRow[]>('/admin/users') });
  const auditQuery = useQuery({ queryKey: ['admin-audit'], queryFn: () => apiFetch<AuditRow[]>('/admin/audit-logs') });
  const integrityQuery = useQuery({
    queryKey: ['admin-integrity'],
    queryFn: () =>
      apiFetch<{
        overlappingActiveLeases: unknown[];
        approvedWithoutContract: unknown[];
        healthy: boolean;
      }>('/admin/incidents/overlap-check'),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, role, isActive }: { id: string; role: UserRole; isActive: boolean }) =>
      apiFetch(`/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role, isActive }),
      }),
    onSuccess: () => {
      setBanner('Account role permissions updated and audit logged.');
      void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-audit'] });
    },
  });

  const summary = analyticsQuery.data?.summary;

  return (
    <div className="space-y-6">
      {banner && (
        <div className="p-3.5 rounded-xl bg-forest-soft border border-forest/20 text-forest text-[13px] flex items-center justify-between">
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner(null)} className="underline text-[12px]">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Platform properties</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {summary?.total_properties ?? 0}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">{summary?.total_units ?? 0} total units</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Global occupancy</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {summary?.occupancy_pct ?? 0}%
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Across all property owners</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Platform arrears</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-terracotta mt-1">
            {formatUsd(summary?.overdue_rent_cents ?? 0)}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">{summary?.arrears_pct ?? 0}% of billed rent</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Lease overlap integrity</div>
          <div className="flex items-center gap-2 mt-2">
            <ShieldCheck className="w-5 h-5 text-forest" strokeWidth={1.6} />
            <span className="text-[16px] font-semibold text-forest">
              {integrityQuery.data?.healthy ? 'Zero conflicts' : 'Check needed'}
            </span>
          </div>
          <div className="text-[12px] text-ink-muted mt-1">
            {integrityQuery.data?.overlappingActiveLeases.length ?? 0} overlapping active leases
          </div>
        </div>
      </div>

      {analyticsQuery.data?.properties && analyticsQuery.data.properties.length > 0 && (
        <PortfolioChart properties={analyticsQuery.data.properties} engine={analyticsQuery.data.engine} />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white rounded-xl border hairline p-6">
          <h2 className="text-[17px] font-semibold text-ink mb-1">User accounts &amp; role hierarchy</h2>
          <p className="text-[13px] text-ink-secondary mb-4">
            Assign distinct operational roles across owners, brokers, facility teams, residents, and admins.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b hairline text-ink-muted">
                  <th className="py-2 pr-3 font-medium">User</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y hairline">
                {(usersQuery.data ?? []).map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-ink">{u.full_name}</div>
                      <div className="text-[12px] text-ink-muted">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select
                        aria-label={`Role for ${u.email}`}
                        value={u.role}
                        onChange={(e) =>
                          roleMutation.mutate({
                            id: u.id,
                            role: e.target.value as UserRole,
                            isActive: u.is_active,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg border hairline bg-stone-50 text-[12px]"
                      >
                        {(
                          [
                            'prospective_tenant',
                            'active_tenant',
                            'owner',
                            'broker',
                            'facility_manager',
                            'admin',
                          ] as UserRole[]
                        ).map((r) => (
                          <option key={r} value={r}>
                            {formatRoleLabel(r)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 text-right">
                      <StatusBadge status={u.is_active ? 'active' : 'paused'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white rounded-xl border hairline p-6">
          <h2 className="text-[17px] font-semibold text-ink mb-1">Compliance &amp; audit trail</h2>
          <p className="text-[13px] text-ink-secondary mb-4">Recent security, billing, and lease events.</p>
          <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
            {(auditQuery.data ?? []).slice(0, 20).map((log) => (
              <div key={log.id} className="p-3 rounded-lg bg-stone-50 border hairline text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-medium text-ink">{log.action}</span>
                  <span className="text-ink-muted font-mono">{log.resource_id}</span>
                </div>
                <div className="text-ink-secondary mt-0.5">
                  {log.actor_email ?? 'system'} ({log.actor_role ?? 'system'})
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <AppShell
      title="Platform governance"
      subtitle="Oversee global occupancy and arrears, manage role hierarchy, verify lease integrity, and inspect audit logs."
    >
      <RoleGate allowedRoles={['admin']} workspaceName="Administrator Console">
        {() => <AdminWorkspace />}
      </RoleGate>
    </AppShell>
  );
}
