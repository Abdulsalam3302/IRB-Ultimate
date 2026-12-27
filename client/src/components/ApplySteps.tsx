import { Check } from "lucide-react";
import type { DraftSaveStatus } from "@/lib/draftSaver";

const steps = [
  { key: "stage1", en: "Basics", ar: "الأساسيات" },
  { key: "stage2", en: "Study", ar: "الدراسة" },
  { key: "submit", en: "Submit", ar: "التقديم" },
] as const;
type Step = (typeof steps)[number]["key"];

/** The whole application is three steps. The page saves before it moves. */
export function ApplySteps({ current, isAr, disabled, go }: {
  current: Step;
  isAr: boolean;
  disabled?: boolean;
  go: (step: Step) => void;
}) {
  const at = steps.findIndex(step => step.key === current);
  return (
    <nav aria-label={isAr ? "خطوات الطلب" : "Application steps"}>
      <ol className="grid grid-cols-3 gap-2">
        {steps.map((step, index) => {
          const here = index === at;
          return (
            <li key={step.key}>
              <button
                type="button"
                aria-current={here ? "step" : undefined}
                disabled={disabled || here}
                onClick={() => go(step.key)}
                className={`flex min-h-11 w-full items-center justify-center gap-2 border-t-4 pt-2 text-sm ${
                  index <= at ? "border-primary" : "border-muted"
                } ${here ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {index < at ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : <span aria-hidden>{index + 1}</span>}
                {isAr ? step.ar : step.en}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function SaveStatus({ status, isAr }: { status: DraftSaveStatus; isAr: boolean }) {
  const text = {
    saving: ["Saving…", "جارٍ الحفظ…"],
    unsaved: ["Changes waiting to save", "تغييرات بانتظار الحفظ"],
    error: ["Latest changes not saved", "لم تُحفظ آخر التغييرات"],
    saved: ["All changes saved", "كل التغييرات محفوظة"],
  }[status][isAr ? 1 : 0];
  return (
    <span
      id="draft-save-status"
      role="status"
      aria-live="polite"
      className={`text-sm ${status === "error" ? "text-destructive" : "text-muted-foreground"}`}
    >
      {text}
    </span>
  );
}
