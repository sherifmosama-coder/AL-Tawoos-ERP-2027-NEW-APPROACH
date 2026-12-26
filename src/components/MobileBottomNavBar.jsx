import React from 'react';
import { Home, LayoutGrid, QrCode, Search, Bell } from 'lucide-react';

export default function MobileBottomNavBar({
  activeTab,
  onGoHome,
  onOpenTabs,
  onOpenQrScanner,
  onOpenSearch,
  alertsCount = 0,
  onOpenAlerts,
  isAr = false,
}) {
  const isHome = activeTab === 'landing';

  return (
    <nav
      dir={isAr ? 'rtl' : 'ltr'}
      aria-label={isAr ? 'التنقل السريع للهاتف' : 'Mobile quick navigation'}
      className="md:hidden no-print fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_20px_-6px_rgba(15,23,42,0.12)]"
    >
      <div className="grid grid-cols-5 items-center max-w-md mx-auto">
        <button
          type="button"
          onClick={onGoHome}
          className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl text-[10px] transition cursor-pointer ${
            isHome ? 'text-[#014EA8] font-extrabold' : 'text-slate-500 font-bold hover:text-slate-800'
          }`}
        >
          <Home className="w-4.5 h-4.5 shrink-0" />
          <span>{isAr ? 'الرئيسية' : 'Home'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenTabs}
          className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl text-[10px] text-slate-500 font-bold hover:text-slate-800 transition cursor-pointer"
        >
          <LayoutGrid className="w-4.5 h-4.5 shrink-0" />
          <span>{isAr ? 'التبويبات' : 'Tabs'}</span>
        </button>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={onOpenQrScanner}
            aria-label={isAr ? 'مسح QR' : 'Scan QR'}
            className="-mt-5 w-12 h-12 rounded-2xl bg-[#014EA8] hover:bg-[#013f8a] active:scale-95 text-white shadow-lg shadow-[#014EA8]/30 flex items-center justify-center transition cursor-pointer border-2 border-white"
          >
            <QrCode className="w-5 h-5 shrink-0" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenSearch}
          className="flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl text-[10px] text-slate-500 font-bold hover:text-slate-800 transition cursor-pointer"
        >
          <Search className="w-4.5 h-4.5 shrink-0" />
          <span>{isAr ? 'بحث' : 'Search'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAlerts}
          className="relative flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl text-[10px] text-slate-500 font-bold hover:text-slate-800 transition cursor-pointer"
        >
          <div className="relative">
            <Bell className="w-4.5 h-4.5 shrink-0" />
            {alertsCount > 0 && (
              <span className="absolute -top-1.5 -end-2 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                {alertsCount > 99 ? '99+' : alertsCount}
              </span>
            )}
          </div>
          <span>{isAr ? 'التنبيهات' : 'Alerts'}</span>
        </button>
      </div>
    </nav>
  );
}
