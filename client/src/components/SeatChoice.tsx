import { useT } from "@/contexts/LanguageContext";

/** The two seats in plain words, shared by the institution page and the main committee form. */
export function SeatChoice({ name, senior, onChange }: { name: string; senior: boolean; onChange: (senior: boolean) => void }) {
  const ar = useT().lang === "ar";
  const options = [
    [false, ar ? "عضو" : "Member", ar ? "يصوّت. يحسم القرار اتفاق عضوين." : "Votes. Two members agreeing decides."],
    [true, ar ? "عضو أول" : "Senior", ar ? "يقرّر وحده." : "Can decide alone."],
  ] as const;
  return (
    <fieldset className="grid sm:grid-cols-2 gap-2">
      <legend className="sr-only">{ar ? "الصفة" : "Role"}</legend>
      {options.map(([value, label, help]) => (
        <label key={label} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
          <input type="radio" name={name} className="mt-1 size-4 shrink-0 accent-primary" checked={senior === value} onChange={() => onChange(value)} />
          <span><strong className="block">{label}</strong><span className="text-muted-foreground">{help}</span></span>
        </label>
      ))}
    </fieldset>
  );
}
