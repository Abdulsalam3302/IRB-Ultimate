import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ATTENTION_CHECKS, isAttentionCheck } from "@shared/submissionQuality";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { PageNavigation, ReadError } from "./OwnerOversight";
import { isSwarm, SwarmFindings } from "./SubmissionScreeningPanel";

type RequestRow =
  inferRouterOutputs<AppRouter>["aiSwarm"]["advisoryQueue"]["rows"][number];

const labels = {
  queued: ["Queued", "في الانتظار"],
  running: ["Checking", "جارٍ الفحص"],
  attention: ["Needs attention", "يحتاج إلى متابعة"],
  local_only: ["Local checks only", "فحص محلي فقط"],
  completed: ["Checks complete", "اكتمل الفحص"],
  superseded: ["Earlier version", "نسخة سابقة"],
} as const;

function reasonLabel(reason: string, ar: boolean) {
  switch (reason) {
    case "identifier_check":
      return ar
        ? "أُوقف الفحص الخارجي لحماية بيانات قد تكشف الهوية."
        : "External screening stopped to protect possible identifiers.";
    case "protocol_too_large":
      return ar
        ? "تجاوز النص حد الفحص الآلي. راجعه يدويًا."
        : "The protocol exceeds the screening limit. Review the full text manually.";
    case "no_ai_permission":
      return ar
        ? "لم يأذن الباحث بالفحص الخارجي."
        : "The applicant did not authorize external screening.";
    case "attention":
      return ar
        ? "راجع الملاحظات والضمانات المقترحة."
        : "Check the concerns and proposed safeguards.";
    case "provider_unavailable":
    case "interrupted":
      return ar
        ? "تعذّر إكمال الفحص الآلي. راجع الطلب يدويًا."
        : "Automated screening was incomplete. Review the request manually.";
    default:
      return ar
        ? "راجع الطلب يدويًا قبل مشاركة الملاحظات."
        : "Check the request manually before sharing feedback.";
  }
}

function FeedbackForm({ row, ar }: { row: RequestRow; ar: boolean }) {
  const [draft, setDraft] = useState("");
  const feedback = draft.trim();
  const valid = feedback.length >= 10 && feedback.length <= 2000;
  const utils = trpc.useUtils();
  const respond = trpc.aiSwarm.respondAdvisory.useMutation({
    retry: false,
    gcTime: 0,
    onSuccess: () => {
      toast.success(
        ar
          ? "تمت مشاركة الملاحظات مع الباحث."
          : "Feedback shared with the applicant."
      );
      void utils.admin.auditPage.invalidate();
    },
    // A lost response may have committed. Refresh before another attempt.
    onSettled: () => utils.aiSwarm.advisoryQueue.invalidate(),
  });

  return (
    <div className="space-y-2 border-t pt-4">
      <label htmlFor={`feedback-${row.id}`} className="font-semibold">
        {ar ? "ملاحظات خاصة للباحث" : "Private feedback to the applicant"}
      </label>
      <p id={`hint-${row.id}`} className="text-sm text-muted-foreground">
        {ar
          ? "اقترح تعديلات على البروتوكول دون ذكر بيانات شخصية أو إصدار قرار. يمكنك مشاركة رسالة واحدة لهذه النسخة."
          : "Suggest protocol improvements. Omit personal data and decision language. You can share one message for this version."}
      </p>
      <Textarea
        id={`feedback-${row.id}`}
        aria-describedby={`hint-${row.id} length-${row.id}`}
        dir="auto"
        rows={4}
        name="advisoryFeedback"
        minLength={10}
        maxLength={2000}
        autoComplete="off"
        value={draft}
        disabled={respond.isPending || respond.isSuccess}
        onChange={event => setDraft(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={`length-${row.id}`} className="text-xs text-muted-foreground">
          {ar ? "الحد الأدنى 10 أحرف" : "Minimum 10 characters"} ·{" "}
          <bdi>{feedback.length}/2000</bdi>
        </span>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              type="button"
              disabled={!valid || respond.isPending || respond.isSuccess}
            >
              {respond.isPending
                ? ar
                  ? "جارٍ الإرسال…"
                  : "Sharing…"
                : ar
                  ? "مراجعة الملاحظات"
                  : "Review feedback"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent
            dir={ar ? "rtl" : "ltr"}
            className="max-h-[90dvh] overflow-auto [overflow-wrap:anywhere]"
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {ar ? "تأكيد مشاركة الملاحظات" : "Confirm private feedback"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <bdi className="block break-all font-mono">{row.reference}</bdi>
                {ar
                  ? "ستظهر الرسالة للباحث داخل المنصة. لا يمكنك تعديلها بعد الإرسال."
                  : "The applicant will see this message in the platform. It cannot be edited after sharing."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <p
              dir="auto"
              className="max-h-[35vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm"
            >
              {feedback}
            </p>
            <AlertDialogFooter>
              <AlertDialogCancel>
                {ar ? "العودة للتعديل" : "Keep editing"}
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={!valid || respond.isPending || respond.isSuccess}
                onClick={() => respond.mutate({ id: row.id, feedback })}
              >
                {ar ? "مشاركة الملاحظات" : "Share feedback"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {respond.isError && (
        <p role="alert" className="text-sm text-destructive">
          {respond.error.data?.code === "BAD_REQUEST"
            ? ar
              ? "احذف أي معلومات تكشف الهوية أو عبارات تفيد إصدار قرار قبل إعادة المحاولة."
              : "Remove identifying information and any wording that implies a decision, then try again."
            : ar
              ? "تعذّر تأكيد المشاركة. تحقّق من النسخة والملاحظات المحفوظة قبل المحاولة مجددًا."
              : "Sharing could not be confirmed. Check the version and saved feedback before retrying."}
        </p>
      )}
    </div>
  );
}

function RequestDetails({ row, ar }: { row: RequestRow; ar: boolean }) {
  const current = row.current && row.status !== "superseded";
  const flags = row.attention.filter(isAttentionCheck);
  return (
    <div className="space-y-4 pb-5 text-sm [overflow-wrap:anywhere]">
      {current ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">
            {row.allowAiScreening
              ? ar
                ? "أذن الباحث بالفحص الخارجي."
                : "External screening authorized."
              : ar
                ? "الفحص محلي فقط بموجب اختيار الباحث."
                : "The applicant chose local checks only."}
          </span>
          <Link
            href={`/application/${row.applicationId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4"
          >
            {ar
              ? "فتح الطلب في علامة تبويب جديدة"
              : "Open application in new tab"}
            <ExternalLink className="size-4" aria-hidden />
          </Link>
        </div>
      ) : (
        <p>
          {ar
            ? "تغيّرت المسودة. لا يمكن مشاركة ملاحظات جديدة لهذه النسخة."
            : "The draft changed. New feedback is closed for this version."}
        </p>
      )}
      {current && row.reason && row.allowAiScreening && (
        <p>{reasonLabel(row.reason, ar)}</p>
      )}
      {current && flags.length > 0 && (
        <ul className="list-disc space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 ps-8">
          {flags.map(id => (
            <li key={id}>{ATTENTION_CHECKS[id][ar ? 1 : 0]}</li>
          ))}
        </ul>
      )}
      {current && row.allowAiScreening && isSwarm(row.swarm) && (
        <SwarmFindings swarm={row.swarm} isAr={ar} />
      )}
      {current && row.feedback ? (
        <div className="space-y-2 rounded-lg bg-muted p-4">
          <p className="font-semibold">
            {ar
              ? "الملاحظات التي شاركتها مع الباحث"
              : "Feedback shared with the applicant"}
          </p>
          <p dir="auto" className="whitespace-pre-wrap">
            {row.feedback}
          </p>
        </div>
      ) : current &&
        ["attention", "local_only", "completed"].includes(row.status) ? (
        <FeedbackForm row={row} ar={ar} />
      ) : null}
    </div>
  );
}

export function AdvisoryQueue() {
  const { lang } = useT();
  const ar = lang === "ar";
  const [pages, setPages] = useState<number[]>([]);
  const [selected, setSelected] = useState("");
  const queue = trpc.aiSwarm.advisoryQueue.useQuery(
    { before: pages.at(-1) },
    {
      retry: false,
      gcTime: 0,
      refetchIntervalInBackground: false,
      refetchInterval: query =>
        query.state.status === "success" &&
        query.state.dataUpdateCount < 13 &&
        query.state.data?.rows.some(
          row => row.current && ["queued", "running"].includes(row.status)
        )
          ? 10_000
          : false,
    }
  );
  const when = new Intl.DateTimeFormat(ar ? "ar-SA-u-ca-gregory" : "en-GB", {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const data = queue.data;

  return (
    <Card id="advisory-queue" className="min-w-0 gap-3">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {ar ? "طلبات المراجعة الاستشارية" : "Advisory submissions"}
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={queue.isFetching}
            onClick={() => void queue.refetch()}
          >
            <RefreshCw
              aria-hidden
              className={queue.isFetching ? "animate-spin" : ""}
            />
            {ar ? "تحديث" : "Refresh"}
          </Button>
        </div>
        <CardDescription>
          {ar
            ? "تتطلب الطلبات الجديدة موافقة الباحث على الفحص التلقائي. بعد فحوص الخصوصية، يفحص النظام النصوص المؤهلة في ستة مجالات عبر مسارين. تبقى النتائج التفصيلية للمالك فقط. هذه المشورة لا تمنح موافقة أخلاقية أو شهادة."
            : "New requests require consent to automatic screening. After privacy checks, the system assesses eligible protocols across six domains in two passes. Only you can see the detailed findings. Advisory feedback grants no ethics approval or certificate."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {queue.isError ? (
          <ReadError retry={queue.refetch} />
        ) : !data ? (
          <p role="status">
            {ar ? "جارٍ تحميل الطلبات…" : "Loading advisory requests…"}
          </p>
        ) : !data.enabled ? (
          <p role="status">
            {ar
              ? "استقبال الطلبات الاستشارية مغلق حاليًا."
              : "Advisory intake is currently closed."}
          </p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "الأحدث أولًا · توقيت الرياض"
                : "Newest first · Riyadh time"}
            </p>
            {!data.rows.length && (
              <p role="status" className="py-4 text-sm">
                {ar
                  ? "لا توجد طلبات في هذه الصفحة."
                  : "No advisory requests on this page."}
              </p>
            )}
            <ul className="divide-y">
              {data.rows.map(row => {
                const status = row.current ? row.status : "superseded";
                const key = `${row.id}-${row.reference}-${status}`;
                const expanded = selected === key;
                const display = labels[status][ar ? 1 : 0];
                return (
                  <li key={key} data-advisory-id={row.id}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className="flex w-full items-center justify-between gap-2 rounded-md py-4 text-start focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => setSelected(expanded ? "" : key)}
                    >
                      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
                        <span className="min-w-0 space-y-1">
                          <span className="block font-medium">
                            {ar ? "طلب" : "Application"}{" "}
                            <bdi>#{row.applicationId}</bdi> ·{" "}
                            {when.format(new Date(row.createdAt))}
                          </span>
                          <bdi className="block break-all font-mono text-xs text-muted-foreground">
                            {row.reference}
                          </bdi>
                        </span>
                        <span className="flex flex-wrap gap-2">
                          <Badge
                            variant={
                              status === "attention" && !row.feedback
                                ? "destructive"
                                : "secondary"
                            }
                          >
                            {display}
                          </Badge>
                          {row.current && row.feedback && (
                            <Badge variant="outline">
                              {ar ? "تم الرد" : "Replied"}
                            </Badge>
                          )}
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden
                        className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
                      />
                    </button>
                    {expanded && <RequestDetails row={row} ar={ar} />}
                  </li>
                );
              })}
            </ul>
            <PageNavigation
              pages={pages}
              setPages={value => {
                setSelected("");
                setPages(value);
              }}
              next={data.next}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}
