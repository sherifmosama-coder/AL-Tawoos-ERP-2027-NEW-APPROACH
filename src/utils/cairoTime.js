/**
 * Canonical Egypt / Cairo Timezone Utility (`Africa/Cairo`)
 *
 * Ensures all ERP calendar dates, invoice issuance timestamps, and Egypt Tax Authority
 * (ETA Portal) `dateTimeIssued` UTC timestamps stay aligned with Cairo time (`UTC+2` winter /
 * `UTC+3` summer DST) regardless of the user's browser timezone or local clock skew.
 */

export const CAIRO_TIMEZONE = 'Africa/Cairo';

const cairoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: CAIRO_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const cairoTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAIRO_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function resolveInstantMs(input) {
  if (input === null || input === undefined || input === '') return NaN;
  if (input instanceof Date) return input.getTime();
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
  if (typeof input?.toDate === 'function') {
    const dt = input.toDate();
    return dt instanceof Date ? dt.getTime() : NaN;
  }
  if (typeof input?.seconds === 'number') {
    return input.seconds * 1000 + Math.floor(Number(input.nanoseconds || 0) / 1e6);
  }
  if (typeof input === 'string') {
    const t = Date.parse(input);
    return Number.isFinite(t) ? t : NaN;
  }
  return NaN;
}

/**
 * Formats a Date / Firestore Timestamp / ISO instant strictly as Cairo calendar date `YYYY-MM-DD`.
 * Pure calendar strings starting with `YYYY-MM-DD` (without a time zone/time component) are preserved.
 */
export function formatCairoDateKey(dateInput = new Date()) {
  if (!dateInput) return '';
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed.slice(0, 10)) && !/[T\s]\d{2}:\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    // ISO datetime string with time component -> convert instant into Cairo calendar date
    const parsedMs = resolveInstantMs(trimmed);
    if (Number.isFinite(parsedMs)) {
      return cairoDateFormatter.format(new Date(parsedMs));
    }
    return trimmed.slice(0, 10);
  }
  const ms = resolveInstantMs(dateInput);
  if (!Number.isFinite(ms)) return '';
  return cairoDateFormatter.format(new Date(ms));
}

/**
 * Returns today's calendar date `YYYY-MM-DD` in `Africa/Cairo`.
 */
export function getCairoTodayDateKey(nowMs = Date.now(), serverOffsetMs = 0) {
  const effectiveMs = Number(nowMs || Date.now()) + Number(serverOffsetMs || 0);
  return cairoDateFormatter.format(new Date(effectiveMs));
}

/**
 * Returns formatted Cairo date, time, and combined string for display in UI headers.
 */
export function formatCairoDateTime(nowMs = Date.now(), serverOffsetMs = 0) {
  const effectiveMs = Number(nowMs || Date.now()) + Number(serverOffsetMs || 0);
  const dt = new Date(effectiveMs);
  const cairoDate = cairoDateFormatter.format(dt);
  const rawTime = cairoTimeFormatter.format(dt);
  const cairoTime = rawTime.startsWith('24:') ? `00:${rawTime.slice(3)}` : rawTime;
  return {
    cairoDate,
    cairoTime,
    cairoDateTime: `${cairoDate} ${cairoTime}`,
    effectiveMs,
  };
}

/**
 * Computes ETA-compliant UTC `dateTimeIssued` (`YYYY-MM-DDTHH:mm:ssZ`) anchored to
 * Cairo calendar days (`Africa/Cairo`) and never exceeding ETA Portal server UTC time:
 *  - Today in Cairo (`rawDate === todayCairo`): current synchronized UTC minus 2m safety buffer.
 *  - Past Cairo date (`rawDate < todayCairo`): midday UTC (`T10:00:00Z`), clamped <= safeNowMs.
 *  - Future Cairo date (`rawDate > todayCairo`): `${rawDate}T10:00:00Z` (flagged blocked by readiness).
 */
export function buildEtaDateTimeIssued(
  invoiceDate,
  { nowMs = Date.now(), serverOffsetMs = 0, safetyMarginSeconds = 120 } = {}
) {
  const effectiveNowMs = Number(nowMs || Date.now()) + Number(serverOffsetMs || 0);
  const marginMs = Math.max(30, Number(safetyMarginSeconds || 120)) * 1000;
  const safeNowMs = effectiveNowMs - marginMs;
  const todayCairo = getCairoTodayDateKey(effectiveNowMs, 0);
  const rawDate = String(invoiceDate || '').slice(0, 10);

  if (!rawDate || rawDate === todayCairo) {
    return new Date(safeNowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  if (rawDate < todayCairo) {
    const candidateMs = Date.parse(`${rawDate}T10:00:00Z`);
    const clampedMs = Number.isFinite(candidateMs) ? Math.min(candidateMs, safeNowMs) : safeNowMs;
    return new Date(clampedMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  return `${rawDate}T10:00:00Z`;
}
