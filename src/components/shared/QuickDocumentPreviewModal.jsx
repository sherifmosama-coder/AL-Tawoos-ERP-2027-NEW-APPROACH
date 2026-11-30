import React, { useState, useEffect } from 'react';
import {
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
} from 'firebase/firestore';
import {
  X,
  Printer,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  Languages,
  FileText,
} from 'lucide-react';
import { db } from '../../firebase';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import EtaPdfBadgeButton from '../invoicing/EtaPdfBadgeButton';
import {
  renderInvoiceDocumentHtml,
  openInvoicePrintWindow,
} from '../../utils/invoicePrintBuilder';
import {
  buildInvoiceDocumentModel,
  DOC_TYPES,
} from '../../utils/salesInvoicingEngine';
import {
  buildDispatchDocumentModel,
  renderDispatchDocumentHtml,
} from '../../utils/dispatchDocumentBuilder';
import {
  buildReturnDocumentModel,
  renderReturnDocumentHtml,
} from '../../utils/returnDocumentBuilder';
import { makeTripDispatchDocId } from '../../utils/truckDispatchUtils';

/**
 * Universal Generated Document Quick Viewer (`invoice` | `dispatch` | `return`).
 * Renders the exact A4 generated document HTML right inside the current tab
 * when clicking a document chip (`DD-XXXXX`, `RET-XXXXX`, `INV-#`, `PL-#`, `DN-#`),
 * while offering Print, Language Switch (for Invoices/DNs), and Jump to Dedicated Tab.
 */
export default function QuickDocumentPreviewModal({
  previewState = null, // { kind: 'invoice'|'dispatch'|'return', docId?, orderId?, docType?, tripId?, docNumber?, dispatchDoc?, routeHash?, title? }
  onClose = () => {},
  isAr = true,
  zIndexClass = 'z-[95]',
}) {
  const { companyProfile } = useCompanyProfile();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [renderedHtml, setRenderedHtml] = useState('');
  const [resolvedTitle, setResolvedTitle] = useState('');
  const [invoiceCtx, setInvoiceCtx] = useState(null);
  const [previewLang, setPreviewLang] = useState(isAr ? 'ar' : 'en');

  const isOpen = Boolean(previewState);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!previewState) {
      setRenderedHtml('');
      setErrorMsg('');
      setInvoiceCtx(null);
      return;
    }

    let cancelled = false;
    const loadAndRender = async () => {
      setLoading(true);
      setErrorMsg('');
      setRenderedHtml('');
      setInvoiceCtx(null);

      try {
        const kind = previewState.kind;

        if (kind === 'invoice') {
          let invData = null;
          if (previewState.docId) {
            const snap = await getDoc(doc(db, 'sales_invoices', String(previewState.docId)));
            if (snap.exists()) invData = { id: snap.id, ...snap.data() };
          }
          if (!invData && previewState.orderId) {
            const q = query(
              collection(db, 'sales_invoices'),
              where('orderId', '==', String(previewState.orderId))
            );
            const snap = await getDocs(q);
            const all = snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter(
                (d) =>
                  String(d.status || 'issued').toLowerCase() !== 'voided' &&
                  String(d.status || 'issued').toLowerCase() !== 'superseded' &&
                  d.isLatestVersion !== false
              );
            invData =
              all.find((d) => !previewState.docType || d.docType === previewState.docType) ||
              all[0] ||
              null;
          }
          if (!invData && previewState.serialNo) {
            const serialRaw = String(previewState.serialNo).trim();
            const serialVariants = Array.from(
              new Set([serialRaw, serialRaw.replace(/^(INV|PL|DN)-/i, '')].filter(Boolean))
            );
            for (const sVal of serialVariants) {
              const sSnap = await getDocs(
                query(collection(db, 'sales_invoices'), where('serialNo', '==', sVal))
              );
              const matches = sSnap.docs
                .map((d) => ({ id: d.id, ...d.data() }))
                .filter(
                  (d) =>
                    String(d.status || 'issued').toLowerCase() !== 'voided' &&
                    String(d.status || 'issued').toLowerCase() !== 'superseded' &&
                    d.isLatestVersion !== false
                );
              if (matches.length > 0) {
                invData =
                  matches.find((d) => !previewState.docType || d.docType === previewState.docType) ||
                  matches[0];
                break;
              }
            }
          }
          if (!invData) {
            throw new Error(
              isAr ? 'تعذر العثور على سجل المستند المعتمد.' : 'Committed invoice document not found.'
            );
          }

          let snapshotModel = invData.modelSnapshot || null;
          if (!snapshotModel && invData.orderId) {
            const ordSnap = await getDoc(doc(db, 'sales_orders', String(invData.orderId)));
            if (ordSnap.exists()) {
              snapshotModel = buildInvoiceDocumentModel({
                order: { id: ordSnap.id, ...ordSnap.data() },
                docType: invData.docType || DOC_TYPES.TAWOOS,
                serialNo: invData.serialNo || '',
                invoiceDate: invData.invoiceDate || '',
                companyProfile,
                options: {
                  lang: invData.lang || (isAr ? 'ar' : 'en'),
                  hideBonus: Boolean(invData.hideBonus),
                  cashSales: Boolean(invData.cashSales),
                  isSplitLoad: Boolean(invData.isSplitLoad),
                  version: Number(invData.version || 1),
                },
              });
            }
          }
          if (!snapshotModel) {
            throw new Error(
              isAr ? 'لا تتوفر نسخة محفوظة لعرض هذا المستند.' : 'No snapshot available for this document.'
            );
          }
          const initialLang = invData.lang === 'en' ? 'en' : invData.lang === 'ar' ? 'ar' : isAr ? 'ar' : 'en';
          if (cancelled) return;
          setPreviewLang(initialLang);
          setInvoiceCtx({ invData, snapshotModel });
          setResolvedTitle(
            previewState.title ||
              `${invData.docType || 'Invoice'} #${invData.serialNo || ''}`
          );
          const html = renderInvoiceDocumentHtml(snapshotModel, companyProfile, {
            lang: initialLang,
            hideBonus:
              invData.docType === DOC_TYPES.DELIVERY_NOTE ? Boolean(invData.hideBonus) : false,
            isVoided: String(invData.status || '').toLowerCase() === 'voided',
          });
          setRenderedHtml(html);
          return;
        }

        // Dispatch ('DD-XXXXX') or Return ('RET-XXXXX') Document
        const tripId = String(previewState.tripId || '').trim();
        let dDoc = previewState.dispatchDoc || null;
        if (!dDoc && tripId) {
          const tdSnap = await getDoc(doc(db, 'truck_dispatches', tripId));
          if (tdSnap.exists()) dDoc = { id: tdSnap.id, ...tdSnap.data() };
        }
        if (!dDoc && previewState.orderId) {
          const ordSnap = await getDoc(doc(db, 'sales_orders', String(previewState.orderId)));
          if (ordSnap.exists()) {
            const ord = ordSnap.data();
            const inferredTripId =
              ord.fgWarehouseDispatchId ||
              (Number(ord.loadingOrderNumber || 0) > 0
                ? makeTripDispatchDocId(ord.loadingDate || ord.invoiceDate, ord.loadingOrderNumber)
                : '');
            if (inferredTripId) {
              const tdSnap = await getDoc(doc(db, 'truck_dispatches', inferredTripId));
              if (tdSnap.exists()) dDoc = { id: tdSnap.id, ...tdSnap.data() };
            }
          }
        }

        const effectiveDoc = dDoc || {};

        if (kind === 'dispatch') {
          const versions = Array.isArray(effectiveDoc.dispatchDocVersions)
            ? effectiveDoc.dispatchDocVersions
            : [];
          const currentVer =
            versions.find((v) => v?.status === 'current') ||
            versions[versions.length - 1] ||
            null;

          if (currentVer?.modelSnapshot) {
            const html = renderDispatchDocumentHtml(currentVer.modelSnapshot, {}, {
              docNumber: currentVer.docNumber || effectiveDoc.latestDispatchDocNumber || '',
              versionNumber: Number(currentVer.versionNumber || 1),
              isLegacy: currentVer.status === 'superseded',
            });
            if (cancelled) return;
            setResolvedTitle(
              currentVer.docNumber ||
                effectiveDoc.latestDispatchDocNumber ||
                previewState.title ||
                (isAr ? 'إذن صرف الشاحنة' : 'Dispatch Doc')
            );
            setRenderedHtml(html);
            return;
          }

          // Fallback: build fresh model from trip orders (also supports draft dispatch preview before confirmation)
          const [ordersSnap, prodsSnap, clientsSnap] = await Promise.all([
            getDocs(collection(db, 'sales_orders')),
            getDocs(collection(db, 'finished_products')),
            getDocs(collection(db, 'clients')),
          ]);
          const allOrders = ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const products = prodsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const clients = clientsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const resolvedTripId = tripId || effectiveDoc.id || '';
          const tripOrders = allOrders.filter(
            (o) =>
              o &&
              !o.isSplitParent &&
              o.confirmationStatus !== 'canceled' &&
              (o.id === previewState.orderId ||
                (resolvedTripId &&
                  (o.fgWarehouseDispatchId === resolvedTripId ||
                    (Number(o.loadingOrderNumber || 0) > 0 &&
                      makeTripDispatchDocId(o.loadingDate || o.invoiceDate, o.loadingOrderNumber) ===
                        resolvedTripId))))
          );
          if (!dDoc && tripOrders.length === 0) {
            throw new Error(
              isAr ? 'بيان صرف الشاحنة غير متاح لهذه الرحلة.' : 'Truck dispatch document not found for this trip.'
            );
          }
          const builtModel = buildDispatchDocumentModel({
            trip: {
              id: resolvedTripId,
              loadingDate: effectiveDoc.loadingDate || tripOrders[0]?.loadingDate || '',
              loadingOrderNumber:
                effectiveDoc.loadingOrderNumber || tripOrders[0]?.loadingOrderNumber || '',
              vehicleId: effectiveDoc.vehicleId || tripOrders[0]?.assignedVehicleId || '',
              vehicleDisplayName:
                effectiveDoc.vehicleDisplayName ||
                effectiveDoc.vehicleName ||
                tripOrders[0]?.assignedVehicleName ||
                '',
              plateNumber: effectiveDoc.plateNumber || tripOrders[0]?.assignedVehiclePlate || '',
              primaryDriverName:
                effectiveDoc.driverName || tripOrders[0]?.assignedDriverName || '',
              primaryRepName:
                effectiveDoc.deliveryRepName || tripOrders[0]?.assignedDeliveryRepName || '',
              orders: tripOrders,
              dispatchDoc: dDoc,
            },
            finishedProducts: products,
            clients,
            companyProfile,
            appOriginUrl:
              typeof window !== 'undefined'
                ? `${window.location.origin}${window.location.pathname}`
                : '',
            versionNumber: Number(currentVer?.versionNumber || 1),
          });
          const html = renderDispatchDocumentHtml(builtModel, {}, {
            docNumber:
              effectiveDoc.latestDispatchDocNumber ||
              previewState.docNumber ||
              (isAr ? 'مسودة' : 'DRAFT'),
            versionNumber: Number(currentVer?.versionNumber || 1),
          });
          if (cancelled) return;
          setResolvedTitle(
            effectiveDoc.latestDispatchDocNumber ||
              previewState.title ||
              (isAr ? 'مسودة إذن صرف' : 'Draft Dispatch Doc')
          );
          setRenderedHtml(html);
          return;
        }

        if (kind === 'return') {
          const [ordersSnap, prodsSnap] = await Promise.all([
            getDocs(collection(db, 'sales_orders')),
            getDocs(collection(db, 'finished_products')),
          ]);
          const allOrders = ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const products = prodsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const resolvedTripId = tripId || effectiveDoc.id || '';
          const tripOrders = allOrders.filter(
            (o) =>
              o &&
              !o.isSplitParent &&
              o.confirmationStatus !== 'canceled' &&
              (o.id === previewState.orderId ||
                (resolvedTripId &&
                  (o.fgWarehouseDispatchId === resolvedTripId ||
                    (Number(o.loadingOrderNumber || 0) > 0 &&
                      makeTripDispatchDocId(o.loadingDate || o.invoiceDate, o.loadingOrderNumber) ===
                        resolvedTripId))))
          );
          if (!dDoc && tripOrders.length === 0) {
            throw new Error(
              isAr ? 'بيان المرتجع غير متاح لهذه الرحلة.' : 'Return document not found for this trip.'
            );
          }
          const retModel = buildReturnDocumentModel({
            trip: {
              id: resolvedTripId,
              loadingDate: effectiveDoc.loadingDate || tripOrders[0]?.loadingDate || '',
              loadingOrderNumber:
                effectiveDoc.loadingOrderNumber || tripOrders[0]?.loadingOrderNumber || '',
              vehicleDisplayName:
                effectiveDoc.vehicleDisplayName ||
                effectiveDoc.vehicleName ||
                tripOrders[0]?.assignedVehicleName ||
                '',
              plateNumber: effectiveDoc.plateNumber || tripOrders[0]?.assignedVehiclePlate || '',
              primaryDriverName:
                effectiveDoc.driverName || tripOrders[0]?.assignedDriverName || '',
              primaryRepName:
                effectiveDoc.deliveryRepName || tripOrders[0]?.assignedDeliveryRepName || '',
              orders: tripOrders,
              dispatchDoc: dDoc,
            },
            finishedProducts: products,
            companyProfile,
            appOriginUrl:
              typeof window !== 'undefined'
                ? `${window.location.origin}${window.location.pathname}`
                : '',
            returnDocNumber:
              effectiveDoc.latestReturnDocNumber ||
              previewState.docNumber ||
              (isAr ? 'مسودة' : 'DRAFT'),
          });
          const html = renderReturnDocumentHtml(retModel, {});
          if (cancelled) return;
          setResolvedTitle(
            effectiveDoc.latestReturnDocNumber ||
              previewState.title ||
              (isAr ? 'إذن المرتجع' : 'Return Doc')
          );
          setRenderedHtml(html);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err?.message || (isAr ? 'تعذر تحميل المستند.' : 'Failed loading document.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadAndRender();
    return () => {
      cancelled = true;
    };
  }, [previewState, companyProfile, isAr]);

  // Re-render invoice cleanly if preview language toggled
  useEffect(() => {
    if (!invoiceCtx) return;
    const { invData, snapshotModel } = invoiceCtx;
    const html = renderInvoiceDocumentHtml(snapshotModel, companyProfile, {
      lang: previewLang,
      hideBonus:
        invData.docType === DOC_TYPES.DELIVERY_NOTE ? Boolean(invData.hideBonus) : false,
      isVoided: String(invData.status || '').toLowerCase() === 'voided',
    });
    setRenderedHtml(html);
  }, [previewLang, invoiceCtx, companyProfile]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4`}
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden"
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-600" />
            <span className="font-black text-sm text-slate-900 font-mono">
              {resolvedTitle || previewState?.docNumber || previewState?.title || 'Document'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {invoiceCtx?.invData && (
              <EtaPdfBadgeButton
                docItem={invoiceCtx.invData}
                isAr={isAr}
                size="sm"
                stopPropagation={false}
                onError={(err) =>
                  setErrorMsg(
                    err?.message || (isAr ? 'تعذر تحميل ملف PDF من ETA.' : 'Failed loading ETA PDF.')
                  )
                }
              />
            )}

            {invoiceCtx && (
              <button
                type="button"
                onClick={() => setPreviewLang((l) => (l === 'ar' ? 'en' : 'ar'))}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Languages className="w-3.5 h-3.5 text-indigo-600" />
                <span>{previewLang === 'ar' ? 'العربية' : 'English'}</span>
              </button>
            )}

            {previewState?.routeHash && (
              <button
                type="button"
                onClick={() => {
                  const target = previewState.routeHash;
                  onClose?.();
                  if (typeof window !== 'undefined') window.location.hash = target;
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-indigo-600" />
                <span>{isAr ? 'فتح التبويب المخصص' : 'Go to Dedicated Tab'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={!renderedHtml || loading}
              onClick={() =>
                openInvoicePrintWindow(renderedHtml, {
                  documentTitle: resolvedTitle || 'Document',
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isAr ? 'طباعة' : 'Print'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 bg-slate-200/70 p-2 sm:p-4 overflow-hidden flex items-center justify-center">
          {loading ? (
            <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-bold text-slate-700">
              <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
              <span>{isAr ? 'جاري تحميل المستند...' : 'Loading generated document...'}</span>
            </div>
          ) : errorMsg ? (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2 max-w-md">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : renderedHtml ? (
            <iframe
              title="quick-generated-document-preview"
              srcDoc={renderedHtml}
              className="w-full h-full rounded-xl border border-slate-300 bg-white shadow-inner"
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
