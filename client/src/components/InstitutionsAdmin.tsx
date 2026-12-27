import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { AppRouter } from "../../../server/routers";
import { SendCodeTo } from "@/components/VerifyEmail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionProblem, institutionStatuses, institutionTypes, type InstitutionStatus } from "@shared/institutions";

type Row = inferRouterOutputs<AppRouter>["institution"]["adminList"][number];
type Action = "activate" | "reject" | "suspend" | "reactivate";
const views: InstitutionStatus[] = ["pending", "active", "suspended", "rejected"];

/** Self-contained panel for the administrator screen. */
export function InstitutionsAdmin() {
  const ar = useT().lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const list = trpc.institution.adminList.useQuery(undefined, { retry: false });
  const [chosen, setView] = useState<InstitutionStatus>();
  const rows = list.data ?? [];
  const count = (status: InstitutionStatus) => rows.filter(row => row.status === status).length;
  // Waiting requests come first. With none waiting, show the active institutions.
  const view = chosen ?? (count("pending") ? "pending" : "active");
  const shown = rows.filter(row => row.status === view);
  return (
    <section aria-labelledby="institutions-admin" className="space-y-4">
      <h2 id="institutions-admin" className="text-xl font-semibold">{say("Institutions", "الجهات")}</h2>
      <div role="group" aria-label={say("Status", "الحالة")} className="flex flex-wrap gap-2">
        {views.map(status => (
          <Button key={status} size="sm" className="h-11 sm:h-9" variant={view === status ? "default" : "outline"} aria-pressed={view === status} onClick={() => setView(status)}>
            {institutionStatuses[status][ar ? "ar" : "en"]} <bdi>({list.data ? count(status) : "…"})</bdi>
          </Button>
        ))}
      </div>
      {list.isLoading ? <Loader2 role="status" aria-label={say("Loading", "جارٍ التحميل")} className="h-6 w-6 animate-spin text-primary" />
        : !list.data ? <div role="alert" className="flex flex-wrap items-center gap-3">{say("Could not load institutions.", "تعذّر تحميل الجهات.")}
          <Button variant="outline" onClick={() => void list.refetch()}>{say("Try again", "إعادة المحاولة")}</Button></div>
        : shown.length === 0 ? <p className="rounded-xl border p-5 text-muted-foreground">{say("Nothing here.", "لا يوجد شيء هنا.")}</p>
        : <ul className="space-y-4">{shown.map(row => <InstitutionCard key={`${row.id}-${row.status}`} row={row} refresh={() => void list.refetch()} />)}</ul>}
    </section>
  );
}

export function InstitutionCard({ row, refresh }: { row: Row; refresh: () => void }) {
  const ar = useT().lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const utils = trpc.useUtils();
  const [asking, setAsking] = useState<"reject" | "suspend">();
  const [note, setNote] = useState("");
  const decide = trpc.institution.decide.useMutation({
    retry: false,
    onSuccess: () => {
      toast.success(say("Done. They have been notified.", "تم، وأُرسل إشعار إليهم."));
      setAsking(undefined);
      void utils.institution.options.invalidate();
      void utils.admin.invalidate();
      refresh();
    },
    onError: refresh,
  });
  const act = (action: Action) => { if (!decide.isPending) decide.mutate({ id: row.id, action, note: note.trim() || undefined }); };
  const { requester } = row;
  const waiting = row.status === "pending" || row.status === "rejected";
  const blocked = waiting && (!requester.verified || requester.closed || requester.onAnotherCommittee);
  const facts = ([
    [say("Type", "النوع"), institutionTypes[row.kind as keyof typeof institutionTypes]?.[ar ? "ar" : "en"]],
    [say("City", "المدينة"), row.city],
    [say("Committee", "اللجنة"), row.committeeName],
    [say("NCBE number", "رقم التسجيل الوطني"), row.ncbeReference],
    [say("Contact", "جهة الاتصال"), [requester.name, row.contactRole].filter(Boolean).join(" · ")],
    [say("Work email", "البريد المهني"), row.contactEmail],
    [say("Phone", "الهاتف"), row.contactPhone],
  ] as const).filter(([, value]) => value);
  const warnings = [
    ...row.duplicates.map(other => say(`Similar to #${other.id} ${other.name} (${institutionStatuses[other.status].en})`, `مشابهة للجهة #${other.id} ${other.name} (${institutionStatuses[other.status].ar})`)),
    ...(waiting && requester.email && row.contactEmail && requester.email.toLowerCase() !== row.contactEmail.toLowerCase()
      ? [say(`The account email is different: ${requester.email}`, `بريد الحساب مختلف: ${requester.email}`)] : []),
    ...(requester.closed ? [say("The requester's account is closed.", "حساب مقدّم الطلب مغلق.")] : []),
    ...(waiting && requester.onAnotherCommittee ? [say("The requester already serves on another committee.", "مقدّم الطلب عضو في لجنة أخرى.")] : []),
    ...(row.status === "active" && !row.seniors ? [say("No senior member. Only an administrator can decide its applications.", "لا يوجد عضو أول. لا يقرّر في طلباتها إلا المسؤول.")] : []),
  ];
  return (
    <li className="rounded-2xl border bg-card p-5 space-y-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold break-words"><bdi>{row.name}</bdi></h3>
          {row.nameAr && <p className="break-words text-muted-foreground"><bdi lang="ar">{row.nameAr}</bdi></p>}
        </div>
        <Badge variant="outline">{institutionStatuses[row.status][ar ? "ar" : "en"]}</Badge>
      </div>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words"><bdi>{value}</bdi></dd></div>)}
      </dl>
      {waiting && !requester.closed && (requester.verified
        ? <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400"><CheckCircle2 aria-hidden className="h-4 w-4 shrink-0" />{say("Email verified", "البريد مؤكّد")}</p>
        : <div className="space-y-2"><p>{say("The requester has not verified their email yet. You can activate once they do.", "لم يؤكّد مقدّم الطلب بريده بعد. يمكنك التفعيل بعد التأكيد.")}</p>{requester.email && <SendCodeTo email={requester.email} />}</div>)}
      {(row.status === "active" || row.status === "suspended") && <p>
        {say(`${row.members} members, ${row.seniors} senior. ${row.openApplications} open applications.`, `الأعضاء: ${row.members}، منهم أول: ${row.seniors}. الطلبات المفتوحة: ${row.openApplications}.`)}
        {row.status === "suspended" && row.openApplications > 0 && ` ${say("Administrators can still decide them.", "يمكن للمسؤولين البت فيها.")}`}
      </p>}
      {warnings.length > 0 && <ul className="space-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3">
        {warnings.map(text => <li key={text} className="flex gap-2 break-words"><AlertTriangle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /><span className="min-w-0">{text}</span></li>)}
      </ul>}
      {row.decisionNote && !asking && <p className="break-words"><span className="text-muted-foreground">{say("Note: ", "ملاحظة: ")}</span><bdi>{row.decisionNote}</bdi></p>}
      {decide.isError && <p role="alert" className="text-destructive">{institutionProblem(decide.error, ar)}</p>}
      {asking ? (
        <div className="space-y-3">
          <label className="block">{say("Message to them (optional)", "رسالة إليهم (اختيارية)")}
            <Textarea className="mt-1 text-base" dir="auto" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} />
          </label>
          {asking === "suspend" && <p>{say("Its members lose access at once.", "يفقد أعضاؤها الوصول فوراً.")}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" className="h-11" disabled={decide.isPending} onClick={() => act(asking)}>{asking === "suspend" ? say("Suspend now", "إيقاف الآن") : say("Decline request", "رفض الطلب")}</Button>
            <Button variant="ghost" className="h-11" disabled={decide.isPending} onClick={() => setAsking(undefined)}>{say("Cancel", "إلغاء")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {waiting && <Button className="h-11" disabled={blocked || decide.isPending} onClick={() => act("activate")}>{decide.isPending && <Loader2 aria-hidden className="animate-spin" />}{say("Activate", "تفعيل")}</Button>}
          {row.status === "pending" && <Button variant="outline" className="h-11" disabled={decide.isPending} onClick={() => setAsking("reject")}>{say("Decline", "رفض")}</Button>}
          {row.status === "active" && <Button variant="outline" className="h-11" disabled={decide.isPending} onClick={() => setAsking("suspend")}>{say("Suspend", "إيقاف")}</Button>}
          {row.status === "suspended" && <Button className="h-11" disabled={decide.isPending} onClick={() => act("reactivate")}>{say("Reactivate", "إعادة التفعيل")}</Button>}
        </div>
      )}
    </li>
  );
}
