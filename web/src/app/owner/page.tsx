'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { PortfolioChart, type PropertyAnalyticsItem } from '@/components/PortfolioChart';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface PropertyRow {
  id: string;
  name: string;
  address_line: string;
  city: string;
  state: string;
  property_type: string;
  unit_count: number;
  occupied_count: number;
  available_count: number;
}

interface ApplicationRow {
  id: string;
  property_name: string;
  unit_number: string;
  applicant_name: string;
  employment_status: string;
  monthly_income_cents: number;
  monthly_rent_cents: number;
  desired_move_in: string;
  lease_months: number;
  status: string;
}

interface LeaseRow {
  id: string;
  property_name: string;
  unit_number: string;
  tenant_name: string;
  start_date: string;
  end_date: string;
  monthly_rent_cents: number;
  status: string;
  renewal_requested_end_date: string | null;
}

interface DepositRow {
  id: string;
  property_name: string;
  unit_number: string;
  tenant_name: string;
  held_cents: number;
  refunded_cents: number;
  status: string;
  lease_status: string;
}

function OwnerWorkspace() {
  const queryClient = useQueryClient();
  const [showAddProp, setShowAddProp] = useState(false);
  const [propName, setPropName] = useState('');
  const [propAddress, setPropAddress] = useState('');
  const [propCity, setPropCity] = useState('Austin');
  const [propState, setPropState] = useState('TX');
  const [propPriceUsd, setPropPriceUsd] = useState('920000');

  const [addUnitPropId, setAddUnitPropId] = useState<string | null>(null);
  const [unitNumber, setUnitNumber] = useState('');
  const [unitBedrooms, setUnitBedrooms] = useState('2');
  const [unitRentUsd, setUnitRentUsd] = useState('2400');

  const [banner, setBanner] = useState<string | null>(null);

  const propsQuery = useQuery({ queryKey: ['owner-props'], queryFn: () => apiFetch<PropertyRow[]>('/properties') });
  const analyticsQuery = useQuery({
    queryKey: ['owner-analytics'],
    queryFn: () =>
      apiFetch<{
        engine: string;
        summary: {
          occupancy_pct: number;
          net_yield_pct: number;
          annual_noi_cents: number;
          estimated_portfolio_value_cents: number;
        };
        properties: PropertyAnalyticsItem[];
      }>('/owner/analytics'),
  });
  const appsQuery = useQuery({ queryKey: ['owner-apps'], queryFn: () => apiFetch<ApplicationRow[]>('/applications') });
  const leasesQuery = useQuery({ queryKey: ['owner-leases'], queryFn: () => apiFetch<LeaseRow[]>('/leases') });
  const depositsQuery = useQuery({ queryKey: ['owner-deposits'], queryFn: () => apiFetch<DepositRow[]>('/deposits') });

  const createPropMutation = useMutation({
    mutationFn: () =>
      apiFetch('/properties', {
        method: 'POST',
        body: JSON.stringify({
          name: propName,
          addressLine: propAddress,
          city: propCity,
          state: propState,
          postalCode: '78704',
          latitude: 30.261,
          longitude: -97.752,
          propertyType: 'apartment',
          yearBuilt: 2022,
          purchasePriceCents: Math.round(Number(propPriceUsd) * 100),
          monthlyOperatingCostCents: 180000,
        }),
      }),
    onSuccess: () => {
      setShowAddProp(false);
      setPropName('');
      setPropAddress('');
      setBanner('Property added to your portfolio.');
      void queryClient.invalidateQueries({ queryKey: ['owner-props'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-analytics'] });
    },
  });

  const createUnitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/properties/${addUnitPropId}/units`, {
        method: 'POST',
        body: JSON.stringify({
          unitNumber,
          floor: 1,
          bedrooms: Number(unitBedrooms),
          bathrooms: 2,
          areaSqft: 1050,
          marketRentCents: Math.round(Number(unitRentUsd) * 100),
          depositCents: Math.round(Number(unitRentUsd) * 100),
        }),
      }),
    onSuccess: () => {
      setAddUnitPropId(null);
      setUnitNumber('');
      setBanner('Unit created and marked available.');
      void queryClient.invalidateQueries({ queryKey: ['owner-props'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-analytics'] });
    },
  });

  const appDecisionMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'approved' | 'rejected' }) =>
      apiFetch(`/applications/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          decisionNotes:
            status === 'approved'
              ? 'Approved by property owner; lease contract generated for tenant signature.'
              : 'Declined by property owner.',
        }),
      }),
    onSuccess: (_data, vars) => {
      setBanner(
        vars.status === 'approved'
          ? 'Application approved. A pending-signature lease was prepared and the unit is reserved.'
          : 'Application declined.'
      );
      void queryClient.invalidateQueries({ queryKey: ['owner-apps'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-leases'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-props'] });
    },
  });

  const renewalDecisionMutation = useMutation({
    mutationFn: ({ id, approved }: { id: string; approved: boolean }) =>
      apiFetch(`/leases/${id}/renewal-decision`, {
        method: 'PATCH',
        body: JSON.stringify({ approved }),
      }),
    onSuccess: () => {
      setBanner('Lease renewal decision recorded.');
      void queryClient.invalidateQueries({ queryKey: ['owner-leases'] });
    },
  });

  const terminateMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/leases/${id}/terminate`, { method: 'POST' }),
    onSuccess: () => {
      setBanner('Lease terminated and unit released to available inventory.');
      void queryClient.invalidateQueries({ queryKey: ['owner-leases'] });
      void queryClient.invalidateQueries({ queryKey: ['owner-props'] });
    },
  });

  const refundDepositMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/deposits/${id}/refund`, {
        method: 'PATCH',
        body: JSON.stringify({ deductionCents: 0, deductionReason: 'Clean move-out inspection' }),
      }),
    onSuccess: () => {
      setBanner('Security deposit refunded in full.');
      void queryClient.invalidateQueries({ queryKey: ['owner-deposits'] });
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Owned properties</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {(propsQuery.data ?? []).length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Scoped strictly to your ownership</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Portfolio occupancy</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {summary?.occupancy_pct ?? 0}%
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Occupied vs total units</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Annual net income (NOI)</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {formatUsd(summary?.annual_noi_cents ?? 0)}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Net yield {summary?.net_yield_pct ?? 0}%</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Estimated valuation</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {formatUsd(summary?.estimated_portfolio_value_cents ?? 0)}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Cap rate + GRM indicator</div>
        </div>
      </div>

      {/* Main Analytics Chart + Valuation Breakdown */}
      {analyticsQuery.data?.properties && analyticsQuery.data.properties.length > 0 && (
        <PortfolioChart properties={analyticsQuery.data.properties} engine={analyticsQuery.data.engine} />
      )}

      {/* Properties & Units */}
      <section className="bg-white rounded-xl border hairline p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">My properties &amp; units</h2>
            <p className="text-[13px] text-ink-secondary">Add buildings or new rental units in your portfolio.</p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddProp((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium"
          >
            <Plus className="w-4 h-4" strokeWidth={1.6} />
            Add property
          </button>
        </div>

        {showAddProp && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createPropMutation.mutate();
            }}
            className="mb-5 p-4 rounded-xl bg-stone-50 border hairline grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
          >
            <input
              type="text"
              required
              placeholder="Property name"
              value={propName}
              onChange={(e) => setPropName(e.target.value)}
              className="px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <input
              type="text"
              required
              placeholder="Street address"
              value={propAddress}
              onChange={(e) => setPropAddress(e.target.value)}
              className="px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <input
              type="text"
              required
              placeholder="City"
              value={propCity}
              onChange={(e) => setPropCity(e.target.value)}
              className="px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <input
              type="number"
              required
              placeholder="Purchase price ($)"
              value={propPriceUsd}
              onChange={(e) => setPropPriceUsd(e.target.value)}
              className="px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <button type="submit" className="py-2 px-4 rounded-lg bg-forest text-white text-[13px] font-medium">
              Save property
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(propsQuery.data ?? []).map((p) => (
            <div key={p.id} className="p-4 rounded-xl bg-stone-50 border hairline flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-[12px] text-ink-muted">
                  <Building2 className="w-3.5 h-3.5 text-forest" />
                  {p.city}, {p.state}
                </div>
                <div className="font-semibold text-[15px] text-ink mt-1">{p.name}</div>
                <div className="text-[12px] text-ink-secondary">{p.address_line}</div>
              </div>
              <div className="flex items-center justify-between pt-3 border-t hairline text-[12px] tabular-nums">
                <span className="text-ink-secondary">
                  {p.occupied_count}/{p.unit_count} occupied ({p.available_count} open)
                </span>
                <button
                  type="button"
                  onClick={() => setAddUnitPropId(p.id)}
                  className="text-forest font-medium hover:underline"
                >
                  + Add unit
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Application Approvals & Lease Decisions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border hairline p-6">
          <h2 className="text-[17px] font-semibold text-ink mb-4">Application approvals</h2>
          <div className="space-y-3">
            {(appsQuery.data ?? []).map((app) => (
              <div key={app.id} className="p-4 rounded-xl bg-stone-50 border hairline">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[14px] text-ink">
                    {app.applicant_name} — {app.property_name} Unit {app.unit_number}
                  </span>
                  <StatusBadge status={app.status} />
                </div>
                <div className="text-[12px] text-ink-secondary mt-1 tabular-nums">
                  {app.employment_status} · Income {formatUsd(app.monthly_income_cents)}/mo vs Rent{' '}
                  {formatUsd(app.monthly_rent_cents)}/mo · Move-in {formatShortDate(app.desired_move_in)}
                </div>
                {(app.status === 'submitted' || app.status === 'under_review') && (
                  <div className="flex items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => appDecisionMutation.mutate({ id: app.id, status: 'approved' })}
                      className="px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                    >
                      Approve &amp; prepare lease
                    </button>
                    <button
                      type="button"
                      onClick={() => appDecisionMutation.mutate({ id: app.id, status: 'rejected' })}
                      className="px-3 py-1.5 rounded-lg border hairline bg-white text-[12px] text-ink-secondary hover:text-ink"
                    >
                      Decline
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white rounded-xl border hairline p-6 space-y-4">
          <h2 className="text-[17px] font-semibold text-ink">Leases, renewals &amp; deposits</h2>
          <div className="space-y-3">
            {(leasesQuery.data ?? []).map((l) => (
              <div key={l.id} className="p-4 rounded-xl bg-stone-50 border hairline">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[14px] text-ink">
                    {l.property_name} Unit {l.unit_number} · {l.tenant_name}
                  </span>
                  <StatusBadge status={l.status} />
                </div>
                <div className="text-[12px] text-ink-secondary mt-1 tabular-nums">
                  {formatShortDate(l.start_date)} – {formatShortDate(l.end_date)} · {formatUsd(l.monthly_rent_cents)}/mo
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {l.status === 'renewal_requested' && (
                    <>
                      <button
                        type="button"
                        onClick={() => renewalDecisionMutation.mutate({ id: l.id, approved: true })}
                        className="px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                      >
                        Approve renewal ({formatShortDate(l.renewal_requested_end_date)})
                      </button>
                      <button
                        type="button"
                        onClick={() => renewalDecisionMutation.mutate({ id: l.id, approved: false })}
                        className="px-3 py-1.5 rounded-lg border hairline bg-white text-[12px]"
                      >
                        Decline
                      </button>
                    </>
                  )}
                  {l.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => terminateMutation.mutate(l.id)}
                      className="px-3 py-1.5 rounded-lg border hairline bg-white text-[12px] text-ink-secondary hover:text-ink"
                    >
                      End lease
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {(depositsQuery.data ?? []).some((d) => d.status === 'held' && d.lease_status === 'terminated') && (
            <div className="pt-3 border-t hairline space-y-2">
              <h3 className="text-[14px] font-semibold text-ink">Deposits ready for refund</h3>
              {(depositsQuery.data ?? [])
                .filter((d) => d.status === 'held' && d.lease_status === 'terminated')
                .map((dep) => (
                  <div key={dep.id} className="p-3 rounded-lg bg-stone-50 border hairline flex items-center justify-between text-[13px]">
                    <span>
                      {dep.property_name} Unit {dep.unit_number} ({dep.tenant_name}) · {formatUsd(dep.held_cents)}
                    </span>
                    <button
                      type="button"
                      onClick={() => refundDepositMutation.mutate(dep.id)}
                      className="px-3 py-1 rounded-lg bg-forest text-white text-[12px] font-medium"
                    >
                      Refund deposit
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>

      {addUnitPropId && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-sm w-full p-6 shadow-lg">
            <h3 className="text-[17px] font-semibold text-ink">Add rental unit</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createUnitMutation.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <input
                type="text"
                required
                placeholder="Unit number (e.g. 402)"
                value={unitNumber}
                onChange={(e) => setUnitNumber(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
              />
              <input
                type="number"
                required
                min={0}
                placeholder="Bedrooms"
                value={unitBedrooms}
                onChange={(e) => setUnitBedrooms(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
              />
              <input
                type="number"
                required
                min={500}
                placeholder="Monthly rent ($)"
                value={unitRentUsd}
                onChange={(e) => setUnitRentUsd(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddUnitPropId(null)} className="px-3 py-2 rounded-lg border hairline text-[13px]">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-forest text-white text-[13px] font-medium">
                  Create unit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OwnerPage() {
  return (
    <AppShell
      title="Owner portfolio & yield"
      subtitle="Manage your properties, review qualified applications, decide renewals, and monitor rental yield."
    >
      <RoleGate allowedRoles={['owner']} workspaceName="Property Owner Workspace">
        {() => <OwnerWorkspace />}
      </RoleGate>
    </AppShell>
  );
}
