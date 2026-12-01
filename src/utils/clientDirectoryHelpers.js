/**
 * Shared Client Directory & Branch Filtering Helpers
 * Used across Cash/Bank Vouchers, Edit Voucher Modal, and Partner Statements.
 */

function isGenericBranchText(str) {
  if (!str || typeof str !== 'string') return true;
  const s = str.trim().toLowerCase();
  if (/^branch[\s_#-]*\d*$/i.test(s)) return true;
  if (/^فرع[\s_#-]*\d*$/.test(s)) return true;
  if (/^br[\s_#-]*\w*$/i.test(s)) return true;
  return false;
}

export function resolveMainClientDisplayName(client, isAr = true) {
  if (!client || typeof client !== 'object') return '';
  if (isAr) {
    return String(
      client.tradeNameAr ||
        client.tradeName ||
        client.nameAr ||
        client.legalName ||
        client.tradeNameEn ||
        client.clientName ||
        client.name ||
        client.taxpayerLegalName ||
        client.id ||
        ''
    ).trim();
  }
  return String(
    client.tradeNameEn ||
      client.clientName ||
      client.name ||
      client.tradeName ||
      client.legalName ||
      client.tradeNameAr ||
      client.nameAr ||
      client.taxpayerLegalName ||
      client.id ||
      ''
  ).trim();
}

export function resolveHumanBranchLabel(branchObjOrStr, isAr = true) {
  if (!branchObjOrStr) return '';
  if (typeof branchObjOrStr === 'string') {
    return isGenericBranchText(branchObjOrStr) ? '' : branchObjOrStr.trim();
  }
  const ar = String(branchObjOrStr.nameAr || '').trim();
  const en = String(branchObjOrStr.nameEn || '').trim();
  const region = String(branchObjOrStr.region || '').trim();
  const address = String(branchObjOrStr.address || '').trim();

  const hasAr = Boolean(ar && !isGenericBranchText(ar));
  const hasEn = Boolean(en && !isGenericBranchText(en));

  if (isAr) {
    if (hasAr) return ar;
    if (hasEn) return en;
  } else {
    if (hasEn) return en;
    if (hasAr) return ar;
  }
  if (region) return region;
  if (address) return address;
  if (branchObjOrStr.isMain || branchObjOrStr.id === 'br_main') {
    return isAr ? 'الفرع الرئيسي' : 'Main Branch';
  }
  return ar || en || String(branchObjOrStr.id || '').trim();
}

export function buildClientSubAccountOptions({
  clientsList = [],
  accountsMaster = [],
  mainAccount = '',
  isAr = true,
}) {
  const fromClients = (Array.isArray(clientsList) ? clientsList : [])
    .filter((c) => c && c.isActive !== false)
    .map((c) => {
      const label = resolveMainClientDisplayName(c, isAr);
      const legal = String(c.legalName || c.taxpayerLegalName || '').trim();
      const branchesCount = Array.isArray(c.branches) ? c.branches.length : 0;
      const taxId = String(c.taxCardNumber || c.taxNumber || c.vatNumber || '').trim();
      const codeStr = String(c.code || c.id).trim();
      const sublabel = legal && legal !== label ? `${codeStr} • ${legal}` : codeStr;
      const badgeText =
        branchesCount > 1
          ? isAr
            ? `${branchesCount} فروع`
            : `${branchesCount} Branches`
          : isAr
            ? 'عميل معتمد'
            : 'Client';
      const specs = [
        c.tradeNameAr,
        c.tradeNameEn,
        c.legalName,
        taxId,
        c.code,
        ...(Array.isArray(c.branches)
          ? c.branches.map((b) => resolveHumanBranchLabel(b, isAr))
          : []),
      ]
        .filter(Boolean)
        .join(' ');

      return {
        value: c.id,
        label,
        sublabel,
        badgeText,
        specs,
        isLinked: true,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));

  const knownClientIds = new Set(
    (Array.isArray(clientsList) ? clientsList : []).flatMap((c) =>
      [c?.id, c?.code].filter(Boolean).map((x) => String(x).trim())
    )
  );

  // Only include standalone sub-ledger client accounts from COA that aren't control accounts (1020301/2020205)
  const fromCOA = (Array.isArray(accountsMaster) ? accountsMaster : [])
    .filter((a) => {
      const code = String(a?.code || a?.id || '').trim();
      if (!code || code === String(mainAccount).trim()) return false;
      if (code === '1020301' || code === '2020205') return false;
      if (knownClientIds.has(code)) return false;
      const isChild = Boolean(a.parentCode || a.parentAccountId || a.type === 'sub');
      return isChild && (a.subType === 'client' || a.parentAccountId === 'clients');
    })
    .map((a) => ({
      value: a.code || a.id,
      label: isAr ? a.nameAr || a.nameEn || a.id : a.nameEn || a.nameAr || a.id,
      sublabel: a.code || a.id,
      badgeText: isAr ? 'حساب عميل' : 'Client COA',
    }));

  return [...fromClients, ...fromCOA];
}

export function buildClientBranchOptions(clientDoc = null, openInvoices = [], isAr = true) {
  const map = new Map();

  const branches = Array.isArray(clientDoc?.branches) ? clientDoc.branches : [];
  branches.forEach((b) => {
    if (!b) return;
    const id = String(b.id || 'br_main').trim();
    const label = resolveHumanBranchLabel(b, isAr);
    if (!id) return;
    map.set(id, {
      id,
      label: label || (id === 'br_main' ? (isAr ? 'الفرع الرئيسي' : 'Main Branch') : id),
      isMain: Boolean(b.isMain || id === 'br_main'),
      openCount: 0,
    });
  });

  (Array.isArray(openInvoices) ? openInvoices : []).forEach((inv) => {
    const id = String(inv?.branchId || 'br_main').trim();
    const existing = map.get(id);
    if (existing) {
      existing.openCount += 1;
    } else {
      const rawName = String(inv?.branchName || '').trim();
      const label =
        rawName && !isGenericBranchText(rawName)
          ? rawName
          : id === 'br_main'
            ? isAr
              ? 'الفرع الرئيسي'
              : 'Main Branch'
            : id;
      map.set(id, {
        id,
        label,
        isMain: id === 'br_main',
        openCount: 1,
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => {
    if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
    return a.label.localeCompare(b.label, isAr ? 'ar' : 'en');
  });
}

export function filterClientInvoicesByBranch(openInvoices = [], branchId = 'all') {
  const list = Array.isArray(openInvoices) ? openInvoices : [];
  const clean = String(branchId || 'all').trim();
  if (!clean || clean === 'all') return list;
  return list.filter((inv) => String(inv?.branchId || 'br_main').trim() === clean);
}
