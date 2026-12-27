import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { trpc } from "@/lib/trpc";
import { useLocation } from "wouter";
import { getLoginUrl } from "@/const";
import { useT } from "@/contexts/LanguageContext";
import { NotificationCenter } from "@/components/NotificationCenter";
import { LanguageToggle } from "@/components/LanguageToggle";
import { PlatformNotice } from "@/components/PlatformNotice";
import { Logo } from "@/components/design/Logo";
import {
  Plus, FileText, Clock, CheckCircle, XCircle, ArrowRight,
  Shield, AlertTriangle, Eye, Download, Brain,
  Users, Loader2, Search, BookOpen,
  MessageSquare, RefreshCw, ArrowLeft, User, LogOut, Sparkles
} from "lucide-react";
import { STATUS_COLORS } from "@shared/types";
import type { ApplicationStatus, ResearchType } from "@shared/types";
import { canEditApplication } from "@shared/applicationWorkflow";
import { researchTypeLabel } from "@shared/applicationLabels";
import { verificationNumber } from "@shared/verification";
import { applicantState, promiseText } from "@/components/ApplicantStatus";

const preparationMode = import.meta.env.VITE_IRB_INTAKE_MODE === "preparation";

function applicationBucket(app: Parameters<typeof canEditApplication>[0] & { recordedDecision?: string | null }) {
  if (canEditApplication(app)) return "drafts";
  if (app.submittedAt && ["submitted", "under_review", "pending_admin"].includes(app.status)) return "active";
  return app.recordedDecision;
}

export default function Dashboard() {
  const { user, loading, isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const { t, lang } = useT();
  const isAr = lang === "ar";
  const membership = trpc.governance.profile.useQuery(undefined, { enabled:isAuthenticated, retry:false });

  const { data: applications, isLoading: appsLoading, isError: loadFailed, refetch } = trpc.application.myApplications.useQuery(
    undefined,
    { enabled: isAuthenticated, refetchInterval: 30000 }
  );

  const createApp = trpc.application.create.useMutation({
    onError: () => toast.error(isAr ? "تعذر إنشاء المسودة. حدّث قائمة الطلبات وأعد المحاولة." : "Could not create the draft. Refresh your applications and try again."),
    onSuccess: (data) => {
      setLocation(`/apply/${data.id}/${preparationMode ? "stage1" : "declaration"}`);
    },
  });

  // Search + status filter — live, client-side. Cheap because the
  // applicant rarely has more than ~50 applications. Filter chips
  // below let users narrow by lifecycle bucket without scanning.
  const [searchQuery, setSearchQuery] = useState("");
  const [filterBucket, setFilterBucket] = useState<"all" | "active" | "approved" | "drafts" | "rejected" | "retracted">("all");

  type ApplicationRow = NonNullable<typeof applications>[number];
  const unverified = (app: ApplicationRow) => !app.recordedDecision &&
    ["approved", "rejected", "permanently_rejected", "retracted"].includes(app.status);
  const filteredApplications = useMemo(() => {
    if (!applications) return [];
    const q = searchQuery.trim().toLowerCase();
    return applications.filter(a => {
      if (filterBucket !== "all" && applicationBucket(a) !== filterBucket) return false;
      // search
      if (!q) return true;
      const haystack = [
        a.researchTitle, a.principalInvestigator, a.piInstitution, a.piDepartment,
        a.irbNumber, a.researchType, String(a.id),
      ].filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [applications, searchQuery, filterBucket]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md w-full">
          <CardContent className="pt-8 pb-6 text-center">
            <Shield className="h-12 w-12 text-primary mx-auto mb-4" />
            <h2 className="text-xl font-bold mb-2">{isAr ? "يرجى تسجيل الدخول" : "Sign In Required"}</h2>
            <p className="text-muted-foreground mb-6">{isAr ? "يرجى تسجيل الدخول للوصول إلى لوحة التحكم." : "Please sign in to access your dashboard."}</p>
            <Button onClick={() => { window.location.href = getLoginUrl(); }}>{t("common.signIn")}</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "approved": return <CheckCircle className="h-5 w-5 text-emerald-600" />;
      case "rejected":
      case "permanently_rejected": return <XCircle className="h-5 w-5 text-red-600" />;
      case "under_review":
      case "pending_admin": return <Clock className="h-5 w-5 text-yellow-600" />;
      case "submitted": return <ArrowRight className="h-5 w-5 text-indigo-600" />;
      default: return <FileText className="h-5 w-5 text-blue-600" />;
    }
  };

  const getStatusProgress = (status: string): number => {
    const map: Record<string, number> = {
      draft: 5, declaration_pending: 10, stage1_pending: 20, stage1_failed: 15,
      stage2_pending: 40, stage2_failed: 35, submitted: 55,
      under_review: 70, pending_admin: 85, approved: 100,
      rejected: 50, resubmission_required: 30, permanently_rejected: 100,
    };
    return map[status] || 0;
  };

  const getPhaseLabel = (status: string): string => {
    if (isAr) {
      const map: Record<string, string> = {
        draft: "المسودة - الإقرار",
        declaration_pending: "مرحلة الإقرار",
        stage1_pending: "مراجعة AI - المرحلة 1",
        stage1_failed: "فشل المرحلة 1 - يحتاج مراجعة",
        stage2_pending: "مراجعة AI - المرحلة 2",
        stage2_failed: "فشل المرحلة 2 - يحتاج مراجعة",
        submitted: preparationMode ? "جاهز للتحقق" : "جاهز للتقديم",
        under_review: "قيد المراجعة",
        pending_admin: "قيد المراجعة",
        approved: "تمت الموافقة",
        rejected: "مرفوض",
        resubmission_required: "مطلوب تعديل",
        permanently_rejected: "مرفوض",
      };
      return map[status] || status;
    }
    const map: Record<string, string> = {
      draft: "Draft - Declaration",
      declaration_pending: "Declaration Phase",
      stage1_pending: "AI Review - Stage 1",
      stage1_failed: "Stage 1 Failed - Needs Revision",
      stage2_pending: "AI Review - Stage 2",
      stage2_failed: "Stage 2 Failed - Needs Revision",
      submitted: preparationMode ? "Ready to check" : "Ready for Submission",
      under_review: "In review",
      pending_admin: "In review",
      approved: "Approved",
      rejected: "Rejected",
      resubmission_required: "Changes requested",
      permanently_rejected: "Rejected",
    };
    return map[status] || status;
  };

  const getActionButton = (app: ApplicationRow) => {
    if (unverified(app)) return <Button size="sm" variant="outline" onClick={() => setLocation("/support")}>{isAr ? "اتصل بالدعم" : "Contact support"}</Button>;
    if (app.status === "submitted" && app.submittedAt) return <Button size="sm" variant="outline" onClick={() => setLocation(`/application/${app.id}`)}>{isAr ? "عرض" : "View"}</Button>;
    switch (app.status) {
      case "draft":
        return (
          <Button size="sm" onClick={() => setLocation(`/apply/${app.id}/${preparationMode ? "stage1" : "declaration"}`)}>
            {preparationMode ? (isAr ? "إعداد المسودة" : "Prepare draft") : (isAr ? "بدء الإقرار" : "Start Declaration")} <ArrowRight className="h-3 w-3 ms-1" />
          </Button>
        );
      case "declaration_pending":
        return (
          <Button size="sm" onClick={() => setLocation(`/apply/${app.id}/stage1`)}>
            {isAr ? "متابعة المرحلة 1" : "Continue Stage 1"} <ArrowRight className="h-3 w-3 ms-1" />
          </Button>
        );
      case "stage1_pending":
      case "stage1_failed":
        return (
          <Button size="sm" onClick={() => setLocation(`/apply/${app.id}/stage1`)}>
            {isAr ? "متابعة المرحلة 1" : "Continue Stage 1"} <ArrowRight className="h-3 w-3 ms-1" />
          </Button>
        );
      case "stage2_pending":
      case "stage2_failed":
        return (
          <Button size="sm" onClick={() => setLocation(`/apply/${app.id}/stage2`)}>
            {isAr ? "متابعة المرحلة 2" : "Continue Stage 2"} <ArrowRight className="h-3 w-3 ms-1" />
          </Button>
        );
      case "submitted":
        return (
          <Button size="sm" onClick={() => setLocation(`/apply/${app.id}/submit`)}>
            {preparationMode
              ? isAr ? "المراجعة والإيصالات" : "Review and receipts"
              : isAr ? "تقديم للمراجعة" : "Submit for Review"} <ArrowRight className="h-3 w-3 ms-1" />
          </Button>
        );
      case "resubmission_required":
        return <Button size="sm" onClick={()=>setLocation(`/apply/${app.id}/stage1`)}>{isAr?"تعديل الطلب":"Revise application"}</Button>;
      case "rejected":
      case "permanently_rejected":
        return <Button size="sm" variant="outline" onClick={()=>setLocation(`/application/${app.id}`)}>{isAr?"القرار والتظلم":"Decision and appeal"}</Button>;
      case "retracted":
        return (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!app.decisionVerified || !app.humanDecisionAt} onClick={() => window.open(`/api/export/certificate/${app.id}`, "_blank", "noopener,noreferrer")}>
              <Download className="h-3 w-3 me-1" /> {isAr ? "الشهادة" : "Certificate"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setLocation(`/application/${app.id}`)}>
              <Eye className="h-3 w-3 me-1" /> {isAr ? "عرض" : "View"}
            </Button>
          </div>
        );
      case "approved":
        return (
          <div className="flex flex-wrap gap-2">
            {app.irbNumber && app.decisionVerified && app.humanDecisionAt && (
              <Button size="sm" variant="outline" disabled={!app.decisionVerified || !app.humanDecisionAt} onClick={() => window.open(`/api/export/certificate/${app.id}`, "_blank", "noopener,noreferrer")}>
                <Download className="h-3 w-3 me-1" /> {isAr ? "الشهادة" : "Certificate"}
              </Button>
            )}
            {app.decisionVerified && verificationNumber(app.irbNumber ?? "") && (
              <Button asChild size="sm" variant="outline">
                <a href={`/verify?n=${encodeURIComponent(verificationNumber(app.irbNumber ?? "")!)}`} target="_blank" rel="noopener noreferrer">
                  <Search className="h-3 w-3 me-1" /> {isAr ? "صفحة التحقق" : "Verify page"}
                </a>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setLocation(`/application/${app.id}`)}>
              <Eye className="h-3 w-3 me-1" /> {isAr ? "عرض" : "View"}
            </Button>
          </div>
        );
      default:
        return (
          <Button size="sm" variant="ghost" onClick={() => setLocation(`/application/${app.id}`)}>
            <Eye className="h-3 w-3 me-1" /> {isAr ? "عرض التفاصيل" : "View Details"}
          </Button>
        );
    }
  };

  const stats = {
    total: applications?.length || 0,
    approved: applications?.filter(a => applicationBucket(a) === "approved").length || 0,
    pending: applications?.filter(a => applicationBucket(a) === "active").length || 0,
    drafts: applications?.filter(a => applicationBucket(a) === "drafts").length || 0,
    rejected: applications?.filter(a => applicationBucket(a) === "rejected").length || 0,
    retracted: applications?.filter(a => applicationBucket(a) === "retracted").length || 0,
  };

  return (
    <div className="min-h-screen bg-background">
      {(preparationMode || import.meta.env.VITE_IRB_INTAKE_MODE === "open") && <PlatformNotice />}
      <nav className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur">
        <div className="container flex min-h-16 flex-wrap gap-2 py-2 items-center justify-between">
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => setLocation("/")}>
            <Logo size={32} />
            <span className="font-display font-bold text-lg hidden sm:inline">{isAr ? "لوحة التحكم" : "Dashboard"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setLocation("/verify")}>
              <Search className="h-3.5 w-3.5 me-1" /> {t("nav.verify")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setLocation("/resources")}>
              <BookOpen className="h-3.5 w-3.5 me-1" /> {t("nav.resources")}
            </Button>
            {(membership.data?.appointed || user?.role==="admin") && <Button variant="outline" size="sm" onClick={()=>setLocation("/reviews")}><Users className="me-2 h-4 w-4"/>{isAr?"اللجنة":"Committee"}</Button>}
            {user?.role === "admin" && (
              <Button variant="outline" size="sm" onClick={() => setLocation("/admin")}>
                {isAr ? "لوحة الإدارة" : "Admin Panel"}
              </Button>
            )}
            <Separator orientation="vertical" className="h-6" />
            <NotificationCenter />
            <LanguageToggle />
            <Button variant="ghost" size="sm" onClick={() => setLocation("/profile")} className="text-muted-foreground">
              <User className="h-3.5 w-3.5 me-1" /> {user?.name}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              title={t("nav.logout")}
              onClick={async () => { try { await logout(); window.location.href = "/"; } catch { toast.error(t("auth.networkError")); } }}
            >
              <LogOut className="h-3.5 w-3.5 me-1" /> {t("nav.logout")}
            </Button>
          </div>
        </div>
      </nav>

      <div className="container py-8 max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex flex-wrap gap-3 items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">{isAr ? "طلباتي" : "My Applications"}</h1>
            <p className="text-muted-foreground mt-1">{isAr ? "تتبع وإدارة طلبات IRB الخاصة بك في الوقت الفعلي" : "Track and manage your IRB applications in real-time"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5 me-1" /> {isAr ? "تحديث" : "Refresh"}
            </Button>
            <Button onClick={() => createApp.mutate()} disabled={createApp.isPending}>
              <Plus className="h-4 w-4 me-2" />
              {createApp.isPending ? (isAr ? "جاري الإنشاء..." : "Creating...") : (isAr ? "طلب جديد" : "New Application")}
            </Button>
            <Button variant="outline" onClick={() => setLocation("/chat-apply")}>
              <Sparkles className="h-4 w-4 me-2" />
              {isAr ? "طلب عبر مساعد الذكاء الاصطناعي" : "Chatbot AI Application"}
            </Button>
          </div>
        </div>

        {loadFailed && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border p-4">
          {isAr ? "تعذّر تحديث طلباتك. قد تكون القائمة غير مكتملة." : "Could not refresh your applications. This list may be incomplete."}
          <Button variant="outline" onClick={() => refetch()}>{isAr ? "إعادة المحاولة" : "Retry"}</Button>
        </div>}
        {/* Stats Cards */}
        {applications && applications.length > 0 && (
          <div className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-primary">{stats.total}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "إجمالي الطلبات" : "Total Applications"}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-emerald-600">{stats.approved}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "تمت الموافقة" : "Approved"}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-yellow-600">{stats.pending}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "قيد المراجعة" : "In Review"}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-blue-600">{stats.drafts}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "قيد التقدم" : "In Progress"}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-red-600">{stats.rejected}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "مرفوضة" : "Rejected"}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 text-center">
                <div className="text-2xl font-bold text-orange-700">{stats.retracted}</div>
                <div className="text-xs text-muted-foreground">{isAr ? "مسحوبة" : "Retracted"}</div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Search + filter chips — only when the user has any apps */}
        {applications && applications.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-3 mb-4">
            <div className="relative flex-1">
              <Search className="h-4 w-4 absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
              <Input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={isAr ? "ابحث بالعنوان، المحقق، IRB#..." : "Search by title, PI, IRB number, institution..."}
                className="ps-9"
                aria-label={isAr ? "البحث في الطلبات" : "Search applications"}
              />
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {[
                { key: "all", label: isAr ? "الكل" : "All", count: applications.length },
                { key: "active", label: isAr ? "نشطة" : "In review", count: stats.pending },
                { key: "approved", label: isAr ? "معتمدة" : "Approved", count: stats.approved },
                { key: "drafts", label: isAr ? "مسودات" : "Drafts", count: stats.drafts },
                { key: "rejected", label: isAr ? "مرفوضة" : "Rejected", count: stats.rejected },
                { key: "retracted", label: isAr ? "مسحوبة" : "Retracted", count: stats.retracted },
              ].map(b => (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => setFilterBucket(b.key as any)}
                  className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                    filterBucket === b.key
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background hover:bg-muted border-border text-muted-foreground"
                  }`}
                >
                  {b.label}
                  <span className="ms-1 opacity-60">{b.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Applications List */}
        {loadFailed && !applications ? null : appsLoading ? (
          <div className="grid gap-4">
            {[1, 2, 3].map(i => (
              <Card key={i} className="overflow-hidden">
                <CardContent className="py-5">
                  <div className="flex items-start gap-4 animate-pulse">
                    <div className="mt-1 shrink-0 h-5 w-5 rounded-full bg-muted" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-3/4 bg-muted rounded" />
                      <div className="flex gap-2">
                        <div className="h-3 w-16 bg-muted rounded" />
                        <div className="h-3 w-24 bg-muted rounded" />
                        <div className="h-3 w-20 bg-muted rounded" />
                      </div>
                      <div className="h-2 w-full bg-muted/60 rounded mt-3" />
                    </div>
                    <div className="h-8 w-24 bg-muted rounded shrink-0" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : !applications?.length ? (
          <Card>
            <CardContent className="py-16 text-center">
              <FileText className="h-12 w-12 text-muted-foreground/50 mx-auto mb-4" />
              <h3 className="text-lg font-semibold mb-2">{isAr ? "لا توجد طلبات بعد" : "No Applications Yet"}</h3>
              <p className="text-muted-foreground mb-6">{isAr ? "أنشئ مسودة لإعداد طلبك الأول." : "Create a draft to prepare your first application."}</p>
              <Button onClick={() => createApp.mutate()} disabled={createApp.isPending}>
                <Plus className="h-4 w-4 me-2" /> {isAr ? "إنشاء طلب" : "Create Application"}
              </Button>
            </CardContent>
          </Card>
        ) : filteredApplications.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <Search className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="font-semibold mb-1">{isAr ? "لا نتائج مطابقة" : "No matches"}</h3>
              <p className="text-sm text-muted-foreground mb-4">
                {searchQuery
                  ? (isAr ? `لا توجد طلبات مطابقة لـ "${searchQuery}".` : `No applications match "${searchQuery}".`)
                  : (isAr ? "لا توجد طلبات في هذه الفئة." : "No applications in this filter.")}
              </p>
              <Button variant="outline" size="sm" onClick={() => { setSearchQuery(""); setFilterBucket("all"); }}>
                {isAr ? "مسح الفلتر" : "Clear filters"}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {filteredApplications.map((app) => (
              <Card key={app.id} className="hover:shadow-md transition-shadow group">
                <CardContent className="py-5">
                  <div className="flex items-start gap-4">
                    <div className="mt-1 shrink-0">{unverified(app) ? <AlertTriangle className="size-5 text-amber-600" /> : getStatusIcon(app.status)}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row items-start justify-between gap-4 mb-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <h3 className="min-w-0 font-semibold text-base [overflow-wrap:anywhere]">
                              <bdi>{app.researchTitle || `${isAr ? "طلب" : "Application"} #${app.id}`}</bdi>
                            </h3>
                            {app.recordedDecision && app.irbNumber && (
                              <Badge variant="outline" className="font-mono text-xs border-primary text-primary max-w-full whitespace-normal break-all"><bdi dir="ltr">{app.irbNumber}</bdi></Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {unverified(app)
                              ? <Badge variant="outline">{isAr ? "يلزم التحقق من السجل" : "Record needs verification"}</Badge>
                              : app.status === "submitted"
                                ? <Badge variant="outline">{app.submittedAt ? (isAr ? "قُدّم للمراجعة" : "Submitted for review") : getPhaseLabel(app.status)}</Badge>
                                : <Badge className={`text-xs ${STATUS_COLORS[app.status as ApplicationStatus] || "bg-gray-100 text-gray-700"}`}>
                                    {getPhaseLabel(app.status)}
                                  </Badge>}
                            {app.researchType && (
                              <span className="text-xs text-muted-foreground">
                                {researchTypeLabel(app.researchType as ResearchType, isAr)}
                              </span>
                            )}
                            <span className="text-xs text-muted-foreground">
                              {isAr ? "أُنشئ" : "Created"} {new Date(app.createdAt).toLocaleDateString(isAr ? "ar-SA" : "en-US")}
                            </span>
                            {app.submissionCount > 1 && (
                              <Badge variant="outline" className="text-xs">{isAr ? `المحاولة #${app.submissionCount}` : `Attempt #${app.submissionCount}`}</Badge>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap sm:flex-col sm:items-end gap-2">
                          {getActionButton(app)}
                          {preparationMode && canEditApplication(app) && !app.submittedAt && app.status !== "submitted" && (
                            <Button variant="outline" size="sm" onClick={() => setLocation(`/apply/${app.id}/submit`)}>
                              {isAr ? "المراجعة والإيصالات" : "Review and receipts"}
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Phase Tracker */}
                      {!["approved", "rejected", "permanently_rejected", "retracted"].includes(app.status) && <div className="mt-3">
                        <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                          <span className="font-medium">{unverified(app) ? (isAr ? "يرجى مراجعة الدعم" : "Contact support") : app.status === "submitted" && app.submittedAt ? (isAr ? "تم استلام الطلب" : "Application received") : getPhaseLabel(app.status)}</span>
                          <span>{unverified(app) ? 0 : getStatusProgress(app.status)}%</span>
                        </div>
                        <Progress value={unverified(app) ? 0 : getStatusProgress(app.status)} className="h-1.5" />
                      </div>}

                      {/* AI Scores */}
                      {(app.stage1AiScore != null || app.stage2AiScore != null) && (
                        <div className="flex items-center gap-4 mt-3">
                          {app.stage1AiScore != null && (
                            <div className="flex items-center gap-1.5 text-xs">
                              <Brain className="h-3 w-3 text-primary" />
                              <span className="text-muted-foreground">{isAr ? "المرحلة 1:" : "Stage 1:"}</span>
                              <span className={`font-semibold ${app.stage1Passed ? "text-emerald-600" : "text-red-600"}`}>
                                {app.stage1AiScore}/100
                              </span>
                            </div>
                          )}
                          {app.stage2AiScore != null && (
                            <div className="flex items-center gap-1.5 text-xs">
                              <Brain className="h-3 w-3 text-primary" />
                              <span className="text-muted-foreground">{isAr ? "المرحلة 2:" : "Stage 2:"}</span>
                              <span className={`font-semibold ${app.stage2Passed ? "text-emerald-600" : "text-red-600"}`}>
                                {app.stage2AiScore}/100
                              </span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Status-specific messages */}
                      {applicantState(app) === "review" && (
                        <p className="mt-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
                          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                          <span>{promiseText(app.submittedAt, isAr)}</span>
                        </p>
                      )}
                      {(app.status === "rejected" || app.status === "resubmission_required") && (
                        <div className="mt-3 p-2.5 rounded-lg bg-orange-50 border border-orange-100 text-xs text-orange-700 flex items-center gap-2">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            <bdi>{app.rejectionReason || (isAr ? "يحتاج طلبك إلى مراجعة." : "Your application needs revision.")}</bdi>
                          </span>
                        </div>
                      )}
                      {app.recordedDecision === "approved" && (
                        <div className="mt-3 p-2.5 rounded-lg bg-emerald-50 border border-emerald-100 text-xs text-emerald-700 flex items-center gap-2">
                          <CheckCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {isAr ? "تمت الموافقة في" : "Approved on"} {app.approvedAt ? new Date(app.approvedAt).toLocaleDateString(isAr ? "ar-SA" : "en-US") : "N/A"}.
                            {app.irbNumber && ` ${isAr ? "الشهادة:" : "Certificate:"} ${app.irbNumber}`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Quick Links */}
        <div className="mt-8 grid sm:grid-cols-3 gap-4">
          <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setLocation("/verify")}>
            <CardContent className="py-4 flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                <Search className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="font-medium text-sm">{t("nav.verify")}</p>
                <p className="text-xs text-muted-foreground">{isAr ? "تحقق من صحة الشهادة" : "Check certificate authenticity"}</p>
              </div>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setLocation("/resources")}>
            <CardContent className="py-4 flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                <BookOpen className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="font-medium text-sm">{t("nav.resources")}</p>
                <p className="text-xs text-muted-foreground">{isAr ? "النماذج والإرشادات" : "Templates & guidelines"}</p>
              </div>
            </CardContent>
          </Card>
          <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => setLocation("/support")}>
            <CardContent className="py-4 flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                <MessageSquare className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="font-medium text-sm">{t("nav.support")}</p>
                <p className="text-xs text-muted-foreground">{isAr ? "احصل على مساعدة أو أبلغ عن مشكلة" : "Get help or report issues"}</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
