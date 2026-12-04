'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface MaintenanceRow {
  id: string;
  property_name: string;
  unit_id: string;
  unit_number: string;
  city: string;
  title: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  estimated_cost_cents: number;
  actual_cost_cents: number;
  resolution_notes: string | null;
  scheduled_for: string | null;
  reported_by_name: string;
}

interface PropertyDetail {
  id: string;
  name: string;
  city: string;
  units?: Array<{ id: string; unit_number: string; status: string; bedrooms: number }>;
}

function FacilityWorkspace() {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nextStatus, setNextStatus] = useState<'triaged' | 'in_progress' | 'resolved' | 'closed'>('in_progress');
  const [actualCostUsd, setActualCostUsd] = useState('150');
  const [notes, setNotes] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  const ticketsQuery = useQuery({ queryKey: ['fac-tickets'], queryFn: () => apiFetch<MaintenanceRow[]>('/maintenance') });
  const propsQuery = useQuery({
    queryKey: ['fac-props'],
    queryFn: async () => {
      const list = await apiFetch<PropertyDetail[]>('/properties');
      return Promise.all(list.map((p) => apiFetch<PropertyDetail>(`/properties/${p.id}`)));
    },
  });

  const updateTicketMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/maintenance/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          actualCostCents: Math.round(Number(actualCostUsd || 0) * 100),
          resolutionNotes: notes || undefined,
        }),
      }),
    onSuccess: () => {
      setEditingId(null);
      setNotes('');
      setBanner('Repair ticket updated and resident notified.');
      void queryClient.invalidateQueries({ queryKey: ['fac-tickets'] });
    },
  });

  const toggleUnitMutation = useMutation({
    mutationFn: ({ unitId, status }: { unitId: string; status: 'available' | 'maintenance' }) =>
      apiFetch(`/properties/units/${unitId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setBanner('Unit inspection readiness updated.');
      void queryClient.invalidateQueries({ queryKey: ['fac-props'] });
    },
  });

  const tickets = ticketsQuery.data ?? [];
  const totalCostCents = tickets.reduce((a, t) => a + Number(t.actual_cost_cents || t.estimated_cost_cents), 0);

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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Active repair tickets</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Sorted by urgency</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Completed repairs</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {tickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Verified resolution notes</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Tracked repair spend</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {formatUsd(totalCostCents)}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Estimated &amp; actual vendor cost</div>
        </div>
      </div>

      <section className="bg-white rounded-xl border hairline p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-forest" strokeWidth={1.6} />
          <h2 className="text-[17px] font-semibold text-ink">Maintenance work queue</h2>
        </div>

        <div className="space-y-3">
          {tickets.map((t) => (
            <div key={t.id} className="p-4 rounded-xl bg-stone-50 border hairline">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[15px] text-ink">{t.title}</span>
                    <StatusBadge status={t.priority} />
                    <StatusBadge status={t.status} />
                  </div>
                  <div className="text-[12px] text-ink-secondary mt-1">
                    {t.property_name} Unit {t.unit_number} ({t.city}) · Reported by {t.reported_by_name} · {t.category}
                  </div>
                  <p className="text-[13px] text-ink-secondary mt-1.5">{t.description}</p>
                  {t.resolution_notes && (
                    <p className="text-[12px] text-forest mt-1">Notes: {t.resolution_notes}</p>
                  )}
                </div>

                <div className="text-right tabular-nums">
                  <div className="text-[13px] font-mono font-medium text-ink">
                    {t.actual_cost_cents > 0 ? formatUsd(t.actual_cost_cents) : formatUsd(t.estimated_cost_cents)}
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    {t.scheduled_for ? `Target ${formatShortDate(t.scheduled_for)}` : 'Unscheduled'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(t.id);
                      setNextStatus(t.status === 'open' ? 'in_progress' : 'resolved');
                      setNotes(t.resolution_notes ?? '');
                    }}
                    className="mt-2 px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                  >
                    Update work order
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white rounded-xl border hairline p-6">
        <h2 className="text-[17px] font-semibold text-ink mb-4">Unit inspection &amp; make-ready status</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(propsQuery.data ?? []).map((p) => (
            <div key={p.id} className="p-4 rounded-xl bg-stone-50 border hairline space-y-2.5">
              <div className="font-semibold text-[14px] text-ink">
                {p.name} ({p.city})
              </div>
              {(p.units ?? []).map((u) => (
                <div key={u.id} className="flex items-center justify-between text-[13px] py-1.5 border-t hairline">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium">Unit {u.unit_number}</span>
                    <StatusBadge status={u.status} />
                  </div>
                  {u.status === 'maintenance' && (
                    <button
                      type="button"
                      onClick={() => toggleUnitMutation.mutate({ unitId: u.id, status: 'available' })}
                      className="px-2.5 py-1 rounded-md bg-forest text-white text-[12px] font-medium"
                    >
                      Mark ready for rent
                    </button>
                  )}
                  {u.status === 'available' && (
                    <button
                      type="button"
                      onClick={() => toggleUnitMutation.mutate({ unitId: u.id, status: 'maintenance' })}
                      className="px-2.5 py-1 rounded-md border hairline bg-white text-[12px] text-ink-secondary"
                    >
                      Hold for maintenance
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      {editingId && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-md w-full p-6 shadow-lg">
            <h3 className="text-[17px] font-semibold text-ink">Update repair work order</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateTicketMutation.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Stage</label>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as typeof nextStatus)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                >
                  <option value="triaged">Triaged</option>
                  <option value="in_progress">In progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Actual repair cost ($)</label>
                <input
                  type="number"
                  min={0}
                  value={actualCostUsd}
                  onChange={(e) => setActualCostUsd(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Technician notes</label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingId(null)} className="px-3 py-2 rounded-lg border hairline text-[13px]">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-forest text-white text-[13px] font-medium">
                  Save update
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function FacilityPage() {
  return (
    <AppShell
      title="Facility & repair operations"
      subtitle="Triage building maintenance tickets, log vendor repair costs, and certify units ready for move-in."
    >
      <RoleGate allowedRoles={['facility_manager']} workspaceName="Facility Operations">
        {() => <FacilityWorkspace />}
      </RoleGate>
    </AppShell>
  );
}
