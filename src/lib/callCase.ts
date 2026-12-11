export type CallCase = "PRE_DUE_3D" | "DUE_TODAY" | "OVERDUE";

export const CALL_CASE_PRE_DUE: CallCase = "PRE_DUE_3D";
export const CALL_CASE_DUE_TODAY: CallCase = "DUE_TODAY";
export const CALL_CASE_OVERDUE: CallCase = "OVERDUE";

/** How many days before the due date a reminder call is allowed. */
export const PRE_DUE_WINDOW_DAYS = 3;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type CallCaseResolution =
  | { callCase: CallCase; ok: true; daysUntilDue?: number }
  | { callCase: null; ok: false; reason: string; daysUntilDue?: number };

export function isCallCase(value: string | null | undefined): value is CallCase {
  return value === CALL_CASE_PRE_DUE || value === CALL_CASE_DUE_TODAY || value === CALL_CASE_OVERDUE;
}

/** Convert a Date or ISO/YYYY-MM-DD string to a UTC-midnight day epoch in Asia/Bangkok (UTC+7). */
function toBangkokDayEpoch(input: string | Date | null | undefined): number | null {
  if (input == null) return null;

  if (typeof input === "string") {
    const s = input.trim();
    if (!s) return null;

    const bareDate = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (bareDate) {
      const y = Number(bareDate[1]);
      const m = Number(bareDate[2]);
      const d = Number(bareDate[3]);
      const check = new Date(Date.UTC(y, m - 1, d));
      if (
        check.getUTCFullYear() !== y ||
        check.getUTCMonth() !== m - 1 ||
        check.getUTCDate() !== d
      ) {
        return null;
      }
      return Date.UTC(y, m - 1, d);
    }

    const parsed = new Date(s);
    if (Number.isNaN(parsed.getTime())) return null;
    const shifted = new Date(parsed.getTime() + BANGKOK_OFFSET_MS);
    return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  }

  if (Number.isNaN(input.getTime())) return null;
  const shifted = new Date(input.getTime() + BANGKOK_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
}

function parsePositiveInt(value: string | number | null | undefined): number | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  const trimmed = String(value).trim();
  if (!/^[+-]?\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Skip reasons, the same text the backend stores in call_list_items.call_outcome
 * (Go constants Skip* in src/services/call_case.go).
 */
export const SKIP_NO_DUE_DATE = "ไม่มีวันครบกำหนดชำระ";
export const SKIP_BEFORE_START = "ยังไม่ถึงวันเริ่มชำระ";
export const SKIP_PAST_DUE_NO_DATA = "เลยกำหนดแล้ว รอข้อมูลยอดค้างชำระ";
export const SKIP_NOT_IN_WINDOW = "ยังไม่ถึงช่วงแจ้งเตือน";

/**
 * Preview which script case the backend will select for a debtor.
 * Mirrors Go `ResolveCallCase` (src/services/call_case.go) in Asia/Bangkok,
 * checked in this order:
 *
 *  1. overdue_installment > 0      -> OVERDUE
 *  2. no due date                  -> skip
 *  3. today < payment_start_date   -> skip
 *  4. due date already passed      -> skip (waits for overdue data)
 *  5. due date is today            -> DUE_TODAY
 *  6. due date in 1..3 days        -> PRE_DUE_3D
 *  7. due date further away        -> skip
 *
 * This is a preview only; the backend decides when it calls.
 */
export function resolveCallCase(
  dueDate: string | Date | null | undefined,
  overdueInstallment: string | number | null | undefined,
  now: Date = new Date(),
  paymentStartDate?: string | Date | null,
): CallCaseResolution {
  if (parsePositiveInt(overdueInstallment) !== null) {
    return { callCase: CALL_CASE_OVERDUE, ok: true };
  }

  const dueDay = toBangkokDayEpoch(dueDate);
  if (dueDay === null) {
    return { callCase: null, ok: false, reason: SKIP_NO_DUE_DATE };
  }

  const today = toBangkokDayEpoch(now);
  if (today === null) {
    return { callCase: null, ok: false, reason: "Invalid current time" };
  }

  const days = Math.round((dueDay - today) / MS_PER_DAY);

  const startDay = toBangkokDayEpoch(paymentStartDate);
  if (startDay !== null && today < startDay) {
    return { callCase: null, ok: false, reason: SKIP_BEFORE_START, daysUntilDue: days };
  }

  if (days < 0) {
    return { callCase: null, ok: false, reason: SKIP_PAST_DUE_NO_DATA, daysUntilDue: days };
  }
  if (days === 0) {
    return { callCase: CALL_CASE_DUE_TODAY, ok: true, daysUntilDue: 0 };
  }
  if (days <= PRE_DUE_WINDOW_DAYS) {
    return { callCase: CALL_CASE_PRE_DUE, ok: true, daysUntilDue: days };
  }
  return { callCase: null, ok: false, reason: SKIP_NOT_IN_WINDOW, daysUntilDue: days };
}

export interface CallCaseBadgeMeta {
  label: string;
  description: string;
  className: string;
}

export const CALL_CASE_BADGE_CONFIG: Record<CallCase | "SKIPPED", CallCaseBadgeMeta> = {
  PRE_DUE_3D: {
    label: "PRE-DUE",
    description: "แจ้งเตือนใกล้ครบกำหนด (1–3 วัน)",
    className: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/30",
  },
  DUE_TODAY: {
    label: "DUE",
    description: "แจ้งเตือนครบกำหนดชำระวันนี้",
    className: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  },
  OVERDUE: {
    label: "OVERDUE",
    description: "ติดตามการค้างชำระ",
    className: "bg-destructive/10 text-destructive border-destructive/30",
  },
  SKIPPED: {
    label: "Skipped",
    description: "ยังไม่ถึงกำหนดโทร (ข้าม)",
    className: "bg-muted text-muted-foreground border-border",
  },
};

export type CallCaseTone = "info" | "warning" | "muted" | "danger";

export interface CallCasePreview {
  callCase: CallCase | null;
  daysUntilDue: number | null;
  label: string;
  tone: CallCaseTone;
}

export const CALL_CASE_TONE_CLASSES: Record<CallCaseTone, string> = {
  info: "bg-sky-500/10 text-sky-600 border-sky-500/20",
  warning: "bg-amber-500/10 text-amber-600 border-amber-500/20",
  muted: "bg-muted text-muted-foreground border-border",
  danger: "bg-rose-500/10 text-rose-600 border-rose-500/20",
};

/** วันนี้ตามเวลาไทยในรูป YYYY-MM-DD */
export function todayBangkok(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

/** นับวันระหว่างวันที่แบบ YYYY-MM-DD สองค่า โดยไม่สนใจเวลา */
export function daysBetween(fromYmd: string, toYmd: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(toYmd) - toUtc(fromYmd)) / 86_400_000);
}

function normalizeYmd(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const match = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/**
 * Thai label + tone for a debtor's call case. The decision itself comes from
 * resolveCallCase, so both always agree with each other and with the backend.
 * `today` (YYYY-MM-DD, Bangkok) is for tests.
 */
export function previewCallCase(input: {
  dueDate?: string | null;
  paymentStartDate?: string | null;
  overdueInstallment?: string | null;
  today?: string;
}): CallCasePreview {
  const today = input.today ?? todayBangkok();
  // Noon Bangkok of `today`, so the Bangkok calendar day is never ambiguous.
  const now = new Date(`${today}T12:00:00+07:00`);
  const res = resolveCallCase(input.dueDate, input.overdueInstallment, now, input.paymentStartDate);
  const daysUntilDue = res.daysUntilDue ?? null;

  if (res.ok) {
    if (res.callCase === CALL_CASE_OVERDUE) {
      return { callCase: res.callCase, daysUntilDue, label: "ค้างชำระ → โทรติดตาม (OVERDUE)", tone: "danger" };
    }
    if (res.callCase === CALL_CASE_DUE_TODAY) {
      return { callCase: res.callCase, daysUntilDue: 0, label: "ครบกำหนดวันนี้ → โทรแจ้ง (DUE_TODAY)", tone: "warning" };
    }
    return {
      callCase: res.callCase,
      daysUntilDue,
      label: `เหลืออีก ${daysUntilDue} วัน → โทรแจ้งล่วงหน้า (PRE_DUE)`,
      tone: "info",
    };
  }

  switch (res.reason) {
    case SKIP_NO_DUE_DATE:
      return { callCase: null, daysUntilDue: null, label: "ยังไม่ได้ระบุวันครบกำหนด", tone: "muted" };
    case SKIP_BEFORE_START: {
      const startYmd = normalizeYmd(typeof input.paymentStartDate === "string" ? input.paymentStartDate : null);
      const left = startYmd ? daysBetween(today, startYmd) : null;
      return {
        callCase: null,
        daysUntilDue,
        label: left ? `ยังไม่ถึงวันเริ่มชำระ (อีก ${left} วัน)` : "ยังไม่ถึงวันเริ่มชำระ",
        tone: "muted",
      };
    }
    case SKIP_PAST_DUE_NO_DATA:
      return {
        callCase: null,
        daysUntilDue,
        label: `เลยกำหนด ${Math.abs(daysUntilDue ?? 0)} วัน → ไม่โทร (รอข้อมูลค้างชำระ)`,
        tone: "warning",
      };
    default:
      return { callCase: null, daysUntilDue, label: `เหลืออีก ${daysUntilDue} วัน → ยังไม่โทร`, tone: "muted" };
  }
}
