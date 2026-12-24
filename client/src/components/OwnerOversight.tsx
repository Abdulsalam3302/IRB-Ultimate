import { handlingTargetMinutes, reminderMinutes } from "@shared/decisionTiming";
import { APP_VERSION } from "@shared/const";
import { useState, type ReactNode } from "react";
import {
  BarChart3,
  ChevronDown,
  Download,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { csvCell } from "@/lib/files";
import { trpc } from "@/lib/trpc";
import { useT } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

function useLanguage() {
  const { lang } = useT();
  return (en: string, ar: string) => (lang === "ar" ? ar : en);
}

export function ReadError({ retry }: { retry: () => void }) {
  const l = useLanguage();
  return (
    <div role="alert" className="flex items-center gap-3 py-4">
      {l("Could not load this data.", "تعذر تحميل البيانات.")}
      <Button variant="outline" size="sm" onClick={() => retry()}>
        {l("Retry", "إعادة المحاولة")}
      </Button>
    </div>
  );
}

export function PageNavigation({
  pages,
  setPages,
  next,
}: {
  pages: number[];
  setPages: (pages: number[]) => void;
  next: number | null;
}) {
  const l = useLanguage();
  if (!pages.length && !next) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-2">
      <Button
        disabled={!pages.length}
        variant="outline"
        size="sm"
        onClick={() => setPages(pages.slice(0, -1))}
      >
        {l("Newer", "الأحدث")}
      </Button>
      <span className="text-sm text-muted-foreground">
        {l("Page", "صفحة")} {pages.length + 1}
      </span>
      <Button
        disabled={!next}
        variant="outline"
        size="sm"
        onClick={() => next && setPages([...pages, next])}
      >
        {l("Older", "الأقدم")}
      </Button>
    </div>
  );
}

function Metric({ label, value }: { label: string; value?: string | number }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">
        {value ?? "—"}
      </dd>
    </div>
  );
}

export function OperationsOverview({
  open,
  filter,
}: {
  open: (tab: string) => void;
  filter: (status: string) => void;
}) {
  const l = useLanguage();
  const [, visit] = useLocation();
  const stats = trpc.admin.stats.useQuery(undefined, {
    refetchInterval: 60_000,
  });
  const queue = trpc.admin.operations.useQuery(undefined, {
    refetchInterval: 60_000,
  });
  const refresh = () => {
    void stats.refetch();
    void queue.refetch();
  };
  const data = queue.data;
  const totals = stats.data;
  const pulse = data?.supervision;
  const decisions = totals ? totals.approved + totals.rejected : 0;
  const cells = [
    ["all", l("All applications", "جميع الطلبات"), totals?.total],
    [
      "preparing",
      l("Drafts in progress", "مسودات قيد الإعداد"),
      totals?.drafts,
    ],
    ["waiting", l("Awaiting decision", "بانتظار القرار"), totals?.pending],
    [
      "revisions",
      l("Returned for revision", "معادة للتعديل"),
      totals?.revisions,
    ],
    [
      "valid_approved",
      l("Current approvals", "الموافقات السارية"),
      totals?.approved,
    ],
    ["valid_rejected", l("Rejections", "الطلبات المرفوضة"), totals?.rejected],
    [
      "valid_retracted",
      l("Retractions", "الموافقات المسحوبة"),
      totals?.retracted,
    ],
    ["hidden", l("Hidden records", "السجلات المخفية"), totals?.archived],
  ] as const;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            {l("Platform overview", "نظرة عامة على المنصة")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {l(
              "All applications and recorded decisions. Select a count to open its records.",
              "جميع الطلبات والقرارات المسجلة. اختر أي عدد لعرض سجلاته."
            )}
          </p>
        </div>
        <Button
          onClick={refresh}
          disabled={queue.isFetching || stats.isFetching}
          variant="outline"
          size="sm"
        >
          <RefreshCw className="size-4" /> {l("Refresh", "تحديث")}
        </Button>
      </div>
      {stats.isError ? (
        <ReadError retry={refresh} />
      ) : (
        <section className="space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {cells.map(([id, label, value]) => (
              <button
                key={id}
                onClick={() => filter(id)}
                className="group rounded-xl border bg-card px-4 py-3 text-start transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="flex items-center justify-between text-sm text-muted-foreground">
                  {label}
                  <span
                    aria-hidden
                    className="ms-1 text-primary rtl:rotate-180"
                  >
                    →
                  </span>
                </span>
                <span className="mt-1 block text-2xl font-semibold tabular-nums">
                  {value ?? "—"}
                </span>
              </button>
            ))}
          </div>
          {totals && (
            <div className="rounded-xl border bg-muted/30 px-4 py-3 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <span>
                  {l("Submitted at least once", "قُدّمت مرة على الأقل")}{" "}
                  <b>{totals.submissions}</b>
                </span>
                <span>
                  {l("Traditional", "النموذج")} <b>{totals.traditional}</b>
                </span>
                <span>
                  {l("Chat", "المحادثة")} <b>{totals.chatbot}</b>
                </span>
                <span>
                  {l(
                    "Approval share of active approvals and rejections",
                    "نسبة القبول من الموافقات السارية والطلبات المرفوضة"
                  )}{" "}
                  <b>
                    {decisions
                      ? Math.round((100 * totals.approved) / decisions) + "%"
                      : "—"}
                  </b>
                </span>
                <span>
                  {l("Mean days to approval", "متوسط الأيام حتى الموافقة")}{" "}
                  <b>{totals.avgProcessingDays?.toFixed(1) ?? "—"}</b>
                </span>
              </div>
              {!!totals.unverifiedDecisions && (
                <button
                  className="mt-2 font-medium underline"
                  onClick={() => filter("unverified")}
                >
                  {l(
                    `Check ${totals.unverifiedDecisions} records without full decision evidence. Excluded from decision totals.`,
                    `راجع ${totals.unverifiedDecisions} من السجلات التي تفتقر إلى توثيق القرار. استُبعدت من إجماليات القرارات.`
                  )}
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {queue.isError ? (
        <ReadError retry={refresh} />
      ) : (
        data && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>
                  {l("People and requests", "الأعضاء والطلبات")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="grid grid-cols-2 gap-2">
                  <Metric
                    label={l("User accounts", "حسابات المستخدمين")}
                    value={data.accounts}
                  />
                  <Metric
                    label={l("Appointed members", "الأعضاء المعيّنون")}
                    value={data.team?.appointed}
                  />
                  <Metric
                    label={l("Senior members", "الأعضاء الأوائل")}
                    value={data.team?.senior}
                  />
                  <Metric
                    label={l("Pending appeals", "التظلمات المعلقة")}
                    value={data.appeals}
                  />
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => open("users")}>
                    {l("Manage roles", "إدارة الصلاحيات")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => open("committee")}
                  >
                    {l("Committee", "اللجنة")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => visit("/reviews")}
                  >
                    {l("Reviewer desk", "مكتب المراجع")}
                  </Button>
                </div>
              </CardContent>
            </Card>
            <Card className="gap-3">
              <CardHeader>
                <CardTitle>
                  {l("Service status", "حالة الخدمات")} ·{" "}
                  <bdi>v{APP_VERSION}</bdi>
                </CardTitle>
                <CardDescription>
                  {l("Refreshes every minute", "تحديث كل دقيقة")} ·{" "}
                  {new Date(queue.dataUpdatedAt).toLocaleTimeString(
                    l("en-GB", "ar-SA"),
                    { timeZone: "Asia/Riyadh" }
                  )}{" "}
                  {l("Riyadh", "الرياض")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {data.scope && (
                  <div className="space-y-1">
                    <p>
                      {l("Advisory submissions", "الطلبات الاستشارية")} ·{" "}
                      <strong>{data.scope.advisorySubmission ? l("Open", "متاح") : l("Closed", "مغلق")}</strong>
                    </p>
                    <p>
                      {l("Formal intake", "استقبال الطلبات الرسمية")} ·{" "}
                      <strong>
                        {data.scope.formalSubmission
                          ? l("Open", "متاح")
                          : l("Closed", "مغلق")}
                      </strong>
                    </p>
                    <p>
                      {l("Certificate issuance", "إصدار الشهادات")} ·{" "}
                      <strong>
                        {data.scope.certificateIssuance
                          ? l("Enabled", "مفعّل")
                          : l("Closed", "مغلق")}
                      </strong>
                    </p>
                    {data.scope.intake === "preparation" && (
                      <p>
                        {l(
                          "Private draft receipts are available.",
                          "إيصالات المسودات الخاصة متاحة."
                        )}
                      </p>
                    )}
                  </div>
                )}
                {pulse && (
                  <>
                    <p>
                      {l("Past 7 days", "آخر ٧ أيام")} ·{" "}
                      {l("Mail issues", "مشكلات البريد")}{" "}
                      <b>{pulse.mailIssues}</b> ·{" "}
                      {l("Screenings escalated", "فحوص محوّلة للمراجعة")}{" "}
                      <b>{pulse.escalated}</b>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => visit("/admin/observability")}
                      >
                        {l("Check AI and scanners", "فحص الذكاء والماسحات")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => open("aiswarm")}
                      >
                        {l("AI Swarm", "سرب الذكاء")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => visit("/admin/email")}
                      >
                        {l("Email", "البريد")}
                      </Button>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )
      )}
      {pulse && (
        <section className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">
              {l(
                "Public reach and engagement · 7 days",
                "الوصول والتفاعل · آخر ٧ أيام"
              )}
            </h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => open("oversight")}
            >
              {l("Conversion, audit and reports", "التحويل والتدقيق والتقارير")}
            </Button>
          </div>
          <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Metric
              label={l("Recorded visits", "الزيارات المسجلة")}
              value={pulse.visits}
            />
            <Metric
              label={l("Public pageviews", "مشاهدات الصفحات العامة")}
              value={pulse.views}
            />
            <Metric
              label={l("Drafts pre-registered", "المسودات المسجلة أوليًا")}
              value={pulse.receipts}
            />
            <Metric
              label={l(
                "Institution requests open now",
                "طلبات المؤسسات المفتوحة الآن"
              )}
              value={data?.institutions}
            />
          </dl>
          <button
            className="text-sm font-medium text-primary underline"
            onClick={() => open("tickets")}
          >
            {l(
              "Review institutional requests and support tickets",
              "مراجعة طلبات المؤسسات وتذاكر الدعم"
            )}
          </button>
        </section>
      )}
      <h3 className="font-semibold">{l("Review workload", "عبء المراجعة")}</h3>
      {!queue.isError && (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Metric
              label={l("In review", "قيد المراجعة")}
              value={data?.pendingReview}
            />
            <Metric
              label={l("Needs coordination", "يحتاج إلى تنسيق")}
              value={data?.pendingAdmin}
            />
            <Metric
              label={l("Waiting 24+ hours", "الانتظار ٢٤ ساعة فأكثر")}
              value={data?.overdue}
            />
            <Metric
              label={l("Open support tickets", "تذاكر الدعم المفتوحة")}
              value={data?.tickets}
            />
          </dl>
          <Card>
            <CardHeader>
              <CardTitle>{l("Longest waits", "الأطول انتظارًا")}</CardTitle>
              <CardDescription>
                {l(
                  "Up to eight cases, ordered by time since submission.",
                  "حتى ثمانية طلبات مرتبة حسب مدة الانتظار منذ التقديم."
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {queue.isLoading ? (
                <p role="status">{l("Loading…", "جارٍ التحميل…")}</p>
              ) : !data?.queue?.length ? (
                <p className="text-sm text-muted-foreground">
                  {l(
                    "No cases awaiting a decision.",
                    "لا توجد طلبات بانتظار القرار."
                  )}
                </p>
              ) : (
                <div className="divide-y">
                  {data.queue.map(row => (
                    <button
                      key={row.id}
                      onClick={() => visit(`/application/${row.id}`)}
                      className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-sm p-3 text-start text-sm hover:bg-muted focus-visible:ring-2"
                    >
                      <strong className="text-primary">
                        {l("Application", "طلب")} <bdi>#{row.id}</bdi>
                      </strong>
                      <span className="text-muted-foreground">
                        {row.status === "pending_admin"
                          ? l(
                              "Check assignments or decision",
                              "تحقق من التكليفات أو القرار"
                            )
                          : l("Review", "مراجعة")}
                      </span>
                      <span
                        className={`ms-auto font-medium tabular-nums ${row.waitingMinutes >= handlingTargetMinutes ? "text-destructive" : row.waitingMinutes >= reminderMinutes ? "text-amber-800 dark:text-amber-300" : ""}`}
                      >
                        {row.waitingMinutes == null
                          ? row.waitingHours + l(" h", " س")
                          : row.waitingMinutes === 0
                            ? l("Under a minute", "أقل من دقيقة")
                            : [
                                row.waitingHours > 0 && row.waitingHours + l(" h", " س"),
                                row.waitingMinutes % 60 > 0 && (row.waitingMinutes % 60) + l(" min", " د"),
                              ].filter(Boolean).join(" ")}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => open("applications")}>
                  {l("All applications", "جميع الطلبات")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => open("tickets")}
                >
                  {l("Support tickets", "تذاكر الدعم")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export function OwnerOversight({ safety }: { safety: ReactNode }) {
  const l = useLanguage();
  return (
    <Tabs
      defaultValue="audit"
      dir={l("ltr", "rtl") as "ltr" | "rtl"}
      className="min-w-0 gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ShieldCheck className="size-5 text-primary" />
          {l("Owner oversight", "رقابة المالك")}
        </h2>
        <TabsList className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="audit">{l("Audit", "التدقيق")}</TabsTrigger>
          <TabsTrigger value="safety">{l("Safety", "السلامة")}</TabsTrigger>
          <TabsTrigger value="reports">{l("Reports", "التقارير")}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="audit" className="min-w-0 space-y-5">
        <IntakeMetrics />
        <AuditHistory />
      </TabsContent>
      <TabsContent value="safety">{safety}</TabsContent>
      <TabsContent value="reports">
        <ReportDownloads />
      </TabsContent>
    </Tabs>
  );
}

function IntakeMetrics() {
  const l = useLanguage();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const query = trpc.reports.intake.useQuery({ days }, { staleTime: 60_000 });
  const metrics = query.data;
  const percent = new Intl.NumberFormat(l("en", "ar-SA"), {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>
          {l("Visits and application completion", "الزيارات وإتمام الطلبات")}
        </CardTitle>
        <div className="flex flex-wrap gap-1">
          {([7, 30, 90] as const).map(d => (
            <Button
              size="sm"
              variant={d === days ? "default" : "outline"}
              key={d}
              aria-pressed={d === days}
              onClick={() => setDays(d)}
            >
              {d} {l("days", d === 7 ? "أيام" : "يومًا")}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isError ? (
          <ReadError retry={query.refetch} />
        ) : !metrics ? (
          <p role="status">{l("Loading…", "جارٍ التحميل…")}</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Metric
                label={l("Recorded visits", "الزيارات المسجلة")}
                value={metrics.visits || "—"}
              />
              <Metric
                label={l("Public pageviews", "مشاهدات الصفحات العامة")}
                value={metrics.views || "—"}
              />
              <Metric
                label={l("Applications started", "الطلبات التي بدأت")}
                value={metrics.starts}
              />
              <Metric
                label={l("Submission conversion", "نسبة التحويل إلى تقديم")}
                value={
                  metrics.conversion === null
                    ? "—"
                    : percent.format(metrics.conversion)
                }
              />
            </dl>
            <p className="text-sm">
              {l(
                `${metrics.submitted} of ${metrics.starts} applications started in this period have been submitted. Resubmissions count once.`,
                `قُدّم ${metrics.submitted} من أصل ${metrics.starts} طلبًا بدأ خلال هذه الفترة. لا تتكرر الطلبات المعاد تقديمها.`
              )}
            </p>
            <p className="text-sm text-muted-foreground">
              {l(
                `${metrics.preRegistered} distinct drafts received a private pre-registration receipt during this period. These receipts are excluded from formal submission counts.`,
                `حصلت ${metrics.preRegistered} مسودة مختلفة على إيصال تسجيل أولي خاص خلال الفترة، ولا تُحتسب الإيصالات ضمن الطلبات الرسمية.`
              )}
            </p>
            {metrics.channels.map(row => (
              <div key={row.channel}>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {row.channel === "chatbot"
                      ? l("Guided chat", "المحادثة الموجهة")
                      : l("Form", "النموذج")}
                  </span>
                  <bdi>
                    {row.submitted} / {row.starts} ·{" "}
                    {percent.format(row.submitted / row.starts)}
                  </bdi>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${(row.submitted / row.starts) * 100}%` }}
                  />
                </div>
              </div>
            ))}
            <p className="text-xs leading-relaxed text-muted-foreground">
              {l(
                "Visits are distinct recorded browser sessions on eligible public pages. No visitor identities are matched to applications. A dash indicates no observations.",
                "تُحسب الزيارات حسب جلسات المتصفح المسجّلة على الصفحات العامة المؤهلة. لا نربط هويات الزوار بالطلبات. تشير الشرطة إلى عدم توفر مشاهدات."
              )}
              {import.meta.env.VITE_PUBLIC_ANALYTICS_ENABLED !== "1" && (
                <strong>
                  {" "}
                  {l(
                    "Visit collection is off in this build.",
                    "جمع الزيارات معطّل في هذا الإصدار."
                  )}
                </strong>
              )}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function AuditHistory() {
  const l = useLanguage();
  const roles = {
    all: l("All events", "كل الأحداث"),
    user: l("Users", "المستخدمون"),
    committee: l("IRB committee", "لجنة الأخلاقيات"),
    senior: l("Senior committee", "كبار أعضاء اللجنة"),
    admin: l("Admins", "المسؤولون"),
    unattributed: l("System or unrecorded", "النظام أو دور غير مسجل"),
  };
  const [role, setRole] = useState<keyof typeof roles>("all");
  const [pages, setPages] = useState<number[]>([]);
  const [filter, setFilter] = useState<{
    applicationId?: number;
    userId?: number;
  }>({});
  const logs = trpc.admin.auditPage.useQuery({
    ...filter,
    role: role === "all" ? undefined : role,
    before: pages.at(-1),
  });
  const when = new Intl.DateTimeFormat(l("en-GB", "ar-SA-u-ca-gregory"), {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "medium",
  });
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>{l("Activity by role", "الأنشطة حسب الدور")}</CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={logs.isFetching}
            onClick={() => {
              setPages([]);
              if (!pages.length) void logs.refetch();
            }}
          >
            <RefreshCw className="size-4" />{" "}
            {l("Latest events", "أحدث الأحداث")}
          </Button>
        </div>
        <CardDescription>
          {l(
            "Roles reflect the account at the time of the action. Earlier entries without a recorded role stay separate. Times are in Riyadh.",
            "يظهر دور الحساب وقت تنفيذ الإجراء. تُعرض السجلات السابقة بلا دور مسجّل في قسم مستقل. التوقيت بتوقيت الرياض."
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(roles) as (keyof typeof roles)[]).map(key => (
            <Button
              key={key}
              size="sm"
              aria-pressed={role === key}
              onClick={() => {
                setRole(key);
                setPages([]);
              }}
              variant={role === key ? "default" : "outline"}
            >
              {roles[key]}
            </Button>
          ))}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setFilter({
              applicationId: Number(form.get("app")) || undefined,
              userId: Number(form.get("user")) || undefined,
            });
            setPages([]);
          }}
          onReset={() => {
            setFilter({});
            setPages([]);
          }}
        >
          <label className="grid gap-1 text-xs">
            {l("Application ID", "رقم الطلب")}
            <Input name="app" type="number" min={1} max={2147483647} />
          </label>
          <label className="grid gap-1 text-xs">
            {l("Internal user ID", "معرف المستخدم الداخلي")}
            <Input name="user" type="number" min={1} max={2147483647} />
          </label>
          <Button type="submit">{l("Filter", "تصفية")}</Button>
          <Button type="reset" variant="ghost">
            {l("Clear", "مسح")}
          </Button>
        </form>
        {logs.isError ? (
          <ReadError retry={logs.refetch} />
        ) : logs.isLoading ? (
          <p role="status">{l("Loading…", "جارٍ التحميل…")}</p>
        ) : !logs.data?.entries.length ? (
          <p className="text-sm text-muted-foreground">
            {l("No matching events.", "لا توجد أحداث مطابقة.")}
          </p>
        ) : (
          <ol className="divide-y">
            {logs.data.entries.map(log => (
              <li key={log.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-muted px-2 py-1 text-xs">
                    {roles[log.actorRole ?? "unattributed"]}
                  </span>
                  <strong dir="auto" className="break-all">
                    {log.action.replace(/_/g, " ")}
                  </strong>
                  <time className="ms-auto text-xs text-muted-foreground">
                    {when.format(new Date(log.createdAt))}
                  </time>
                </div>
                <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                  <span>
                    {l("Event", "حدث")} <bdi>#{log.id}</bdi>
                  </span>
                  {log.userId && (
                    <span>
                      {l("Internal user ID", "معرف المستخدم الداخلي")}{" "}
                      <bdi>#{log.userId}</bdi>
                    </span>
                  )}
                  {log.applicationId && (
                    <span>
                      {l("Application", "طلب")} <bdi>#{log.applicationId}</bdi>
                    </span>
                  )}
                </div>
                {log.details && (
                  <details>
                    <summary className="flex w-fit cursor-pointer items-center gap-1 text-primary">
                      <ChevronDown className="size-3" />
                      {l("Details", "التفاصيل")}
                    </summary>
                    <p
                      dir="auto"
                      className="whitespace-pre-wrap break-words pt-2"
                    >
                      {log.details}
                    </p>
                  </details>
                )}
              </li>
            ))}
          </ol>
        )}
        <PageNavigation
          pages={pages}
          setPages={setPages}
          next={logs.data?.next ?? null}
        />
      </CardContent>
    </Card>
  );
}

function ReportDownloads() {
  const l = useLanguage();
  const [period, setPeriod] = useState<
    "day" | "week" | "month" | "quarter" | "year"
  >("month");
  const periods = {
    day: l("Day", "يوم"),
    week: l("Week", "أسبوع"),
    month: l("Month", "شهر"),
    quarter: l("Quarter", "ربع سنة"),
    year: l("Year", "سنة"),
  };
  const trends = trpc.admin.periodAnalytics.useQuery({ granularity: period });
  const download = trpc.reports.download.useMutation();
  const exports = {
    summary: l("Summary", "الملخص"),
    applications: l("Applications", "الطلبات"),
    committee: l("Committee", "اللجنة"),
  };
  async function save(type: keyof typeof exports) {
    try {
      const parts: BlobPart[] = ["\uFEFF"];
      const csv = (cells: unknown[]) => cells.map(csvCell).join(",") + "\r\n";
      let before: number | undefined;
      do {
        const page = await download.mutateAsync({ type, before });
        if (!before && !page.rows.length)
          return toast.info(l("No rows to export.", "لا توجد بيانات للتصدير."));
        if (!before) parts.push(csv(page.headings));
        parts.push(page.rows.map(csv).join(""));
        before = page.next ?? undefined;
      } while (before);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob(parts, { type: "text/csv;charset=utf-8" })
      );
      link.download = `irb-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      toast.error(
        l("Export failed. Please retry.", "تعذر التصدير. أعد المحاولة.")
      );
    }
  }
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="size-5" />
            {l("Application trends", "اتجاهات الطلبات")}
          </CardTitle>
          <CardDescription>
            {l(
              "Grouped by creation date in UTC. Only decisions with a recorded independent signer count. Empty periods are omitted.",
              "حسب تاريخ الإنشاء بالتوقيت العالمي. تُحتسب فقط القرارات المسجلة باسم موقّع مستقل. تُستبعد الفترات الخالية."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-1">
            {(Object.keys(periods) as (keyof typeof periods)[]).map(key => (
              <Button
                key={key}
                size="sm"
                variant={period === key ? "default" : "outline"}
                aria-pressed={period === key}
                onClick={() => setPeriod(key)}
              >
                {periods[key]}
              </Button>
            ))}
          </div>
          {trends.isError ? (
            <ReadError retry={trends.refetch} />
          ) : trends.isLoading ? (
            <p role="status">{l("Loading…", "جارٍ التحميل…")}</p>
          ) : !trends.data?.length ? (
            <p>
              {l(
                "No applications in this period.",
                "لا توجد طلبات ضمن هذه الفترة."
              )}
            </p>
          ) : (
            <div className="overflow-auto">
              <table className="w-full text-start text-sm tabular-nums">
                <thead>
                  <tr>
                    {[
                      l("Period", "الفترة"),
                      l("Started", "بدأ"),
                      l("Submitted", "مقدّم"),
                      l("Approved", "مقبول"),
                      l("Rejected", "مرفوض"),
                      l("Retracted", "مسحوب"),
                    ].map(label => (
                      <th key={label} className="p-2 text-start">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trends.data.map((row: Record<string, string | number>) => (
                    <tr key={row.period} className="border-t">
                      {[
                        "period",
                        "total",
                        "submissions",
                        "approved",
                        "rejected",
                        "retracted",
                      ].map(key => (
                        <td key={key} className="whitespace-nowrap p-2">
                          <bdi>{row[key]}</bdi>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{l("Download reports", "تنزيل التقارير")}</CardTitle>
          <CardDescription>
            {l(
              "All dates. Exports exclude contact details, protocol text and attachments.",
              "جميع التواريخ. لا تتضمن الملفات بيانات الاتصال أو نصوص البروتوكولات أو المرفقات."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {(Object.keys(exports) as (keyof typeof exports)[]).map(key => (
            <Button
              key={key}
              variant="outline"
              disabled={download.isPending}
              onClick={() => void save(key)}
            >
              <Download className="size-4" />
              {exports[key]} · CSV
            </Button>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
