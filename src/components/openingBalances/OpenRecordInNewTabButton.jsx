import React from 'react';
import { ExternalLink } from 'lucide-react';
import { buildRecordDeepUrl } from '../../utils/urlRouting';

/**
 * Single-icon semantic link that opens a specific ERP record deep-link URL in a new browser tab.
 */
export default function OpenRecordInNewTabButton({
  tab,
  module = 'opening_balances',
  recordId,
  commentThreadId = '',
  subTab = '',
  isAr = true,
  className = '',
  title = '',
}) {
  if (!tab || !recordId) return null;

  const href = buildRecordDeepUrl({
    tab,
    module,
    recordId: String(recordId),
    commentThreadId: commentThreadId ? String(commentThreadId) : '',
    subTab: subTab ? String(subTab) : '',
    absolute: true,
  });

  const label = title || (isAr ? 'فتح السجل في تبويب جديد' : 'Open record in new tab');

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={label}
      aria-label={label}
      className={`p-1.5 rounded-lg text-slate-400 hover:text-brand-700 hover:bg-brand-50 transition inline-flex items-center justify-center shrink-0 ${className}`}
    >
      <ExternalLink className="w-3.5 h-3.5" />
    </a>
  );
}
