'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCircle2, FileText, MapPin, MessageSquare, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ProximityMap } from '@/components/ProximityMap';
import { StatusBadge } from '@/components/StatusBadge';
import { apiFetch, loginWithEmail, readSession, type AuthSession } from '@/lib/api';
import { formatShortDate, formatUsd } from '@/lib/format';

interface ListingItem {
  id: string;
  unit_id: string;
  property_id: string;
  property_name: string;
  address_line: string;
  city: string;
  state: string;
  title: string;
  description: string;
  monthly_rent_cents: number;
  deposit_cents: number;
  available_from: string;
  min_lease_months: number;
  bedrooms: number;
  bathrooms: number;
  area_sqft: number;
  amenities: string[];
  latitude: number;
  longitude: number;
  broker_name: string;
  distance_km?: number;
}

const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  All: { lat: 30.26, lng: -97.75 },
  Austin: { lat: 30.26, lng: -97.75 },
  Denver: { lat: 39.75, lng: -105.0 },
  Seattle: { lat: 47.66, lng: -122.38 },
};

export default function HomePage() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [city, setCity] = useState('All');
  const [minBedrooms, setMinBedrooms] = useState('');
  const [maxRentUsd, setMaxRentUsd] = useState('');
  const [radiusKm, setRadiusKm] = useState(5000);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeAction, setActiveAction] = useState<'inquiry' | 'visit' | 'apply' | null>(null);

  const [inquiryMsg, setInquiryMsg] = useState('');
  const [visitDate, setVisitDate] = useState('2026-12-20T14:00');
  const [visitNotes, setVisitNotes] = useState('');
  const [incomeUsd, setIncomeUsd] = useState('8500');
  const [employment, setEmployment] = useState('Full-time Product Designer');
  const [moveIn, setMoveIn] = useState('2027-01-01');
  const [leaseMonths, setLeaseMonths] = useState('12');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setSession(readSession());
    const sync = () => setSession(readSession());
    window.addEventListener('ps-session-change', sync);
    return () => window.removeEventListener('ps-session-change', sync);
  }, []);

  const origin = CITY_CENTERS[city] ?? CITY_CENTERS.All;

  const listingsQuery = useQuery({
    queryKey: ['public-listings', city, minBedrooms, maxRentUsd, radiusKm],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (city !== 'All') qs.set('city', city);
      if (minBedrooms) qs.set('minBedrooms', minBedrooms);
      if (maxRentUsd) qs.set('maxRentCents', String(Math.round(Number(maxRentUsd) * 100)));
      const geoQs = new URLSearchParams({
        lat: String(origin.lat),
        lng: String(origin.lng),
        radiusKm: String(city === 'All' ? 5000 : radiusKm),
      });
      if (city !== 'All') geoQs.set('city', city);
      if (minBedrooms) geoQs.set('minBedrooms', minBedrooms);
      if (maxRentUsd) geoQs.set('maxRentCents', String(Math.round(Number(maxRentUsd) * 100)));

      const [baseListings, geo] = await Promise.all([
        apiFetch<ListingItem[]>(`/listings?${qs.toString()}`, { token: null }),
        apiFetch<{
          results: Array<{ id: string; distance_km: number }>;
          engine: string;
        }>(`/listings/search/geo?${geoQs.toString()}`, { token: null }),
      ]);

      const distMap = new Map(geo.results.map((r) => [r.id, r.distance_km]));
      const merged = baseListings
        .filter((l) => distMap.has(l.id))
        .map((l) => ({ ...l, distance_km: distMap.get(l.id) }));
      return { items: merged, engine: geo.engine };
    },
  });

  const listings = listingsQuery.data?.items ?? [];
  const selectedListing = listings.find((l) => l.id === selectedId) ?? listings[0] ?? null;

  async function ensureProspectSession(): Promise<boolean> {
    if (session && (session.user.role === 'prospective_tenant' || session.user.role === 'active_tenant')) {
      return true;
    }
    if (!session) {
      const logged = await loginWithEmail('prospect@propertysphere.local', 'DemoPass123!');
      setSession(logged);
      return true;
    }
    setFeedback({
      tone: 'err',
      text: 'Switch to the Home Seeker demo role in the top bar to submit inquiries, book visits, or apply.',
    });
    return false;
  }

  const inquiryMutation = useMutation({
    mutationFn: async () => {
      const ok = await ensureProspectSession();
      if (!ok || !selectedListing) throw new Error('Select a listing as a Home Seeker first');
      return apiFetch('/inquiries', {
        method: 'POST',
        body: JSON.stringify({
          listingId: selectedListing.id,
          message: inquiryMsg,
          preferredMoveIn: moveIn,
        }),
      });
    },
    onSuccess: () => {
      setInquiryMsg('');
      setActiveAction(null);
      setFeedback({ tone: 'ok', text: 'Your question was sent to the listing broker.' });
      void queryClient.invalidateQueries({ queryKey: ['my-inquiries'] });
    },
    onError: (err) => setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Unable to send inquiry' }),
  });

  const visitMutation = useMutation({
    mutationFn: async () => {
      const ok = await ensureProspectSession();
      if (!ok || !selectedListing) throw new Error('Select a listing as a Home Seeker first');
      return apiFetch('/visits', {
        method: 'POST',
        body: JSON.stringify({
          listingId: selectedListing.id,
          scheduledAt: new Date(visitDate).toISOString(),
          notes: visitNotes,
        }),
      });
    },
    onSuccess: () => {
      setVisitNotes('');
      setActiveAction(null);
      setFeedback({ tone: 'ok', text: 'Tour request submitted. The broker will confirm your time slot.' });
      void queryClient.invalidateQueries({ queryKey: ['my-visits'] });
    },
    onError: (err) => setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Unable to book tour' }),
  });

  const applyMutation = useMutation({
    mutationFn: async () => {
      const ok = await ensureProspectSession();
      if (!ok || !selectedListing) throw new Error('Select a listing as a Home Seeker first');
      return apiFetch('/applications', {
        method: 'POST',
        body: JSON.stringify({
          listingId: selectedListing.id,
          monthlyIncomeCents: Math.round(Number(incomeUsd) * 100),
          employmentStatus: employment,
          householdSize: 1,
          desiredMoveIn: moveIn,
          leaseMonths: Number(leaseMonths),
          idempotencyKey: `ui_${selectedListing.id}_${Date.now()}`,
        }),
      });
    },
    onSuccess: () => {
      setActiveAction(null);
      setFeedback({
        tone: 'ok',
        text: 'Rental application submitted. Track approval and lease signature under My applications.',
      });
      void queryClient.invalidateQueries({ queryKey: ['my-applications'] });
    },
    onError: (err) => setFeedback({ tone: 'err', text: err instanceof Error ? err.message : 'Unable to submit application' }),
  });

  return (
    <AppShell
      title="Find your next home"
      subtitle="Search verified rental residences, explore nearby neighborhoods, book a tour, and apply online."
    >
      <section className="bg-white rounded-xl border hairline p-4 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-[12px] font-medium text-ink-secondary mb-1">City</label>
            <select
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setRadiusKm(e.target.value === 'All' ? 5000 : 25);
              }}
              className="w-full px-3 py-2 rounded-lg border hairline bg-stone-50 text-[14px]"
            >
              <option value="All">All cities</option>
              <option value="Austin">Austin, TX</option>
              <option value="Denver">Denver, CO</option>
              <option value="Seattle">Seattle, WA</option>
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-secondary mb-1">Bedrooms</label>
            <select
              value={minBedrooms}
              onChange={(e) => setMinBedrooms(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border hairline bg-stone-50 text-[14px]"
            >
              <option value="">Any bedrooms</option>
              <option value="1">1+ bedrooms</option>
              <option value="2">2+ bedrooms</option>
              <option value="3">3+ bedrooms</option>
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-secondary mb-1">Max monthly rent ($)</label>
            <input
              type="number"
              min={500}
              step={100}
              placeholder="e.g. 3000"
              value={maxRentUsd}
              onChange={(e) => setMaxRentUsd(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border hairline bg-stone-50 text-[14px] tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-secondary mb-1">
              Distance radius ({city === 'All' ? 'All metros' : `${radiusKm} km`})
            </label>
            <input
              type="range"
              min={5}
              max={100}
              disabled={city === 'All'}
              value={city === 'All' ? 50 : radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              className="w-full accent-forest"
            />
          </div>
          <div className="flex items-center gap-2 text-[13px] text-ink-secondary pb-2">
            <Search className="w-4 h-4 text-forest" strokeWidth={1.5} />
            <span className="tabular-nums font-medium text-ink">{listings.length}</span> homes available
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`mb-6 p-3.5 rounded-xl border text-[13px] flex items-center justify-between ${
            feedback.tone === 'ok'
              ? 'bg-forest-soft text-forest border-forest/20'
              : 'bg-terracotta-soft text-terracotta border-terracotta/25'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[12px] underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <ProximityMap
            origin={{ lat: origin.lat, lng: origin.lng, radiusKm: city === 'All' ? 5000 : radiusKm }}
            listings={listings}
            selectedId={selectedListing?.id ?? null}
            onSelect={(id) => {
              setSelectedId(id);
              setActiveAction(null);
            }}
          />

          <div className="space-y-3">
            {listingsQuery.isLoading ? (
              <div className="bg-white rounded-xl border hairline p-6 text-[14px] text-ink-secondary">
                Searching available rentals...
              </div>
            ) : listings.length === 0 ? (
              <div className="bg-white rounded-xl border hairline p-6 text-[14px] text-ink-secondary">
                No listings match these filters. Try clearing max rent or switching to All cities.
              </div>
            ) : (
              listings.map((item) => {
                const isSelected = selectedListing?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setActiveAction(null);
                    }}
                    className={`w-full text-left bg-white rounded-xl border p-5 transition-colors ${
                      isSelected ? 'border-forest ring-1 ring-forest/20' : 'hairline hover:bg-stone-50/70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-[12px] font-medium text-forest">
                          {item.property_name} · {item.city}, {item.state}
                        </div>
                        <h2 className="text-[16px] font-semibold text-ink mt-0.5">{item.title}</h2>
                      </div>
                      <div className="text-right">
                        <div className="text-[17px] font-semibold text-ink font-mono tabular-nums">
                          {formatUsd(item.monthly_rent_cents)}
                          <span className="text-[12px] font-sans font-normal text-ink-muted">/mo</span>
                        </div>
                        {item.distance_km !== undefined && city !== 'All' && (
                          <div className="text-[11px] font-mono text-ink-muted tabular-nums">
                            {item.distance_km} km away
                          </div>
                        )}
                      </div>
                    </div>

                    <p className="text-[13px] text-ink-secondary mt-2 line-clamp-2">{item.description}</p>

                    <div className="flex flex-wrap items-center gap-3 mt-3 text-[12px] text-ink-muted tabular-nums">
                      <span>{item.bedrooms} bed</span>
                      <span>·</span>
                      <span>{item.bathrooms} bath</span>
                      <span>·</span>
                      <span>{item.area_sqft.toLocaleString()} sq ft</span>
                      <span>·</span>
                      <span>Available {formatShortDate(item.available_from)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <aside className="lg:col-span-5 bg-white rounded-xl border hairline p-6 sticky top-24">
          {selectedListing ? (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-mono text-ink-muted">{selectedListing.property_name}</span>
                <StatusBadge status="available" />
              </div>
              <h2 className="text-[20px] font-semibold text-ink mt-1">{selectedListing.title}</h2>
              <p className="text-[13px] text-ink-secondary mt-1 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                {selectedListing.address_line}, {selectedListing.city}, {selectedListing.state}
              </p>

              <div className="grid grid-cols-3 gap-3 my-4 p-3.5 rounded-xl bg-stone-50 border hairline tabular-nums">
                <div>
                  <div className="text-[11px] text-ink-muted">Monthly rent</div>
                  <div className="text-[15px] font-semibold font-mono text-ink">
                    {formatUsd(selectedListing.monthly_rent_cents)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-ink-muted">Security deposit</div>
                  <div className="text-[15px] font-semibold font-mono text-ink">
                    {formatUsd(selectedListing.deposit_cents)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-ink-muted">Min lease</div>
                  <div className="text-[15px] font-semibold font-mono text-ink">
                    {selectedListing.min_lease_months} mo
                  </div>
                </div>
              </div>

              <p className="text-[14px] text-ink-secondary leading-relaxed">{selectedListing.description}</p>

              <div className="flex flex-wrap gap-1.5 mt-4">
                {(selectedListing.amenities ?? []).map((a) => (
                  <span key={a} className="px-2.5 py-1 rounded-md bg-stone-100 text-[12px] text-ink-secondary">
                    {a}
                  </span>
                ))}
              </div>

              <div className="text-[12px] text-ink-muted mt-4 pt-3 border-t hairline">
                Listed by broker <span className="font-medium text-ink">{selectedListing.broker_name}</span>
              </div>

              <div className="grid grid-cols-3 gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setActiveAction(activeAction === 'inquiry' ? null : 'inquiry')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border hairline text-[13px] font-medium hover:bg-stone-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.5} />
                  Ask
                </button>
                <button
                  type="button"
                  onClick={() => setActiveAction(activeAction === 'visit' ? null : 'visit')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border hairline text-[13px] font-medium hover:bg-stone-50"
                >
                  <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} />
                  Tour
                </button>
                <button
                  type="button"
                  onClick={() => setActiveAction(activeAction === 'apply' ? null : 'apply')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium"
                >
                  <FileText className="w-3.5 h-3.5" strokeWidth={1.5} />
                  Apply
                </button>
              </div>

              {activeAction === 'inquiry' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    inquiryMutation.mutate();
                  }}
                  className="mt-4 pt-4 border-t hairline space-y-3"
                >
                  <label className="block text-[13px] font-medium text-ink">Message to broker</label>
                  <textarea
                    required
                    rows={3}
                    value={inquiryMsg}
                    onChange={(e) => setInquiryMsg(e.target.value)}
                    placeholder="Ask about parking, utilities, or move-in flexibility"
                    className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                  />
                  <button
                    type="submit"
                    disabled={inquiryMutation.isPending}
                    className="w-full py-2 rounded-lg bg-forest text-white text-[13px] font-medium"
                  >
                    {inquiryMutation.isPending ? 'Sending...' : 'Send question'}
                  </button>
                </form>
              )}

              {activeAction === 'visit' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    visitMutation.mutate();
                  }}
                  className="mt-4 pt-4 border-t hairline space-y-3"
                >
                  <label className="block text-[13px] font-medium text-ink">Preferred tour date &amp; time</label>
                  <input
                    type="datetime-local"
                    required
                    value={visitDate}
                    onChange={(e) => setVisitDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                  />
                  <input
                    type="text"
                    placeholder="Notes (optional)"
                    value={visitNotes}
                    onChange={(e) => setVisitNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                  />
                  <button
                    type="submit"
                    disabled={visitMutation.isPending}
                    className="w-full py-2 rounded-lg bg-forest text-white text-[13px] font-medium"
                  >
                    {visitMutation.isPending ? 'Scheduling...' : 'Request site visit'}
                  </button>
                </form>
              )}

              {activeAction === 'apply' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyMutation.mutate();
                  }}
                  className="mt-4 pt-4 border-t hairline space-y-3"
                >
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-ink mb-1">Monthly income ($)</label>
                      <input
                        type="number"
                        required
                        min={500}
                        value={incomeUsd}
                        onChange={(e) => setIncomeUsd(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-ink mb-1">Lease term (months)</label>
                      <input
                        type="number"
                        required
                        min={selectedListing.min_lease_months}
                        max={60}
                        value={leaseMonths}
                        onChange={(e) => setLeaseMonths(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-ink mb-1">Employment / role</label>
                    <input
                      type="text"
                      required
                      value={employment}
                      onChange={(e) => setEmployment(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-ink mb-1">Desired move-in date</label>
                    <input
                      type="date"
                      required
                      value={moveIn}
                      onChange={(e) => setMoveIn(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border hairline text-[13px]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={applyMutation.isPending}
                    className="w-full py-2.5 rounded-lg bg-forest hover:bg-forest-hover text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" strokeWidth={1.6} />
                    {applyMutation.isPending ? 'Submitting...' : 'Submit rental application'}
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="text-[14px] text-ink-secondary">Select a listing on the left to inspect unit details.</div>
          )}
        </aside>
      </div>
    </AppShell>
  );
}
