import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOnlineTeammatesList } from '../src/utils/presenceUtils.js';

const NOW = 1_700_000_000_000;

test('buildOnlineTeammatesList overrides stale presence fields with live usersList record', () => {
  const presenceDocs = [
    {
      id: 'uid-2',
      uid: 'uid-2',
      erpUserId: 'USR-002',
      name: 'Eng. Tarek (Purchasing Manager)',
      nameAr: 'م. طارق (مدير المشتريات)',
      department: 'المشتريات',
      role: 'standard',
      photoURL: 'https://example.com/old.png',
      status: 'active',
      lastSeenMs: NOW - 60_000,
      sessionStartedMs: NOW - 300_000,
      activeTab: 'orders',
      activeTabLabelAr: 'أوامر الشراء',
      activeTabLabelEn: 'Purchase Orders',
    },
  ];
  const usersList = [
    {
      id: 'USR-002',
      name: 'Hany Mohamed Osama',
      nameAr: 'هاني محمد اسامة محمد',
      department: 'الإدارة العليا + إدارة المبيعات والتسويق',
      role: 'standard',
      photoURL: 'https://example.com/live.png',
      status: 'active',
      isActive: true,
    },
  ];

  const arList = buildOnlineTeammatesList(presenceDocs, {
    currentUid: 'uid-1',
    currentErpUserId: 'USR-001',
    usersList,
    nowMs: NOW,
    isAr: true,
  });

  assert.equal(arList.length, 1);
  assert.equal(arList[0].name, 'هاني محمد اسامة محمد');
  assert.equal(arList[0].nameAr, 'هاني محمد اسامة محمد');
  assert.equal(arList[0].department, 'الإدارة العليا + إدارة المبيعات والتسويق');
  assert.equal(arList[0].role, 'الإدارة العليا + إدارة المبيعات والتسويق');
  assert.equal(arList[0].avatar, 'https://example.com/live.png');

  const enList = buildOnlineTeammatesList(presenceDocs, {
    currentUid: 'uid-1',
    currentErpUserId: 'USR-001',
    usersList,
    nowMs: NOW,
    isAr: false,
  });
  assert.equal(enList[0].name, 'Hany Mohamed Osama');
});

test('buildOnlineTeammatesList falls back to presence doc when usersList is empty or missing user', () => {
  const presenceDocs = [
    {
      id: 'uid-6',
      uid: 'uid-6',
      erpUserId: 'USR-006',
      name: 'Arafa',
      nameAr: 'عرفة',
      department: 'إدارة الإنتاج والتصنيع',
      role: 'standard',
      status: 'active',
      lastSeenMs: NOW - 10_000,
    },
  ];

  const result = buildOnlineTeammatesList(presenceDocs, {
    currentUid: 'uid-1',
    currentErpUserId: 'USR-001',
    usersList: [],
    nowMs: NOW,
    isAr: false,
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].name, 'Arafa');
  assert.equal(result[0].department, 'إدارة الإنتاج والتصنيع');
});

test('buildOnlineTeammatesList excludes inactive users and current user', () => {
  const presenceDocs = [
    {
      id: 'uid-1',
      uid: 'uid-1',
      erpUserId: 'USR-001',
      name: 'Current User',
      status: 'active',
      lastSeenMs: NOW - 1_000,
    },
    {
      id: 'uid-other-device',
      uid: 'uid-other-device',
      erpUserId: 'USR-001',
      name: 'Current User Other Device',
      status: 'active',
      lastSeenMs: NOW - 2_000,
    },
    {
      id: 'uid-3',
      uid: 'uid-3',
      erpUserId: 'USR-003',
      name: 'Inactive Status User',
      status: 'active',
      lastSeenMs: NOW - 3_000,
    },
    {
      id: 'uid-4',
      uid: 'uid-4',
      erpUserId: 'USR-004',
      name: 'Inactive Flag User',
      status: 'active',
      lastSeenMs: NOW - 4_000,
    },
    {
      id: 'uid-5',
      uid: 'uid-5',
      erpUserId: 'USR-005',
      name: 'Fareed Shawky',
      nameAr: 'فريد شوقي',
      status: 'active',
      lastSeenMs: NOW - 5_000,
    },
  ];

  const usersList = [
    { id: 'USR-003', name: 'Inactive Status', status: 'inactive' },
    { id: 'USR-004', name: 'Inactive Flag', status: 'active', isActive: false },
    { id: 'USR-005', name: 'Fareed Shawky', nameAr: 'فريد شوقي', status: 'active', isActive: true },
  ];

  const result = buildOnlineTeammatesList(presenceDocs, {
    currentUid: 'uid-1',
    currentErpUserId: 'USR-001',
    usersList,
    nowMs: NOW,
    isAr: false,
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].erpUserId, 'USR-005');
});
