import { describe, expect, it } from "vitest";
import {
  DEBTOR_AMOUNT_VARIABLE_KEYS,
  DEBTOR_CUSTOMER_VARIABLE_KEYS,
  debtorImportHeaderLabel,
  parseDueDateForColumn,
  resolveDebtorImportHeader,
} from "./debtorVariables";

describe("debtorVariables PRE_DUE / DUE support", () => {
  it("includes installment_amount in customer variable and amount key sets", () => {
    expect(DEBTOR_CUSTOMER_VARIABLE_KEYS).toContain("installment_amount");
    expect(DEBTOR_AMOUNT_VARIABLE_KEYS.has("installment_amount")).toBe(true);
  });

  it("maps Thai and English headers for installment_amount and due_date", () => {
    expect(resolveDebtorImportHeader("installment_amount")).toEqual({ kind: "key", key: "installment_amount" });
    expect(resolveDebtorImportHeader("ค่างวด")).toEqual({ kind: "key", key: "installment_amount" });
    expect(resolveDebtorImportHeader("ยอดค่างวด")).toEqual({ kind: "key", key: "installment_amount" });

    expect(resolveDebtorImportHeader("due_date")).toEqual({ kind: "key", key: "due_date" });
    expect(resolveDebtorImportHeader("วันครบกำหนดชำระ")).toEqual({ kind: "key", key: "due_date" });
    expect(resolveDebtorImportHeader("วันครบกำหนด")).toEqual({ kind: "key", key: "due_date" });

    expect(debtorImportHeaderLabel("installment_amount")).toBe("ค่างวด");
    expect(debtorImportHeaderLabel("due_date")).toBe("วันครบกำหนดชำระ");
  });

  it("parses YYYY-MM-DD, Thai DD/MM/YYYY (B.E. and A.D.), and Excel serial dates", () => {
    expect(parseDueDateForColumn("2026-12-25")).toBe("2026-12-25");
    expect(parseDueDateForColumn("2569-12-25")).toBe("2026-12-25");
    expect(parseDueDateForColumn("25/12/2026")).toBe("2026-12-25");
    expect(parseDueDateForColumn("25/12/2569")).toBe("2026-12-25");
    expect(parseDueDateForColumn("5-6-2569")).toBe("2026-06-05");
    expect(parseDueDateForColumn(46381)).toBe("2026-12-25");
    expect(parseDueDateForColumn("46381")).toBe("2026-12-25");
    expect(parseDueDateForColumn("2026-12-25T00:00:00Z")).toBe("2026-12-25");
    expect(parseDueDateForColumn("10")).toBeNull();
    expect(parseDueDateForColumn("")).toBeNull();
  });
});
