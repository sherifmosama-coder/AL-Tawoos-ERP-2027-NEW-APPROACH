import test from 'node:test';
import assert from 'node:assert/strict';

import { isSafeAttachmentPreviewUrl } from '../src/utils/urlSecurity.js';
import { assertSafeHttpsUrl } from '../functions/finance/facilitiesAndFundsEngine.js';
import {
  hashLedgerPin,
  verifyLedgerPinHash,
} from '../functions/finance/dualLedgerSecurityEngine.js';
import { hasServerModuleAction } from '../functions/shared/serverAuthAndAudit.js';

test('isSafeAttachmentPreviewUrl allows safe HTTPS, PDF, and image data URLs only', () => {
  assert.equal(isSafeAttachmentPreviewUrl('https://storage.googleapis.com/doc.pdf'), true);
  assert.equal(isSafeAttachmentPreviewUrl('data:application/pdf;base64,JVBERi0x'), true);
  assert.equal(isSafeAttachmentPreviewUrl('data:image/png;base64,iVBORw0K'), true);

  assert.equal(isSafeAttachmentPreviewUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAttachmentPreviewUrl('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='), false);
  assert.equal(isSafeAttachmentPreviewUrl('http://example.com/a.pdf'), false);
  assert.equal(isSafeAttachmentPreviewUrl(''), false);
  assert.equal(isSafeAttachmentPreviewUrl(null), false);
});

test('assertSafeHttpsUrl accepts public HTTPS APIs and blocks SSRF targets', () => {
  assert.equal(
    assertSafeHttpsUrl('https://api.openai.com/v1/chat/completions'),
    'https://api.openai.com/v1/chat/completions'
  );

  for (const bad of [
    'http://api.openai.com/v1',
    'https://localhost:8080/v1',
    'https://127.0.0.1/v1',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/internal',
    'https://0x7f.1/admin',
    'https://[::1]/v1',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@example.com/v1',
    'not-a-url',
  ]) {
    assert.throws(() => assertSafeHttpsUrl(bad), /Custom AI Base URL/);
  }
});

test('Dual-Ledger PIN hashing verifies matches and rejects mismatches/invalid formats', () => {
  const rec = hashLedgerPin('482910');
  assert.ok(rec.salt && rec.hash);
  assert.notEqual(rec.hash, '482910');

  assert.equal(verifyLedgerPinHash('482910', rec), true);
  assert.equal(verifyLedgerPinHash('482911', rec), false);
  assert.equal(verifyLedgerPinHash('', rec), false);

  assert.throws(() => hashLedgerPin('123'), /4 to 8 numeric digits/);
  assert.throws(() => hashLedgerPin('123456789'), /4 to 8 numeric digits/);
  assert.throws(() => hashLedgerPin('abcd'), /4 to 8 numeric digits/);
});

test('hasServerModuleAction respects department grants, user overrides, and module-hide cascade', () => {
  const permsData = {
    departmentOverrides: {
      sales: {
        modules: { sales_orders: true },
        actions: { 'sales_orders.canDelete': true },
      },
      finance_ops: {
        modules: { banks: true },
        actions: { 'banks.canSignOffBankStatements': true },
      },
    },
    userOverrides: {
      'user-revoked': {
        actions: { 'sales_orders.canDelete': false },
      },
      'user-module-hidden': {
        modules: { banks: false },
        actions: { 'banks.canSignOffBankStatements': true },
      },
      'user-granted': {
        modules: { banks: true },
        actions: { 'banks.canSignOffBankStatements': true },
      },
    },
  };

  assert.equal(
    hasServerModuleAction(permsData, { erpUserId: 'u1', departmentIds: ['sales'] }, 'sales_orders', ['canDelete']),
    true
  );
  assert.equal(
    hasServerModuleAction(permsData, { erpUserId: 'user-revoked', departmentIds: ['sales'] }, 'sales_orders', ['canDelete']),
    false
  );
  assert.equal(
    hasServerModuleAction(permsData, { erpUserId: 'user-module-hidden', departmentIds: ['finance_ops'] }, 'banks', ['canSignOffBankStatements']),
    false
  );
  assert.equal(
    hasServerModuleAction(permsData, { erpUserId: 'user-granted', departmentIds: ['purchasing'] }, 'banks', ['canSignOffBankStatements']),
    true
  );
});
