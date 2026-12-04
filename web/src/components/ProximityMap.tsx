'use client';

import { MapPin } from 'lucide-react';
import { formatUsd } from '@/lib/format';

export interface GeoPinItem {
  id: string;
  property_name: string;
  city: string;
  title: string;
  latitude: number;
  longitude: number;
  monthly_rent_cents: number;
  distance_km?: number;
}

export function ProximityMap({
  origin,
  listings,
  selectedId,
  onSelect,
}: {
  origin: { lat: number; lng: number; radiusKm: number };
  listings: GeoPinItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const width = 560;
  const height = 280;
  const allLats = [origin.lat, ...listings.map((l) => l.latitude)];
  const allLngs = [origin.lng, ...listings.map((l) => l.longitude)];
  const minLat = Math.min(...allLats) - 0.015;
  const maxLat = Math.max(...allLats) + 0.015;
  const minLng = Math.min(...allLngs) - 0.02;
  const maxLng = Math.max(...allLngs) + 0.02;

  const project = (lat: number, lng: number) => {
    const x = 44 + ((lng - minLng) / Math.max(0.01, maxLng - minLng)) * (width - 88);
    const y = height - 40 - ((lat - minLat) / Math.max(0.01, maxLat - minLat)) * (height - 80);
    return { x, y };
  };

  const center = project(origin.lat, origin.lng);

  return (
    <div className="bg-white rounded-xl border hairline p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <MapPin className="w-4 h-4 text-forest" strokeWidth={1.5} />
          Proximity map ({listings.length} active {listings.length === 1 ? 'match' : 'matches'} within {origin.radiusKm} km)
        </div>
        <span className="text-[11px] font-mono text-ink-muted tabular-nums">
          Origin {origin.lat.toFixed(2)}, {origin.lng.toFixed(2)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[220px] rounded-lg bg-stone-50 border hairline"
        role="img"
        aria-label="Property proximity coordinate map"
      >
        {/* Subtle architectural gridlines */}
        {[70, 140, 210].map((y) => (
          <line key={y} x1={0} y1={y} x2={width} y2={y} stroke="rgba(28,25,23,0.06)" />
        ))}
        {[140, 280, 420].map((x) => (
          <line key={x} x1={x} y1={0} x2={x} y2={height} stroke="rgba(28,25,23,0.06)" />
        ))}

        {/* Origin search center & radius indicator */}
        <circle cx={center.x} cy={center.y} r={88} fill="rgba(20, 83, 45, 0.05)" stroke="rgba(20, 83, 45, 0.25)" strokeDasharray="4 4" />
        <circle cx={center.x} cy={center.y} r={5} fill="#B45309" />
        <text x={center.x + 9} y={center.y + 4} fontSize={11} fill="#57534E">
          Search origin
        </text>

        {listings.map((item, idx) => {
          const pt = project(item.latitude, item.longitude);
          const isSelected = selectedId === item.id;
          // Spread co-located units horizontally/vertically so rent pills stay readable
          const priorSameSpot = listings
            .slice(0, idx)
            .filter((o) => Math.abs(o.latitude - item.latitude) < 0.02 && Math.abs(o.longitude - item.longitude) < 0.02)
            .length;
          const offsetX = priorSameSpot === 0 ? 0 : (priorSameSpot % 2 === 1 ? -46 : 46);
          const offsetY = priorSameSpot * -24;
          return (
            <g
              key={item.id}
              transform={`translate(${pt.x + offsetX}, ${pt.y + offsetY})`}
              onClick={() => onSelect(item.id)}
              className="cursor-pointer"
            >
              <rect
                x={-34}
                y={-26}
                width={68}
                height={20}
                rx={6}
                fill={isSelected ? '#14532D' : '#FFFFFF'}
                stroke={isSelected ? '#14532D' : 'rgba(28,25,23,0.2)'}
              />
              <text
                x={0}
                y={-12}
                textAnchor="middle"
                fontSize={10}
                fontWeight={500}
                fill={isSelected ? '#FFFFFF' : '#1C1917'}
              >
                {formatUsd(item.monthly_rent_cents).replace('.00', '')}
              </text>
              <circle r={4.5} fill={isSelected ? '#14532D' : '#1C1917'} stroke="#FFFFFF" strokeWidth={1.5} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
