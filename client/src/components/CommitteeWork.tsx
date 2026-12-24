import { useState, type ReactNode } from "react";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { Archive, Bell, ClipboardCheck, Clock, FilePenLine, Inbox, Loader2, UserPlus } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { reviewCategoryLabel } from "@shared/applicationLabels";
import { handlingTargetMinutes, reminderMinutes } from "@shared/decisionTiming";
import { verificationNumber } from "@shared/verification";
import type { IrbCategory } from "@shared/types";
import { trpc } from "@/lib/trpc";
import { useT } from "@/contexts/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

type Entry = inferRouterOutputs<AppRouter>["work"]["list"]["entries"][number];
type Cursor = NonNullable<inferRouterOutputs<AppRouter>["work"]["list"]["next"]>;
type Command = inferRouterInputs<AppRouter>["work"]["act"];
type Scope = "active" | "held" | "archived" | "approved";
type Prompt = "assign" | "hold" | "archive" | "revise" | "release";
const riyadh = (locale: string) =>
  new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "short",
  });
const formatTime = { en: riyadh("en-GB"), ar: riyadh("ar-SA-u-ca-gregory") };

const elapsedUnits = (locale: string) => {
  const unit = (unit: string) => new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" });
  return { hours: unit("hour"), minutes: unit("minute") };
};
const elapsedTime = { en: elapsedUnits("en-GB"), ar: elapsedUnits("ar-SA-u-nu-arab") };

/** Time from the current submission, independent of claim expiry and review route. */
function SubmissionAge({ entry, asOfMs }: { entry: Entry; asOfMs: number }) {
  const { lang } = useT();
  const ar = lang === "ar";
  if (!entry.submittedAt) return null;
  const minutes = Math.floor((asOfMs - new Date(entry.submittedAt).getTime()) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  const units = elapsedTime[lang];
  const duration = minutes === 0
    ? ar ? "أقل من دقيقة" : "Under a minute"
    : [
        minutes >= 60 && units.hours.format(Math.floor(minutes / 60)),
        minutes % 60 !== 0 && units.minutes.format(minutes % 60),
      ].filter(Boolean).join(" ");
  const nearing = minutes >= reminderMinutes;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 font-medium tabular-nums ${nearing
      ? "text-amber-800 dark:text-amber-300" : "text-foreground"}`}>
      <Clock className="size-3.5 shrink-0" aria-hidden />
      <time dateTime={`PT${minutes}M`}>{duration} {ar ? "منذ التقديم" : "since submission"}</time>
      {nearing && (minutes >= handlingTargetMinutes
        ? ar ? "· انقضت الساعة الأولى" : "· First hour elapsed"
        : ar ? "· قاربت الساعة الأولى على الانتهاء" : "· Approaching one hour")}
    </span>
  );
}

type Props = {
  applicationId?: number;
  onAssigned?: (applicationId: number) => void;
  chairAction?: (item: { id: number; round: number; busy: boolean }) => ReactNode;
};

/** A decision closes the item across every open committee dashboard. */
export function useCommitteeRefresh() {
  const utils = trpc.useUtils();
  return (id: number) =>
    Promise.all([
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

export function CommitteeWork({ applicationId, onAssigned, chairAction }: Props) {
  const { lang } = useT();
  const ar = lang === "ar";
  const [scope, setScope] = useState<Scope>("active");
  const [pages, setPages] = useState<Cursor[]>([]);
  const cursor = pages.at(-1);
  const query = trpc.work.list.useQuery(
    applicationId
      ? { applicationId }
      : scope === "active"
        ? { after: typeof cursor === "object" ? cursor : null }
        : { [scope]: true, before: typeof cursor === "number" ? cursor : undefined },
    { refetchInterval: 12_000, retry: false, gcTime: 0 }
  );
  const refresh = useCommitteeRefresh();
  const mutation = trpc.work.act.useMutation({
    async onSuccess(_, { applicationId: id, action }) {
      toast.success(
        action === "revise"
          ? ar
            ? "أُرسل طلب التعديل إلى مقدم الطلب."
            : "Revision request sent to the applicant."
          : ar
            ? "حُدّثت قائمة العمل."
            : "Queue updated."
      );
      await refresh(id);
      if (action === "review") onAssigned?.(id);
    },
    async onError(error, { applicationId: id }) {
      toast.error(
        error.data?.code === "CONFLICT"
          ? ar
            ? "تغيّرت حالة الطلب. راجع قائمة العمل المحدّثة."
            : "The case changed. Check the updated queue."
          : error.message
      );
      await refresh(id);
    },
  });
  if (query.isError)
    return (
      <p role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
        {ar ? "تعذّر تحميل قائمة اللجنة." : "Could not load the committee queue."}
        <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
          {ar ? "إعادة المحاولة" : "Retry"}
        </Button>
      </p>
    );
  if (!query.data)
    return (
      <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 animate-spin" />{" "}
        {ar ? "جار تحميل قائمة اللجنة" : "Loading committee queue"}
      </p>
    );
  const { entries, editor, senior, next, asOfMs } = query.data;
  if (applicationId && !entries.length) return null;
  const scopes = {
    active: ar ? "النشطة" : "Active",
    held: ar ? "المعلّقة" : "On hold",
    archived: ar ? "المؤرشفة" : "Archived",
    approved: ar ? "الموافق عليها" : "Approved",
  };
  const help = {
    active: editor
      ? ar
        ? "يتولّى الطلب أول من يختاره. تكليف المراجعين مستقل عن اتخاذ القرار."
        : "The first editor to take a case handles it. Reviewer assignments run separately."
      : ar
        ? "احجز فرصة مراجعة متاحة لتظهر تفاصيل الطلب في تكليفاتك."
        : "Claim an available review to see its details in your assignments.",
    held: ar ? "استأنف معالجة الطلب لإعادته إلى القائمة النشطة." : "Resume a case to return it to the active queue.",
    archived: ar
      ? "تبقى السجلات محفوظة. يمكنك إعادة الطلب إلى القائمة النشطة."
      : "Archived records are preserved. Restore a case to return it to the active queue.",
    approved: ar
      ? "افتح الطلب للاطلاع على القرار أو تسجيل سحب الموافقة."
      : "Open an application to review its decision or record a retraction.",
  };
  return (
    <section
      aria-label={ar ? "عمل اللجنة" : "Committee work"}
      className="min-w-0 rounded-xl border bg-card text-card-foreground"
    >
      {applicationId ? (
        senior && <SeniorActionNotice />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-t-xl bg-primary/5 p-4 sm:p-5">
          <div className="min-w-0 flex-1 basis-72">
            <h2 className="flex items-center gap-2 font-semibold">
              <Inbox aria-hidden className="size-5 text-primary" />
              {ar ? "قائمة اللجنة المشتركة" : "Shared committee queue"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{help[scope]}</p>
            {editor && scope === "active" && (
              <p className="mt-1 text-sm text-muted-foreground">
                {ar
                  ? `نعرض أقدم الطلبات أولًا. نهدف إلى بدء معالجة كل طلب خلال أقل من ${handlingTargetMinutes.toLocaleString("ar-SA-u-nu-arab")} دقيقة من تقديمه. قد تستغرق المراجعة وقتًا أطول.`
                  : `Oldest submissions first. Aim to start handling each case in under ${handlingTargetMinutes} minutes. Allow more time for review when needed.`}
              </p>
            )}
          </div>
          {editor && (
            <div className="flex flex-wrap gap-1" role="group" aria-label={ar ? "حالة الطلب" : "Case status"}>
              {(Object.keys(scopes) as Scope[]).map(key => (
                <Button
                  key={key}
                  size="sm"
                  variant={key === scope ? "default" : "ghost"}
                  aria-pressed={key === scope}
                  data-scope={key}
                  onClick={() => {
                    setScope(key);
                    setPages([]);
                  }}
                >
                  {scopes[key]}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {!entries.length && (
        <p role="status" className="p-5 text-sm text-muted-foreground">
          {ar ? "لا توجد طلبات متاحة لك في هذه القائمة الآن." : "No cases available to you in this queue right now."}
        </p>
      )}
      {entries.map(entry => (
        <CaseRow
          key={[entry.id, entry.round, entry.claim, entry.claimToken, scope, lang].join("-")}
          entry={entry}
          asOfMs={asOfMs}
          editor={editor}
          senior={senior}
          detail={!!applicationId}
          approved={scope === "approved"}
          onAssigned={onAssigned}
          chairAction={scope === "active" && !applicationId && editor ? chairAction : undefined}
          busy={mutation.isPending}
          act={(command, onSuccess) => mutation.mutate(command, { onSuccess })}
        />
      ))}
      {(pages.length > 0 || next != null) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
          <Button size="sm" variant="outline" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
            {ar ? "السابق" : "Previous"}
          </Button>
          <span className="text-sm">
            {ar ? "صفحة" : "Page"} {pages.length + 1}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={next == null}
            onClick={() => next != null && setPages([...pages, next])}
          >
            {ar ? "التالي" : "Next"}
          </Button>
        </div>
      )}
    </section>
  );
}

type RowProps = {
  entry: Entry;
  asOfMs: number | null;
  editor: boolean;
  senior: boolean;
  detail: boolean;
  approved: boolean;
  onAssigned?: Props["onAssigned"];
  chairAction?: Props["chairAction"];
  busy: boolean;
  act: (command: Command, onSuccess?: () => void) => void;
};

function CaseRow({ entry, asOfMs, editor, senior, detail, approved, onAssigned, chairAction, busy, act }: RowProps) {
  const { lang } = useT();
  const ar = lang === "ar";
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const { id, round, claim, assigned, reviewed, canReview } = entry;
  const active = !approved && (claim === "open" || claim === "mine" || claim === "taken");
  const run = (action: Command["action"]) => act({ applicationId: id, round, action });
  const stamp = (date: Date) => formatTime[lang].format(new Date(date));
  const state = {
    open: ar ? "متاح" : "Available",
    mine: ar ? "تتولّى الطلب" : "You’re handling this case",
    taken: ar ? "قيد المعالجة" : "In progress",
    held: ar ? "معلّق" : "On hold",
    archived: ar ? "مؤرشف" : "Archived",
  };
  return (
    <article
      data-work-case={id}
      className="min-w-0 space-y-3 border-t p-4 first:border-t-0 sm:p-5 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <bdi className="font-semibold text-foreground">#{id}</bdi>
        <span>
          {ar ? "الجولة" : "Round"} {round}
        </span>
        {entry.category && <span>{reviewCategoryLabel(entry.category as IrbCategory, ar)}</span>}
        {entry.submittedAt && Number.isFinite(new Date(entry.submittedAt).getTime()) && (
          <span>
            {stamp(entry.submittedAt)} {ar ? "بتوقيت الرياض" : "Riyadh"}
          </span>
        )}
        {editor && active && asOfMs != null && <SubmissionAge entry={entry} asOfMs={asOfMs} />}
        {editor && (
          <Badge className="ms-auto" variant={claim === "mine" ? "default" : "secondary"}>
            {approved ? (ar ? "موافق عليه" : "Approved") : state[claim]}
          </Badge>
        )}
      </div>
      {!detail && entry.title && (
        <h3 className="font-semibold leading-snug" dir="auto">
          {entry.title}
        </h3>
      )}
      {editor && approved && <VerificationLink number={entry.irbNumber} ar={ar} />}
      {active && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {ar ? "التوصيات" : "Recommendations"} {entry.reviewCount}
          </span>
          <span>
            {ar ? "مقاعد المراجعة" : "Review slots"} {entry.slots}
          </span>
          {editor && claim === "taken" && entry.holder && (
            <span>
              {ar ? "يتولّاه" : "Handled by"} <bdi>{entry.holder}</bdi>
            </span>
          )}
          {editor && entry.expiresAt && (
            <span>
              {ar ? "ينتهي الحجز في" : "Claim expires"} {stamp(entry.expiresAt)} {ar ? "بتوقيت الرياض" : "Riyadh"}
            </span>
          )}
          {reviewed && <span>{ar ? "سُجّلت توصيتك" : "Your recommendation is recorded"}</span>}
        </div>
      )}
      {!editor && active && !assigned && !reviewed && !canReview && (
        <p className="text-sm text-muted-foreground">
          {ar ? "لا توجد فرصة مراجعة متاحة حالياً." : "No review slot is currently available."}
        </p>
      )}
      {editor && entry.reason && (
        <p dir="auto" className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">
          {entry.reason}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(claim === "open" || claim === "mine") && chairAction?.({ id, round, busy })}
        {editor && !senior && approved && (
          <Button asChild size="sm" variant="outline">
            <a href={`/api/export/certificate/${id}`} target="_blank" rel="noopener noreferrer">
              {ar ? "فتح مستخرج الموافقة" : "Open approval extract"}
            </a>
          </Button>
        )}
        {editor && approved && (
          <Button asChild size="sm" variant="outline">
            <Link href={`/application/${id}#committee-retract`}>
              {ar ? "مراجعة الموافقة أو سحبها" : "Review or retract approval"}
            </Link>
          </Button>
        )}
        {editor && active && claim === "open" && (
          <Button size="sm" variant={chairAction ? "outline" : "default"} data-work="take" disabled={busy} onClick={() => run("take")}>
            <ClipboardCheck aria-hidden />
            {ar ? "تولّي الطلب" : "Take case"}
          </Button>
        )}
        {editor && active && claim === "open" && !detail && (
          <Button size="sm" variant="outline" asChild>
            <Link href={`/application/${id}#committee-decision`}>{ar ? "فتح الطلب" : "Open application"}</Link>
          </Button>
        )}
        {editor && active && claim === "mine" && (
          <>
            <Button asChild size="sm" variant={chairAction ? "outline" : "default"}>
              {detail ? (
                <a href="#committee-decision">{ar ? "الانتقال إلى القرار" : "Go to decision"}</a>
              ) : (
                <Link href={`/application/${id}#committee-decision`}>
                  {chairAction ? (ar ? "فتح الطلب" : "Open application") : (ar ? "مراجعة الطلب واتخاذ القرار" : "Review and decide")}
                </Link>
              )}
            </Button>
            <Button size="sm" variant="outline" data-work="assign" disabled={busy} onClick={() => setPrompt("assign")}>
              <UserPlus aria-hidden />
              {ar ? "تعيين مراجع" : "Assign reviewer"}
            </Button>
            <Button size="sm" variant="outline" data-work="revise" disabled={busy} onClick={() => setPrompt("revise")}>
              <FilePenLine aria-hidden />
              {ar ? "طلب تعديل" : "Request revision"}
            </Button>
            <Button size="sm" variant="outline" data-work="hold" disabled={busy} onClick={() => setPrompt("hold")}>
              <Clock aria-hidden />
              {ar ? "تعليق" : "Hold"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              data-work="archive"
              disabled={busy}
              onClick={() => setPrompt("archive")}
            >
              <Archive aria-hidden />
              {ar ? "أرشفة" : "Archive"}
            </Button>
          </>
        )}
        {editor && active && (claim === "mine" || (claim === "taken" && !senior)) && (
          <Button size="sm" variant="outline" data-work="release" disabled={busy} onClick={() => setPrompt("release")}>
            {ar ? "إلغاء الحجز" : "Release case"}
          </Button>
        )}
        {editor && claim === "held" && (
          <Button size="sm" data-work="resume" disabled={busy} onClick={() => run("resume")}>
            {ar ? "استئناف المعالجة" : "Resume case"}
          </Button>
        )}
        {editor && claim === "archived" && (
          <Button size="sm" data-work="restore" disabled={busy} onClick={() => run("restore")}>
            {ar ? "إعادة للقائمة" : "Restore case"}
          </Button>
        )}
        {active && canReview && !assigned && !reviewed && (
          <Button
            size="sm"
            variant={editor ? "outline" : "default"}
            data-work="review"
            disabled={busy}
            onClick={() => run("review")}
          >
            {ar ? "حجز المراجعة" : "Claim review"}
          </Button>
        )}
        {active &&
          assigned &&
          !reviewed &&
          (onAssigned ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAssigned(id)}>
              {ar ? "عرض تكليفي" : "My assignment"}
            </Button>
          ) : (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/reviews?assignment=${id}`}>{ar ? "عرض تكليفي" : "My assignment"}</Link>
            </Button>
          ))}
      </div>
      {prompt && (
        <ActionDialog
          action={prompt}
          entry={entry}
          senior={senior}
          busy={busy}
          act={act}
          dismiss={() => setPrompt(null)}
        />
      )}
    </article>
  );
}

function ActionDialog({
  action,
  entry,
  senior,
  busy,
  act,
  dismiss,
}: Pick<RowProps, "entry" | "senior" | "busy" | "act"> & {
  action: Prompt;
  dismiss: () => void;
}) {
  const { lang } = useT();
  const ar = lang === "ar";
  const { id: applicationId, round } = entry;
  const assign = action === "assign";
  const revise = action === "revise";
  const [reviewer, setReviewer] = useState("");
  const [edits, setEdits] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const reviewers = trpc.work.reviewers.useQuery(
    { applicationId },
    {
      enabled: assign,
      retry: false,
      gcTime: 0,
    }
  );
  const plan = trpc.work.plan.useQuery(
    { applicationId, round, lang },
    {
      enabled: revise,
      retry: false,
      gcTime: 0,
      refetchOnWindowFocus: false,
    }
  );
  const note = edits ?? (revise ? (plan.data?.draft ?? "") : "");
  const minimum = revise ? 20 : action === "hold" || action === "archive" ? 10 : 0;
  const valid =
    !busy &&
    (action !== "release" || !!entry.claimToken) &&
    (!assign || reviewers.data?.some(r => r.id === Number(reviewer))) &&
    note.trim().length >= minimum &&
    note.length <= 2000 &&
    (!revise || confirmed);
  const titles = {
    assign: ar ? "تعيين مراجع" : "Assign reviewer",
    revise: ar ? "إرسال طلب تعديل" : "Send revision request",
    archive: ar ? "أرشفة الطلب" : "Archive case",
    hold: ar ? "تعليق الطلب" : "Hold case",
    release: ar ? "إلغاء حجز الطلب" : "Release case",
  };
  const descriptions = {
    assign: ar
      ? "اختر مراجعاً مستقلاً ومؤهلاً لهذا الطلب."
      : "Choose an eligible independent reviewer for this application.",
    revise: ar
      ? "سيتلقّى مقدم الطلب النص أدناه للتعديل وإعادة التقديم."
      : "The applicant will receive the text below to revise and resubmit.",
    archive: ar
      ? "سيُنقل الطلب إلى الأرشيف مع حفظ السجل دون إصدار قرار."
      : "Move this case to the archive. The record is preserved and no decision is issued.",
    hold: ar
      ? "سيُنقل الطلب إلى القائمة المعلّقة لحين استئناف المعالجة."
      : "Move this case to On hold until processing resumes.",
    release: ar ? "سيتمكّن عضو آخر من تولّي الطلب." : "Another editor will be able to take this case.",
  };
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !busy) dismiss();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]"
        dir={ar ? "rtl" : "ltr"}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>
            {titles[action]} <bdi>#{applicationId}</bdi>
          </DialogTitle>
          <DialogDescription>{descriptions[action]}</DialogDescription>
        </DialogHeader>
        {action === "release" && entry.claim === "taken" && entry.holder && (
          <p className="text-sm">
            {ar ? "يتولّى الطلب حالياً" : "Currently handled by"} <bdi>{entry.holder}</bdi>
          </p>
        )}
        {senior && <SeniorActionNotice />}
        {assign &&
          (reviewers.isLoading ? (
            <p role="status">{ar ? "جار التحميل" : "Loading reviewers"}</p>
          ) : reviewers.isError ? (
            <Button variant="outline" onClick={() => void reviewers.refetch()}>
              {ar ? "إعادة تحميل المراجعين" : "Reload reviewers"}
            </Button>
          ) : !reviewers.data?.length ? (
            <p>{ar ? "لا يوجد مراجع مؤهّل متاح." : "No eligible reviewers available."}</p>
          ) : (
            <label className="grid min-w-0 gap-2 text-sm">
              {ar ? "المراجع" : "Reviewer"}
              <select
                className="min-w-0 rounded-md border bg-background p-2"
                value={reviewer}
                disabled={busy}
                onChange={e => setReviewer(e.target.value)}
              >
                <option value="">{ar ? "اختر مراجعاً" : "Choose a reviewer"}</option>
                {reviewers.data.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name} (#{r.id})
                  </option>
                ))}
              </select>
            </label>
          ))}
        {revise && (
          <p role="status" className="text-sm text-muted-foreground">
            {plan.isLoading
              ? ar
                ? "جار إعداد مسودة. يمكنك البدء بالكتابة."
                : "Preparing a draft. You can start typing."
              : plan.data?.draft
                ? ar
                  ? "مسودة مقترحة بالذكاء الاصطناعي. تحقّق من كل تعديل واحذف أي معلومات داخلية."
                  : "AI-assisted draft available. Check each suggestion and remove internal details."
                : ar
                  ? "لا توجد مسودة. اكتب التعديلات اللازمة."
                  : "No draft available. Write the changes the applicant needs to make."}
          </p>
        )}
        {minimum > 0 && (
          <label className="grid gap-2 text-sm">
            <span>
              {revise
                ? ar
                  ? "تعليمات لمقدم الطلب"
                  : "Instructions for the applicant"
                : ar
                  ? "السبب الداخلي"
                  : "Internal reason"}{" "}
              {ar ? `(${minimum} أحرف على الأقل)` : `(at least ${minimum} characters)`}
            </span>
            <Textarea
              dir="auto"
              maxLength={2000}
              className={revise ? "min-h-40" : ""}
              disabled={busy}
              value={note}
              onChange={e => {
                setEdits(e.target.value);
                setConfirmed(false);
              }}
            />
            <bdi className="text-end text-xs text-muted-foreground">{note.length}/2000</bdi>
          </label>
        )}
        {revise && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed}
              disabled={busy || note.trim().length < minimum}
              onChange={e => {
                setEdits(note);
                setConfirmed(e.target.checked);
              }}
            />
            {ar
              ? "راجعت النص وتحقّقت من دقته وملاءمته لإرساله لمقدم الطلب."
              : "I reviewed this text and verified it is accurate and appropriate to send to the applicant."}
          </label>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={dismiss}>
            {ar ? "إلغاء" : "Cancel"}
          </Button>
          <Button
            size="sm"
            data-confirm-work={action}
            disabled={!valid}
            onClick={() => {
              if (valid)
                act(
                  {
                    applicationId,
                    round,
                    action,
                    ...(action === "release" && entry.claimToken ? { expectedClaim: entry.claimToken } : {}),
                    ...(assign ? { committeeMemberId: Number(reviewer) } : {}),
                    ...(minimum ? { reason: note.trim() } : {}),
                  },
                  dismiss
                );
            }}
          >
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {titles[action]}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
