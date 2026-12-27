import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { useLocation } from "wouter";
import { useT } from "@/contexts/LanguageContext";
import { Logo } from "@/components/design/Logo";
import { APP_VERSION } from "@shared/const";
import {
  Activity, ArrowLeft, Globe, Loader2, Shield, Users, FileText, Clock, BarChart3, Bot,
} from "lucide-react";

function formatMs(ms: number): string {
  if (!ms || ms < 1000) return `${ms || 0} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export default function AdminObservability() {
  const { user, isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const { lang } = useT();
  const isAr = lang === "ar";
  const needsMfa = Boolean(user?.staffMfaRequired && user.authLevel !== "aal2");
  const isAdmin = isAuthenticated && user?.role === "admin" && !needsMfa;

  const { data: ownerCheck, isLoading: ownerLoading } = trpc.aiSwarm.amOwner.useQuery(undefined, {
    enabled: isAdmin,
    staleTime: 5 * 60_000,
  });
  const isOwner = ownerCheck?.isOwner === true;

  const { data, isLoading, error, refetch, isFetching } = trpc.analytics.metrics.useQuery(undefined, {
    enabled: isOwner,
    refetchInterval: 60_000,
  });
  const ai = trpc.system.aiStatus.useMutation({ retry: false, networkMode: "always" });
  const aiMessages = {
    disabled: isAr ? "الذكاء الاصطناعي معطّل في الإعدادات. لم يُستهلك أي طلب." : "AI is disabled in settings. No request was charged.",
    not_configured: isAr ? "أكمل إعداد اتصال النموذج أولاً." : "Complete the model connection settings before testing.",
    ok: isAr ? "وصل الرد المتوقع على طلب الاختبار." : "The test returned the expected reply.",
    billing: isAr ? "توقف الطلب بسبب الفوترة. تحقّق من نوع المفتاح وتغطية النموذج قبل الدفع. أعد الاختبار بعد دقيقة من التفعيل." : "Billing blocked the request. Check the key type and model coverage before paying. Test again one minute after activation.",
    authentication: isAr ? "تعذّر توثيق الاتصال. راجع مفتاح الخدمة وأعد المحاولة بعد دقيقة." : "Authentication failed. Check the service key and retry after one minute.",
    rate_limit: isAr ? "تجاوزت الخدمة حد الطلبات المؤقت. انتظر قليلاً قبل إعادة الفحص." : "The service rate limit was reached. Wait before testing again.",
    budget: isAr ? "نفدت الحصة اليومية. تتجدد عند منتصف الليل بالتوقيت العالمي." : "The daily allowance is exhausted. It resets at midnight UTC.",
    timeout: isAr ? "انتهت مهلة الاختبار. راجع الاتصال قبل إعادة المحاولة." : "The test timed out. Check connectivity before retrying.",
    unexpected_reply: isAr ? "وصل رد غير متوقع. راجع إعدادات النموذج." : "The test returned an unexpected reply. Check model settings.",
    unavailable: isAr ? "تعذر تأكيد التوفر. راجع الاتصال والإعدادات ثم أعد المحاولة." : "Availability could not be confirmed. Check the connection and settings before retrying.",
  };
  const { data: scannerStatus, error: scannerError, isLoading: scannerLoading, isFetching: scannerFetching, refetch: refetchScanner } = trpc.system.scannerStatus.useQuery(undefined, {
    enabled: isOwner && isAdmin,
    refetchInterval: 60_000,
    retry: false,
  });
  const scannerMessages = {
    ready: isAr ? "يوجد ماسح جاهز لاستقبال الملفات." : "A scanner is ready for uploads.",
    busy: isAr ? "جميع الماسحات المتصلة مشغولة حالياً. أعد المحاولة بعد قليل." : "All connected scanners are busy. Retry shortly.",
    unavailable: isAr ? "لا يوجد ماسح جاهز حالياً. تظل عمليات الرفع التي تتطلب الفحص موقوفة بأمان." : "No scanner is ready. Uploads requiring scanning are safely paused.",
    not_configured: isAr ? "اتصال الماسح غير مُهيأ." : "The scanner connection is not configured.",
    disabled: isAr ? "الفحص معطل وفق الإعداد الحالي. لا تُعد الاتصالات دليلاً على فحص الملفات." : "Scanning is disabled by the current policy. Worker connections do not establish that uploads are scanned.",
  };

  if (!isAuthenticated || user?.role !== "admin") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center">
            <Shield className="h-12 w-12 text-destructive mx-auto mb-4" />
            <h2 className="text-xl font-bold mb-2">{isAr ? "الوصول مرفوض" : "Access Denied"}</h2>
            <Button onClick={() => setLocation("/dashboard")}>{isAr ? "لوحة التحكم" : "Dashboard"}</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (needsMfa) return <StaffMfaNotice />;

  if (ownerLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!isOwner) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md">
          <CardContent className="py-8 text-center">
            <Shield className="h-12 w-12 text-destructive mx-auto mb-4" />
            <h2 className="text-xl font-bold mb-2">{isAr ? "للمالك فقط" : "Owner only"}</h2>
            <p className="text-muted-foreground mb-4">
              {isAr
                ? "لوحة المراقبة متاحة لمالك المنصة فقط."
                : "Observability is restricted to the platform owner."}
            </p>
            <Button onClick={() => setLocation("/admin")}>{isAr ? "لوحة الإدارة" : "Admin panel"}</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <nav className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur">
        <div className="container flex h-16 items-center justify-between">
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => setLocation("/")}>
            <Logo size={32} />
            <span className="font-display font-bold text-lg hidden sm:inline">
              {isAr ? "المراقبة" : "Observability"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : (isAr ? "تحديث" : "Refresh")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setLocation("/admin")}>
              <ArrowLeft className="h-4 w-4 me-1" /> {isAr ? "الإدارة" : "Admin"}
            </Button>
          </div>
        </div>
      </nav>

      <div className="container py-8 space-y-8">
        <div>
          <h1 className="text-2xl font-bold">
            {isAr ? "لوحة مراقبة المنصة" : "Platform monitoring"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            {isAr
              ? "زيارات، مواقع تقريبية، الوقت المستغرق، الحسابات، والطلبات — للمالك فقط."
              : "Visits, approximate locations, time on site, accounts, and applications — owner only."}
          </p>
          <p className="font-mono text-[11px] text-muted-foreground mt-2">v{APP_VERSION}</p>
        </div>

        {error && (
          <Card className="border-destructive/40">
            <CardContent className="py-4 text-sm text-destructive">
              {error.message}
            </CardContent>
          </Card>
        )}

        <Card className={!scannerError && scannerStatus?.state === "ready" ? "border-emerald-500/40" : "border-amber-500/40"}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Shield className="h-4 w-4" /> {isAr ? "حالة فحص الملفات" : "Upload scanner status"}
            </CardTitle>
            <CardDescription>{isAr ? "تُحدّث حالة محركات الفحص كل دقيقة." : "Scanner health refreshes every minute."}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm" aria-live="polite">
            {scannerError ? (
              <p className="text-destructive" role="alert">{isAr ? "تعذر تحميل حالة الماسحات. الحالة الحالية غير معروفة؛ أعد المحاولة." : "Scanner status could not be loaded. Current availability is unknown; retry the check."}</p>
            ) : scannerLoading || !scannerStatus ? (
              <p className="text-muted-foreground">{isAr ? "جارٍ التحقق…" : "Checking…"}</p>
            ) : (
              <>
                <p className="font-medium">{scannerMessages[scannerStatus.state]}</p>
                <p className="text-muted-foreground">
                  {isAr ? "الاتصال مُهيأ: " : "Connection configured: "}{scannerStatus.configured ? (isAr ? "نعم" : "Yes") : (isAr ? "لا" : "No")}
                  {" · "}{isAr ? "الفحص إلزامي: " : "Scanning required: "}{scannerStatus.required ? (isAr ? "نعم" : "Yes") : (isAr ? "لا" : "No")}
                </p>
                {scannerStatus.directChecked > 0 && (
                  <p className={scannerStatus.directHealthy < scannerStatus.directChecked ? "text-amber-700 dark:text-amber-300" : ""}>
                    {isAr ? "محركات الفحص المحلية السليمة والمحدّثة" : "Healthy local scanners with current signatures"}
                    {" "}{scannerStatus.directHealthy} / {scannerStatus.directChecked}
                  </p>
                )}
                {scannerStatus.mode === "remote" && <div className="grid gap-3 sm:grid-cols-3">
                  <MetricCard icon={Activity} label={isAr ? "متصلة" : "Connected"} value={scannerStatus.connected ?? "—"} />
                  <MetricCard icon={Shield} label={isAr ? "جاهزة" : "Available"} value={scannerStatus.available ?? "—"} />
                  <MetricCard icon={Clock} label={isAr ? "فحوص نشطة" : "Active scans"} value={scannerStatus.active ?? "—"} />
                </div>}
                <p className="text-xs text-muted-foreground">{isAr ? "وقت التحقق: " : "Checked: "}<time dateTime={scannerStatus.checkedAt}>{new Date(scannerStatus.checkedAt).toLocaleString(isAr ? "ar-SA" : "en-GB")}</time></p>
                <p className="text-xs text-muted-foreground">{isAr ? "يعرض هذا الفحص الحالة الحالية فقط، ولا يحدد سبب الانقطاع أو يضمن توافر الجهاز المضيف." : "This snapshot does not identify outage causes or guarantee host availability."}</p>
              </>
            )}
            <Button variant="outline" size="sm" disabled={scannerFetching} onClick={() => { void refetchScanner(); }}>
              {scannerFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (isAr ? "تحديث حالة الماسحات" : "Refresh scanner status")}
            </Button>
          </CardContent>
        </Card>

        <Card className={ai.isIdle || ai.isPending ? "" : ai.data?.ok ? "border-emerald-500/40" : "border-amber-500/40"}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Bot className="h-4 w-4" /> {isAr ? "فحص اتصال الذكاء الاصطناعي" : "AI connection check"}
            </CardTitle>
            <CardDescription>
              {isAr
                ? "كل فحص يرسل طلب اختبار واحداً قد يُحتسب ضمن التكلفة والحصة اليومية. لا تُرسل بيانات الطلبات البحثية."
                : "Each check can use one billable request from the daily allowance. It sends no application data."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div role="status" aria-live="polite" className="space-y-1">
              {ai.isIdle ? (isAr ? "لم يُجرَ فحص في هذه الصفحة بعد." : "No check has run on this page yet.")
                : ai.isPending ? (isAr ? "جارٍ التحقق من الاتصال…" : "Checking the connection…")
                : ai.isError ? aiMessages.unavailable
                : aiMessages[ai.data.state] ?? aiMessages.unavailable}
              {ai.isSuccess && ai.data.checkedAt && <p className="text-xs text-muted-foreground">
                {isAr ? "آخر فحص " : "Last checked "}
                <time dateTime={ai.data.checkedAt}>{new Date(ai.data.checkedAt).toLocaleString(isAr ? "ar-SA" : "en-GB")}</time>
              </p>}
            </div>
            <Button variant="outline" size="sm" disabled={ai.isPending}
              onClick={() => { if (!ai.isPending) ai.mutate(); }}>
              {ai.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {ai.isPending ? (isAr ? "جارٍ الفحص…" : "Checking…")
                : ai.isIdle ? (isAr ? "فحص الاتصال" : "Run one check")
                : (isAr ? "إعادة الفحص" : "Check again")}
            </Button>
          </CardContent>
        </Card>

        {isLoading || !data ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
          </div>
        ) : (
          <>
            {data.reviewOps && (
              <Card className={data.reviewOps.overdue24h > 0 ? "border-amber-500/50" : "border-emerald-500/40"}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Clock className="h-4 w-4" />
                    {isAr ? "عمليات المراجعة (هدف 24 ساعة)" : "Review operations (24-hour target)"}
                  </CardTitle>
                  <CardDescription>
                    {isAr
                      ? "يُدعى مراجعون كل ١٥ دقيقة حتى صدور القرار، ويُنبَّه المسؤولون عند تجاوز 24 ساعة."
                      : "Reviewers are invited every 15 minutes until a decision is made. Admins are alerted past 24 hours."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <MetricCard icon={FileText} label={isAr ? "بانتظار القرار" : "Awaiting decision"} value={data.reviewOps.awaitingDecision} />
                  <MetricCard icon={Clock} label={isAr ? "تجاوزت 24 ساعة" : "Past 24 hours"} value={data.reviewOps.overdue24h} />
                  <MetricCard
                    icon={Activity}
                    label={isAr ? "قرارات خلال 24 ساعة (30ي)" : "Decided within 24h (30d)"}
                    value={data.reviewOps.decisions30d ? `${Math.round((data.reviewOps.decisionsWithin24h30d / data.reviewOps.decisions30d) * 100)}% (${data.reviewOps.decisionsWithin24h30d}/${data.reviewOps.decisions30d})` : "—"}
                  />
                  <MetricCard
                    icon={Clock}
                    label={isAr ? "متوسط الساعات حتى القرار (30ي)" : "Avg hours to decision (30d)"}
                    value={data.reviewOps.avgHoursToDecision30d ?? "—"}
                  />
                  <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4 font-mono">
                    {isAr ? "الفحص (30ي): " : "Screening (30d): "}
                    {Object.entries(data.reviewOps.screening30d).map(([k, v]) => `${k} ${v}`).join(" · ") || "—"}
                    {"  |  "}
                    {isAr ? "البريد (7ي): " : "Email (7d): "}
                    {Object.entries(data.reviewOps.email7d).map(([k, v]) => `${k} ${v}`).join(" · ") || "—"}
                  </p>
                </CardContent>
              </Card>
            )}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard icon={Activity} label={isAr ? "الجلسات" : "Sessions"} value={data.sessions} />
              <MetricCard icon={BarChart3} label={isAr ? "مشاهدات الصفحات" : "Pageviews"} value={data.pageviews} />
              <MetricCard icon={Clock} label={isAr ? "متوسط الوقت" : "Avg time on site"} value={data.avgDwellMs == null ? (isAr ? "غير متاح" : "Unavailable") : formatMs(data.avgDwellMs)} />
              <MetricCard icon={Users} label={isAr ? "الحسابات" : "Accounts"} value={data.accountsTotal} />
              <MetricCard icon={Users} label={isAr ? "حسابات (24س)" : "Accounts (24h)"} value={data.accounts24h} />
              <MetricCard icon={Users} label={isAr ? "حسابات (7ي)" : "Accounts (7d)"} value={data.accounts7d} />
              <MetricCard icon={Users} label={isAr ? "نشطون (7ي)" : "Active (7d)"} value={data.activeUsers7d} />
              <MetricCard icon={FileText} label={isAr ? "الطلبات" : "Applications"} value={data.applicationsTotal} />
              <MetricCard icon={Bot} label={isAr ? "استدعاءات الذكاء (اليوم)" : "LLM calls (today)"} value={data.llmToday} />
              <MetricCard icon={FileText} label={isAr ? "تقديمات (7ي)" : "Submissions (7d)"} value={data.submissions7d} />
              <MetricCard icon={FileText} label={isAr ? "موافقات (7ي)" : "Approvals (7d)"} value={data.approvals7d} />
              <MetricCard icon={FileText} label={isAr ? "مسحوبات" : "Retractions"} value={data.retractions} />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Globe className="h-4 w-4" /> {isAr ? "المواقع (تقريبي)" : "Locations (approx.)"}
                  </CardTitle>
                  <CardDescription>
                    {isAr ? "دولة الجلسة — بدون إحداثيات دقيقة" : "Session country — no precise coordinates"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "الدولة" : "Country", isAr ? "جلسات" : "Sessions"]}
                    rows={data.geo.map(g => [g.country, String(g.sessions)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{isAr ? "أكثر المسارات زيارة" : "Top paths"}</CardTitle>
                  <CardDescription>{isAr ? "آخر 30 يوماً" : "Last 30 days"}</CardDescription>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "المسار" : "Path", isAr ? "مشاهدات" : "Views"]}
                    rows={data.topPaths.map(p => [p.path, String(p.count)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{isAr ? "الزيارات يومياً" : "Visits by day"}</CardTitle>
                  <CardDescription>{isAr ? "آخر 30 يوماً" : "Last 30 days"}</CardDescription>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "اليوم" : "Day", isAr ? "جلسات" : "Sessions", isAr ? "مشاهدات" : "Views"]}
                    rows={data.visitsByDay.map(d => [d.day, String(d.sessions), String(d.pageviews)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{isAr ? "استدعاءات الذكاء يومياً" : "LLM calls by day"}</CardTitle>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "اليوم" : "Day", isAr ? "العدد" : "Count"]}
                    rows={(data.llmByDay ?? []).map(d => [d.day, String(d.count)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{isAr ? "المحادثة مقابل التقليدي" : "Chatbot vs traditional"}</CardTitle>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "القناة" : "Channel", isAr ? "العدد" : "Count"]}
                    rows={(data.applicationsByIntake ?? []).map(d => [d.channel, String(d.count)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">{isAr ? "طلبات حسب الحالة" : "Applications by status"}</CardTitle>
                </CardHeader>
                <CardContent>
                  <SimpleTable
                    headers={[isAr ? "الحالة" : "Status", isAr ? "العدد" : "Count"]}
                    rows={data.applicationsByStatus.map(s => [s.status, String(s.count)])}
                    empty={isAr ? "لا بيانات بعد" : "No data yet"}
                  />
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
}) {
  return (
    <Card>
      <CardContent className="pt-5 pb-4">
        <div className="flex items-center gap-2 text-muted-foreground text-xs uppercase tracking-wide mb-2">
          <Icon className="h-3.5 w-3.5" />
          {label}
        </div>
        <p className="text-2xl font-semibold tabular-nums">{value}</p>
      </CardContent>
    </Card>
  );
}

function SimpleTable({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: string[][];
  empty: string;
}) {
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground py-4">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-muted-foreground text-left">
            {headers.map(h => (
              <th key={h} className="py-2 pe-3 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border/60 last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="py-2 pe-3 font-mono text-[12.5px]">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
