import test from 'node:test';
import assert from 'node:assert/strict';

import { renderInvoiceDocumentHtml } from '../src/utils/invoicePrintBuilder.js';

test('DN printout renders separate discount sub-rows with trimmed % and Net Price after Discount', () => {
  const html = renderInvoiceDocumentHtml(
    {
      docType: 'DeliveryNote',
      serialNo: '1042',
      issueDate: '2026-12-19',
      buyer: { nameEn: 'Acme Mart' },
      lines: [
        {
          nameEn: 'Tawoos Drink 250ml',
          unitEn: 'Carton',
          qty: 10,
          baseUnitPrice: 100,
          grossLineTotal: 1000,
          hasPromotionalDiscount: true,
          promotionalDiscountPct: 10,
          promotionalDiscountAmount: 100,
          hasContractDiscount: true,
          contractDiscountPct: 5,
          contractDiscountAmount: 45,
          hasManualDiscount: true,
          manualDiscountAmount: 55,
          netAmount: 800,
        },
        {
          nameEn: 'Plain Product',
          unitEn: 'Carton',
          qty: 2,
          baseUnitPrice: 50,
          grossLineTotal: 100,
          netAmount: 100,
        },
      ],
      totals: {
        grossTotal: 1100,
        totalPromotionalDiscount: 100,
        totalContractDiscount: 45,
        totalManualDiscount: 55,
        netBeforeTax: 900,
        grandTotal: 900,
      },
    },
    {},
    { lang: 'en' }
  );

  // Separate sub-rows with trimmed % (10%, 5%, derived 6.43%)
  assert.match(html, /Promo Discount \(10%\)/);
  assert.match(html, /Invoice Discount \(5%\)/);
  assert.match(html, /Additional Discount \(6\.43%\)/);
  // Net price after discount row: 800 / 10 = 80.00 unit price, 800.00 line total
  assert.match(html, /Net Price after Discount/);
  assert.match(html, /net-after-discount-val">80\.00</);
  assert.match(html, /net-after-discount-val">800\.00</);
  // Only 1 net-after-discount row (Plain Product has no discount)
  assert.equal((html.match(/class="net-after-discount-row"/g) || []).length, 1);
  // Bottom totals box keeps amounts only (no % on Promo Discount total row)
  assert.match(html, /<tr><td>Promo Discount<\/td><td class="discount-val ltr-num">\(100\.00\)<\/td><\/tr>/);
});

test('Tax Invoice printout renders trimmed % on manual/contract/promo rows and diluted Net Price after Discount', () => {
  const html = renderInvoiceDocumentHtml(
    {
      docType: 'Tawoos',
      serialNo: '5010',
      issueDate: '2026-12-19',
      buyer: { nameEn: 'Delta Hyper' },
      lines: [
        {
          nameEn: 'Juice Pack',
          unitEn: 'Carton',
          qty: 8,
          bonus: 2,
          totalQty: 10,
          vatRate: 14,
          baseUnitPrice: 125,
          adjustedUnitPrice: 100,
          grossLineTotal: 1000,
          hasPromotionalDiscount: true,
          promotionalDiscountPct: 7.5,
          promotionalDiscountAmount: 75,
          hasManualDiscount: true,
          manualDiscountAmount: 25,
          netAmount: 900,
        },
      ],
      totals: {
        sub14: 900,
        sub0: 0,
        grossTotal: 1000,
        totalPromotionalDiscount: 75,
        totalManualDiscount: 25,
        netBeforeTax: 900,
        vatTotal: 126,
        grandTotal: 1026,
      },
    },
    {},
    { lang: 'en' }
  );

  assert.match(html, /Promo Discount \(7\.5%\)/);
  // Manual 25 off (1000 - 75 = 925) => 2.7%
  assert.match(html, /Additional Discount \(2\.7%\)/);
  // Diluted unit price after discount: 900 / 10 = 90.00
  assert.match(html, /net-after-discount-val">90\.00</);
  assert.match(html, /net-after-discount-val">900\.00</);
});

test('DN Buyer box displays compact Region — Address and Contact • Phone while Tax Invoice omits Contact/Phone', () => {
  const buyer = {
    nameAr: 'عميل تجريبي',
    branchName: 'الفرع الرئيسي',
    region: 'فيصل',
    address: 'ش الثلاثيني',
    contactPerson: 'ا/ عيد',
    phone: '01006700017',
    taxCard: '123-456-789',
  };

  const dnHtml = renderInvoiceDocumentHtml(
    { docType: 'DeliveryNote', serialNo: '1043', buyer, lines: [], totals: {} },
    {},
    { lang: 'ar' }
  );
  assert.match(dnHtml, /فيصل — ش الثلاثيني/);
  assert.match(dnHtml, /المسؤول:<\/span> ا\/ عيد/);
  assert.match(dnHtml, /01006700017/);

  const taxHtml = renderInvoiceDocumentHtml(
    { docType: 'Tawoos', serialNo: '5011', buyer, lines: [], totals: {} },
    {},
    { lang: 'ar' }
  );
  assert.doesNotMatch(taxHtml, /المسؤول:/);
  assert.doesNotMatch(taxHtml, /01006700017/);
  assert.match(taxHtml, /123-456-789/);
});
