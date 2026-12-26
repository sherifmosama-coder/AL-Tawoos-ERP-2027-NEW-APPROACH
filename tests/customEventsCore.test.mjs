import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getNestedValue,
  matchesAuditOperation,
  evaluateCondition,
  evaluateConditionGroup,
  renderEventTemplate,
  normalizeCustomEvent,
  slugifyEventKey,
} from '../src/utils/customEventsCore.js';

test('getNestedValue reads nested dot paths safely', () => {
  const obj = { totals: { net: 12500 }, meta: { tags: ['urgent'] } };
  assert.equal(getNestedValue(obj, 'totals.net'), 12500);
  assert.deepEqual(getNestedValue(obj, 'meta.tags'), ['urgent']);
  assert.equal(getNestedValue(obj, 'totals.missing.deep'), undefined);
});

test('matchesAuditOperation matches standard operations and custom keywords', () => {
  assert.equal(matchesAuditOperation('any', 'financePostCashVoucher'), true);
  assert.equal(matchesAuditOperation('create', 'inventoryCreateStockTransfer'), true);
  assert.equal(matchesAuditOperation('update', 'financeUpdateBankTransaction'), true);
  assert.equal(matchesAuditOperation('approve', 'financeApproveCashVoucher'), true);
  assert.equal(matchesAuditOperation('reverse', 'financeReverseJournalEntry'), true);
  assert.equal(matchesAuditOperation('delete', 'systemSoftDeleteDocument'), true);
  assert.equal(matchesAuditOperation('create', 'financeReverseJournalEntry'), false);
  assert.equal(matchesAuditOperation('custom_keyword', 'hrDeleteEmployee', 'deleteemp'), true);
  assert.equal(matchesAuditOperation('custom_keyword', 'hrDeleteEmployee', 'approve'), false);
});

test('evaluateCondition supports all 17 operators accurately', () => {
  const nowMs = Date.parse('2026-12-26T12:00:00Z');
  const record = {
    status: 'Approved',
    amount: 55000,
    flag: true,
    note: 'Urgent bank cheque for supplier',
    tags: ['vip', 'urgent'],
    emptyStr: '   ',
    nested: { code: 'PO-101' },
    createdAt: '2026-12-16T12:00:00Z', // 10 days ago
    expiresAt: '2027-01-10T12:00:00Z', // 15 days in future
  };
  const before = {
    status: 'pending',
    amount: 40000,
  };

  assert.equal(evaluateCondition({ field: 'status', operator: 'eq', value: 'approved' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'flag', operator: 'eq', value: 'true' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'status', operator: 'neq', value: 'draft' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'amount', operator: 'gt', value: '50000' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'amount', operator: 'gte', value: '55000' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'amount', operator: 'lt', value: '60000' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'amount', operator: 'lte', value: '55000' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'note', operator: 'contains', value: 'cheque' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'tags', operator: 'contains', value: 'vip' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'note', operator: 'not_contains', value: 'refund' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'status', operator: 'in', value: 'draft, approved, closed' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'status', operator: 'not_in', value: 'draft, cancelled' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'emptyStr', operator: 'is_empty' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'nested.code', operator: 'is_not_empty' }, { record }).passed, true);
  assert.equal(evaluateCondition({ field: 'amount', operator: 'changed' }, { record, before }).passed, true);
  assert.equal(evaluateCondition({ field: 'status', operator: 'changed_to', value: 'approved' }, { record, before }).passed, true);
  assert.equal(evaluateCondition({ field: 'status', operator: 'changed_to', value: 'pending' }, { record, before }).passed, false);
  assert.equal(evaluateCondition({ field: 'createdAt', operator: 'older_than_hours', value: '48' }, { record, nowMs }).passed, true);
  assert.equal(evaluateCondition({ field: 'createdAt', operator: 'older_than_days', value: '7' }, { record, nowMs }).passed, true);
  assert.equal(evaluateCondition({ field: 'createdAt', operator: 'older_than_days', value: '20' }, { record, nowMs }).passed, false);
  assert.equal(evaluateCondition({ field: 'expiresAt', operator: 'expires_within_days', value: '30' }, { record, nowMs }).passed, true);
  assert.equal(evaluateCondition({ field: 'expiresAt', operator: 'expires_within_days', value: '5' }, { record, nowMs }).passed, false);
});

test('evaluateConditionGroup handles ALL vs ANY logic and empty groups', () => {
  const rec = { amount: 1000, status: 'pending' };
  const conds = [
    { field: 'amount', operator: 'gte', value: '5000' },
    { field: 'status', operator: 'eq', value: 'pending' },
  ];
  assert.equal(evaluateConditionGroup(conds, 'ALL', { record: rec }).matched, false);
  assert.equal(evaluateConditionGroup(conds, 'ANY', { record: rec }).matched, true);
  assert.equal(evaluateConditionGroup([], 'ALL', { record: rec }).matched, true);
});

test('renderEventTemplate interpolates nested fields and summary tokens', () => {
  const rendered = renderEventTemplate(
    'Alert ({{matchCount}}): {{docNumber}} - {{totals.net}} - {{missing}}',
    { matchCount: 3, docNumber: 'PO-9', record: { totals: { net: 45000 } } }
  );
  assert.equal(rendered, 'Alert (3): PO-9 - 45,000 - ');
});

test('normalizeCustomEvent and slugifyEventKey enforce valid structure', () => {
  assert.equal(slugifyEventKey('High Value Bank Tx!'), 'custom_high_value_bank_tx');
  const norm = normalizeCustomEvent({
    labelEn: 'Overdue Custodies',
    collection: 'custodies',
    triggerType: 'scheduled_condition',
    kind: 'action_required',
    scheduleHour: 29,
    scheduleDays: [0, 2, 99],
    conditions: [{ field: 'amount', operator: 'gt', value: 1000 }, { field: '', operator: 'eq', value: 'x' }],
  });
  assert.equal(norm.key, 'custom_overdue_custodies');
  assert.equal(norm.scheduleHour, 23);
  assert.deepEqual(norm.scheduleDays, [0, 2]);
  assert.equal(norm.conditions.length, 1);
  assert.equal(norm.isCustom, true);
});
