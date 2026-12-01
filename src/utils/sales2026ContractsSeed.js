/**
 * Pre-parsed seed data from Google Sheets "Sales 2026"
 * Tabs: "عقود عملاء" (40 contracts) & "خصومات فواتير ثابتة" (8 schedules)
 */

export const SALES_2026_CONTRACTS = [
  {
    "seedId": "CNT-S26-001",
    "legacySeq": "1",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2024-12-31",
    "creditDays": 80,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "أول يوم خميس بعد يوم 21 في الشهر",
    "rules": {
      "M$": {
        "value": 1614.96,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M%": {
        "value": 13.34,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 34200.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "أول يوم خميس بعد يوم 21 في الشهر"
  },
  {
    "seedId": "CNT-S26-002",
    "legacySeq": "2",
    "legacyClientCode": "002",
    "clientNameAr": "هايبر وان",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2025-12-31",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "Q%": {
        "value": 15.96,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 23575.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-003",
    "legacySeq": "3",
    "legacyClientCode": "003",
    "clientNameAr": "بيم",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 75,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "التحويل يكون يوم الثلاثاء",
    "rules": {
      "A%": {
        "value": 3.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "التحويل يكون يوم الثلاثاء"
  },
  {
    "seedId": "CNT-S26-004",
    "legacySeq": "4",
    "legacyClientCode": "004",
    "clientNameAr": "العثيم",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-005",
    "legacySeq": "5",
    "legacyClientCode": "005",
    "clientNameAr": "كازيون",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 75,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-006",
    "legacySeq": "6",
    "legacyClientCode": "010",
    "clientNameAr": "سمسمة",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 10,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-007",
    "legacySeq": "7",
    "legacyClientCode": "371",
    "clientNameAr": "امازون",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2025-03-31",
    "creditDays": 45,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 1.14,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-008",
    "legacySeq": "8",
    "legacyClientCode": "148",
    "clientNameAr": "جوميا",
    "brandLine": "tawoos",
    "deducts1PctWht": false,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 0,
    "dueDateAnchor": "as_sold",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-009",
    "legacySeq": "9",
    "legacyClientCode": "235",
    "clientNameAr": "مكسب",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 21,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-010",
    "legacySeq": "10",
    "legacyClientCode": "296",
    "clientNameAr": "وادي فوود",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 30,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-011",
    "legacySeq": "11",
    "legacyClientCode": "310",
    "clientNameAr": "الفار التجارية",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 5.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-012",
    "legacySeq": "12",
    "legacyClientCode": "426",
    "clientNameAr": "كارفور",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2025-04-30",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 5.7,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M%-CS": {
        "value": 5.7,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-013",
    "legacySeq": "13",
    "legacyClientCode": "012",
    "clientNameAr": "كليلة",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 7,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "يوم الاربعاء",
    "rules": {},
    "notes": "يوم الاربعاء"
  },
  {
    "seedId": "CNT-S26-014",
    "legacySeq": "14",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2024-12-31",
    "creditDays": 70,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "أول يوم خميس بعد يوم 21 في الشهر",
    "rules": {
      "M$": {
        "value": 95.06,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M%": {
        "value": 11.2,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 42450.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 3.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "أول يوم خميس بعد يوم 21 في الشهر"
  },
  {
    "seedId": "CNT-S26-015",
    "legacySeq": "15",
    "legacyClientCode": "013",
    "clientNameAr": "الصالحية",
    "brandLine": "tawoos",
    "deducts1PctWht": false,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 30,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-016",
    "legacySeq": "16",
    "legacyClientCode": "426",
    "clientNameAr": "كارفور",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2025-04-30",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 5.7,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M%-CS": {
        "value": 5.7,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-017",
    "legacySeq": "17",
    "legacyClientCode": "003",
    "clientNameAr": "بيم",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 35,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "التحويل يكون يوم الثلاثاء",
    "rules": {
      "A%": {
        "value": 3.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "التحويل يكون يوم الثلاثاء"
  },
  {
    "seedId": "CNT-S26-018",
    "legacySeq": "18",
    "legacyClientCode": "458",
    "clientNameAr": "LuLu Hyper Market",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2025-03-23",
    "creditDays": 7,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-019",
    "legacySeq": "19",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2024-12-31",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "تاني خميس في الشهر",
    "rules": {},
    "notes": "تاني خميس في الشهر"
  },
  {
    "seedId": "CNT-S26-020",
    "legacySeq": "20",
    "legacyClientCode": "479",
    "clientNameAr": "شركه مصر لمستلزمات المخابز",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 15,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-021",
    "legacySeq": "21",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2024-12-31",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "تاني خميس في الشهر",
    "rules": {},
    "notes": "تاني خميس في الشهر"
  },
  {
    "seedId": "CNT-S26-022",
    "legacySeq": "22",
    "legacyClientCode": "482",
    "clientNameAr": "Suplyd",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 15,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-023",
    "legacySeq": "23",
    "legacyClientCode": "091",
    "clientNameAr": "سميح",
    "brandLine": "tawoos",
    "deducts1PctWht": false,
    "startDate": "2024-10-01",
    "endDate": "2026-12-31",
    "creditDays": 0,
    "dueDateAnchor": "as_sold",
    "payoutDayRule": "فاتورة دايرة",
    "rules": {},
    "notes": "فاتورة دايرة"
  },
  {
    "seedId": "CNT-S26-024",
    "legacySeq": "24",
    "legacyClientCode": "458",
    "clientNameAr": "LuLu Hyper Market",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2025-03-24",
    "endDate": "2026-12-31",
    "creditDays": 21,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-025",
    "legacySeq": "25",
    "legacyClientCode": "525",
    "clientNameAr": "واي انتر ناشونال ايجيبت",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2025-01-01",
    "endDate": "2026-12-31",
    "creditDays": 80,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "فترة الأئتمان تقريبية\nيتم السداد بعد وصول البضاعة إلي البلد المستوردة",
    "rules": {},
    "notes": "فترة الأئتمان تقريبية\nيتم السداد بعد وصول البضاعة إلي البلد المستوردة"
  },
  {
    "seedId": "CNT-S26-026",
    "legacySeq": "26",
    "legacyClientCode": "371",
    "clientNameAr": "امازون",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2025-04-01",
    "endDate": "2025-12-31",
    "creditDays": 45,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-027",
    "legacySeq": "27",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2025-01-01",
    "endDate": "2025-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 3.42,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 34200.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-028",
    "legacySeq": "28",
    "legacyClientCode": "426",
    "clientNameAr": "كارفور",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2025-05-01",
    "endDate": "2026-12-31",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "اصل النسبة طبقا للعقديضاف 14% ض ق م يخصم 1 % ض خصم واضافة",
    "rules": {
      "M%": {
        "value": 6.78,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M%-CS": {
        "value": 5.65,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "اصل النسبة طبقا للعقديضاف 14% ض ق م يخصم 1 % ض خصم واضافة"
  },
  {
    "seedId": "CNT-S26-030",
    "legacySeq": "30",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2025-01-01",
    "endDate": "2025-12-31",
    "creditDays": 70,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "أول يوم خميس بعد يوم 21 في الشهر",
    "rules": {
      "M%": {
        "value": 8.55,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 34200.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 5.7,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "أول يوم خميس بعد يوم 21 في الشهر"
  },
  {
    "seedId": "CNT-S26-031",
    "legacySeq": "31",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2025-01-01",
    "endDate": "2025-12-31",
    "creditDays": 80,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "أول يوم خميس بعد يوم 21 في الشهر",
    "rules": {
      "M%": {
        "value": 7.41,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 35340.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "أول يوم خميس بعد يوم 21 في الشهر"
  },
  {
    "seedId": "CNT-S26-032",
    "legacySeq": "32",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2025-01-01",
    "endDate": "2025-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 3.42,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-033",
    "legacySeq": "33",
    "legacyClientCode": "371",
    "clientNameAr": "امازون",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "اتفاقية الدعم المالي لتطوير التسويق / الدعم المالي للتسويق التعاوني رقم 102289030 / 102288970",
    "rules": {
      "M%": {
        "value": 17.1,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "اتفاقية الدعم المالي لتطوير التسويق / الدعم المالي للتسويق التعاوني رقم 102289030 / 102288970"
  },
  {
    "seedId": "CNT-S26-034",
    "legacySeq": "34",
    "legacyClientCode": "458",
    "clientNameAr": "LuLu Hyper Market",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2025-07-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-035",
    "legacySeq": "35",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 70,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 13.2,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 45600.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-036",
    "legacySeq": "36",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 4.56,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 56040.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-037",
    "legacySeq": "37",
    "legacyClientCode": "376",
    "clientNameAr": "بنده - مصر",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 4.56,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 2.28,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": ""
  },
  {
    "seedId": "CNT-S26-038",
    "legacySeq": "38",
    "legacyClientCode": "002",
    "clientNameAr": "هايبر وان",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 30,
    "dueDateAnchor": "end_of_supply_month",
    "payoutDayRule": "التارجت السنوى 4.5 مليون جنيها بنسبة  خصم 1% على المستهدف  تحق ام لا  يعنى 45000 سنويا  تارجت",
    "rules": {
      "Q4$": {
        "value": 6500.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "Q%": {
        "value": 15.96,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 45000.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "التارجت السنوى 4.5 مليون جنيها بنسبة  خصم 1% على المستهدف  تحق ام لا  يعنى 45000 سنويا  تارجت"
  },
  {
    "seedId": "CNT-S26-039",
    "legacySeq": "39",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "creditDays": 80,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {
      "M%": {
        "value": 15.05,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "M$": {
        "value": 1804.87,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A$": {
        "value": 45600.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      },
      "A%": {
        "value": 1.0,
        "taxMode": "pre_vat",
        "requiresEtaInvoice": false
      }
    },
    "notes": "M%-CS in Sales 2026 sheet was fixed 1804.87 EGP"
  },
  {
    "seedId": "CNT-S26-040",
    "legacySeq": "40",
    "legacyClientCode": "322",
    "clientNameAr": "سعودي ماركت",
    "brandLine": "private_label",
    "deducts1PctWht": true,
    "startDate": "2026-08-04",
    "endDate": "2026-12-31",
    "creditDays": 1,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  },
  {
    "seedId": "CNT-S26-041",
    "legacySeq": "41",
    "legacyClientCode": "",
    "clientNameAr": "شركة رويال هاوس للتجارة",
    "brandLine": "tawoos",
    "deducts1PctWht": true,
    "startDate": "2026-11-10",
    "endDate": "2026-12-31",
    "creditDays": 45,
    "dueDateAnchor": "invoice_date",
    "payoutDayRule": "",
    "rules": {},
    "notes": ""
  }
];

export const SALES_2026_INVOICE_DISCOUNTS = [
  {
    "seedId": "INVD-S26-001",
    "legacySeq": "1",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "applyToAllBranches": true,
    "startDate": "2026-01-01",
    "endDate": "2026-08-25",
    "productDiscountsByName": {
      "خل الطاووس ( لتر )": 7.0,
      "خل الطاووس ( 500 مللي )": 7.0,
      "خل تفاح الطاووس ( 500 مللي )": 7.0,
      "خل سبينيس ( لتر )": 3.0,
      "طحينة الطاووس برطمان وسط (260 جرام صافي)": 7.0,
      "طحينة الطاووس برطمان صغير (140 جرام صافي)": 7.0,
      "طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)": 7.0,
      "جالون خل طبيعي 1 عبوة 6 لتر": 7.0,
      "جالون خل طبيعي 2 عبوة 6 لتر": 7.0,
      "ماء ورد الطاووس 250 مللي": 7.0,
      "ماء زهر الطاووس 250 مللي": 7.0,
      "طحينة الطاووس باستلة 400 جرام صافي": 7.0,
      "ارز عريض الطاووس 1 كليو جرام (باكت 10 أكياس )": 7.0
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-002",
    "legacySeq": "2",
    "legacyClientCode": "310",
    "clientNameAr": "الفار التجارية",
    "applyToAllBranches": true,
    "startDate": "2025-01-01",
    "endDate": "2025-12-31",
    "productDiscountsByName": {
      "خل الطاووس ( لتر )": 4.0,
      "خل الطاووس ( 500 مللي )": 4.0,
      "خل تفاح الطاووس ( 500 مللي )": 4.0,
      "خل تفاح الطاووس ( 250 مللي )": 4.0,
      "خل اورجانو ( 900 مللي )": 4.0,
      "خل اورجانو ( 500 مللي )": 4.0,
      "طحينة الطاووس برطمان وسط (260 جرام صافي)": 4.0,
      "طحينة الطاووس برطمان صغير (140 جرام صافي)": 4.0,
      "طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)": 4.0,
      "ماء ورد الطاووس 250 مللي": 4.0,
      "ماء زهر الطاووس 250 مللي": 4.0
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-003",
    "legacySeq": "3",
    "legacyClientCode": "235",
    "clientNameAr": "مكسب",
    "applyToAllBranches": true,
    "startDate": "2026-01-01",
    "endDate": "2026-05-19",
    "productDiscountsByName": {
      "خل الطاووس ( 900 مللي )": 14.0,
      "خل الطاووس ( 500 مللي )": 14.0,
      "خل اورجانو ( 900 مللي )": 13.0
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-004",
    "legacySeq": "4",
    "legacyClientCode": "525",
    "clientNameAr": "واي انتر ناشونال ايجيبت",
    "applyToAllBranches": true,
    "startDate": "2026-01-01",
    "endDate": "2026-12-31",
    "productDiscountsByName": {
      "Lulu Natural White Vinegar 500ml": 4.0,
      "Lulu Natural White Vinegar 1000ml": 4.0
    },
    "notes": "Original end date in sheet (2025-12-31) normalized to 2026-12-31"
  },
  {
    "seedId": "INVD-S26-005",
    "legacySeq": "5",
    "legacyClientCode": "235",
    "clientNameAr": "مكسب",
    "applyToAllBranches": true,
    "startDate": "2026-05-20",
    "endDate": "2026-12-31",
    "productDiscountsByName": {
      "خل الطاووس ( 900 مللي )": 14.0,
      "خل الطاووس ( 500 مللي )": 14.0,
      "خل تفاح الطاووس ( 500 مللي )": 20.0,
      "خل تفاح الطاووس ( 250 مللي )": 20.0,
      "خل اورجانو ( 900 مللي )": 13.0,
      "خل اورجانو ( 500 مللي )": 13.0,
      "ارز عريض الطاووس 1 كليو جرام (باكت 10 أكياس )": 3.5
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-006",
    "legacySeq": "6",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "applyToAllBranches": true,
    "startDate": "2026-08-26",
    "endDate": "2026-09-14",
    "productDiscountsByName": {
      "خل الطاووس ( لتر )": 8.0,
      "خل الطاووس ( 500 مللي )": 8.0,
      "خل تفاح الطاووس ( 500 مللي )": 8.0,
      "خل سبينيس ( لتر )": 3.0,
      "طحينة الطاووس برطمان وسط (260 جرام صافي)": 8.0,
      "طحينة الطاووس برطمان صغير (140 جرام صافي)": 8.0,
      "طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)": 8.0,
      "جالون خل طبيعي 1 عبوة 6 لتر": 8.0,
      "جالون خل طبيعي 2 عبوة 6 لتر": 8.0,
      "ماء ورد الطاووس 250 مللي": 8.0,
      "ماء زهر الطاووس 250 مللي": 8.0,
      "طحينة الطاووس باستلة 400 جرام صافي": 8.0,
      "ارز عريض الطاووس 1 كليو جرام (باكت 10 أكياس )": 8.0
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-007",
    "legacySeq": "7",
    "legacyClientCode": "001",
    "clientNameAr": "سبينيس",
    "applyToAllBranches": true,
    "startDate": "2026-09-15",
    "endDate": "2026-12-31",
    "productDiscountsByName": {
      "خل الطاووس ( لتر )": 8.0,
      "خل الطاووس ( 500 مللي )": 8.0,
      "خل تفاح الطاووس ( 500 مللي )": 8.0,
      "خل سبينيس ( لتر )": 4.0,
      "طحينة الطاووس برطمان وسط (260 جرام صافي)": 8.0,
      "طحينة الطاووس برطمان صغير (140 جرام صافي)": 8.0,
      "طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)": 8.0,
      "جالون خل طبيعي 1 عبوة 6 لتر": 8.0,
      "جالون خل طبيعي 2 عبوة 6 لتر": 8.0,
      "ماء ورد الطاووس 250 مللي": 8.0,
      "ماء زهر الطاووس 250 مللي": 8.0,
      "طحينة الطاووس باستلة 400 جرام صافي": 8.0,
      "ارز عريض الطاووس 1 كليو جرام (باكت 10 أكياس )": 8.0
    },
    "notes": ""
  },
  {
    "seedId": "INVD-S26-008",
    "legacySeq": "8",
    "legacyClientCode": "562",
    "clientNameAr": "شركة رويال هاوس للتجارة",
    "applyToAllBranches": true,
    "startDate": "2026-11-11",
    "endDate": "2026-12-31",
    "productDiscountsByName": {
      "خل الطاووس ( لتر )": 5.0,
      "خل الطاووس ( 900 مللي )": 5.0,
      "خل الطاووس ( 500 مللي )": 5.0,
      "جركن خل 30 لتر": 5.0,
      "خل تفاح الطاووس ( 500 مللي )": 5.0,
      "خل تفاح الطاووس ( 250 مللي )": 5.0,
      "خل اورجانو ( 900 مللي )": 5.0,
      "خل اورجانو ( 500 مللي )": 5.0,
      "جالون خل طبيعي 11 لتر": 5.0,
      "طحينة الطاووس برطمان وسط (260 جرام صافي)": 5.0,
      "طحينة الطاووس برطمان صغير (140 جرام صافي)": 5.0,
      "طحينة الطاووس ظرف (18 ظرف * 26 جرام صافي)": 5.0,
      "طحينة الطاووس 17 كجم قائم (16.4 كجم صافي)": 5.0,
      "طحينة الطاووس 1 كجم صافي": 5.0,
      "طحينة الطاووس عبوة 5 كجم قائم (4.8 كجم صافي)": 5.0,
      "باندل 4 خل الطاووس (1 لتر)": 5.0,
      "باندل 4 خل الطاووس (1 لتر) + كيس طحينة هدية": 5.0,
      "جالون خل طبيعي 1 عبوة 6 لتر": 5.0,
      "جالون خل طبيعي 2 عبوة 6 لتر": 5.0,
      "ماء ورد الطاووس 250 مللي": 5.0,
      "ماء زهر الطاووس 250 مللي": 5.0,
      "باندل تفاح + ورد + زهر (3 عبوة * 250 مللي)": 5.0,
      "طحينة الطاووس باستلة 400 جرام صافي": 5.0,
      "طحينة الطاووس ظرف (18 ظرف * 50 جرام صافي)": 5.0,
      "خل أبيض طبيعي فتفوتة 1 لتر": 5.0,
      "ارز عريض الطاووس 1 كليو جرام (باكت 10 أكياس )": 5.0
    },
    "notes": ""
  }
];

export function normalizeArabicName(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

function normalizeCodeNum(code) {
  const s = String(code || '').trim().toLowerCase();
  const digits = s.replace(/[^0-9]/g, '');
  return digits ? String(parseInt(digits, 10)) : '';
}

export function findMatchingClient(seedItem, clients = []) {
  const legacyCode = String(seedItem?.legacyClientCode || '').trim();
  const legacyCodeNum = normalizeCodeNum(legacyCode);
  const targetName = normalizeArabicName(seedItem?.clientNameAr);

  // 1. Exact code or numeric code match
  if (legacyCode) {
    const byCode = clients.find((c) => {
      const cCode = String(c.code || '').trim();
      const cId = String(c.id || '').trim();
      if (cCode === legacyCode || cId === legacyCode) return true;
      if (legacyCodeNum && (normalizeCodeNum(cCode) === legacyCodeNum || normalizeCodeNum(cId) === legacyCodeNum)) {
        return true;
      }
      return false;
    });
    if (byCode) return byCode;
  }

  // 2. Normalized exact name match
  if (targetName) {
    const exactName = clients.find((c) => {
      const names = [c.tradeNameAr, c.nameAr, c.name, c.tradeNameEn, c.nameEn].map(normalizeArabicName).filter(Boolean);
      return names.includes(targetName);
    });
    if (exactName) return exactName;

    // 3. Substring name match
    const partial = clients.find((c) => {
      const names = [c.tradeNameAr, c.nameAr, c.name, c.tradeNameEn, c.nameEn].map(normalizeArabicName).filter(Boolean);
      return names.some((n) => n.includes(targetName) || targetName.includes(n));
    });
    if (partial) return partial;
  }

  return null;
}

export function matchProductDiscounts(productDiscountsByName = {}, products = []) {
  const matchedProductDiscounts = {};
  const unmatchedProductNames = [];

  Object.entries(productDiscountsByName || {}).forEach(([rawName, pct]) => {
    const normTarget = normalizeArabicName(rawName);
    let found = products.find((p) => {
      const nAr = normalizeArabicName(p.nameAr);
      const nEn = normalizeArabicName(p.nameEn);
      return nAr === normTarget || nEn === normTarget;
    });
    if (!found) {
      found = products.find((p) => {
        const nAr = normalizeArabicName(p.nameAr);
        const nEn = normalizeArabicName(p.nameEn);
        return (nAr && (nAr.includes(normTarget) || normTarget.includes(nAr))) ||
               (nEn && (nEn.includes(normTarget) || normTarget.includes(nEn)));
      });
    }
    if (found) {
      matchedProductDiscounts[found.id] = Number(pct);
    } else {
      unmatchedProductNames.push(rawName);
    }
  });

  return { matchedProductDiscounts, unmatchedProductNames };
}

export function matchSales2026SeedToFirestore(clients = [], products = []) {
  const contracts = SALES_2026_CONTRACTS.map((item) => {
    const matchedClient = findMatchingClient(item, clients);
    return {
      ...item,
      matchedClient,
      matchedClientId: matchedClient?.id || '',
      matchedClientName: matchedClient?.tradeNameAr || matchedClient?.nameAr || matchedClient?.name || '',
    };
  });

  const invoiceDiscounts = SALES_2026_INVOICE_DISCOUNTS.map((item) => {
    const matchedClient = findMatchingClient(item, clients);
    const { matchedProductDiscounts, unmatchedProductNames } = matchProductDiscounts(item.productDiscountsByName, products);
    return {
      ...item,
      matchedClient,
      matchedClientId: matchedClient?.id || '',
      matchedClientName: matchedClient?.tradeNameAr || matchedClient?.nameAr || matchedClient?.name || '',
      matchedProductDiscounts,
      unmatchedProductNames,
    };
  });

  return { contracts, invoiceDiscounts };
}
