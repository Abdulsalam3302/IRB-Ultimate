import { useEffect, useId, useState } from "react";
import { Building2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionMessages, institutionProblem, mainCommittee, normalizedInstitutionName } from "@shared/institutions";

export type CommitteeOption = { id: number; name: string; nameAr: string | null; committeeName: string | null };

/** Search either language, any word order, without marks or spelling variants. */
export function matchCommittees(options: CommitteeOption[], query: string) {
  const words = normalizedInstitutionName(query).split(" ").filter(Boolean);
  return options.filter(option => {
    const text = [option.name, option.nameAr, option.committeeName].map(normalizedInstitutionName).join(" ");
    return words.every(word => text.includes(word));
  });
}

/** Who reviews this application. Saves on tap, while the application is a draft. */
export function CommitteeChoice({ applicationId, value, disabled = false, onSaved }: {
  applicationId: number; value: number | null; disabled?: boolean; onSaved?: (institutionId: number | null) => void;
}) {
  const ar = useT().lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const heading = useId();
  const utils = trpc.useUtils();
  const options = trpc.institution.options.useQuery(undefined, { staleTime: 60_000 });
  const [saved, setSaved] = useState(value ?? null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => setSaved(value ?? null), [value]);
  const save = trpc.application.setCommittee.useMutation({
    retry: false,
    onSuccess: result => {
      setSaved(result.institutionId);
      setOpen(false);
      setQuery("");
      // The consent on the submit page covers one committee, so reload both.
      void utils.application.getById.invalidate({ id: applicationId });
      void utils.application.getSubmissionReadiness.invalidate({ id: applicationId });
      onSaved?.(result.institutionId);
    },
    onError: () => void options.refetch(),
  });
  if (!options.data) return null;
  // Nothing to choose until an institution is active.
  if (!options.data.length && saved === null) return null;
  const locked = disabled || save.isPending;
  const main = mainCommittee[ar ? "ar" : "en"];
  const nameOf = (option: CommitteeOption) => ar ? option.nameAr || option.name : option.name;
  const current = options.data.find(option => option.id === saved);
  const closed = saved !== null && !current;
  const found = matchCommittees(options.data, query);
  const choose = (institutionId: number | null) => {
    if (locked) return;
    if (institutionId === saved) setOpen(false);
    else save.mutate({ id: applicationId, institutionId });
  };
  const row = (id: number | null, title: string, detail?: string | null) => (
    <li key={id ?? "main"}>
      <button type="button" aria-pressed={saved === id} disabled={locked} onClick={() => choose(id)}
        className="flex min-h-11 w-full items-center gap-3 rounded-lg border p-3 text-start hover:bg-muted disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary/5">
        <Check aria-hidden className={`h-4 w-4 shrink-0 text-primary ${saved === id ? "" : "invisible"}`} />
        <span className="min-w-0"><span className="block font-medium break-words"><bdi>{title}</bdi></span>
          {detail && detail !== title && <span className="block text-xs text-muted-foreground break-words"><bdi>{detail}</bdi></span>}</span>
      </button>
    </li>
  );
  return (
    <section aria-labelledby={heading} className="mb-6 rounded-xl border bg-card p-4 text-sm space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Building2 aria-hidden className="h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 grow basis-40">
          <h2 id={heading} className="text-xs text-muted-foreground">{say("Who reviews this application", "الجهة التي تراجع هذا الطلب")}</h2>
          <p className="font-semibold break-words" aria-live="polite"><bdi>{saved === null ? main : current ? nameOf(current) : say("Not available now", "غير متاحة حالياً")}</bdi></p>
        </div>
        {!disabled && !closed && <Button type="button" variant="outline" className="h-11" aria-expanded={open} disabled={save.isPending} onClick={() => setOpen(!open)}>
          {open ? say("Close", "إغلاق") : say("Change", "تغيير")}
        </Button>}
      </div>
      {closed && <div role="alert" className="space-y-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
        <p>{institutionMessages.committeeInactive[ar ? "ar" : "en"]}</p>
        {!disabled && <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={save.isPending} onClick={() => choose(null)}>{say("Use the main committee", "استخدام اللجنة الرئيسة")}</Button>
          {options.data.length > 0 && !open && <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(true)}>{say("Choose another", "اختيار جهة أخرى")}</Button>}
        </div>}
      </div>}
      {open && !disabled && <div className="space-y-2">
        {options.data.length > 5 && <Input type="search" className="h-11 text-base" autoComplete="off" dir="auto" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={say("Search institutions", "البحث عن جهة")} placeholder={say("Search by name", "ابحث بالاسم")}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />}
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {!query.trim() && row(null, main)}
          {found.map(option => row(option.id, nameOf(option), option.committeeName))}
        </ul>
        {found.length === 0 && <p role="status">{say("No match. You can use the main committee.", "لا توجد نتيجة. يمكنك استخدام اللجنة الرئيسة.")}</p>}
      </div>}
      {save.isError && <p role="alert" className="text-destructive">{institutionProblem(save.error, ar)}</p>}
    </section>
  );
}
