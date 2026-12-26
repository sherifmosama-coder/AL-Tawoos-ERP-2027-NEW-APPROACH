import React from 'react';
import HairlineEmptyState from './HairlineEmptyState';

/**
 * ResponsiveDataView (#5):
 * Renders a dense desktop table on `md+` screens and stacked touch-friendly cards
 * on mobile phones (`< md`), with unified loading and branded hairline empty states.
 */
export default function ResponsiveDataView({
  items = [],
  renderTable,
  renderCard,
  emptyState = undefined,
  isLoading = false,
  loadingState = null,
  cardListClassName = 'space-y-2.5',
  isAr = false,
  className = '',
}) {
  if (isLoading) {
    return <div className={className}>{loadingState}</div>;
  }

  if (!Array.isArray(items) || items.length === 0) {
    return (
      <div className={className}>
        {emptyState !== undefined ? emptyState : <HairlineEmptyState compact isAr={isAr} />}
      </div>
    );
  }

  return (
    <div className={className}>
      {/* Desktop / Tablet Table */}
      <div className="hidden md:block">{renderTable ? renderTable(items) : null}</div>

      {/* Mobile Phone Cards */}
      <div className={`md:hidden ${cardListClassName}`}>
        {renderCard
          ? items.map((item, idx) => (
              <React.Fragment key={item?.id ?? idx}>{renderCard(item, idx)}</React.Fragment>
            ))
          : renderTable
          ? renderTable(items)
          : null}
      </div>
    </div>
  );
}
