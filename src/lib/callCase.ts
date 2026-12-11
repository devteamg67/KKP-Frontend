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
 * Preview which script case the backend will select for a debtor.
 * Mirrors Go `ResolveCallCase(dueDate, overdueInstallment, now)` in Asia/Bangkok.
 */
export function resolveCallCase(
  dueDate: string | Date | null | undefined,
  overdueInstallment: string | number | null | undefined,
  now: Date = new Date(),
): CallCaseResolution {
  if (parsePositiveInt(overdueInstallment) !== null) {
    return { callCase: CALL_CASE_OVERDUE, ok: true };
  }

  const dueDay = toBangkokDayEpoch(dueDate);
  if (dueDay === null) {
    return { callCase: null, ok: false, reason: "Missing due date and overdue installments" };
  }

  const today = toBangkokDayEpoch(now);
  if (today === null) {
    return { callCase: null, ok: false, reason: "Invalid current time" };
  }

  const days = Math.round((dueDay - today) / MS_PER_DAY);

  if (days < 0) {
    return { callCase: CALL_CASE_OVERDUE, ok: true, daysUntilDue: days };
  }
  if (days === 0) {
    return { callCase: CALL_CASE_DUE_TODAY, ok: true, daysUntilDue: 0 };
  }
  if (days <= PRE_DUE_WINDOW_DAYS) {
    return { callCase: CALL_CASE_PRE_DUE, ok: true, daysUntilDue: days };
  }
  return { callCase: null, ok: false, reason: "Not due yet", daysUntilDue: days };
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
