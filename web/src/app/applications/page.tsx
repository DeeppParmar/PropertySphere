'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileSignature } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, readSession, writeSession } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface AppRow {
  id: string;
  listing_title: string;
  property_name: string;
  unit_number: string;
  monthly_rent_cents: number;
  deposit_cents: number;
  desired_move_in: string;
  lease_months: number;
  status: string;
  decision_notes: string | null;
  lease_id: string | null;
  lease_status: string | null;
  e_sign_status: string | null;
}

interface InquiryRow {
  id: string;
  listing_title: string;
  property_name: string;
  message: string;
  broker_reply: string | null;
  status: string;
}

interface VisitRow {
  id: string;
  listing_title: string;
  property_name: string;
  scheduled_at: string;
  status: string;
}

function ApplicationsBoard() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [signingLeaseId, setSigningLeaseId] = useState<string | null>(null);
  const [signerName, setSignerName] = useState('Maya Lin');
  const [consentChecked, setConsentChecked] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const appsQuery = useQuery({
    queryKey: ['my-applications'],
    queryFn: () => apiFetch<AppRow[]>('/applications'),
  });
  const inquiriesQuery = useQuery({
    queryKey: ['my-inquiries'],
    queryFn: () => apiFetch<InquiryRow[]>('/inquiries'),
  });
  const visitsQuery = useQuery({
    queryKey: ['my-visits'],
    queryFn: () => apiFetch<VisitRow[]>('/visits'),
  });

  const signMutation = useMutation({
    mutationFn: async () => {
      if (!signingLeaseId) throw new Error('No lease selected');
      return apiFetch<{ lease: { id: string; status: string }; sandboxNotice: string }>(
        `/leases/${signingLeaseId}/sign`,
        {
          method: 'POST',
          body: JSON.stringify({ signedByName: signerName, acceptSandboxTerms: true }),
        }
      );
    },
    onSuccess: () => {
      setSigningLeaseId(null);
      setConsentChecked(false);
      setFeedback('Lease signed and activated. Your account now includes Resident access.');
      const cur = readSession();
      if (cur && cur.user.role === 'prospective_tenant') {
        writeSession({ ...cur, user: { ...cur.user, role: 'active_tenant' } });
      }
      void queryClient.invalidateQueries({ queryKey: ['my-applications'] });
    },
  });

  const cancelVisitMutation = useMutation({
    mutationFn: (visitId: string) =>
      apiFetch(`/visits/${visitId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'cancelled' }),
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['my-visits'] }),
  });

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-4 rounded-xl bg-forest-soft border border-forest/20 text-forest text-[14px] flex items-center justify-between">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => router.push('/tenant')}
            className="px-3 py-1.5 rounded-lg bg-forest text-white text-[13px] font-medium"
          >
            Open Resident home
          </button>
        </div>
      )}

      <section className="bg-white rounded-xl border hairline p-6">
        <h2 className="text-[17px] font-semibold text-ink mb-4">Rental applications &amp; lease sign-off</h2>
        <div className="space-y-3">
          {(appsQuery.data ?? []).map((app) => (
            <div key={app.id} className="p-4 rounded-xl bg-stone-50 border hairline flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[15px] text-ink">
                    {app.property_name} — Unit {app.unit_number}
                  </span>
                  <StatusBadge status={app.status} />
                  {app.lease_status && <StatusBadge status={app.lease_status} />}
                </div>
                <div className="text-[13px] text-ink-secondary mt-1 tabular-nums">
                  {app.listing_title} · {formatUsd(app.monthly_rent_cents)}/mo · Move-in {formatShortDate(app.desired_move_in)} ({app.lease_months} mo)
                </div>
                {app.decision_notes && (
                  <p className="text-[12px] text-ink-muted mt-1">{app.decision_notes}</p>
                )}
              </div>

              {app.lease_id && app.lease_status === 'pending_signature' && (
                <button
                  type="button"
                  onClick={() => setSigningLeaseId(app.lease_id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium"
                >
                  <FileSignature className="w-4 h-4" strokeWidth={1.5} />
                  Review &amp; sign lease
                </button>
              )}
            </div>
          ))}
          {appsQuery.data?.length === 0 && (
            <p className="text-[14px] text-ink-secondary">No applications submitted yet.</p>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border hairline p-6">
          <h2 className="text-[16px] font-semibold text-ink mb-4">Scheduled property tours</h2>
          <div className="space-y-3">
            {(visitsQuery.data ?? []).map((v) => (
              <div key={v.id} className="p-3.5 rounded-xl bg-stone-50 border hairline flex items-center justify-between gap-3">
                <div>
                  <div className="text-[14px] font-medium text-ink">{v.property_name}</div>
                  <div className="text-[12px] text-ink-secondary mt-0.5 tabular-nums">
                    {formatShortDate(v.scheduled_at)} · {v.listing_title}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={v.status} />
                  {v.status === 'requested' && (
                    <button
                      type="button"
                      onClick={() => cancelVisitMutation.mutate(v.id)}
                      className="text-[12px] text-ink-muted hover:text-ink underline"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white rounded-xl border hairline p-6">
          <h2 className="text-[16px] font-semibold text-ink mb-4">Broker inquiries</h2>
          <div className="space-y-3">
            {(inquiriesQuery.data ?? []).map((inq) => (
              <div key={inq.id} className="p-3.5 rounded-xl bg-stone-50 border hairline">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[13px] font-medium text-ink">{inq.property_name}</span>
                  <StatusBadge status={inq.status} />
                </div>
                <p className="text-[13px] text-ink-secondary">{inq.message}</p>
                {inq.broker_reply && (
                  <div className="mt-2 pt-2 border-t hairline text-[13px] text-forest">
                    Broker reply: {inq.broker_reply}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {signingLeaseId && (
        <div className="fixed inset-0 z-50 bg-ink/35 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border hairline max-w-md w-full p-6 shadow-lg">
            <h3 className="text-[18px] font-semibold text-ink">Sandbox e-signature</h3>
            <p className="text-[13px] text-ink-secondary mt-1">
              Signing activates your lease and moves the unit from reserved to occupied. Non-legally-binding sandbox signature.
            </p>
            {signMutation.error && (
              <div className="mt-3 p-3 rounded-lg bg-red-50 text-red-700 text-[13px]">
                {signMutation.error instanceof Error ? signMutation.error.message : 'Unable to sign'}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                signMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div>
                <label className="block text-[13px] font-medium text-ink mb-1">Type full legal name to sign</label>
                <input
                  type="text"
                  required
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border hairline text-[14px]"
                />
              </div>
              <label className="flex items-start gap-2 text-[13px] text-ink-secondary">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 accent-forest"
                />
                <span>I confirm this sandbox lease agreement and accept the monthly rent and deposit schedule.</span>
              </label>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSigningLeaseId(null)}
                  className="px-4 py-2 rounded-lg border hairline text-[13px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!consentChecked || signMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest disabled:opacity-50 text-white text-[13px] font-medium"
                >
                  <CheckCircle2 className="w-4 h-4" strokeWidth={1.6} />
                  {signMutation.isPending ? 'Activating...' : 'Sign & activate lease'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ApplicationsPage() {
  return (
    <AppShell
      title="My applications & tours"
      subtitle="Track rental applications, broker responses, scheduled property visits, and lease sign-offs."
    >
      <RoleGate allowedRoles={['prospective_tenant', 'active_tenant']} workspaceName="Applications Portal">
        {() => <ApplicationsBoard />}
      </RoleGate>
    </AppShell>
  );
}
