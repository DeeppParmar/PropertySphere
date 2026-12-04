'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, FileText, Receipt, Wrench } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface LeaseRow {
  id: string;
  unit_id: string;
  unit_number: string;
  property_name: string;
  address_line: string;
  city: string;
  start_date: string;
  end_date: string;
  monthly_rent_cents: number;
  deposit_cents: number;
  status: string;
  e_sign_status: string;
  deposit_status: string | null;
}

interface RentRow {
  id: string;
  lease_id: string;
  property_name: string;
  unit_number: string;
  period_label: string;
  due_date: string;
  amount_due_cents: number;
  amount_paid_cents: number;
  late_fee_cents: number;
  status: string;
}

interface PaymentRow {
  id: string;
  property_name: string;
  unit_number: string;
  period_label: string | null;
  payment_type: string;
  amount_cents: number;
  payment_method: string;
  receipt_number: string;
  provider_ref: string;
  confirmed_at: string;
}

interface DepositRow {
  id: string;
  lease_id: string;
  property_name: string;
  unit_number: string;
  amount_cents: number;
  held_cents: number;
  status: string;
}

interface MaintenanceRow {
  id: string;
  property_name: string;
  unit_number: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  resolution_notes: string | null;
}

interface DocumentRow {
  id: string;
  filename: string;
  doc_type: string;
  sha256: string;
  created_at: string;
}

function TenantPortal() {
  const queryClient = useQueryClient();
  const [payingItem, setPayingItem] = useState<
    | { kind: 'rent'; row: RentRow; totalCents: number }
    | { kind: 'deposit'; row: DepositRow; totalCents: number }
    | null
  >(null);
  const [paymentMethod, setPaymentMethod] = useState<'ach_sandbox' | 'card_sandbox' | 'wire_sandbox'>('ach_sandbox');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [latestReceipt, setLatestReceipt] = useState<PaymentRow | null>(null);

  const [renewLeaseId, setRenewLeaseId] = useState<string | null>(null);
  const [renewEndDate, setRenewEndDate] = useState('2028-05-31');

  const [mntUnitId, setMntUnitId] = useState('');
  const [mntTitle, setMntTitle] = useState('');
  const [mntDesc, setMntDesc] = useState('');
  const [mntCategory, setMntCategory] = useState<'plumbing' | 'electrical' | 'hvac' | 'appliance' | 'structural' | 'general'>('plumbing');
  const [mntPriority, setMntPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [docPreview, setDocPreview] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const leasesQuery = useQuery({ queryKey: ['tenant-leases'], queryFn: () => apiFetch<LeaseRow[]>('/leases') });
  const rentQuery = useQuery({ queryKey: ['tenant-rents'], queryFn: () => apiFetch<RentRow[]>('/rent-schedules') });
  const depositsQuery = useQuery({ queryKey: ['tenant-deposits'], queryFn: () => apiFetch<DepositRow[]>('/deposits') });
  const paymentsQuery = useQuery({ queryKey: ['tenant-payments'], queryFn: () => apiFetch<PaymentRow[]>('/payments') });
  const maintQuery = useQuery({ queryKey: ['tenant-maint'], queryFn: () => apiFetch<MaintenanceRow[]>('/maintenance') });
  const docsQuery = useQuery({ queryKey: ['tenant-docs'], queryFn: () => apiFetch<DocumentRow[]>('/documents') });

  const leases = leasesQuery.data ?? [];
  const activeLeases = leases.filter((l) => l.status === 'active' || l.status === 'renewal_requested');
  const effectiveUnitId = mntUnitId || activeLeases[0]?.unit_id || '';

  const payMutation = useMutation({
    mutationFn: async () => {
      if (!payingItem) throw new Error('No payment selected');
      const body =
        payingItem.kind === 'rent'
          ? {
              leaseId: payingItem.row.lease_id,
              rentScheduleId: payingItem.row.id,
              paymentType: 'rent',
              paymentMethod,
              amountCents: payingItem.totalCents,
              idempotencyKey: `ui_rent_${payingItem.row.id}_${Date.now()}`,
              confirmed: true,
            }
          : {
              leaseId: payingItem.row.lease_id,
              depositId: payingItem.row.id,
              paymentType: 'deposit',
              paymentMethod,
              amountCents: payingItem.totalCents,
              idempotencyKey: `ui_dep_${payingItem.row.id}_${Date.now()}`,
              confirmed: true,
            };
      return apiFetch<PaymentRow>('/payments/confirm', { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: (receipt) => {
      setPayingItem(null);
      setConfirmChecked(false);
      setLatestReceipt(receipt);
      setBanner(`Payment confirmed. Official receipt ${receipt.receipt_number} generated.`);
      void queryClient.invalidateQueries({ queryKey: ['tenant-rents'] });
      void queryClient.invalidateQueries({ queryKey: ['tenant-deposits'] });
      void queryClient.invalidateQueries({ queryKey: ['tenant-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['tenant-docs'] });
    },
  });

  const renewMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/leases/${renewLeaseId}/renew`, {
        method: 'POST',
        body: JSON.stringify({ requestedEndDate: renewEndDate }),
      }),
    onSuccess: () => {
      setRenewLeaseId(null);
      setBanner('Lease renewal request sent to your property owner.');
      void queryClient.invalidateQueries({ queryKey: ['tenant-leases'] });
    },
  });

  const maintMutation = useMutation({
    mutationFn: () =>
      apiFetch('/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          unitId: effectiveUnitId,
          title: mntTitle,
          description: mntDesc,
          category: mntCategory,
          priority: mntPriority,
        }),
      }),
    onSuccess: () => {
      setMntTitle('');
      setMntDesc('');
      setBanner('Repair request submitted and assigned to facility management.');
      void queryClient.invalidateQueries({ queryKey: ['tenant-maint'] });
    },
  });

  const openRentBalance = (rentQuery.data ?? [])
    .filter((r) => r.status === 'due' || r.status === 'overdue')
    .reduce((acc, r) => acc + Number(r.amount_due_cents) + Number(r.late_fee_cents) - Number(r.amount_paid_cents), 0);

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

      {latestReceipt && (
        <div className="bg-white rounded-xl border-2 border-forest/30 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Receipt className="w-5 h-5 text-forest mt-0.5" strokeWidth={1.6} />
            <div>
              <div className="text-[12px] font-mono text-forest uppercase">Verified payment receipt</div>
              <div className="text-[16px] font-semibold text-ink mt-0.5">
                {latestReceipt.receipt_number} — {formatUsd(latestReceipt.amount_cents)}
              </div>
              <div className="text-[12px] text-ink-secondary tabular-nums">
                Method: {latestReceipt.payment_method.replace('_', ' ')} · Reference: {latestReceipt.provider_ref}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLatestReceipt(null)}
            className="px-3 py-1.5 rounded-lg border hairline text-[12px] font-medium"
          >
            Hide receipt
          </button>
        </div>
      )}

      {/* Top balance & lease summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Active leases</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">{activeLeases.length}</div>
          <div className="text-[12px] text-ink-muted mt-1">Signed &amp; in good standing</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Current balance due</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {formatUsd(openRentBalance)}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Includes any assessed late fees</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Security deposits held</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {formatUsd((depositsQuery.data ?? []).reduce((a, d) => a + Number(d.held_cents), 0))}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Protected in escrow ledger</div>
        </div>
      </div>

      {/* Rent Billing & Payment Confirmation Table */}
      <section className="bg-white rounded-xl border hairline p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">Rent schedule &amp; billing</h2>
            <p className="text-[13px] text-ink-secondary">Pay rent online with two-step confirmation and instant receipt.</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b hairline text-ink-muted">
                <th className="py-2.5 pr-4 font-medium">Property &amp; unit</th>
                <th className="py-2.5 pr-4 font-medium">Period</th>
                <th className="py-2.5 pr-4 font-medium">Due date</th>
                <th className="py-2.5 pr-4 font-medium text-right">Rent</th>
                <th className="py-2.5 pr-4 font-medium text-right">Late fee</th>
                <th className="py-2.5 pr-4 font-medium">Status</th>
                <th className="py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y hairline tabular-nums">
              {(rentQuery.data ?? []).map((rs) => {
                const balance =
                  Number(rs.amount_due_cents) + Number(rs.late_fee_cents) - Number(rs.amount_paid_cents);
                return (
                  <tr key={rs.id}>
                    <td className="py-3 pr-4 font-medium text-ink">
                      {rs.property_name} · Unit {rs.unit_number}
                    </td>
                    <td className="py-3 pr-4 font-mono">{rs.period_label}</td>
                    <td className="py-3 pr-4">{formatShortDate(rs.due_date)}</td>
                    <td className="py-3 pr-4 text-right font-mono">{formatUsd(rs.amount_due_cents)}</td>
                    <td className="py-3 pr-4 text-right font-mono text-terracotta">
                      {Number(rs.late_fee_cents) > 0 ? formatUsd(rs.late_fee_cents) : '—'}
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge status={rs.status} />
                    </td>
                    <td className="py-3 text-right">
                      {balance > 0 && rs.status !== 'paid' ? (
                        <button
                          type="button"
                          onClick={() => setPayingItem({ kind: 'rent', row: rs, totalCents: balance })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-forest hover:bg-forest-hover text-white text-[12px] font-medium"
                        >
                          <CreditCard className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Pay {formatUsd(balance)}
                        </button>
                      ) : (
                        <span className="text-[12px] text-ink-muted">Settled</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {(depositsQuery.data ?? []).some((d) => d.status === 'pending') && (
          <div className="mt-5 pt-4 border-t hairline space-y-2">
            <h3 className="text-[14px] font-semibold text-ink">Pending security deposits</h3>
            {(depositsQuery.data ?? [])
              .filter((d) => d.status === 'pending')
              .map((dep) => (
                <div
                  key={dep.id}
                  className="p-3.5 rounded-xl bg-stone-50 border hairline flex items-center justify-between gap-4"
                >
                  <div className="text-[13px]">
                    <span className="font-medium text-ink">
                      {dep.property_name} · Unit {dep.unit_number}
                    </span>
                    <span className="text-ink-secondary ml-2 font-mono">{formatUsd(dep.amount_cents)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPayingItem({ kind: 'deposit', row: dep, totalCents: Number(dep.amount_cents) })}
                    className="px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                  >
                    Fund deposit
                  </button>
                </div>
              ))}
          </div>
        )}
      </section>

      {/* Leases & Maintenance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white rounded-xl border hairline p-6 space-y-4">
          <h2 className="text-[17px] font-semibold text-ink">My lease agreements</h2>
          {leases.map((l) => (
            <div key={l.id} className="p-4 rounded-xl bg-stone-50 border hairline">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[15px] text-ink">
                  {l.property_name} — Unit {l.unit_number}
                </div>
                <StatusBadge status={l.status} />
              </div>
              <div className="text-[13px] text-ink-secondary mt-1 tabular-nums">
                {formatShortDate(l.start_date)} to {formatShortDate(l.end_date)} · {formatUsd(l.monthly_rent_cents)}/mo
              </div>
              {l.status === 'active' && (
                <button
                  type="button"
                  onClick={() => setRenewLeaseId(l.id)}
                  className="mt-3 px-3 py-1.5 rounded-lg border hairline bg-white text-[12px] font-medium hover:bg-stone-100"
                >
                  Request lease renewal
                </button>
              )}
            </div>
          ))}

          <div className="pt-3 border-t hairline">
            <h3 className="text-[15px] font-semibold text-ink mb-2">Verified payment receipts</h3>
            <div className="space-y-2">
              {(paymentsQuery.data ?? []).map((pay) => (
                <div key={pay.id} className="flex items-center justify-between text-[13px] py-2 border-b hairline last:border-b-0">
                  <div>
                    <span className="font-mono font-medium text-ink">{pay.receipt_number}</span>
                    <span className="text-ink-muted ml-2">
                      {pay.property_name} · {pay.payment_type}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono tabular-nums font-medium">{formatUsd(pay.amount_cents)}</span>
                    <button
                      type="button"
                      onClick={() => setLatestReceipt(pay)}
                      className="text-[12px] text-forest hover:underline"
                    >
                      Receipt
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 bg-white rounded-xl border hairline p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-forest" strokeWidth={1.6} />
            <h2 className="text-[17px] font-semibold text-ink">Request a repair</h2>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              maintMutation.mutate();
            }}
            className="space-y-3 p-4 rounded-xl bg-stone-50 border hairline"
          >
            {activeLeases.length > 0 && (
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Leased unit</label>
                <select
                  value={effectiveUnitId}
                  onChange={(e) => setMntUnitId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
                >
                  {activeLeases.map((l) => (
                    <option key={l.unit_id} value={l.unit_id}>
                      {l.property_name} — Unit {l.unit_number}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Category</label>
                <select
                  value={mntCategory}
                  onChange={(e) => setMntCategory(e.target.value as typeof mntCategory)}
                  className="w-full px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
                >
                  <option value="plumbing">Plumbing</option>
                  <option value="electrical">Electrical</option>
                  <option value="hvac">Heating &amp; cooling</option>
                  <option value="appliance">Appliance</option>
                  <option value="structural">Doors &amp; windows</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Urgency</label>
                <select
                  value={mntPriority}
                  onChange={(e) => setMntPriority(e.target.value as typeof mntPriority)}
                  className="w-full px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <input
              type="text"
              required
              placeholder="Short summary (e.g. Hallway heater not warming)"
              value={mntTitle}
              onChange={(e) => setMntTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <textarea
              required
              rows={2}
              placeholder="Describe the issue and best access times"
              value={mntDesc}
              onChange={(e) => setMntDesc(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border hairline bg-white text-[13px]"
            />
            <button
              type="submit"
              disabled={!effectiveUnitId || maintMutation.isPending}
              className="px-4 py-2 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium"
            >
              {maintMutation.isPending ? 'Submitting...' : 'Submit repair ticket'}
            </button>
          </form>

          <div className="space-y-2.5">
            {(maintQuery.data ?? []).map((m) => (
              <div key={m.id} className="p-3.5 rounded-xl border hairline flex items-start justify-between gap-3">
                <div>
                  <div className="text-[14px] font-medium text-ink">{m.title}</div>
                  <div className="text-[12px] text-ink-muted">
                    {m.property_name} Unit {m.unit_number} · {m.category}
                  </div>
                  {m.resolution_notes && <div className="text-[12px] text-forest mt-1">{m.resolution_notes}</div>}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge status={m.status} />
                  <StatusBadge status={m.priority} />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t hairline">
            <h3 className="text-[15px] font-semibold text-ink mb-2">My documents</h3>
            <div className="space-y-2">
              {(docsQuery.data ?? []).map((doc) => (
                <div key={doc.id} className="flex items-center justify-between text-[13px]">
                  <span className="flex items-center gap-2 text-ink">
                    <FileText className="w-3.5 h-3.5 text-ink-muted" />
                    {doc.filename}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const d = await apiFetch<{ sandboxContent: string }>(`/documents/${doc.id}/download`);
                      setDocPreview(d.sandboxContent);
                    }}
                    className="text-[12px] text-forest hover:underline"
                  >
                    Open verified copy
                  </button>
                </div>
              ))}
            </div>
            {docPreview && (
              <pre className="mt-3 p-3 rounded-lg bg-stone-50 border hairline text-[11px] font-mono whitespace-pre-wrap">
                {docPreview}
              </pre>
            )}
          </div>
        </section>
      </div>

      {/* 2-Step Billing Confirmation Modal */}
      {payingItem && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-md w-full p-6 shadow-lg">
            <h3 className="text-[18px] font-semibold text-ink">Confirm payment</h3>
            <p className="text-[13px] text-ink-secondary mt-1">
              Review the itemized total below before authorizing your sandbox payment.
            </p>

            <div className="mt-4 p-4 rounded-xl bg-stone-50 border hairline space-y-2 text-[13px] tabular-nums">
              {payingItem.kind === 'rent' ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-ink-secondary">
                      Rent ({payingItem.row.property_name} Unit {payingItem.row.unit_number} · {payingItem.row.period_label})
                    </span>
                    <span className="font-mono">{formatUsd(payingItem.row.amount_due_cents)}</span>
                  </div>
                  {Number(payingItem.row.late_fee_cents) > 0 && (
                    <div className="flex justify-between text-terracotta">
                      <span>Late fee</span>
                      <span className="font-mono">{formatUsd(payingItem.row.late_fee_cents)}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex justify-between">
                  <span className="text-ink-secondary">
                    Security deposit ({payingItem.row.property_name} Unit {payingItem.row.unit_number})
                  </span>
                  <span className="font-mono">{formatUsd(payingItem.totalCents)}</span>
                </div>
              )}
              <div className="pt-2 border-t hairline flex justify-between font-semibold text-[15px] text-ink">
                <span>Total due now</span>
                <span className="font-mono">{formatUsd(payingItem.totalCents)}</span>
              </div>
            </div>

            {payMutation.error && (
              <div className="mt-3 p-3 rounded-lg bg-red-50 text-red-700 text-[13px]">
                {payMutation.error instanceof Error ? payMutation.error.message : 'Payment error'}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-[12px] font-medium text-ink-secondary mb-1">Payment method (sandbox)</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                >
                  <option value="ach_sandbox">ACH Bank Transfer (Sandbox)</option>
                  <option value="card_sandbox">Debit / Credit Card (Sandbox)</option>
                  <option value="wire_sandbox">Domestic Wire (Sandbox)</option>
                </select>
              </div>
              <label className="flex items-start gap-2 text-[13px] text-ink-secondary">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="mt-0.5 accent-forest"
                />
                <span>
                  I authorize this {formatUsd(payingItem.totalCents)} sandbox payment and request an official receipt.
                </span>
              </label>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPayingItem(null);
                  setConfirmChecked(false);
                }}
                className="px-4 py-2 rounded-lg border hairline text-[13px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!confirmChecked || payMutation.isPending}
                onClick={() => payMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest disabled:opacity-50 text-white text-[13px] font-medium"
              >
                <CheckCircle2 className="w-4 h-4" strokeWidth={1.6} />
                {payMutation.isPending ? 'Processing...' : `Confirm & pay ${formatUsd(payingItem.totalCents)}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lease Renewal Modal */}
      {renewLeaseId && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-sm w-full p-6 shadow-lg">
            <h3 className="text-[17px] font-semibold text-ink">Request lease renewal</h3>
            <p className="text-[13px] text-ink-secondary mt-1">Choose your preferred new lease end date.</p>
            <input
              type="date"
              value={renewEndDate}
              onChange={(e) => setRenewEndDate(e.target.value)}
              className="w-full mt-4 px-3 py-2 rounded-lg border hairline text-[14px]"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRenewLeaseId(null)} className="px-3 py-2 rounded-lg border hairline text-[13px]">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => renewMutation.mutate()}
                className="px-4 py-2 rounded-lg bg-forest text-white text-[13px] font-medium"
              >
                Send renewal request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TenantPage() {
  return (
    <AppShell
      title="My home & payments"
      subtitle="View your active lease, pay monthly rent with verified receipts, and track home repairs."
    >
      <RoleGate allowedRoles={['active_tenant']} workspaceName="Resident Portal">
        {() => <TenantPortal />}
      </RoleGate>
    </AppShell>
  );
}
