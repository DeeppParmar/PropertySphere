'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, MessageSquare, Send } from 'lucide-react';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { RoleGate } from '@/components/RoleGate';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface InquiryRow {
  id: string;
  property_name: string;
  unit_number: string;
  listing_title: string;
  prospect_name: string;
  message: string;
  broker_reply: string | null;
  status: string;
}

interface VisitRow {
  id: string;
  property_name: string;
  unit_number: string;
  prospect_name: string;
  scheduled_at: string;
  notes: string | null;
  status: string;
}

interface AppRow {
  id: string;
  property_name: string;
  unit_number: string;
  applicant_name: string;
  monthly_income_cents: number;
  monthly_rent_cents: number;
  employment_status: string;
  status: string;
}

function BrokerWorkspace() {
  const queryClient = useQueryClient();
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);

  const inquiriesQuery = useQuery({ queryKey: ['broker-inq'], queryFn: () => apiFetch<InquiryRow[]>('/inquiries') });
  const visitsQuery = useQuery({ queryKey: ['broker-visits'], queryFn: () => apiFetch<VisitRow[]>('/visits') });
  const appsQuery = useQuery({ queryKey: ['broker-apps'], queryFn: () => apiFetch<AppRow[]>('/applications') });

  const replyMutation = useMutation({
    mutationFn: ({ id, reply }: { id: string; reply: string }) =>
      apiFetch(`/inquiries/${id}/reply`, {
        method: 'PATCH',
        body: JSON.stringify({ brokerReply: reply, status: 'responded' }),
      }),
    onSuccess: (_d, vars) => {
      setReplyDrafts((prev) => ({ ...prev, [vars.id]: '' }));
      setBanner('Reply sent to home seeker.');
      void queryClient.invalidateQueries({ queryKey: ['broker-inq'] });
    },
  });

  const visitStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'confirmed' | 'completed' | 'cancelled' }) =>
      apiFetch(`/visits/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setBanner('Tour status updated.');
      void queryClient.invalidateQueries({ queryKey: ['broker-visits'] });
    },
  });

  const forwardAppMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/applications/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'under_review',
          decisionNotes: 'Income and references pre-checked by broker; forwarded to property owner.',
        }),
      }),
    onSuccess: () => {
      setBanner('Application pre-screened and forwarded to the property owner for final decision.');
      void queryClient.invalidateQueries({ queryKey: ['broker-apps'] });
    },
  });

  const inquiries = inquiriesQuery.data ?? [];
  const visits = visitsQuery.data ?? [];
  const apps = appsQuery.data ?? [];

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
          <div className="text-[13px] text-ink-secondary">Open prospect questions</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {inquiries.filter((i) => i.status === 'open').length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">{inquiries.length} total inquiries</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Upcoming tours</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {visits.filter((v) => v.status === 'requested' || v.status === 'confirmed').length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Confirm or mark completed</div>
        </div>
        <div className="bg-white rounded-xl border hairline p-5">
          <div className="text-[13px] text-ink-secondary">Leads to pre-screen</div>
          <div className="text-[28px] font-semibold font-mono tabular-nums text-ink mt-1">
            {apps.filter((a) => a.status === 'submitted').length}
          </div>
          <div className="text-[12px] text-ink-muted mt-1">Owners make final lease approvals</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border hairline p-6 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-forest" strokeWidth={1.6} />
            <h2 className="text-[17px] font-semibold text-ink">Prospect inquiry inbox</h2>
          </div>

          <div className="space-y-3">
            {inquiries.map((inq) => (
              <div key={inq.id} className="p-4 rounded-xl bg-stone-50 border hairline space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[14px] text-ink">
                    {inq.prospect_name} · {inq.property_name} Unit {inq.unit_number}
                  </span>
                  <StatusBadge status={inq.status} />
                </div>
                <p className="text-[13px] text-ink-secondary">{inq.message}</p>
                {inq.broker_reply ? (
                  <div className="text-[13px] text-forest pt-2 border-t hairline">Replied: {inq.broker_reply}</div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = replyDrafts[inq.id]?.trim();
                      if (text) replyMutation.mutate({ id: inq.id, reply: text });
                    }}
                    className="flex gap-2 pt-1"
                  >
                    <input
                      type="text"
                      required
                      placeholder="Write a helpful reply..."
                      value={replyDrafts[inq.id] ?? ''}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [inq.id]: e.target.value }))}
                      className="flex-1 px-3 py-1.5 rounded-lg border hairline bg-white text-[13px]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Reply
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white rounded-xl border hairline p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-forest" strokeWidth={1.6} />
            <h2 className="text-[17px] font-semibold text-ink">Property tour schedule</h2>
          </div>

          <div className="space-y-3">
            {visits.map((v) => (
              <div key={v.id} className="p-4 rounded-xl bg-stone-50 border hairline">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[14px] text-ink">
                    {v.prospect_name} — {v.property_name} Unit {v.unit_number}
                  </span>
                  <StatusBadge status={v.status} />
                </div>
                <div className="text-[12px] text-ink-secondary mt-1 tabular-nums">
                  {formatShortDate(v.scheduled_at)} {v.notes ? `· ${v.notes}` : ''}
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {v.status === 'requested' && (
                    <button
                      type="button"
                      onClick={() => visitStatusMutation.mutate({ id: v.id, status: 'confirmed' })}
                      className="px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                    >
                      Confirm tour
                    </button>
                  )}
                  {v.status === 'confirmed' && (
                    <button
                      type="button"
                      onClick={() => visitStatusMutation.mutate({ id: v.id, status: 'completed' })}
                      className="px-3 py-1.5 rounded-lg bg-forest text-white text-[12px] font-medium"
                    >
                      Mark completed
                    </button>
                  )}
                  {(v.status === 'requested' || v.status === 'confirmed') && (
                    <button
                      type="button"
                      onClick={() => visitStatusMutation.mutate({ id: v.id, status: 'cancelled' })}
                      className="px-3 py-1.5 rounded-lg border hairline bg-white text-[12px] text-ink-secondary"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="bg-white rounded-xl border hairline p-6">
        <h2 className="text-[17px] font-semibold text-ink mb-3">Application pre-screening pipeline</h2>
        <div className="space-y-3">
          {apps.map((app) => (
            <div key={app.id} className="p-4 rounded-xl bg-stone-50 border hairline flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[14px] text-ink">
                    {app.applicant_name} · {app.property_name} Unit {app.unit_number}
                  </span>
                  <StatusBadge status={app.status} />
                </div>
                <div className="text-[12px] text-ink-secondary mt-1 tabular-nums">
                  {app.employment_status} · Income {formatUsd(app.monthly_income_cents)}/mo (Rent{' '}
                  {formatUsd(app.monthly_rent_cents)}/mo)
                </div>
              </div>
              {app.status === 'submitted' && (
                <button
                  type="button"
                  onClick={() => forwardAppMutation.mutate(app.id)}
                  className="px-3.5 py-2 rounded-lg bg-forest text-white text-[12px] font-medium"
                >
                  Pre-screen &amp; forward to owner
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function BrokerPage() {
  return (
    <AppShell
      title="Broker CRM & showings"
      subtitle="Answer home seeker questions, confirm building tours, and pre-qualify applications for property owners."
    >
      <RoleGate allowedRoles={['broker']} workspaceName="Broker CRM">
        {() => <BrokerWorkspace />}
      </RoleGate>
    </AppShell>
  );
}
