import React from 'react';
import SharedOpenRecordInNewTabButton from '../OpenRecordInNewTabButton';

/**
 * Opening Balances wrapper defaulting `module` to `'opening_balances'`.
 */
export default function OpenRecordInNewTabButton({ module = 'opening_balances', ...props }) {
  return <SharedOpenRecordInNewTabButton module={module} {...props} />;
}
