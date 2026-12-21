import { UPLOADED_CHART_OF_ACCOUNTS_ROWS } from './preconfiguredChartOfAccounts.js';

export const PRECONFIGURED_COA_MAP = new Map(
  UPLOADED_CHART_OF_ACCOUNTS_ROWS.map((r) => [
    String(r[0] || '').trim(),
    {
      code: String(r[0] || '').trim(),
      nameAr: r[1] || '',
      nameEn: r[2] || '',
      level: Number(r[3]) || 1,
      type: r[4] || 'main',
      parentCode: String(r[5] || '').trim()
    }
  ])
);

/**
 * Infers the parent GL code from standard segment prefixes or dashed sub-codes
 * against either a live code lookup predicate or the canonical 127-account chart.
 */
export function inferParentCodeFromHierarchy(code = '', hasCodeFn = null) {
  const clean = String(code || '').trim();
  if (!clean || clean.length <= 1) return '';
  const check = typeof hasCodeFn === 'function' ? hasCodeFn : (c) => PRECONFIGURED_COA_MAP.has(c);

  const preset = PRECONFIGURED_COA_MAP.get(clean);
  if (preset?.parentCode && preset.parentCode !== clean) {
    if (!hasCodeFn || check(preset.parentCode)) return preset.parentCode;
  }

  const dashIdx = clean.lastIndexOf('-');
  if (dashIdx > 0) {
    const base = clean.slice(0, dashIdx);
    if (check(base)) return base;
  }

  for (let len = clean.length - 1; len >= 1; len -= 1) {
    const candidate = clean.slice(0, len);
    if (check(candidate)) return candidate;
  }

  return '';
}

/**
 * Resolves live parentCode and tree depth (level) for raw COA records without Firebase dependencies.
 */
export function resolveHierarchyPlacements(rawAccounts = []) {
  const byCode = new Map();
  (Array.isArray(rawAccounts) ? rawAccounts : []).forEach((raw) => {
    const code = String(raw?.code || raw?.id || '').trim();
    if (!code) return;
    let parentCode = String(raw?.parentCode ?? raw?.parentAccountId ?? '').trim();
    if (parentCode === code || (!parentCode && code.length > 1)) {
      parentCode = inferParentCodeFromHierarchy(code);
    }
    const presetMeta = PRECONFIGURED_COA_MAP.get(code);
    let level = Number(raw?.level);
    if (!Number.isFinite(level) || level < 1 || (parentCode && level <= 1)) {
      if (!parentCode) level = 1;
      else if (presetMeta?.level && presetMeta.level > 1) level = presetMeta.level;
      else if (code.length <= 3) level = 2;
      else if (code.length <= 5 && !code.includes('-')) level = 3;
      else if (code.length <= 7 && !code.includes('-')) level = 4;
      else level = 5;
    }
    byCode.set(code, {
      ...raw,
      code,
      parentCode,
      parentAccountId: parentCode,
      level,
      childrenCodes: [],
      ancestorCodes: []
    });
  });

  byCode.forEach((acc) => {
    if (!acc.parentCode || !byCode.has(acc.parentCode) || acc.parentCode === acc.code) {
      const inferred = inferParentCodeFromHierarchy(acc.code, (c) => c !== acc.code && byCode.has(c));
      if (inferred) {
        acc.parentCode = inferred;
        acc.parentAccountId = inferred;
      }
    }
  });

  byCode.forEach((acc) => {
    const ancestors = [];
    const visited = new Set([acc.code]);
    let curr = acc.parentCode;
    while (curr && byCode.has(curr) && !visited.has(curr)) {
      visited.add(curr);
      ancestors.push(curr);
      curr = byCode.get(curr)?.parentCode || '';
    }
    acc.ancestorCodes = ancestors;
    acc.treeLevel = ancestors.length > 0 ? ancestors.length + 1 : (acc.level || 1);
    acc.level = ancestors.length > 0 ? acc.treeLevel : (acc.level || 1);
    if (acc.parentCode && byCode.has(acc.parentCode) && acc.parentCode !== acc.code) {
      byCode.get(acc.parentCode).childrenCodes.push(acc.code);
    }
  });

  return byCode;
}

/**
 * Detects persisted COA documents whose stored parentCode or level was left blank / pinned to Level 1
 * even though they belong under an ancestor account in the hierarchy.
 */
export function detectMisplacedHierarchyAccounts(rawAccounts = []) {
  if (!Array.isArray(rawAccounts) || rawAccounts.length === 0) return [];
  const hierarchyMap = resolveHierarchyPlacements(rawAccounts);
  const misplaced = [];

  rawAccounts.forEach((raw) => {
    const code = String(raw?.code || raw?.id || '').trim();
    if (!code) return;
    const resolved = hierarchyMap.get(code);
    if (!resolved || !resolved.parentCode) return;

    const storedParent = String(raw?.parentCode ?? raw?.parentAccountId ?? '').trim();
    const storedLevel = Number(raw?.level);
    const parentMissingOrBroken = !storedParent || storedParent === code || !hierarchyMap.has(storedParent);
    const levelMismatch = !Number.isFinite(storedLevel) || storedLevel !== resolved.level;

    if (parentMissingOrBroken || (resolved.level > 1 && storedLevel === 1) || levelMismatch) {
      misplaced.push({
        code,
        nameAr: raw?.nameAr || resolved.nameAr || code,
        nameEn: raw?.nameEn || resolved.nameEn || code,
        storedParentCode: storedParent,
        storedLevel: Number.isFinite(storedLevel) ? storedLevel : null,
        expectedParentCode: resolved.parentCode,
        expectedLevel: resolved.level,
        expectedType: raw?.type || (resolved.childrenCodes.length > 0 ? 'main' : 'sub')
      });
    }
  });

  return misplaced;
}

/**
 * Computes which parent account codes should start collapsed in Trial Balance Tree Rollup mode
 * given the selected `tbLevelFilter` ('all' | '1' | '2' | '3' | '4').
 * - 'all' or '4' => full expanded (empty Set)
 * - '1' | '2' | '3' => collapses every parent node whose `level >= Number(tbLevelFilter)`
 */
export function computeAutoCollapsedCodesForLevel(nodesMap = {}, levelFilter = 'all') {
  const collapsed = new Set();
  if (levelFilter === 'all' || !levelFilter) return collapsed;
  const targetDepth = Number(levelFilter);
  if (!Number.isFinite(targetDepth) || targetDepth >= 4 || targetDepth < 1) return collapsed;

  Object.values(nodesMap || {}).forEach((node) => {
    if (!node || !node.hasChildren) return;
    const lvl = Number(node.level) || 1;
    if (lvl >= targetDepth) {
      collapsed.add(node.code);
    }
  });
  return collapsed;
}

/**
 * Builds ordered rows for Trial Balance supporting:
 * - 'flat': direct filtered rows sorted by code
 * - 'hierarchy': DFS parent-child traversal preserving ancestors for matched branches and hiding collapsed descendants
 */
export function buildHierarchicalTrialBalanceRows(
  nodesMap = {},
  {
    matchedCodesSet = new Set(),
    childrenByParent = new Map(),
    collapsedCodes = new Set(),
    viewMode = 'hierarchy',
    autoExpandMatched = false
  } = {}
) {
  if (viewMode !== 'hierarchy') {
    return Array.from(matchedCodesSet)
      .map((c) => nodesMap[c])
      .filter(Boolean)
      .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  }

  // Keep ancestors of every matched row so branch paths remain connected under filters
  const visibleBranchSet = new Set();
  matchedCodesSet.forEach((code) => {
    let curr = code;
    const guard = new Set();
    while (curr && nodesMap[curr] && !guard.has(curr)) {
      guard.add(curr);
      visibleBranchSet.add(curr);
      curr = nodesMap[curr].parentCode;
    }
  });

  const roots = Object.values(nodesMap)
    .filter((acc) => acc && visibleBranchSet.has(acc.code) && (!acc.parentCode || !nodesMap[acc.parentCode] || !visibleBranchSet.has(acc.parentCode)))
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));

  const ordered = [];
  const visited = new Set();

  const visit = (node) => {
    if (!node || visited.has(node.code) || !visibleBranchSet.has(node.code)) return;
    visited.add(node.code);
    ordered.push(node);

    const rawChildren = (childrenByParent.get(node.code) || [])
      .map((cCode) => nodesMap[cCode])
      .filter((c) => c && visibleBranchSet.has(c.code))
      .sort((a, b) => String(a.code).localeCompare(String(b.code)));

    if (rawChildren.length === 0) return;
    if (!autoExpandMatched && collapsedCodes.has(node.code)) return;

    rawChildren.forEach((child) => visit(child));
  };

  roots.forEach((r) => visit(r));
  return ordered;
}

/**
 * Accumulates debit/credit movements per (GL accountCode, subledger entity) for Trial Balance leaf chips.
 */
export function recordAccountSubledgerLeg(subledgerMapsByCode, accountCode, leg = {}) {
  const code = String(accountCode || '').trim();
  const rawId = String(leg.id || '').trim();
  const rawName = String(leg.name || '').trim();
  if (!code || (!rawId && !rawName)) return;

  const deb = Number(leg.debit) || 0;
  const cred = Number(leg.credit) || 0;
  if (deb === 0 && cred === 0) return;

  const key = rawId || rawName;
  if (!subledgerMapsByCode.has(code)) {
    subledgerMapsByCode.set(code, new Map());
  }
  const accSubMap = subledgerMapsByCode.get(code);
  const prev = accSubMap.get(key) || {
    id: rawId || rawName,
    name: rawName || rawId,
    subledgerType: String(leg.type || 'subledger').trim(),
    debit: 0,
    credit: 0,
    txCount: 0
  };
  prev.debit = Math.round((prev.debit + deb) * 100) / 100;
  prev.credit = Math.round((prev.credit + cred) * 100) / 100;
  prev.txCount += 1;
  if ((!prev.name || prev.name === prev.id) && rawName) {
    prev.name = rawName;
  }
  if (prev.subledgerType === 'subledger' && leg.type) {
    prev.subledgerType = String(leg.type).trim();
  }
  accSubMap.set(key, prev);
}

/**
 * Attaches sorted `subledgers` & `subledgerCount` arrays to leaf GL nodes in Trial Balance `map`.
 */
export function attachSubledgersToTrialBalanceMap(subledgerMapsByCode, map = {}) {
  Object.values(map).forEach((node) => {
    const subMap = subledgerMapsByCode.get(node.code);
    if (!subMap || subMap.size === 0 || node.hasChildren) {
      node.subledgers = [];
      node.subledgerCount = 0;
      return;
    }
    const nature = node.nature === 'credit' ? 'credit' : 'debit';
    const list = Array.from(subMap.values())
      .map((item) => ({
        ...item,
        netBalance:
          Math.round(
            (nature === 'debit' ? item.debit - item.credit : item.credit - item.debit) * 100
          ) / 100
      }))
      .sort((a, b) => {
        const absDiff = Math.abs(b.netBalance) - Math.abs(a.netBalance);
        if (Math.abs(absDiff) >= 0.01) return absDiff;
        return String(a.name).localeCompare(String(b.name));
      });
    node.subledgers = list;
    node.subledgerCount = list.length;
  });
}

