import type { FormEvent } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import {
  DEBTOR_CUSTOMER_VARIABLE_KEYS,
  DEBTOR_CUSTOMER_VARIABLE_LABELS,
  DEBTOR_CUSTOMER_VARIABLE_PLACEHOLDERS,
} from "@/lib/debtorVariables";
import { CALL_CASE_BADGE_CONFIG, resolveCallCase } from "@/lib/callCase";
import type { Debtor, DebtorFormData } from "./types";

interface DebtorFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingDebtor: Debtor | null;
  formData: DebtorFormData;
  onFormDataChange: (updater: (prev: DebtorFormData) => DebtorFormData) => void;
  templateVariables: Record<string, string>;
  onTemplateVariablesChange: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  isSubmitting: boolean;
}

export function DebtorFormDialog({
  open,
  onOpenChange,
  editingDebtor,
  formData,
  onFormDataChange,
  templateVariables,
  onTemplateVariablesChange,
  onSubmit,
  onCancel,
  isSubmitting,
}: DebtorFormDialogProps) {
  const resolvedCase = resolveCallCase(
    formData.due_date || null,
    templateVariables.overdue_installment,
    new Date(),
    formData.start_date || null,
  );
  const badgeMeta = resolvedCase.ok
    ? CALL_CASE_BADGE_CONFIG[resolvedCase.callCase]
    : CALL_CASE_BADGE_CONFIG.SKIPPED;
  const previewHint = resolvedCase.ok
    ? badgeMeta.description
    : resolvedCase.daysUntilDue != null && resolvedCase.daysUntilDue > 0
      ? `ยังไม่ถึงกำหนดโทร (เหลืออีก ${resolvedCase.daysUntilDue} วัน)`
      : "ระบุวันครบกำหนดชำระหรือจำนวนงวดที่ค้างอย่างน้อย 1 อย่าง";

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{editingDebtor ? "Edit Debtor" : "Add Debtor"}</DialogTitle>
          <DialogDescription>{editingDebtor ? "Update debtor information" : "Add a new debtor to track"}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4 mt-4 max-h-[68vh] overflow-y-auto pr-2">
          {/* Phone Number - Always required */}
          <div className="space-y-1.5">
            <Label className="text-sm">
              Phone Number<span className="text-destructive ml-0.5">*</span>
            </Label>
            <Input
              value={formData.phone_number}
              onChange={(e) => onFormDataChange((p) => ({ ...p, phone_number: e.target.value }))}
              placeholder="0812345678"
            />
          </div>

          {/* Start Date & Due Date */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-sm">Start Date (วันเริ่มต้นการชำระ)</Label>
              <Input
                type="date"
                value={formData.start_date}
                onChange={(e) => onFormDataChange((p) => ({ ...p, start_date: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm">Due Date (วันครบกำหนดชำระ)</Label>
              <Input
                type="date"
                value={formData.due_date}
                onChange={(e) => onFormDataChange((p) => ({ ...p, due_date: e.target.value }))}
              />
            </div>
          </div>

          {/* Live Call Case Preview */}
          <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Call Case Preview:</span>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className={`${badgeMeta.className} font-medium`}>
                {badgeMeta.label}
              </Badge>
              <span className="text-muted-foreground">{previewHint}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DEBTOR_CUSTOMER_VARIABLE_KEYS.map((key) => {
              const isInstallment = key === "overdue_installment";
              // overdue_installment and total_debt are optional so PRE_DUE / DUE_TODAY
              // reminders can be entered with due_date + installment_amount alone.
              const isRequired = ["name", "car_detail"].includes(key);
              const isNumeric = [
                "installment_amount",
                "total_debt",
                "total_interest",
                "total_fine",
                "overdue_installment",
              ].includes(key);
              return (
                <div key={key} className="space-y-1.5">
                  <Label className="text-sm">
                    {DEBTOR_CUSTOMER_VARIABLE_LABELS[key]}
                    {isRequired && <span className="text-destructive ml-0.5">*</span>}
                  </Label>
                  <Input
                    type={isNumeric ? "number" : "text"}
                    min={isNumeric ? 0 : undefined}
                    // Money fields allow satang (2 decimals); installments are whole numbers.
                    step={isNumeric ? (isInstallment ? 1 : 0.01) : undefined}
                    required={isRequired}
                    value={templateVariables[key] ?? ""}
                    onChange={(e) =>
                      onTemplateVariablesChange((prev) => ({
                        ...prev,
                        [key]: e.target.value,
                      }))
                    }
                    placeholder={DEBTOR_CUSTOMER_VARIABLE_PLACEHOLDERS[key]}
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <Label className="text-sm">Notes</Label>
            <Textarea
              value={formData.notes}
              onChange={(e) => onFormDataChange((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Add notes..."
              className="resize-none"
              rows={2}
            />
          </div>

          <div className="flex gap-2 pt-2">
            <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {editingDebtor ? "Update" : "Add Debtor"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
