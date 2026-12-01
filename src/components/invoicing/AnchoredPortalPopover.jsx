import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Viewport-clamped Portal Popover.
 * Renders directly into `document.body` so ancestor `overflow:hidden` containers never clip it,
 * and clamps horizontally & vertically within `[12px, window.innerWidth - 12px]` / `[12px, window.innerHeight - 12px]`.
 */
export default function AnchoredPortalPopover({
  isOpen,
  anchorRef,
  children,
  preferredAlign = 'auto', // 'auto' | 'start' | 'end'
  preferredSide = 'bottom', // 'bottom' | 'top'
  offsetPx = 6,
  marginPx = 12,
  zIndexClass = 'z-[95]',
  className = '',
  dir = undefined,
}) {
  const popoverRef = useRef(null);
  const [coords, setCoords] = useState({
    top: -9999,
    left: -9999,
    maxHeight: undefined,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return undefined;
    }

    const updatePosition = () => {
      const anchorEl = anchorRef?.current;
      const popEl = popoverRef.current;
      if (!anchorEl || !popEl) return;

      const anchorRect = anchorEl.getBoundingClientRect();
      const popRect = popEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popW = Math.min(popRect.width || 280, vw - marginPx * 2);
      const popH = popRect.height || 200;

      // Determine RTL if auto-aligning
      const isRtl =
        (dir && dir === 'rtl') ||
        (typeof document !== 'undefined' &&
          (document.documentElement.dir === 'rtl' || document.body.dir === 'rtl'));

      let rawLeft;
      if (preferredAlign === 'end') {
        rawLeft = isRtl ? anchorRect.left : anchorRect.right - popW;
      } else if (preferredAlign === 'start') {
        rawLeft = isRtl ? anchorRect.right - popW : anchorRect.left;
      } else {
        // Smart align: prefer aligning end toward viewport center if anchor is near right edge
        const alignRightEdge = anchorRect.left + popW > vw - marginPx;
        rawLeft = alignRightEdge ? anchorRect.right - popW : anchorRect.left;
      }

      const clampedLeft = Math.max(marginPx, Math.min(rawLeft, vw - popW - marginPx));

      const spaceBelow = vh - anchorRect.bottom - offsetPx - marginPx;
      const spaceAbove = anchorRect.top - offsetPx - marginPx;

      let placeAbove = preferredSide === 'top';
      if (preferredSide === 'bottom' && popH > spaceBelow && spaceAbove > spaceBelow) {
        placeAbove = true;
      } else if (preferredSide === 'top' && popH > spaceAbove && spaceBelow > spaceAbove) {
        placeAbove = false;
      }

      const availableH = Math.max(160, placeAbove ? spaceAbove : spaceBelow);
      const effectiveH = Math.min(popH, availableH);

      let rawTop = placeAbove
        ? anchorRect.top - offsetPx - effectiveH
        : anchorRect.bottom + offsetPx;

      const clampedTop = Math.max(marginPx, Math.min(rawTop, vh - effectiveH - marginPx));

      setCoords({
        top: clampedTop,
        left: clampedLeft,
        maxHeight: popH > availableH ? availableH : undefined,
        ready: true,
      });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, anchorRef, preferredAlign, preferredSide, offsetPx, marginPx, dir]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={popoverRef}
      data-anchored-popover="true"
      dir={dir}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        maxHeight: coords.maxHeight ? `${coords.maxHeight}px` : undefined,
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
      className={`${zIndexClass} ${coords.maxHeight ? 'overflow-y-auto' : ''} ${className}`}
    >
      {children}
    </div>,
    document.body
  );
}
