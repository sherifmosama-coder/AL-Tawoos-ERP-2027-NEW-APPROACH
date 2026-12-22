import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clock, Shield, Calendar, Wallet, Settings, HeartPulse, BarChart3, Landmark } from 'lucide-react';
import FolderTabs from '../FolderTabs';

const TAB_CONFIGS = {
  hr_insurance: {
    titleAr: 'التأمينات الاجتماعية والطبية',
    titleEn: 'Social & Medical Insurance',
    subtabs: [
      { id: 'social', icon: Shield, labelAr: 'التأمينات الاجتماعية', labelEn: 'Social Insurance', descAr: 'متابعة الفترات التأمينية، حصتي الشركة والموظف، وإجمالي المستحق لهيئة التأمينات (2020204).', descEn: 'Track employee insurance periods, company & employee shares, and totals due to Social Insurance Authority (2020204).' },
      { id: 'medical', icon: HeartPulse, labelAr: 'التأمين الطبي', labelEn: 'Medical Insurance', descAr: 'دليل المشتركين في التأمين الطبي، أرقام الوثائق والبطاقات وتواريخ التجديد.', descEn: 'Directory of medically insured employees, policy/card numbers, and renewal dates.' },
    ],
  },
  hr_attendance: {
    titleAr: 'الحضور والانصراف والإجازات',
    titleEn: 'Attendance, Overtime & Leaves',
    subtabs: [
      { id: 'attendance', icon: Clock, labelAr: 'الحضور والغياب والإضافي', labelEn: 'Attendance & Overtime', descAr: 'تسجيل الغياب، التأخير، العمل الإضافي وربطها التلقائي بالرواتب.', descEn: 'Track absences, late arrivals, and overtime feeding directly into payroll.' },
      { id: 'leaves', icon: Calendar, labelAr: 'الإجازات والعطلات الرسمية', labelEn: 'Leaves & Holidays', descAr: 'إدارة أرصدة الإجازات (سنوي، مرضي، عارضة، بدون أجر) والعطلات الرسمية المصرية.', descEn: 'Manage leave balances, approval requests, and official Egyptian public holidays.' },
      { id: 'kpis', icon: BarChart3, labelAr: 'مؤشرات الأداء (KPIs)', labelEn: 'KPIs & Performance', descAr: 'متابعة وتقييم مؤشرات الأداء لكل إدارة وموظف.', descEn: 'Track and review performance KPIs per department and employee.' },
    ],
  },
  hr_payroll: {
    titleAr: 'الرواتب والأجور وكشوف الصرف',
    titleEn: 'Salaries & Payroll',
    subtabs: [
      { id: 'structures', icon: Wallet, labelAr: 'هياكل وتعديلات الرواتب', labelEn: 'Salary Structures', descAr: 'الراتب الأساسي، الحوافز، المكافآت، بنود العقد وسجل التعديلات التاريخي.', descEn: 'Base salary, incentives, bonuses, contract articles, and salary-change timeline.' },
      { id: 'run', icon: Calendar, labelAr: 'مسير الرواتب الشهري', labelEn: 'Monthly Payroll Run', descAr: 'الحساب التلقائي للرواتب وربط الصرف النقدي والتحويل البنكي بدليل الحسابات.', descEn: 'Auto-calculated monthly payroll linked to cash/bank payments and GL accounts.' },
      { id: 'bank', icon: Landmark, labelAr: 'بيانات التحويل البنكي', labelEn: 'Bank Transfer Data', descAr: 'مراجعة سريعة (محمية بصلاحيات سرية) لبيانات الحسابات البنكية للموظفين.', descEn: 'RBAC-protected review of employee bank transfer accounts.' },
    ],
  },
  hr_config: {
    titleAr: 'سياسات وإعدادات الموارد البشرية',
    titleEn: 'HR Policies & Configuration',
    subtabs: [
      { id: 'policies', icon: Settings, labelAr: 'سياسات العمل والحضور', labelEn: 'Work & Attendance Policies', descAr: 'ساعات العمل، قواعد التأخير والإضافي، أيام الإجازة الأسبوعية والعطلات الرسمية.', descEn: 'Working hours, late/overtime rules, weekly off days, and holiday calendar.' },
      { id: 'insurance_rates', icon: Shield, labelAr: 'فترات ونسب التأمينات', labelEn: 'Social Insurance Rates', descAr: 'نسب حصة الشركة والموظف والحد الأدنى والأقصى للأجر التأميني حسب الفترات القانونية.', descEn: 'Statutory company/employee rates and wage caps by law period.' },
      { id: 'gl_links', icon: Landmark, labelAr: 'ربط حسابات الرواتب (GL)', labelEn: 'Payroll GL Links', descAr: 'تعيين حسابات الأجور والمصروفات والأجور المستحقة (2020301) والتأمينات (2020204).', descEn: 'Map wage expense, accrued wages (2020301), social insurance (2020204), and loans (1020402).' },
    ],
  },
};

export default function HrModuleStub({ tabId = 'hr_insurance' }) {
  const { i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  const cfg = TAB_CONFIGS[tabId] || TAB_CONFIGS.hr_insurance;
  const [subTab, setSubTab] = useState(cfg.subtabs[0]?.id || '');

  const currentSub = cfg.subtabs.find((s) => s.id === subTab) || cfg.subtabs[0];
  const Icon = currentSub?.icon || Clock;

  return (
    <div className="w-full p-4 sm:p-6 max-w-7xl mx-auto space-y-4" dir={isAr ? 'rtl' : 'ltr'}>
      <div>
        <FolderTabs
          size="md"
          ariaLabel={isAr ? cfg.titleAr : cfg.titleEn}
          activeId={currentSub?.id}
          onChange={setSubTab}
          tabs={cfg.subtabs.map((s) => ({
            id: s.id,
            icon: s.icon,
            label: isAr ? s.labelAr : s.labelEn,
          }))}
        />
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3 relative z-10">
          <div className="w-12 h-12 rounded-2xl bg-brand-50 text-brand-600 border border-brand-100 flex items-center justify-center mx-auto">
            <Icon className="w-6 h-6" />
          </div>
          <h3 className="text-base font-black text-slate-900">
            {isAr ? currentSub?.labelAr : currentSub?.labelEn}
          </h3>
          <p className="text-xs font-medium text-slate-500 max-w-md mx-auto leading-relaxed">
            {isAr ? currentSub?.descAr : currentSub?.descEn}
          </p>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-bold">
            {isAr ? 'المرحلة التالية — جاهز للتنفيذ' : 'Next Phase — Ready to Build'}
          </span>
        </div>
      </div>
    </div>
  );
}
