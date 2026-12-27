import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Loader2, MessageSquareWarning } from "lucide-react";
import { researchTypeLabel } from "@shared/applicationLabels";
import type { IrbCategory, ResearchType } from "@shared/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { elapsed, minutesWaiting, noteCount, openNotes, waitTone, type DecisionCard } from "@/lib/decision";

const categories: Record<IrbCategory, { name: readonly [string, string]; tone: string }> = {
  exempt: { name: ["Exempt", "إعفاء"], tone: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" },
  expedited: { name: ["Expedited", "مراجعة معجّلة"], tone: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" },
  full_board: { name: ["Full board", "اللجنة الكاملة"], tone: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200" },
};
export const categoryName = (category: IrbCategory, ar: boolean) => categories[category]?.name[ar ? 1 : 0] ?? category;

export function CategoryChip({ category, ar }: { category: IrbCategory; ar: boolean }) {
  return <Badge className={`border-transparent ${categories[category]?.tone ?? ""}`}>{categoryName(category, ar)}</Badge>;
}

export function Waited({ since, now, ar }: { since: Date | string | null; now?: number; ar: boolean }) {
  const minutes = minutesWaiting(since, now);
  if (minutes === null) return null;
  const tone = { fresh: "text-muted-foreground", soon: "text-amber-800 dark:text-amber-300", late: "text-destructive" }[waitTone(minutes)];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap font-medium tabular-nums ${tone}`}>
      <Clock aria-hidden className="size-3.5 shrink-0" />
      <time dateTime={`PT${minutes}M`}>{ar ? "ينتظر منذ" : "Waiting"} {elapsed(minutes, ar)}</time>
    </span>
  );
}

/** The AI result in one glance. Notes stay open: nobody should have to look for them. */
export function AiResult({ card, ar }: { card: DecisionCard; ar: boolean }) {
  const notes = openNotes(card, ar);
  const serious = notes.filter(note => note.serious).length;
  const waiting = card.route === "pending";
  const clear = card.route === "standard" && !notes.length;
  const Icon = clear ? CheckCircle2 : waiting ? Loader2 : serious ? AlertTriangle : MessageSquareWarning;
  const heading = clear ? (ar ? "الفحص الآلي سليم" : "AI check is clear")
    : notes.length ? (ar ? noteCount(notes.length, true) : noteCount(notes.length, false))
    : waiting ? (ar ? "الفحص الآلي جارٍ" : "AI check is running")
    : card.route === "blocked" ? (ar ? "لا يوجد فحص آلي لهذه النسخة" : "No AI check for this version")
    : (ar ? "لم يكتمل الفحص الآلي" : "The AI check is unclear");
  const hint = clear ? (ar ? "لم يجد أي ملاحظة على المنهج أو الأخلاقيات أو الخصوصية." : "It found nothing open on methods, ethics or privacy.")
    : waiting ? (ar ? "ينتهي عادةً خلال دقائق. يمكنك القرار الآن." : "It usually ends within minutes. You can still decide now.")
    : notes.length ? null
    : (ar ? "اقرأ الملخص قبل القرار." : "Read the summary before you decide.");
  return (
    <section aria-labelledby="ai-result" data-ai-result={clear ? "clear" : waiting ? "pending" : "notes"}
      className={`rounded-xl border p-4 ${clear ? "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40"
        : serious ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40"
        : "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40"}`}>
      <h2 id="ai-result" className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden className={`size-5 shrink-0 ${waiting ? "motion-safe:animate-spin" : ""} ${clear ? "text-emerald-700 dark:text-emerald-400"
          : serious ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`} />
        {heading}
      </h2>
      {hint && <p className="mt-1 text-sm">{hint}</p>}
      {notes.length > 0 && (
        <ul className="mt-2 divide-y divide-foreground/10 text-sm">
          {notes.map(note => (
            <li key={note.key} className="py-2 [overflow-wrap:anywhere] last:pb-0">
              <p className="font-medium">
                <span className={note.serious ? "text-destructive" : "text-amber-800 dark:text-amber-300"}>
                  {note.serious ? (ar ? "مهم" : "Serious") : (ar ? "للتوضيح" : "To clarify")}
                </span>{" · "}{note.title}
              </p>
              {note.text && <p dir="auto">{note.text}</p>}
              {note.action && <p dir="auto" className="text-foreground/80">{note.action}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StudyBrief({ card, ar }: { card: DecisionCard; ar: boolean }) {
  const [full, setFull] = useState(false);
  const { study } = card;
  const rows = ([
    [ar ? "الهدف" : "Aim", study.objectives],
    [ar ? "الطريقة" : "Method", study.methodology],
    [ar ? "المشاركون" : "Participants", [study.population, study.sample].filter(Boolean).join(" · ")],
    [ar ? "الموافقة" : "Consent", study.consent],
    [ar ? "المخاطر" : "Risks", study.risk],
    [ar ? "الخصوصية" : "Privacy", study.privacy],
  ] as const).map(([label, value]) => [label, value?.trim()] as const);
  const long = rows.some(([, value]) => (value?.length ?? 0) > 130);
  return (
    <section aria-labelledby="study-brief" className="rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="study-brief" className="font-semibold">
          {ar ? "الدراسة باختصار" : "The study in short"}
          {study.type && <span className="font-normal text-muted-foreground"> · {researchTypeLabel(study.type as ResearchType, ar)}</span>}
        </h2>
        {long && <Button size="sm" variant="ghost" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? (ar ? "عرض أقل" : "Show less") : (ar ? "النص الكامل" : "Full text")}
        </Button>}
      </div>
      <dl className="mt-2 space-y-2.5">
        {rows.map(([label, value]) => (
          <div key={label} className="sm:grid sm:grid-cols-[7rem_1fr] sm:gap-3">
            <dt className="text-xs font-medium text-muted-foreground sm:pt-0.5 sm:text-sm">{label}</dt>
            <dd dir="auto" className={`text-start [overflow-wrap:anywhere] ${full ? "whitespace-pre-wrap" : "line-clamp-3"} ${value ? "" : "text-muted-foreground"}`}>
              {value || (ar ? "غير مذكور" : "Not stated")}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
