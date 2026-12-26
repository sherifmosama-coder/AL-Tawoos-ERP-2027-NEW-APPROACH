import React from 'react';

const WIDTH_CYCLE = ['w-20', 'w-36', 'w-24', 'w-16', 'w-28', 'w-14'];

/**
 * In-Tab Skeleton Loaders (#10):
 * Zero-layout-shift skeleton rows for data tables and KPI strips during Firestore loads.
 */
export function KpiStripSkeleton({ count = 4, className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`grid grid-cols-2 lg:grid-cols-4 gap-3 select-none pointer-events-none ${className}`}
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-xl bg-slate-50/80 border border-slate-200/80 p-3.5 space-y-2.5 animate-pulse"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="h-2.5 w-20 rounded bg-slate-200/80" />
            <div className="w-6 h-6 rounded-lg bg-slate-200/60" />
          </div>
          <div className="h-5 w-24 rounded-md bg-slate-200/90" />
        </div>
      ))}
    </div>
  );
}

export default function TableSkeletonRows({ rows = 5, columns = 5, className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100 select-none pointer-events-none ${className}`}
    >
      <div className="px-4 py-2.5 bg-slate-50/80 flex items-center justify-between gap-4">
        {Array.from({ length: columns }).map((_, colIdx) => (
          <div
            key={colIdx}
            className={`h-2.5 ${colIdx === 0 ? 'w-16' : 'w-20'} rounded bg-slate-200/80 animate-pulse`}
          />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div key={rowIdx} className="px-4 py-3 flex items-center justify-between gap-4 animate-pulse">
          {Array.from({ length: columns }).map((_, colIdx) => (
            <div
              key={colIdx}
              className={`h-3 rounded bg-slate-200/75 ${
                WIDTH_CYCLE[(rowIdx + colIdx) % WIDTH_CYCLE.length]
              } ${colIdx === columns - 1 ? 'ms-auto' : ''}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
