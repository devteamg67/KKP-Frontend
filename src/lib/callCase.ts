export type CallCase = "PRE_DUE_3D" | "DUE_TODAY" | "OVERDUE";

export type CallCaseTone = "info" | "warning" | "muted" | "danger";

export interface CallCasePreview {
  callCase: CallCase | null;
  daysUntilDue: number | null;
  label: string;
  tone: CallCaseTone;
}

const PRE_DUE_WINDOW_DAYS = 3;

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

export function previewCallCase(input: {
  dueDate?: string | null;
  paymentStartDate?: string | null;
  overdueInstallment?: string | null;
  today?: string;
}): CallCasePreview {
  const overdueNum = Number.parseInt(String(input.overdueInstallment ?? "").trim(), 10);
  const dueYmd = normalizeYmd(input.dueDate);
  const today = input.today ?? todayBangkok();
  const daysUntilDue = dueYmd ? daysBetween(today, dueYmd) : null;

  if (Number.isFinite(overdueNum) && overdueNum > 0) {
    return {
      callCase: "OVERDUE",
      daysUntilDue,
      label: "ค้างชำระ → โทรติดตาม (OVERDUE)",
      tone: "danger",
    };
  }

  if (!dueYmd) {
    return {
      callCase: null,
      daysUntilDue: null,
      label: "ยังไม่ได้ระบุวันครบกำหนด",
      tone: "muted",
    };
  }

  const startYmd = normalizeYmd(input.paymentStartDate);
  if (startYmd) {
    const daysUntilStart = daysBetween(today, startYmd);
    if (daysUntilStart > 0) {
      return {
        callCase: null,
        daysUntilDue,
        label: `ยังไม่ถึงวันเริ่มชำระ (อีก ${daysUntilStart} วัน)`,
        tone: "muted",
      };
    }
  }

  const days = daysUntilDue!;
  if (days < 0) {
    return {
      callCase: null,
      daysUntilDue: days,
      label: `เลยกำหนด ${Math.abs(days)} วัน → ไม่โทร (รอข้อมูลค้างชำระ)`,
      tone: "warning",
    };
  }
  if (days === 0) {
    return {
      callCase: "DUE_TODAY",
      daysUntilDue: 0,
      label: "ครบกำหนดวันนี้ → โทรแจ้ง (DUE_TODAY)",
      tone: "warning",
    };
  }
  if (days <= PRE_DUE_WINDOW_DAYS) {
    return {
      callCase: "PRE_DUE_3D",
      daysUntilDue: days,
      label: `เหลืออีก ${days} วัน → โทรแจ้งล่วงหน้า (PRE_DUE)`,
      tone: "info",
    };
  }
  return {
    callCase: null,
    daysUntilDue: days,
    label: `เหลืออีก ${days} วัน → ยังไม่โทร`,
    tone: "muted",
  };
}
