import React, { useState } from 'react';
import { Mail, Plus, X, ShieldCheck } from 'lucide-react';
import { isGoogleEmailAddress } from '../../schemas/personnelSchema';

/**
 * Reusable dynamic list editor for multiple login emails (Gmail & company domains).
 * Supports up to 10 unique emails per employee/user, keeping `loginEmails[0]` as primary.
 */
export default function MultiLoginEmailsEditor({
  emails = [],
  onChange,
  isAr = true,
  disabled = false,
  maxEmails = 10,
}) {
  const [draft, setDraft] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const cleanList = Array.isArray(emails)
    ? emails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
    : [];

  const handleAdd = () => {
    const candidate = draft.trim().toLowerCase();
    if (!candidate) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) {
      setErrMsg(isAr ? 'يرجى إدخال بريد إلكتروني صحيح.' : 'Please enter a valid email address.');
      return;
    }
    if (cleanList.includes(candidate)) {
      setErrMsg(isAr ? 'هذا البريد مضاف بالفعل.' : 'This email is already added.');
      return;
    }
    if (cleanList.length >= maxEmails) {
      setErrMsg(
        isAr ? `الحد الأقصى ${maxEmails} بريد إلكتروني.` : `Maximum ${maxEmails} emails allowed.`
      );
      return;
    }
    setErrMsg('');
    onChange([...cleanList, candidate]);
    setDraft('');
  };

  const handleRemove = (target) => {
    onChange(cleanList.filter((e) => e !== target));
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAdd();
    }
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <label
          className="font-bold text-slate-700 inline-flex items-center gap-1.5"
          title={
            isAr
              ? 'إيميلات Gmail أو الشركة المسموح بها لتسجيل الدخول'
              : 'Gmail or company emails allowed for sign-in'
          }
        >
          <Mail className="w-3.5 h-3.5 text-brand-600" />
          <span>{isAr ? 'إيميلات الدخول' : 'Login Emails'}</span>
          <span className="font-mono text-[10px] font-semibold text-slate-400" dir="ltr">
            {cleanList.length}/{maxEmails}
          </span>
          {cleanList.length > 0 && (
            <span
              className="inline-flex items-center text-emerald-600"
              title={
                isAr
                  ? 'يمكن للموظف تسجيل الدخول بأي من الإيميلات المضافة.'
                  : 'The employee can sign in using any of the listed emails.'
              }
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            </span>
          )}
        </label>
      </div>

      {!disabled && (
        <div className="flex items-center gap-2">
          <input
            type="email"
            dir="ltr"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (errMsg) setErrMsg('');
            }}
            onKeyDown={handleKeyDown}
            placeholder="name@gmail.com"
            className="flex-1 px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="button"
            onClick={handleAdd}
            disabled={cleanList.length >= maxEmails}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isAr ? 'إضافة' : 'Add'}</span>
          </button>
        </div>
      )}

      {errMsg && <p className="text-[11px] font-bold text-rose-600">{errMsg}</p>}

      {cleanList.length === 0 ? (
        <p
          className="text-[11px] text-slate-400 font-medium"
          title={
            isAr
              ? 'يمكنك إضافة أكثر من حساب Gmail أو بريد شركة للدخول.'
              : 'You can link multiple Gmail or company emails.'
          }
        >
          {isAr ? 'لا توجد إيميلات' : 'No emails added'}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {cleanList.map((addr, idx) => {
            const isGoogle = isGoogleEmailAddress(addr);
            return (
              <span
                key={addr}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 shadow-2xs font-mono text-[11px] text-slate-800"
              >
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[9px] font-sans font-extrabold ${
                    idx === 0
                      ? 'bg-brand-50 text-brand-700 border border-brand-200'
                      : isGoogle
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {idx === 0
                    ? isAr ? 'رئيسي' : 'Primary'
                    : isGoogle
                      ? 'Gmail'
                      : isAr ? 'شركة' : 'Company'}
                </span>
                <span dir="ltr">{addr}</span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => handleRemove(addr)}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    title={isAr ? 'إزالة' : 'Remove'}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
