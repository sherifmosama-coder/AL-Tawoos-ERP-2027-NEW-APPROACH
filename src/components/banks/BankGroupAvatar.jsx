import React, { useState, useEffect } from 'react';
import { resolveBankGroupBrand } from '../../utils/bankEngine';

const SIZE_MAP = {
  xs: { box: 'w-6 h-6 rounded-lg', text: 'text-[10px]' },
  sm: { box: 'w-8 h-8 rounded-xl', text: 'text-[10px]' },
  md: { box: 'w-10 h-10 rounded-2xl', text: 'text-[11px]' },
  lg: { box: 'w-12 h-12 rounded-2xl', text: 'text-xs' },
};

/**
 * Displays a bank group's uploaded logo inside a themed frame, falling back cleanly
 * to a styled monogram badge matching the bank group's color scheme.
 */
export default function BankGroupAvatar({
  bankGroup = 'OTHER',
  bankConfig = {},
  brandOverride = null,
  size = 'md',
  className = '',
}) {
  const brand = brandOverride || resolveBankGroupBrand(bankGroup, bankConfig);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [brand.logoDataUrl]);

  const dims = SIZE_MAP[size] || SIZE_MAP.md;
  const showImage = Boolean(brand.logoDataUrl) && !imgError;

  return (
    <div
      style={{
        backgroundColor: showImage ? '#ffffff' : brand.secondaryColor,
        borderColor: brand.primaryColor,
        color: brand.textColor,
      }}
      className={`${dims.box} border flex items-center justify-center shrink-0 overflow-hidden shadow-2xs select-none ${className}`}
      title={brand.code}
    >
      {showImage ? (
        <img
          src={brand.logoDataUrl}
          alt={brand.code}
          onError={() => setImgError(true)}
          className="w-full h-full object-contain p-1"
        />
      ) : (
        <span className={`${dims.text} font-black font-mono tracking-tight leading-none text-center px-0.5`}>
          {brand.shortMark}
        </span>
      )}
    </div>
  );
}
