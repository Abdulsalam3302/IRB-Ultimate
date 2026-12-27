import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { decisionRouteLabel } from "@shared/decisionRoutes";
import type { IrbCategory } from "@shared/types";
import type { AppRouter } from "../../../server/routers";
import { VerificationLink } from "@/components/CommitteeWork";
import { categoryName } from "@/components/DecisionSummary";
import { CorrectAction, ReopenAction, WithdrawAction } from "@/components/RecordActions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { useCommittees } from "@/lib/committees";
import { trpc } from "@/lib/trpc";

type Entry = inferRouterOutputs<AppRouter>["admin"]["decisionLog"]["entries"][number];

const actions: Record<string, readonly [en: string, ar: string, tone: string]> = {
  admin_approved: ["Approved", "موافقة", "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"],
  admin_rejected: ["Rejected", "رفض", "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200"],
  admin_retracted: ["Withdrawn", "سحب موافقة", "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200"],
  decision_reopened: ["Reopened", "إعادة فتح", "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"],
  record_corrected: ["Details corrected", "تصحيح بيانات", "bg-muted text-foreground"],
  appeal_upheld: ["Appeal: rejection kept", "تظلّم: تأييد الرفض", "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200"],
  appeal_reopened: ["Appeal: reopened", "تظلّم: إعادة فتح", "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"],
};
const levels: Record<string, readonly [string, string]> = {
  administrator: ["Administrator", "مسؤول"], senior: ["Senior member", "عضو أول"], member: ["Member", "عضو"],
};
const time = (locale: string) => new Intl.DateTimeFormat(locale, { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" });
const times = { en: time("en-GB"), ar: time("ar-SA-u-ca-gregory-nu-latn") };

/** The newest entry that set the status is the one that can still be acted on. */
export function currentEntries(entries: readonly Pick<Entry, "id" | "applicationId" | "action">[]) {
  const current = new Map<number, number>();
  for (const entry of entries)
    if (entry.action !== "record_corrected" && !current.has(entry.applicationId)) current.set(entry.applicationId, entry.id);
  return new Set(current.values());
}

export function DecisionLog() {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const [search, setSearch] = useState("");
  const [committee, setCommittee] = useState("all");
  const committees = useCommittees();
  const { client } = trpc.useUtils();
  const institutionId = committee === "all" ? undefined : committee === "main" ? null : Number(committee);
  // Keyed under admin.decisionLog so every decision refreshes this list too.
  const log = useInfiniteQuery({
    queryKey: [["admin", "decisionLog"], { committee }],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => client.admin.decisionLog.query({
      ...(pageParam ? { before: pageParam } : {}), ...(institutionId === undefined ? {} : { institutionId }),
    }),
    getNextPageParam: page => page.next ?? undefined,
    retry: false, gcTime: 0, refetchInterval: 60_000,
  });
  const entries = log.data?.pages.flatMap(page => page.entries) ?? [];
  const current = currentEntries(entries);
  const term = search.trim().toLowerCase();
  const shown = term ? entries.filter(entry => [entry.applicationId, entry.title, entry.irbNumber, entry.signer, entry.actorName, entry.committee]
    .some(value => String(value ?? "").toLowerCase().includes(term.replace(/^#/, "")))) : entries;
  return (
    <div className="space-y-6">
      <section aria-labelledby="log-title" className="space-y-3">
        <div>
          <h2 id="log-title" className="text-lg font-semibold">{l("Decisions", "القرارات")}</h2>
          <p className="text-sm text-muted-foreground">{l("Every decision, who made it and how. Newest first.", "كل قرار ومن اتخذه وكيف. الأحدث أولًا.")}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input type="search" className="h-11 sm:flex-1" value={search} onChange={event => setSearch(event.currentTarget.value)}
            aria-label={l("Search decisions", "بحث في القرارات")} placeholder={l("Title, IRB number, name or #", "العنوان أو رقم الموافقة أو الاسم أو #")} />
          <select value={committee} onChange={event => setCommittee(event.currentTarget.value)} aria-label={l("Committee", "اللجنة")}
            className="h-11 min-w-0 rounded-md border bg-background px-3 text-sm sm:w-64">
            <option value="all">{l("All committees", "كل اللجان")}</option>
            <option value="main">{l("Main committee", "اللجنة الرئيسية")}</option>
            {committees.data?.filter(row => row.status !== "pending" && row.status !== "rejected").map(row => (
              <option key={row.id} value={row.id}>{ar ? row.nameAr || row.name : row.name}</option>
            ))}
          </select>
        </div>
        {log.isError && !log.data ? (
          <p role="alert" className="flex flex-wrap items-center gap-3 text-sm">{l("Could not load the log.", "تعذّر تحميل السجل.")}
            <Button size="sm" variant="outline" onClick={() => void log.refetch()}>{l("Try again", "إعادة المحاولة")}</Button></p>
        ) : !log.data ? (
          <p role="status" className="flex items-center gap-2 text-sm"><Loader2 aria-hidden className="size-4 animate-spin" />{l("Loading", "جارٍ التحميل")}</p>
        ) : !shown.length ? (
          <p role="status" className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
            {term && log.hasNextPage ? l("No match in the decisions loaded so far. Load older ones below.", "لا نتيجة في القرارات المعروضة. حمّل الأقدم أدناه.")
              : l("No decisions to show.", "لا توجد قرارات.")}
          </p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card" data-decision-log>
            {shown.map(entry => <LogRow key={entry.id} entry={entry} current={current.has(entry.id)} ar={ar} />)}
          </ul>
        )}
        {log.hasNextPage && <Button variant="outline" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          {log.isFetchingNextPage && <Loader2 aria-hidden className="animate-spin" />}{l("Load older", "تحميل الأقدم")}
        </Button>}
      </section>
      <RegisterDownload />
    </div>
  );
}

function LogRow({ entry, current, ar }: { entry: Entry; current: boolean; ar: boolean }) {
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const label = actions[entry.action];
  const level = entry.actorLevel ? levels[entry.actorLevel]?.[ar ? 1 : 0] : null;
  const shared = entry.signer && entry.actorName && entry.signer !== entry.actorName;
  const facts = [decisionRouteLabel(entry.method, ar), entry.committee, entry.category && categoryName(entry.category as IrbCategory, ar)].filter(Boolean);
  return (
    <li data-log={entry.id} className="space-y-2 p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge className={`border-transparent ${label?.[2] ?? ""}`}>{label ? label[ar ? 1 : 0] : entry.action.replace(/_/g, " ")}</Badge>
        <time dateTime={new Date(entry.at).toISOString()} className="text-muted-foreground">{times[ar ? "ar" : "en"].format(new Date(entry.at))}</time>
        <bdi className="text-muted-foreground">#{entry.applicationId}</bdi>
      </div>
      <Link href={`/application/${entry.applicationId}`} dir="auto" className="block text-start font-medium underline-offset-4 hover:underline">
        {entry.title || `#${entry.applicationId}`}
      </Link>
      <p>
        <span className="text-muted-foreground">{l("By", "بواسطة")}</span> <bdi className="font-medium">{entry.signer || entry.actorName || "?"}</bdi>
        {shared && <span className="text-muted-foreground"> ({l("account", "حساب")} <bdi>{entry.actorName}</bdi>)</span>}
        {level && <span className="text-muted-foreground"> · {level}</span>}
      </p>
      {facts.length > 0 && <p className="text-muted-foreground">{facts.map((fact, index) => <span key={index}>{index > 0 && " · "}<bdi>{fact}</bdi></span>)}</p>}
      {entry.reason && <p dir="auto" className="whitespace-pre-wrap text-start">{entry.reason}</p>}
      {(entry.action === "admin_approved" || entry.action === "admin_retracted") && <VerificationLink number={entry.irbNumber} ar={ar} />}
      {current && ["admin_approved", "admin_rejected", "admin_retracted", "appeal_upheld"].includes(entry.action) && (
        <div className="flex flex-wrap gap-2">
          {entry.action === "admin_approved" && <WithdrawAction id={entry.applicationId} irbNumber={entry.irbNumber} />}
          {(entry.action === "admin_rejected" || entry.action === "appeal_upheld") && <ReopenAction id={entry.applicationId} />}
          {(entry.action === "admin_approved" || entry.action === "admin_retracted") && <CorrectAction id={entry.applicationId} />}
        </div>
      )}
    </li>
  );
}

const riyadhDay = (date = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Riyadh" }).format(date);

/** One file of every approval in a period, for NCBE or an institution. */
function RegisterDownload() {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const today = riyadhDay();
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const register = trpc.admin.approvalRegisterCsv.useMutation({
    retry: false,
    onError: error => { toast.error(ar ? "تعذّر إعداد الملف. اختر فترة أقصر وحاول مرة أخرى." : `Could not make the file. ${error.message}`); },
    onSuccess: ({ filename, csv }) => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
  });
  return (
    <section aria-labelledby="register-download" className="rounded-xl border bg-card p-4 text-sm">
      <h3 id="register-download" className="font-semibold">{l("Approval register file", "ملف سجل الموافقات")}</h3>
      <p className="text-muted-foreground">{l("For NCBE or an institution. Lists every approval in the period, withdrawn ones included.",
        "للجنة الوطنية أو المؤسسات. يضم كل موافقات الفترة بما فيها المسحوبة.")}</p>
      <form className="mt-3 grid grid-cols-2 items-end gap-2 sm:flex" onSubmit={event => { event.preventDefault(); if (!register.isPending) register.mutate({ from, to }); }}>
        <label className="min-w-0 space-y-1">{l("From", "من")}<Input type="date" dir="ltr" required className="h-11" value={from} max={to} onChange={event => setFrom(event.currentTarget.value)} /></label>
        <label className="min-w-0 space-y-1">{l("To", "إلى")}<Input type="date" dir="ltr" required className="h-11" value={to} min={from} max={today} onChange={event => setTo(event.currentTarget.value)} /></label>
        <Button type="submit" variant="outline" className="col-span-2 h-11" disabled={register.isPending} data-register-csv>
          {register.isPending ? <Loader2 aria-hidden className="animate-spin" /> : <Download aria-hidden />}{l("Download CSV", "تنزيل CSV")}
        </Button>
      </form>
    </section>
  );
}
