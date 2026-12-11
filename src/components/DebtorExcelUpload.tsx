import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { Upload, FileSpreadsheet, Loader2, Trash2, X, AlertTriangle, Download } from "lucide-react";
import * as XLSX from "xlsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listDebtorsByWorkspace, createDebtor } from "@/api/debtors";
import { useAdmin } from "@/contexts/AdminContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CALL_CASE_TONE_CLASSES, previewCallCase } from "@/lib/callCase";
import { HIDDEN_VARIABLE_KEYS } from "@/components/DebtorsList/constants";
import {
  DEBTOR_CUSTOMER_VARIABLE_KEYS,
  DEBTOR_AMOUNT_VARIABLE_KEYS,
  parseDebtAmountForColumn,
  formatDebtorAmount,
  resolveDebtorImportHeader,
  isKnownIgnoredDebtorHeader,
  normalizeThaiPhone,
  debtorImportHeaderLabel,
  isDebtorImportDateKey,
  parseDueDateForColumn,
  toApiDate,
  type DebtorImportDateKey,
} from "@/lib/debtorVariables";

interface DebtorRow {
  phone_number: string;
  variables: Record<string, string>;
  /** Parsed payment dates (YYYY-MM-DD), sent as top-level debtor fields. */
  dates: Partial<Record<DebtorImportDateKey, string>>;
  /** Date cells as written in the file, so unreadable ones can be shown as-is. */
  rawDates: Partial<Record<DebtorImportDateKey, string>>;
  /** Problems that block the upload until the row is fixed or removed. */
  errors: string[];
  /** 1-based row number in the Excel sheet, used in error messages. */
  sheetRow: number;
}

/** Payment columns every template and import expects, placed after car_detail. */
const PAYMENT_IMPORT_COLUMNS = ["payment_start_date", "due_date", "installment_amount"];
/** Expected columns that may be left out of a file without a warning. */
const OPTIONAL_IMPORT_COLUMNS = new Set(["payment_start_date"]);
/**
 * Columns every file must have, with a value in every row: the standard customer
 * columns plus the due date. A file missing any of them can't be imported.
 */
const REQUIRED_IMPORT_KEYS: string[] = (() => {
  const keys: string[] = [...DEBTOR_CUSTOMER_VARIABLE_KEYS];
  keys.splice(keys.indexOf("car_detail") + 1, 0, "due_date");
  return keys;
})();
const HIDDEN_IMPORT_KEYS = new Set<string>([...HIDDEN_VARIABLE_KEYS, "message_template"]);

/**
 * Variable columns for the template and the missing-column check: the workspace
 * schema (or the standard keys for a fresh workspace) plus the payment columns,
 * which existing workspaces don't have yet.
 */
function importColumnKeys(schema: string[] | null | undefined): string[] {
  const base = (schema ?? [...DEBTOR_CUSTOMER_VARIABLE_KEYS]).filter((k) => !HIDDEN_IMPORT_KEYS.has(k));
  const added = PAYMENT_IMPORT_COLUMNS.filter((k) => !base.includes(k));
  const at = base.indexOf("car_detail");
  return at === -1 ? [...base, ...added] : [...base.slice(0, at + 1), ...added, ...base.slice(at + 1)];
}

/** "2026-12-11" -> "11 Dec 2026" for the preview table. */
function formatPreviewDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

interface DebtorExcelUploadProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DebtorExcelUpload = ({ open, onOpenChange }: DebtorExcelUploadProps) => {
  const queryClient = useQueryClient();
  const { effectiveUserId } = useAdmin();
  const { currentWorkspace } = useWorkspace();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [debtorRows, setDebtorRows] = useState<DebtorRow[]>([]);
  const [columnHeaders, setColumnHeaders] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  // Non-blocking import notice: which expected columns were not found (missing or
  // misspelled) and which unknown columns were ignored. The import still proceeds.
  const [importNotice, setImportNotice] = useState<{
    /** Required columns not in the file: blocks the upload. */
    missingRequired: string[];
    missing: string[];
    ignored: string[];
  } | null>(null);

  // Fetch existing workspace schema (variable columns) from debtors
  const { data: workspaceSchema } = useQuery({
    queryKey: ["workspace-schema", currentWorkspace?.id],
    queryFn: async () => {
      if (!currentWorkspace?.id) return null;

      // Get one sample debtor to extract the schema
      const debtors = await listDebtorsByWorkspace(currentWorkspace.id);
      const sample = debtors[0];

      if (!sample || !sample.variables) return null;

      // Extract column keys (excluding message_template)
      const variables = sample.variables;
      const columns = Object.keys(variables).filter((k) => k !== "message_template");

      return columns.length > 0 ? columns : [...DEBTOR_CUSTOMER_VARIABLE_KEYS];
    },
    enabled: !!currentWorkspace?.id && open,
  });

  // Reset import notice when dialog closes
  useEffect(() => {
    if (!open) {
      setImportNotice(null);
    }
  }, [open]);

  const downloadTemplate = () => {
    const keys = ["phone_number", ...importColumnKeys(workspaceSchema)];
    // Header row uses the Thai labels users upload; the plate + province go in
    // one combined "car_detail" cell (the backend splits them).
    const headers = keys.map((k) => debtorImportHeaderLabel(k));
    const sampleRow = keys.map((h) => {
      switch (h) {
        case "phone_number":
          return "0891234567";
        case "name":
          return "สมหญิง";
        case "car_detail":
          return "ฅฆ 9091 ประจวบคีรีขันธ์";
        case "total_debt":
          return 4000;
        case "total_interest":
          return 200;
        case "total_fine":
          return 100;
        case "overdue_installment":
          return 2;
        case "installment_amount":
          return 3500;
        case "payment_start_date":
          return "01/01/2569";
        case "due_date":
          return "15/12/2569";
        default:
          return "ตัวอย่าง";
      }
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, sampleRow]);
    ws["!cols"] = headers.map(() => ({ wch: 22 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Debtors");
    XLSX.writeFile(wb, "debtor_template.xlsx");
    toast.success("ดาวน์โหลด Template สำเร็จ!");
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportNotice(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws, { header: 1 }) as string[][];

        if (data.length < 2) {
          toast.error("File must have at least a header row and one data row");
          return;
        }

        // First row is headers. Resolve each column to a canonical debtor key
        // (Thai labels and English aliases both map through), dropping ignored
        // columns like "id" and "other expenses".
        const rawHeaders = data[0].map((h) => String(h || "").trim());
        if (rawHeaders.every((h) => !h)) {
          toast.error("Header row is empty");
          return;
        }

        const resolved = rawHeaders.map(resolveDebtorImportHeader);

        // Locate the phone column. If no header maps to phone (e.g. เบอร์โทร is
        // misspelled), fall back to the first column that isn't an always-ignored
        // standard column like "id" — that's the best guess for the phone data.
        let phoneIdx = resolved.findIndex((r) => r.kind === "key" && r.key === "phone_number");
        if (phoneIdx === -1) {
          phoneIdx = rawHeaders.findIndex((h) => h && !isKnownIgnoredDebtorHeader(h));
          if (phoneIdx === -1) phoneIdx = 0;
        }

        // Columns the system doesn't recognize are dropped (strict whitelist).
        // The always-ignored standard columns (id, "other expenses") don't count.
        const ignoredHeaders = rawHeaders.filter(
          (h, idx) =>
            idx !== phoneIdx &&
            resolved[idx].kind === "ignore" &&
            h &&
            !isKnownIgnoredDebtorHeader(h),
        );

        // Expected columns = phone + the workspace's variable schema (or the
        // standard customer keys for a fresh workspace). Any expected key with no
        // matching header was missing/misspelled — we still import, but tell the user.
        const resolvedKeys = new Set(
          resolved.flatMap((r) => (r.kind === "key" ? [r.key] : [])),
        );
        const requiredKeys = ["phone_number", ...REQUIRED_IMPORT_KEYS];
        const missingRequiredLabels = requiredKeys
          .filter((k) => !resolvedKeys.has(k))
          .map((k) => debtorImportHeaderLabel(k));
        // Other workspace columns stay a non-blocking warning.
        const missingLabels = importColumnKeys(workspaceSchema)
          .filter((k) => !OPTIONAL_IMPORT_COLUMNS.has(k) && !requiredKeys.includes(k) && !resolvedKeys.has(k))
          .map((k) => debtorImportHeaderLabel(k));

        // Variable columns = every mapped column that isn't the phone column.
        const variableCols: { idx: number; key: string }[] = [];
        resolved.forEach((r, idx) => {
          if (idx === phoneIdx) return;
          if (r.kind === "key") variableCols.push({ idx, key: r.key });
        });
        const variableHeaders = variableCols.map((c) => c.key);

        // Missing required columns block the upload; other missing/ignored columns
        // are a notice and the import proceeds with what was recognized.
        if (missingRequiredLabels.length > 0) {
          toast.error(`Missing required column(s): ${missingRequiredLabels.join(", ")}`);
        }
        if (missingRequiredLabels.length > 0 || missingLabels.length > 0 || ignoredHeaders.length > 0) {
          setImportNotice({ missingRequired: missingRequiredLabels, missing: missingLabels, ignored: ignoredHeaders });
          if (missingLabels.length > 0) {
            toast.warning(`Missing column(s): ${missingLabels.join(", ")}`);
          }
          if (ignoredHeaders.length > 0) {
            toast.warning(`Ignored unknown column(s): ${ignoredHeaders.join(", ")}`);
          }
        }

        setColumnHeaders(variableHeaders);

        // Parse data rows
        const rows: DebtorRow[] = [];
        for (let i = 1; i < data.length; i++) {
          const row = data[i];
          if (!row) continue;

          const isBlank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";
          const phoneNumber = normalizeThaiPhone(String(row[phoneIdx] ?? ""));
          // Skip fully empty lines; a row with data but no phone is an error below.
          if (!phoneNumber && row.every(isBlank)) continue;

          const variables: Record<string, string> = {};
          const dates: DebtorRow["dates"] = {};
          const rawDates: DebtorRow["rawDates"] = {};
          const errors: string[] = [];
          variableCols.forEach(({ idx, key }) => {
            const value = row[idx];
            if (value === undefined || value === null || String(value).trim() === "") return;
            const str = String(value).trim();
            if (isDebtorImportDateKey(key)) {
              // Date cells arrive as Excel serial numbers or as typed text.
              rawDates[key] = str;
              const ymd = parseDueDateForColumn(value);
              if (ymd) dates[key] = ymd;
              else errors.push(`${debtorImportHeaderLabel(key)}: "${str}" is not a valid date`);
              return;
            }
            // Money columns keep their satang: "100.5" -> "100.50".
            variables[key] = DEBTOR_AMOUNT_VARIABLE_KEYS.has(key)
              ? formatDebtorAmount(str)
              : str;
          });
          // Every required column present in the file needs a value in this row.
          const missingCells = [
            ...(phoneNumber ? [] : [debtorImportHeaderLabel("phone_number")]),
            ...variableCols
              .filter(({ idx, key }) => REQUIRED_IMPORT_KEYS.includes(key) && isBlank(row[idx]))
              .map(({ key }) => debtorImportHeaderLabel(key)),
          ];
          if (missingCells.length > 0) errors.unshift(`Missing ${missingCells.join(", ")}`);
          if (dates.payment_start_date && dates.due_date && dates.payment_start_date > dates.due_date) {
            errors.push("Payment start date is after the due date");
          }

          rows.push({
            phone_number: phoneNumber,
            variables,
            dates,
            rawDates,
            errors,
            sheetRow: i + 1,
          });
        }

        if (rows.length === 0) {
          toast.error("No valid data rows found");
          return;
        }

        setDebtorRows(rows);
        toast.success(`Loaded ${rows.length} debtors from file`);
      } catch (error) {
        console.error("Error parsing Excel file:", error);
        toast.error("Failed to parse Excel file");
      }
    };
    reader.readAsBinaryString(file);

    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const removeRow = (index: number) => {
    setDebtorRows((prev) => prev.filter((_, i) => i !== index));
  };

  const clearAll = () => {
    setDebtorRows([]);
    setColumnHeaders([]);
    setProgress(0);
    setImportNotice(null);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveUserId) throw new Error("Not authenticated");
      if (!currentWorkspace?.id) throw new Error("No workspace selected");
      if (debtorRows.length === 0) throw new Error("No debtors to upload");
      if (importNotice && importNotice.missingRequired.length > 0) {
        throw new Error(`Missing required column(s): ${importNotice.missingRequired.join(", ")}`);
      }
      if (debtorRows.some((row) => row.errors.length > 0)) {
        throw new Error("Fix or remove the rows with errors before uploading");
      }

      setIsUploading(true);
      setProgress(0);

      const batchSize = 50;
      const total = debtorRows.length;
      let uploaded = 0;

      for (let i = 0; i < debtorRows.length; i += batchSize) {
        const batch = debtorRows.slice(i, i + batchSize);

        // The Go API creates debtors one at a time (POST /debtors); send the batch
        // concurrently. The owner (user_id) is bound server-side from the JWT.
        await Promise.all(
          batch.map((row) =>
            createDebtor({
              phone_number: row.phone_number,
              variables: row.variables,
              workspace_id: currentWorkspace.id,
              status: "active",
              total_debt: parseDebtAmountForColumn(row.variables.total_debt ?? ""),
              due_date: toApiDate(row.dates.due_date),
              payment_start_date: toApiDate(row.dates.payment_start_date),
            }),
          ),
        );

        uploaded += batch.length;
        setProgress(Math.round((uploaded / total) * 100));
      }

      return uploaded;
    },
    onSuccess: (count) => {
      queryClient.invalidateQueries({ queryKey: ["debtors"] });
      queryClient.invalidateQueries({ queryKey: ["debtors-stats"] });
      toast.success(`Successfully uploaded ${count} debtors`);
      clearAll();
      onOpenChange(false);
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to upload debtors");
    },
    onSettled: () => {
      setIsUploading(false);
    },
  });

  const invalidRows = debtorRows.filter((row) => row.errors.length > 0);
  const missingRequiredColumns = importNotice?.missingRequired ?? [];
  const uploadBlocked = invalidRows.length > 0 || missingRequiredColumns.length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5" />
            Import Debtors from Excel
          </DialogTitle>
          <DialogDescription>
            Upload an Excel file (.xlsx) with the Thai column headers (
            <code className="text-xs">เบอร์โทร</code>, <code className="text-xs">ชื่อ-นามสกุล</code>,{" "}
            <code className="text-xs">หมายเลขทะเบียนรถ จังหวัด</code>, …)
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 flex-1 min-h-0 overflow-hidden flex flex-col">
          {/* File Upload */}
          <div className="space-y-2">
            <Label>Excel File</Label>
            <div className="flex gap-2">
              <Input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls"
                onChange={handleFileUpload}
                className="flex-1"
              />
              {debtorRows.length > 0 && (
                <Button variant="outline" size="icon" onClick={clearAll}>
                  <X className="w-4 h-4" />
                </Button>
              )}
            </div>
            <Button variant="outline" size="sm" onClick={downloadTemplate} className="w-fit">
              <Download className="w-4 h-4 mr-1" />
              ดาวน์โหลด Template
            </Button>
            {/* Every file must have these columns, with a value in every row. */}
            <p className="text-xs text-muted-foreground">
              <strong>Expected columns:</strong> เบอร์โทร,{" "}
              {REQUIRED_IMPORT_KEYS.map((k) => debtorImportHeaderLabel(k)).join(", ")}
              {" "}(optional: {debtorImportHeaderLabel("payment_start_date")})
            </p>
          </div>

          {/* Non-blocking import notice (missing / ignored columns) */}
          {missingRequiredColumns.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Required columns missing</AlertTitle>
              <AlertDescription className="space-y-1">
                <p className="text-sm">
                  <strong>Missing:</strong> {missingRequiredColumns.join(", ")}
                </p>
                <p className="text-xs">
                  Add these columns to the file (or download the template above) and upload it again.
                </p>
              </AlertDescription>
            </Alert>
          )}

          {importNotice && (importNotice.missing.length > 0 || importNotice.ignored.length > 0) && (
            <Alert>
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Check your columns</AlertTitle>
              <AlertDescription className="space-y-2">
                <p className="text-sm">The file was imported, but some columns need attention:</p>
                {importNotice.missing.length > 0 && (
                  <p className="text-sm">
                    <strong>Missing (check spelling):</strong> {importNotice.missing.join(", ")}
                  </p>
                )}
                {importNotice.ignored.length > 0 && (
                  <p className="text-sm">
                    <strong>Ignored (unknown):</strong> {importNotice.ignored.join(", ")}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Missing columns won't be filled in. Rename the headers to match the template, or download it above.
                </p>
              </AlertDescription>
            </Alert>
          )}

          {/* Blocking row errors (unreadable dates etc.) */}
          {invalidRows.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>
                {invalidRows.length} {invalidRows.length === 1 ? "row has" : "rows have"} errors
              </AlertTitle>
              <AlertDescription className="space-y-1">
                <p className="text-sm">Fix these rows in the file and upload it again, or remove them below.</p>
                <ul className="text-sm list-disc pl-5 max-h-28 overflow-y-auto">
                  {invalidRows.slice(0, 20).map((row) => (
                    <li key={row.sheetRow}>
                      Row {row.sheetRow} ({row.phone_number}): {row.errors.join("; ")}
                    </li>
                  ))}
                </ul>
                {invalidRows.length > 20 && (
                  <p className="text-xs">…and {invalidRows.length - 20} more</p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Preview Table */}
          {debtorRows.length > 0 && (
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <Label className="text-sm">Preview ({debtorRows.length} rows)</Label>
                {columnHeaders.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    Variables: {columnHeaders.filter((h) => !isDebtorImportDateKey(h)).map((h) => `{${h}}`).join(", ")}
                  </span>
                )}
              </div>
              {/*
                Native scroll container that owns BOTH axes. min-h-0 lets this
                flex child shrink so vertical overflow actually scrolls;
                [&>div]:overflow-visible disables the shadcn Table's own inner
                overflow-auto wrapper so we don't get a second, nested scrollbar;
                the Table's min-w forces horizontal overflow for wide sheets.
              */}
              <div className="flex-1 min-h-0 overflow-auto border rounded-md [&>div]:overflow-visible">
                <Table className="min-w-[720px]">
                  <TableHeader className="sticky top-0 z-10 bg-background">
                    <TableRow>
                      <TableHead className="w-12">#</TableHead>
                      <TableHead>Phone Number</TableHead>
                      {columnHeaders.map((header) => (
                        <TableHead key={header} className="whitespace-nowrap">{header}</TableHead>
                      ))}
                      <TableHead className="whitespace-nowrap">Call case</TableHead>
                      <TableHead className="w-12"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {debtorRows.slice(0, 100).map((row, idx) => {
                      const preview = previewCallCase({
                        dueDate: row.dates.due_date,
                        paymentStartDate: row.dates.payment_start_date,
                        overdueInstallment: row.variables.overdue_installment,
                      });
                      return (
                      <TableRow key={idx} className={cn(row.errors.length > 0 && "bg-destructive/10 hover:bg-destructive/15")}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-sm whitespace-nowrap">{row.phone_number}</TableCell>
                        {columnHeaders.map((header) => (
                          <TableCell key={header} className="text-sm whitespace-nowrap">
                            {isDebtorImportDateKey(header) ? (
                              row.dates[header] ? (
                                formatPreviewDate(row.dates[header] as string)
                              ) : row.rawDates[header] ? (
                                <span className="text-destructive font-medium">{row.rawDates[header]}</span>
                              ) : (
                                "-"
                              )
                            ) : (
                              row.variables[header] || "-"
                            )}
                          </TableCell>
                        ))}
                        <TableCell className="whitespace-nowrap">
                          {row.errors.length > 0 ? (
                            <span className="text-xs text-destructive">Fix this row</span>
                          ) : (
                            <Badge variant="outline" className={cn("font-medium", CALL_CASE_TONE_CLASSES[preview.tone])}>
                              {preview.label}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => removeRow(idx)}>
                            <Trash2 className="w-3 h-3 text-destructive" />
                          </Button>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {debtorRows.length > 100 && (
                  <div className="p-2 text-center text-xs text-muted-foreground border-t">
                    Showing first 100 of {debtorRows.length} rows
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Progress */}
          {isUploading && (
            <div className="space-y-2">
              <Progress value={progress} className="h-2" />
              <p className="text-xs text-center text-muted-foreground">Uploading... {progress}%</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-2 pt-2">
            <Button variant="outline" className="flex-1" onClick={() => onOpenChange(false)} disabled={isUploading}>
              Cancel
            </Button>
            <Button
              className="flex-1"
              onClick={() => uploadMutation.mutate()}
              disabled={debtorRows.length === 0 || uploadBlocked || isUploading}
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 mr-2" />
                  {missingRequiredColumns.length > 0
                    ? "Add the missing columns to upload"
                    : invalidRows.length > 0
                      ? `Fix ${invalidRows.length} ${invalidRows.length === 1 ? "row" : "rows"} to upload`
                      : `Upload ${debtorRows.length} Debtors`}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DebtorExcelUpload;
