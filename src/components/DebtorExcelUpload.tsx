import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Upload, FileSpreadsheet, Loader2, Trash2, X, AlertTriangle, Download } from "lucide-react";
import * as XLSX from "xlsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listDebtorsByWorkspace, createDebtor } from "@/api/debtors";
import { useAdmin } from "@/contexts/AdminContext";
import { useWorkspace } from "@/contexts/WorkspaceContext";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  DEBTOR_CUSTOMER_VARIABLE_KEYS,
  DEBTOR_AMOUNT_VARIABLE_KEYS,
  parseDebtAmountForColumn,
  parseDueDateForColumn,
  toApiDate,
  formatDebtorAmount,
  formatThaiBuddhistDateShort,
  resolveDebtorImportHeader,
  isKnownIgnoredDebtorHeader,
  normalizeThaiPhone,
  debtorImportHeaderLabel,
} from "@/lib/debtorVariables";
import { CALL_CASE_BADGE_CONFIG, resolveCallCase } from "@/lib/callCase";

interface DebtorRow {
  phone_number: string;
  due_date: string | null;
  variables: Record<string, string>;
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

  const templateKeys = (() => {
    const base = [
      "phone_number",
      "name",
      "car_detail",
      "installment_amount",
      "due_date",
      "total_debt",
      "total_interest",
      "total_fine",
      "overdue_installment",
    ];
    const extra = (workspaceSchema ?? []).filter((k) => !base.includes(k));
    return [...base, ...extra];
  })();

  const downloadTemplate = () => {
    const keys = templateKeys;
    const sampleDue = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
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
        case "installment_amount":
          return 3500;
        case "due_date":
          return sampleDue;
        case "total_debt":
          return 4000;
        case "total_interest":
          return 200;
        case "total_fine":
          return 100;
        case "overdue_installment":
          return 2;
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

        // Expected columns = phone + standard customer keys + due_date (plus any workspace extras).
        const resolvedKeys = new Set(
          resolved.flatMap((r) => (r.kind === "key" ? [r.key] : [])),
        );
        const expectedKeys = templateKeys;
        const missingLabels = expectedKeys
          .filter((k) => !resolvedKeys.has(k))
          .map((k) => debtorImportHeaderLabel(k));

        // due_date is stored on the top-level debtor record, not inside `variables`.
        const dueDateIdx = resolved.findIndex((r) => r.kind === "key" && r.key === "due_date");

        // Variable columns = every mapped column except phone_number and due_date.
        const variableCols: { idx: number; key: string }[] = [];
        resolved.forEach((r, idx) => {
          if (idx === phoneIdx || idx === dueDateIdx) return;
          if (r.kind === "key") variableCols.push({ idx, key: r.key });
        });
        const variableHeaders = variableCols.map((c) => c.key);

        // Surface missing/ignored columns as a non-blocking notice — the import
        // still proceeds with whatever columns were recognized.
        if (missingLabels.length > 0 || ignoredHeaders.length > 0) {
          setImportNotice({ missing: missingLabels, ignored: ignoredHeaders });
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

          const phoneNumber = normalizeThaiPhone(String(row[phoneIdx] ?? ""));
          if (!phoneNumber) continue;

          const variables: Record<string, string> = {};
          variableCols.forEach(({ idx, key }) => {
            const value = row[idx];
            if (value !== undefined && value !== null && String(value).trim() !== "") {
              const str = String(value).trim();
              // Money columns keep their satang: "100.5" -> "100.50".
              variables[key] = DEBTOR_AMOUNT_VARIABLE_KEYS.has(key)
                ? formatDebtorAmount(str)
                : str;
            }
          });

          const rawDueDate = dueDateIdx !== -1 ? (row[dueDateIdx] as string | number | Date | undefined) : undefined;
          const dueDate = parseDueDateForColumn(rawDueDate);

          rows.push({
            phone_number: phoneNumber,
            due_date: dueDate,
            variables,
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
          batch.map((row) => {
            const apiDueDate = row.due_date ? toApiDate(row.due_date) : null;
            return createDebtor({
              phone_number: row.phone_number,
              variables: row.variables,
              workspace_id: currentWorkspace.id,
              status: "active",
              total_debt: parseDebtAmountForColumn(row.variables.total_debt ?? ""),
              ...(apiDueDate ? { due_date: apiDueDate } : {}),
            });
          }),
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
            <p className="text-xs text-muted-foreground">
              <strong>Expected columns:</strong>{" "}
              {templateKeys.map((k) => debtorImportHeaderLabel(k)).join(", ")}
            </p>
          </div>

          {/* Non-blocking import notice (missing / ignored columns) */}
          {importNotice && (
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

          {/* Preview Table */}
          {debtorRows.length > 0 && (
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between mb-2">
                <Label className="text-sm">Preview ({debtorRows.length} rows)</Label>
                {columnHeaders.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    Variables: {columnHeaders.map((h) => `{${h}}`).join(", ")}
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
                      <TableHead className="whitespace-nowrap">Call Case</TableHead>
                      <TableHead className="whitespace-nowrap">Due Date</TableHead>
                      {columnHeaders.map((header) => (
                        <TableHead key={header} className="whitespace-nowrap">{header}</TableHead>
                      ))}
                      <TableHead className="w-12"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {debtorRows.slice(0, 100).map((row, idx) => {
                      const resolvedCase = resolveCallCase(row.due_date, row.variables.overdue_installment);
                      const badgeMeta = resolvedCase.ok
                        ? CALL_CASE_BADGE_CONFIG[resolvedCase.callCase]
                        : CALL_CASE_BADGE_CONFIG.SKIPPED;
                      return (
                        <TableRow key={idx}>
                          <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                          <TableCell className="font-mono text-sm whitespace-nowrap">{row.phone_number}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge
                              variant="outline"
                              className={`${badgeMeta.className} text-xs font-medium`}
                              title={resolvedCase.ok ? badgeMeta.description : resolvedCase.reason}
                            >
                              {badgeMeta.label}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm whitespace-nowrap" title={row.due_date ?? undefined}>
                            {row.due_date ? formatThaiBuddhistDateShort(row.due_date) : "-"}
                          </TableCell>
                          {columnHeaders.map((header) => (
                            <TableCell key={header} className="text-sm whitespace-nowrap">
                              {row.variables[header] || "-"}
                            </TableCell>
                          ))}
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
              disabled={debtorRows.length === 0 || isUploading}
            >
              {isUploading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 mr-2" />
                  Upload {debtorRows.length} Debtors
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
