import { describe, expect, it } from "vitest";
import {
  CALL_CASE_DUE_TODAY,
  CALL_CASE_OVERDUE,
  CALL_CASE_PRE_DUE,
  SKIP_BEFORE_START,
  SKIP_NOT_IN_WINDOW,
  SKIP_NO_DUE_DATE,
  SKIP_PAST_DUE_NO_DATA,
  previewCallCase,
  resolveCallCase,
  type CallCase,
} from "./callCase";

describe("resolveCallCase", () => {
  // Base "today" in Asia/Bangkok: 2026-12-25 10:00:00+07:00
  const baseNow = new Date("2026-12-25T10:00:00+07:00");

  // Matches the backend test table in section 7.1 of the development plan.
  const cases: Array<{
    name: string;
    dueDate: string | Date | null;
    overdueInstallment: string;
    now: Date;
    expectedCase: CallCase | null;
    expectedOk: boolean;
  }> = [
    {
      name: "due in 3 days -> PRE_DUE_3D",
      dueDate: "2026-12-28",
      overdueInstallment: "",
      now: baseNow,
      expectedCase: CALL_CASE_PRE_DUE,
      expectedOk: true,
    },
    {
      name: "due in 1 day -> PRE_DUE_3D",
      dueDate: "2026-12-26",
      overdueInstallment: "",
      now: baseNow,
      expectedCase: CALL_CASE_PRE_DUE,
      expectedOk: true,
    },
    {
      name: "due today -> DUE_TODAY",
      dueDate: "2026-12-25",
      overdueInstallment: "",
      now: baseNow,
      expectedCase: CALL_CASE_DUE_TODAY,
      expectedOk: true,
    },
    {
      // Same as the backend: past due without overdue installments waits for arrears data.
      name: "1 day past due, no overdue installments -> skip",
      dueDate: "2026-12-24",
      overdueInstallment: "",
      now: baseNow,
      expectedCase: null,
      expectedOk: false,
    },
    {
      name: "1 day past due with overdue installments -> OVERDUE",
      dueDate: "2026-12-24",
      overdueInstallment: "2",
      now: baseNow,
      expectedCase: CALL_CASE_OVERDUE,
      expectedOk: true,
    },
    {
      name: "due in 5 days -> skip",
      dueDate: "2026-12-30",
      overdueInstallment: "",
      now: baseNow,
      expectedCase: null,
      expectedOk: false,
    },
    {
      name: "has overdue installments even when due date is in future -> OVERDUE",
      dueDate: "2026-12-27",
      overdueInstallment: "2",
      now: baseNow,
      expectedCase: CALL_CASE_OVERDUE,
      expectedOk: true,
    },
    {
      name: "no due date but has overdue installments -> OVERDUE",
      dueDate: null,
      overdueInstallment: "2",
      now: baseNow,
      expectedCase: CALL_CASE_OVERDUE,
      expectedOk: true,
    },
    {
      name: "no due date and no overdue installments -> skip",
      dueDate: null,
      overdueInstallment: "",
      now: baseNow,
      expectedCase: null,
      expectedOk: false,
    },
    {
      name: "timezone day boundary: due Dec 25, now Dec 24 17:30 UTC (= Dec 25 00:30 ICT) -> DUE_TODAY",
      dueDate: "2026-12-25",
      overdueInstallment: "",
      now: new Date("2026-12-24T17:30:00Z"),
      expectedCase: CALL_CASE_DUE_TODAY,
      expectedOk: true,
    },
  ];

  it.each(cases)("$name", ({ dueDate, overdueInstallment, now, expectedCase, expectedOk }) => {
    const res = resolveCallCase(dueDate, overdueInstallment, now);
    expect(res.ok).toBe(expectedOk);
    expect(res.callCase).toBe(expectedCase);
  });

  it("handles RFC3339 timestamps returned by the Go API", () => {
    expect(resolveCallCase("2026-12-25T00:00:00Z", "0", baseNow)).toMatchObject({
      callCase: CALL_CASE_DUE_TODAY,
      ok: true,
    });
    expect(resolveCallCase("2026-12-28T00:00:00Z", "0", baseNow)).toMatchObject({
      callCase: CALL_CASE_PRE_DUE,
      ok: true,
    });
  });

  it("handles timezone boundary just before Bangkok midnight (16:59 UTC = 23:59 ICT)", () => {
    const res = resolveCallCase("2026-12-25", "", new Date("2026-12-24T16:59:59Z"));
    expect(res).toMatchObject({
      callCase: CALL_CASE_PRE_DUE,
      ok: true,
      daysUntilDue: 1,
    });
  });

  it("treats overdue_installment '0', whitespace, or non-integer values as not overdue", () => {
    expect(resolveCallCase("2026-12-27", "0", baseNow)).toMatchObject({
      callCase: CALL_CASE_PRE_DUE,
      ok: true,
    });
    expect(resolveCallCase(null, "0", baseNow).ok).toBe(false);
    expect(resolveCallCase(null, "  ", baseNow).ok).toBe(false);
    expect(resolveCallCase(null, "-1", baseNow).ok).toBe(false);
  });

  it("treats invalid calendar dates as skip when no overdue installments", () => {
    expect(resolveCallCase("2026-02-31", "", baseNow).ok).toBe(false);
    expect(resolveCallCase("not-a-date", "", baseNow).ok).toBe(false);
  });

  it("returns the backend skip reasons", () => {
    expect(resolveCallCase(null, "", baseNow)).toMatchObject({ ok: false, reason: SKIP_NO_DUE_DATE });
    expect(resolveCallCase("2026-12-24", "0", baseNow)).toMatchObject({ ok: false, reason: SKIP_PAST_DUE_NO_DATA });
    expect(resolveCallCase("2026-12-30", "", baseNow)).toMatchObject({ ok: false, reason: SKIP_NOT_IN_WINDOW });
  });

  it("skips before the payment start date", () => {
    expect(resolveCallCase("2026-12-27", "", baseNow, "2026-12-26")).toMatchObject({
      ok: false,
      reason: SKIP_BEFORE_START,
    });
    // RFC3339 start date as stored by the API
    expect(resolveCallCase("2026-12-27", "", baseNow, "2026-12-26T00:00:00Z")).toMatchObject({
      ok: false,
      reason: SKIP_BEFORE_START,
    });
  });

  it("calls from the payment start date on", () => {
    expect(resolveCallCase("2026-12-27", "", baseNow, "2026-12-25")).toMatchObject({
      ok: true,
      callCase: CALL_CASE_PRE_DUE,
    });
  });

  it("overdue installments ignore the payment start date", () => {
    expect(resolveCallCase(null, "1", baseNow, "2027-01-30")).toMatchObject({
      ok: true,
      callCase: CALL_CASE_OVERDUE,
    });
  });
});

describe("previewCallCase", () => {
  const today = "2026-12-22";
  const label = (input: Parameters<typeof previewCallCase>[0]) => previewCallCase({ today, ...input }).label;

  it("labels each case", () => {
    expect(label({ overdueInstallment: "2" })).toBe("ค้างชำระ → โทรติดตาม (OVERDUE)");
    expect(label({})).toBe("ยังไม่ได้ระบุวันครบกำหนด");
    expect(label({ dueDate: "2026-12-25", paymentStartDate: "2026-12-24" })).toBe("ยังไม่ถึงวันเริ่มชำระ (อีก 2 วัน)");
    expect(label({ dueDate: "2026-12-21" })).toBe("เลยกำหนด 1 วัน → ไม่โทร (รอข้อมูลค้างชำระ)");
    expect(label({ dueDate: "2026-12-22" })).toBe("ครบกำหนดวันนี้ → โทรแจ้ง (DUE_TODAY)");
    expect(label({ dueDate: "2026-12-25T00:00:00Z" })).toBe("เหลืออีก 3 วัน → โทรแจ้งล่วงหน้า (PRE_DUE)");
    expect(label({ dueDate: "2026-12-26" })).toBe("เหลืออีก 4 วัน → ยังไม่โทร");
  });

  it("agrees with resolveCallCase", () => {
    const now = new Date(`${today}T12:00:00+07:00`);
    for (const due of ["2026-12-20", "2026-12-22", "2026-12-24", "2026-12-28"]) {
      expect(previewCallCase({ today, dueDate: due }).callCase).toBe(resolveCallCase(due, "", now).callCase);
    }
  });
});
