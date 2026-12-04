'use client';

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatUsd } from '@/lib/format';

export interface PropertyAnalyticsItem {
  property_id: string;
  name: string;
  city: string;
  occupancy_pct: number;
  gross_yield_pct: number;
  net_yield_pct: number;
  arrears_pct: number;
  maintenance_cost_cents: number;
  annual_noi_cents: number;
  estimated_valuation_cents: number;
}

export function PortfolioChart({
  properties,
  engine,
}: {
  properties: PropertyAnalyticsItem[];
  engine?: string;
}) {
  const chartData = properties.map((p) => ({
    name: p.name.split(' ').slice(0, 2).join(' '),
    occupancy: p.occupancy_pct,
    grossYield: p.gross_yield_pct,
  }));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 bg-white rounded-xl border hairline p-6">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h3 className="text-[16px] font-semibold text-ink">Occupancy and gross rental yield by property</h3>
            <p className="text-[13px] text-ink-secondary mt-0.5">
              Leased occupancy rate (bars) paired with annualized gross rental yield (line)
            </p>
          </div>
          {engine && (
            <span className="text-[11px] font-mono text-ink-muted bg-stone-100 px-2 py-1 rounded-md border hairline shrink-0">
              {engine === 'python_fastapi' ? 'FastAPI engine' : 'Verified analytics'}
            </span>
          )}
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(28, 25, 23, 0.08)" />
              <XAxis
                dataKey="name"
                tick={{ fill: '#57534E', fontSize: 12 }}
                axisLine={{ stroke: 'rgba(28, 25, 23, 0.12)' }}
                tickLine={false}
              />
              <YAxis
                yAxisId="left"
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fill: '#78716C', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={[0, 10]}
                tickFormatter={(v) => `${v}%`}
                tick={{ fill: '#78716C', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: 'rgba(28, 25, 23, 0.04)' }}
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: 'rgba(28, 25, 23, 0.12)',
                  borderRadius: '10px',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar
                yAxisId="left"
                dataKey="occupancy"
                name="Occupancy %"
                fill="#14532D"
                radius={[6, 6, 0, 0]}
                maxBarSize={42}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="grossYield"
                name="Gross yield %"
                stroke="#B45309"
                strokeWidth={2.5}
                dot={{ r: 4.5, fill: '#B45309', stroke: '#FFFFFF', strokeWidth: 1.5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="lg:col-span-5 bg-white rounded-xl border hairline p-6 flex flex-col justify-between">
        <div>
          <h3 className="text-[16px] font-semibold text-ink">Property valuation and income breakdown</h3>
          <p className="text-[13px] text-ink-secondary mt-0.5 mb-4">
            Blended estimate (5.5% cap rate &amp; 14.5x gross rent)
          </p>

          <div className="space-y-4">
            {properties.map((p) => (
              <div key={p.property_id} className="pb-3 border-b hairline last:border-b-0 last:pb-0">
                <div className="flex items-center justify-between text-[13px] mb-1.5">
                  <div>
                    <span className="font-medium text-ink">{p.name}</span>
                    <span className="text-ink-muted ml-2">{p.city}</span>
                  </div>
                  <span className="font-mono tabular-nums font-medium text-ink">
                    {formatUsd(p.estimated_valuation_cents)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-stone-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-forest transition-all"
                    style={{ width: `${Math.min(100, Math.max(4, p.occupancy_pct))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[12px] text-ink-muted mt-1.5 tabular-nums">
                  <span>Occupancy: {p.occupancy_pct}%</span>
                  <span>Annual NOI: {formatUsd(p.annual_noi_cents)}</span>
                  <span>Arrears: {p.arrears_pct}%</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
