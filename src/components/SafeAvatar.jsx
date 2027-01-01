import React from 'react';
import { Vault, Smartphone, Zap } from 'lucide-react';

const SIZE_CLASSES = {
  xs: { box: 'w-5 h-5 rounded-md', icon: 'h-3 w-3' },
  sm: { box: 'w-6 h-6 rounded-lg', icon: 'h-3.5 w-3.5' },
  md: { box: 'w-8 h-8 rounded-xl', icon: 'h-4 w-4' },
  lg: { box: 'w-11 h-11 rounded-2xl', icon: 'h-5 w-5' },
};

/**
 * Renders a cash safe's custom uploaded logo when available, falling back to
 * a crisp icon reflecting whether the safe is Physical, E-Wallet, or InstaPay.
 */
export default function SafeAvatar({ safe = {}, size = 'sm', className = '' }) {
  const dim = SIZE_CLASSES[size] || SIZE_CLASSES.sm;
  const logoUrl = String(safe?.logoDataUrl || '').trim();
  const safeType = safe?.safeType || (safe?.isVirtual ? 'e_wallet' : 'physical');

  if (logoUrl) {
    return (
      <span
        className={`inline-flex items-center justify-center overflow-hidden bg-white border border-slate-200 shrink-0 ${dim.box} ${className}`}
      >
        <img
          src={logoUrl}
          alt={safe?.nameEn || safe?.nameAr || safe?.id || 'Safe logo'}
          className="w-full h-full object-contain"
        />
      </span>
    );
  }

  if (safeType === 'instapay') {
    return (
      <span
        className={`inline-flex items-center justify-center bg-purple-50 text-purple-600 border border-purple-200/80 shrink-0 ${dim.box} ${className}`}
      >
        <Zap className={dim.icon} />
      </span>
    );
  }

  if (safeType === 'e_wallet') {
    return (
      <span
        className={`inline-flex items-center justify-center bg-amber-50 text-amber-600 border border-amber-200/80 shrink-0 ${dim.box} ${className}`}
      >
        <Smartphone className={dim.icon} />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center bg-brand-50 text-brand-600 border border-brand-200/70 shrink-0 ${dim.box} ${className}`}
    >
      <Vault className={dim.icon} />
    </span>
  );
}
