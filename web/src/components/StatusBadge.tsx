'use client';

const TONE_MAP: Record<string, string> = {
  active: 'bg-forest-soft text-forest border-forest/20',
  paid: 'bg-forest-soft text-forest border-forest/20',
  confirmed: 'bg-forest-soft text-forest border-forest/20',
  approved: 'bg-forest-soft text-forest border-forest/20',
  resolved: 'bg-forest-soft text-forest border-forest/20',
  available: 'bg-forest-soft text-forest border-forest/20',
  completed: 'bg-forest-soft text-forest border-forest/20',
  held: 'bg-forest-soft text-forest border-forest/20',
  responded: 'bg-forest-soft text-forest border-forest/20',

  pending_signature: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  overdue: 'bg-red-50 text-red-700 border-red-200',
  urgent: 'bg-red-50 text-red-700 border-red-200',
  high: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  due: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  reserved: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  under_review: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  in_progress: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  renewal_requested: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  maintenance: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  requested: 'bg-terracotta-soft text-terracotta border-terracotta/25',
  open: 'bg-stone-100 text-ink border-stone-200',
  submitted: 'bg-stone-100 text-ink border-stone-200',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = TONE_MAP[status] ?? 'bg-stone-100 text-ink-secondary border-stone-200';
  const label = status.replace(/_/g, ' ');
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md border text-[12px] font-medium capitalize ${cls}`}>
      {label}
    </span>
  );
}
