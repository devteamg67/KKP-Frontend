// Display-only copy of the backend's call-case rules. The backend makes the real
// decision when it places a call; this lets the UI preview which script a debtor
// will get (form badge, table, Excel preview) without a round trip.

export type CallCase = "PRE_DUE_3D" | "DUE_TODAY" | "OVERDUE";

export interface CallCasePreview {
  callCase: CallCase | null;
  daysUntilDue: number | null;
  label: string; // text shown under the field / in the table
  tone: "info" | "warning" | "muted" | "danger";
}

/** Badge colours per tone, shared by the debtor form and the Excel import preview. */
export const CALL_CASE_TONE_CLASSES: Record<CallCasePreview["tone"], string> = {
  info: "border-transparent bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  warning: "border-transparent bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  danger: "border-transparent bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  muted: "border-transparent bg-muted text-muted-foreground",
};

/** How many days before the due date the reminder (PRE_DUE) call is placed. */
export const PRE_DUE_WINDOW_DAYS = 3;

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today in Thai time as YYYY-MM-DD. */
export function todayBangkok(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

/** Whole days from one YYYY-MM-DD date to another, ignoring time of day. */
export function daysBetween(fromYmd: string, toYmd: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(toYmd) - toUtc(fromYmd)) / 86_400_000);
}

/** Keep only a valid YYYY-MM-DD prefix (accepts full ISO timestamps). */
function toYmd(value?: string | null): string | null {
  const s = String(value ?? "").trim().slice(0, 10);
  return YMD_RE.test(s) ? s : null;
}

export function previewCallCase(
  input: {
    dueDate?: string | null; // YYYY-MM-DD
    paymentStartDate?: string | null; // YYYY-MM-DD
    overdueInstallment?: string | null;
  },
  today: string = todayBangkok(),
): CallCasePreview {
  const overdue = Number(String(input.overdueInstallment ?? "").trim());
  if (Number.isFinite(overdue) && overdue > 0) {
    return { callCase: "OVERDUE", daysUntilDue: null, label: "Overdue → follow-up call (OVERDUE)", tone: "danger" };
  }

  const due = toYmd(input.dueDate);
  if (!due) {
    return { callCase: null, daysUntilDue: null, label: "No due date set", tone: "muted" };
  }

  const days = daysBetween(today, due);

  const start = toYmd(input.paymentStartDate);
  if (start) {
    const daysUntilStart = daysBetween(today, start);
    if (daysUntilStart > 0) {
      return {
        callCase: null,
        daysUntilDue: days,
        label: `Payments not started yet (${daysUntilStart} ${daysUntilStart === 1 ? "day" : "days"} left)`,
        tone: "muted",
      };
    }
  }

  if (days < 0) {
    return {
      callCase: null,
      daysUntilDue: days,
      label: `${-days} ${days === -1 ? "day" : "days"} past due → no call (waiting for overdue data)`,
      tone: "warning",
    };
  }
  if (days === 0) {
    return { callCase: "DUE_TODAY", daysUntilDue: 0, label: "Due today → reminder call (DUE_TODAY)", tone: "warning" };
  }
  if (days <= PRE_DUE_WINDOW_DAYS) {
    return {
      callCase: "PRE_DUE_3D",
      daysUntilDue: days,
      label: `Due in ${days} ${days === 1 ? "day" : "days"} → advance reminder (PRE_DUE)`,
      tone: "info",
    };
  }
  return { callCase: null, daysUntilDue: days, label: `Due in ${days} days → no call yet`, tone: "muted" };
}
