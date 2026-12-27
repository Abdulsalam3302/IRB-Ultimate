import { useState } from "react";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { Bell, Loader2 } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { verificationNumber } from "@shared/verification";
import type { IrbCategory } from "@shared/types";
import { CategoryChip } from "@/components/DecisionSummary";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useT } from "@/contexts/LanguageContext";

type Entry = inferRouterOutputs<AppRouter>["work"]["list"]["entries"][number];
type Action = inferRouterInputs<AppRouter>["work"]["act"]["action"];
type Scope = "held" | "archived" | "approved";

/** A decision closes the item across every open committee dashboard. */
export function useCommitteeRefresh() {
  const utils = trpc.useUtils();
  return (id: number) =>
    Promise.all([
      utils.decide.invalidate(),
      utils.application.getById.invalidate({ id }),
      utils.governance.cases.invalidate(),
      utils.governance.pending.invalidate(),
      utils.work.list.invalidate(),
      utils.certificateRegister.list.invalidate(),
      utils.review.invalidate(),
      utils.admin.invalidate(),
      utils.memberStatistics.invalidate(),
      utils.aiSwarm.formalQueue.invalidate(),
      utils.notification.invalidate(),
    ]);
}

/** Link to current standing by public number, without exposing private file locations. */
export function VerificationLink({ number, ar }: { number?: string | null; ar: boolean }) {
  const value = verificationNumber(number ?? "");
  if (!value) return null;
  return (
    <a
      data-verification-link
      href={`/verify?n=${encodeURIComponent(value)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 text-sm font-medium text-primary underline underline-offset-4"
    >
      {ar ? "تحقّق من الرقم" : "Verify number"}
      <bdi dir="ltr" className="min-w-0 break-all font-mono">{value}</bdi>
    </a>
  );
}

export function SeniorActionNotice() {
  const { lang } = useT();
  return (
    <p className="flex items-start gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
      <Bell aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      {lang === "ar"
        ? "يُسجّل النظام إجراءاتك بصفتك عضواً أول مع اسمك والتوقيت ويُشعر المسؤولين بها."
        : "Your actions as a senior member are recorded with your name and time. Administrators will be notified."}
    </p>
  );
}

/** Studies that left the waiting list: on hold, archived or approved. */
export function OtherWork({ admin }: { admin: boolean }) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const [scope, setScope] = useState<Scope>("held");
  const [pages, setPages] = useState<number[]>([]);
  const query = trpc.work.list.useQuery({ [scope]: true, before: pages.at(-1) }, { refetchInterval: 30_000, retry: false, gcTime: 0 });
  const refresh = useCommitteeRefresh();
  const act = trpc.work.act.useMutation({
    retry: false,
    onSuccess: () => { toast.success(l("Back on the waiting list.", "عاد إلى قائمة الانتظار.")); },
    onError: error => { toast.error(error.data?.code === "CONFLICT" ? l("This study changed. Here is the latest.", "تغيّر الطلب. هذه أحدث حالة.") : l("Not saved. Try again.", "تعذّر الحفظ. حاول مرة أخرى.")); },
    onSettled: (_result, _error, input) => refresh(input.applicationId),
  });
  const scopes: Record<Scope, string> = {
    held: l("On hold", "معلّقة"), archived: l("Archived", "مؤرشفة"), approved: l("Approved", "تمت الموافقة"),
  };
  const next = query.data?.next;
  const restore = (entry: Entry, action: Action) => act.mutate({ applicationId: entry.id, round: entry.round, action });
  return (
    <section aria-label={l("Other studies", "طلبات أخرى")} className="space-y-3">
      <div role="group" aria-label={l("Show", "عرض")} className="flex flex-wrap gap-2">
        {(Object.keys(scopes) as Scope[]).map(key => (
          <Button key={key} size="sm" data-scope={key} variant={key === scope ? "default" : "outline"} aria-pressed={key === scope}
            onClick={() => { setScope(key); setPages([]); }}>{scopes[key]}</Button>
        ))}
      </div>
      {query.isError ? (
        <p role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          {l("Could not load the list.", "تعذّر تحميل القائمة.")}
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{l("Try again", "إعادة المحاولة")}</Button>
        </p>
      ) : !query.data ? (
        <p role="status" className="flex items-center gap-2 text-sm"><Loader2 aria-hidden className="size-4 animate-spin" />{l("Loading", "جارٍ التحميل")}</p>
      ) : !query.data.entries.length ? (
        <p role="status" className="rounded-xl border bg-card p-6 text-center text-muted-foreground">{l("Nothing here.", "لا يوجد شيء هنا.")}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {query.data.entries.map(entry => (
            <li key={`${entry.id}-${entry.round}`} data-work-case={entry.id} className="space-y-2 p-4 text-sm [overflow-wrap:anywhere] sm:flex sm:items-center sm:gap-4 sm:space-y-0">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {entry.category && <CategoryChip category={entry.category as IrbCategory} ar={ar} />}<bdi>#{entry.id}</bdi>
                </p>
                <Link href={`/application/${entry.id}`} dir="auto" className="block text-start font-medium underline-offset-4 hover:underline">{entry.title || `#${entry.id}`}</Link>
                {scope !== "approved" && entry.reason && <p dir="auto" className="whitespace-pre-wrap text-start text-muted-foreground">{entry.reason}</p>}
                {scope === "approved" && <VerificationLink number={entry.irbNumber} ar={ar} />}
              </div>
              {scope === "approved"
                ? admin && <Button asChild size="sm" variant="outline"><a href={`/api/export/certificate/${entry.id}`} target="_blank" rel="noopener noreferrer">{l("Certificate", "الشهادة")}</a></Button>
                : <Button size="sm" data-work={scope === "held" ? "resume" : "restore"} disabled={act.isPending}
                    onClick={() => restore(entry, scope === "held" ? "resume" : "restore")}>{l("Bring back", "إعادة إلى القائمة")}</Button>}
            </li>
          ))}
        </ul>
      )}
      {(pages.length > 0 || typeof next === "number") && (
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" variant="outline" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>{l("Previous", "السابق")}</Button>
          <Button size="sm" variant="outline" disabled={typeof next !== "number"} onClick={() => typeof next === "number" && setPages([...pages, next])}>{l("Next", "التالي")}</Button>
        </div>
      )}
    </section>
  );
}
