import { useMemo, useState, type FormEvent } from "react";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { CalendarIcon, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { previewCallCase, type CallCasePreview } from "@/lib/callCase";
import {
  DEBTOR_AMOUNT_VARIABLE_KEYS,
  DEBTOR_CUSTOMER_VARIABLE_KEYS,
  DEBTOR_CUSTOMER_VARIABLE_LABELS,
  DEBTOR_CUSTOMER_VARIABLE_PLACEHOLDERS,
} from "@/lib/debtorVariables";
import type { Debtor, DebtorFormData } from "./types";
import type { DebtorFormErrors } from "./utils";

interface DebtorFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingDebtor: Debtor | null;
  formData: DebtorFormData;
  onFormDataChange: (updater: (prev: DebtorFormData) => DebtorFormData) => void;
  templateVariables: Record<string, string>;
  onTemplateVariablesChange: (updater: (prev: Record<string, string>) => Record<string, string>) => void;
  /** Field messages to show (empty until the user first tries to save). */
  errors: DebtorFormErrors;
  onSubmit: (e: FormEvent) => void;
  onCancel: () => void;
  isSubmitting: boolean;
}

const REQUIRED_KEYS = ["name", "car_detail", "total_debt"];
const NUMERIC_KEYS = ["installment_amount", "total_debt", "total_interest", "total_fine", "overdue_installment"];

const TONE_CLASSES: Record<CallCasePreview["tone"], string> = {
  info: "border-transparent bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  warning: "border-transparent bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  danger: "border-transparent bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  muted: "border-transparent bg-muted text-muted-foreground",
};

/** "2026-12-11" → local Date (no timezone shift), or undefined. */
function ymdToDate(ymd: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-xs text-destructive">{message}</p>;
}

interface DateFieldProps {
  label: string;
  value: string; // YYYY-MM-DD or ""
  onChange: (value: string) => void;
  error?: string;
}

function DateField({ label, value, onChange, error }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  const selected = ymdToDate(value);
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      <div className="flex gap-1">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className={cn(
                "flex-1 justify-start text-left font-normal gap-2",
                !selected && "text-muted-foreground",
                error && "border-destructive",
              )}
            >
              <CalendarIcon className="h-4 w-4 opacity-60" />
              {selected ? format(selected, "d MMM yyyy") : "Pick a date"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              selected={selected}
              defaultMonth={selected}
              onSelect={(date) => {
                onChange(date ? format(date, "yyyy-MM-dd") : "");
                setOpen(false);
              }}
              initialFocus
            />
          </PopoverContent>
        </Popover>
        {selected && (
          <Button type="button" variant="ghost" size="icon" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange("")}>
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      <FieldError message={error} />
    </div>
  );
}

export function DebtorFormDialog({
  open,
  onOpenChange,
  editingDebtor,
  formData,
  onFormDataChange,
  templateVariables,
  onTemplateVariablesChange,
  errors,
  onSubmit,
  onCancel,
  isSubmitting,
}: DebtorFormDialogProps) {
  // Recomputed on every change so the badge follows the dates as they are picked.
  const callCasePreview = useMemo(
    () =>
      previewCallCase({
        dueDate: formData.due_date,
        paymentStartDate: formData.payment_start_date,
        overdueInstallment: templateVariables.overdue_installment,
      }),
    [formData.due_date, formData.payment_start_date, templateVariables.overdue_installment],
  );

  const renderVariableField = (key: (typeof DEBTOR_CUSTOMER_VARIABLE_KEYS)[number]) => {
    const isNumeric = NUMERIC_KEYS.includes(key);
    const isRequired = REQUIRED_KEYS.includes(key);
    const error = key === "installment_amount" ? errors.installment_amount : undefined;
    return (
      <div key={key} className="space-y-1.5">
        <Label className="text-sm">
          {DEBTOR_CUSTOMER_VARIABLE_LABELS[key]}
          {key === "installment_amount" && " (THB)"}
          {isRequired && <span className="text-destructive ml-0.5">*</span>}
        </Label>
        <Input
          type={isNumeric ? "number" : "text"}
          min={isNumeric ? 0 : undefined}
          // Money fields allow satang (2 decimals); the installment count is a whole number.
          step={isNumeric ? (DEBTOR_AMOUNT_VARIABLE_KEYS.has(key) ? 0.01 : 1) : undefined}
          required={isRequired}
          className={cn(error && "border-destructive")}
          value={templateVariables[key] ?? ""}
          onChange={(e) =>
            onTemplateVariablesChange((prev) => ({
              ...prev,
              [key]: e.target.value,
            }))
          }
          placeholder={DEBTOR_CUSTOMER_VARIABLE_PLACEHOLDERS[key]}
        />
        <FieldError message={error} />
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{editingDebtor ? "Edit Debtor" : "Add Debtor"}</DialogTitle>
          <DialogDescription>{editingDebtor ? "Update debtor information" : "Add a new debtor to track"}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4 mt-4 max-h-[60vh] overflow-y-auto pr-2">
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DEBTOR_CUSTOMER_VARIABLE_KEYS.flatMap((key) => {
              const field = renderVariableField(key);
              if (key !== "car_detail") return [field];
              // Payment dates sit right after the car, before the money fields.
              return [
                field,
                <DateField
                  key="payment_start_date"
                  label="Payment start date"
                  value={formData.payment_start_date}
                  onChange={(v) => onFormDataChange((p) => ({ ...p, payment_start_date: v }))}
                  error={errors.payment_start_date}
                />,
                <div key="due_date" className="space-y-1.5">
                  <DateField
                    label="Due date"
                    value={formData.due_date}
                    onChange={(v) => onFormDataChange((p) => ({ ...p, due_date: v }))}
                    error={errors.due_date}
                  />
                  <Badge variant="outline" className={cn("font-medium", TONE_CLASSES[callCasePreview.tone])}>
                    {callCasePreview.label}
                  </Badge>
                </div>,
              ];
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
