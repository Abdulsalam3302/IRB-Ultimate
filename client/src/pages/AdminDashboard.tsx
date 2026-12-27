import { PrivilegedMembers } from "@/components/PrivilegedMembers";
import { isInstitutionTicket } from "@shared/institutions";
import { AppealQueue, AppointmentForm, AppointmentSearch, levelLabel, type AppointmentTarget } from "@/components/Governance";
import { DecisionLog } from "@/components/DecisionLog";
import { CorrectAction, ReopenAction, WithdrawAction } from "@/components/RecordActions";
import { WaitingList } from "@/components/WaitingList";
import { useCommittees } from "@/lib/committees";
import { OperationsOverview, OwnerOversight, PageNavigation, ReadError } from "@/components/OwnerOversight";
import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { csvCell } from "@/lib/files";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { trpc } from "@/lib/trpc";
import { useLocation } from "wouter";
import { lazy, Suspense, useState, useMemo, type ComponentType } from "react";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { NotificationCenter } from "@/components/NotificationCenter";
import { LanguageToggle } from "@/components/LanguageToggle";
import { Shield, ArrowLeft, FileText, CheckCircle, XCircle, UserPlus, Eye, Loader2, Activity, AlertTriangle, Download, EyeOff, RefreshCw, Filter, MessageSquare, LogOut, ChevronDown } from "lucide-react";
import { Logo } from "@/components/design/Logo";
import { OwnerStatistics } from "@/components/OwnerStatistics";
import { AiSwarmConsole } from "@/components/AiSwarmConsole";
import { canEditApplication } from "@shared/applicationWorkflow";
import { STATUS_LABELS, STATUS_COLORS } from "@shared/types";
import type { ApplicationStatus } from "@shared/types";

// The institutions screen is its own chunk, and its tab shows only when present.
const institutionScreens = import.meta.glob<{ InstitutionsAdmin: ComponentType }>("../components/InstitutionsAdmin.tsx");
const loadInstitutions = Object.values(institutionScreens).at(0);
const InstitutionsAdmin = loadInstitutions && lazy(() => loadInstitutions().then(module => ({ default: module.InstitutionsAdmin })));

export default function AdminDashboard() {
  const { user, isAuthenticated, logout, loading } = useAuth();
  const [, setLocation] = useLocation();
  const { t, lang } = useT();
  const isAr = lang === "ar";
  const needsMfa = Boolean(user?.staffMfaRequired && user.authLevel !== "aal2");
  const isOwner = user?.isOwner === true;
  const [section, setSection] = useState("now");
  const [initialFilter, setInitialFilter] = useState("all");
  const l = (en: string, arabic: string) => isAr ? arabic : en;
  const open = (tab: string) => { setInitialFilter("all"); setSection(tab); };
  const main = [
    ["now", l("Needs action", "يحتاج إلى إجراء")],
    ["decisions", l("Decisions", "القرارات")],
    ["applications", l("Applications", "الطلبات")],
    ...(InstitutionsAdmin ? [["institutions", l("Institutions", "المؤسسات")]] : []),
    ["committee", l("Committee", "اللجنة")],
  ];
  const more = [
    ["appeals", l("Appeals", "التظلمات")],
    ["users", l("Users", "المستخدمون")],
    ["tickets", t("admin.tickets")],
    ["overview", l("Overview", "نظرة عامة")],
    ...(isOwner ? [["oversight", l("Audit and safety", "التدقيق والسلامة")], ["aiswarm", l("AI Swarm", "سرب الذكاء")], ["statistics", t("nav.statistics")]] : []),
  ];
  const extra = more.find(([key]) => key === section);
  if (loading) return <div className="grid min-h-screen place-items-center" role="status"><Loader2 className="size-6 animate-spin"/></div>;

  if (!isAuthenticated || user?.role !== "admin") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md"><CardContent className="py-8 text-center">
          <Shield className="h-12 w-12 text-destructive mx-auto mb-4" />
          <h2 className="text-xl font-bold mb-2">{isAr ? "الوصول مرفوض" : "Access Denied"}</h2>
          <p className="text-muted-foreground mb-4">{isAr ? "يتطلب صلاحية المسؤول." : "Admin access required."}</p>
          <div className="flex items-center justify-center gap-2">
            <Button onClick={() => setLocation("/dashboard")}>{isAr ? "الذهاب للوحة التحكم" : "Go to Dashboard"}</Button>
            {isAuthenticated && (
              <Button
                variant="outline"
                onClick={async () => { try { await logout(); window.location.href = "/"; } catch { toast.error(t("auth.networkError")); } }}
              >
                <LogOut className="h-4 w-4 me-1" /> {t("nav.logout")}
              </Button>
            )}
          </div>
        </CardContent></Card>
      </div>
    );
  }

  if (needsMfa) return <StaffMfaNotice />;

  return (
    <div className="min-h-screen bg-background">
      <nav className="lg:sticky top-0 z-50 border-b bg-background/95 backdrop-blur">
        <div className="container flex flex-wrap min-h-16 gap-2 py-2 items-center justify-between">
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => setLocation("/")}>
            <Logo size={32} />
            <span className="font-display font-bold text-lg hidden sm:inline">{isAr ? "إدارة IRB" : "IRB Admin"}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {isOwner && (
              <Button variant="outline" size="sm" onClick={() => setLocation("/admin/observability")}>
                <Activity className="h-4 w-4 me-1" /> {isAr ? "الخدمات" : "Services"}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setLocation("/reviews")}>{isAr ? "صفحة اللجنة" : "Committee page"}</Button>
            <Button variant="outline" size="sm" onClick={() => setLocation("/admin/email")}>{isAr ? "البريد" : "Email"}</Button>
            <Button variant="ghost" size="sm" onClick={() => setLocation("/dashboard")}>
              <ArrowLeft className="h-4 w-4 me-1 rtl:rotate-180" /> {isAr ? "لوحة المستخدم" : "User Dashboard"}
            </Button>
            <Separator orientation="vertical" className="h-6" />
            <NotificationCenter />
            <LanguageToggle />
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

      <main className="container py-6">
        <h1 className="mb-4 text-2xl font-bold">{l("Administration", "الإدارة")}</h1>
        <Tabs value={section} onValueChange={open} dir={isAr ? "rtl" : "ltr"} className="gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <TabsList className="h-auto w-fit max-w-full flex-wrap justify-start [&>button]:min-h-10">
              {main.map(([key, label]) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}
              {extra && <TabsTrigger value={extra[0]}>{extra[1]}</TabsTrigger>}
            </TabsList>
            <DropdownMenu dir={isAr ? "rtl" : "ltr"}>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="min-h-10" data-admin-more>{l("More", "المزيد")}<ChevronDown aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {more.map(([key, label]) => <DropdownMenuItem key={key} data-section={key} onSelect={() => open(key)}>{label}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <TabsContent value="now"><ActionNow open={open} /></TabsContent>
          <TabsContent value="decisions"><DecisionLog /></TabsContent>
          <TabsContent value="applications"><ApplicationsTab key={initialFilter} initialFilter={initialFilter} /></TabsContent>
          {InstitutionsAdmin && <TabsContent value="institutions"><Suspense fallback={<Loader2 aria-hidden className="size-6 animate-spin" />}><InstitutionsAdmin /></Suspense></TabsContent>}
          <TabsContent value="committee"><CommitteeTab />{!isOwner && <PrivilegedMembers />}</TabsContent>
          <TabsContent value="appeals"><AppealQueue /></TabsContent>
          <TabsContent value="overview"><OperationsOverview open={open} filter={status => { setInitialFilter(status); setSection("applications"); }} /></TabsContent>
          <TabsContent value="tickets"><SupportTicketsTab /></TabsContent>
          {isOwner && <TabsContent value="oversight"><OwnerOversight safety={<SafetyTab />} /></TabsContent>}
          <TabsContent value="users"><UsersTab owner={isOwner} /></TabsContent>
          {isOwner && <TabsContent value="aiswarm"><AiSwarmConsole /></TabsContent>}
          {isOwner && <TabsContent value="statistics"><OwnerStatistics /></TabsContent>}
        </Tabs>
      </main>
    </div>
  );
}

/** First thing an administrator sees: what is waiting, and nothing else. */
function ActionNow({ open }: { open: (section: string) => void }) {
  const isAr = useT().lang === "ar";
  const l = (en: string, arabic: string) => isAr ? arabic : en;
  const work = trpc.admin.operations.useQuery(undefined, { refetchInterval: 60_000 });
  const committees = useCommittees(!!InstitutionsAdmin);
  const joining = committees.data?.filter(row => row.status === "pending").length ?? 0;
  const items = ([
    ["institutions", l("Institutions asking to join", "مؤسسات تطلب الانضمام"), joining],
    ["appeals", l("Appeals", "تظلمات"), work.data?.appeals ?? 0],
    ["tickets", l("Support messages", "رسائل الدعم"), work.data?.tickets ?? 0],
  ] as const).filter(([, , count]) => count > 0);
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {work.isError && <ReadError retry={() => void work.refetch()} />}
      {items.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={l("Also needs you", "يحتاج إليك أيضًا")}>
          {items.map(([key, label, count]) => (
            <li key={key}><Button variant="outline" className="min-h-11 h-auto whitespace-normal" onClick={() => open(key)}>
              {label}<strong className="tabular-nums text-primary">{count}</strong>
            </Button></li>
          ))}
        </ul>
      )}
      <WaitingList admin />
    </div>
  );
}

// ─── Safety tab — NCBE adverse-event queue + amendment decisions ────────────
function SafetyTab() {
  const { lang } = useT();
  const isAr = lang === "ar";
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();

  const [openOnly, setOpenOnly] = useState(true);
  const [aePages, setAePages] = useState<number[]>([]);
  const [amPages, setAmPages] = useState<number[]>([]);
  const aeQuery = trpc.adverseEvents.all.useQuery({ openOnly, before: aePages.at(-1) });
  const amQuery = trpc.amendments.all.useQuery({ openOnly, before: amPages.at(-1) });
  const aes = aeQuery.data?.slice(0, 25);
  const ams = amQuery.data?.slice(0, 25);
  const [aeNotes, setAeNotes] = useState<Record<number, string>>({});
  const [amNotes, setAmNotes] = useState<Record<number, string>>({});

  const updateAe = trpc.adverseEvents.adminUpdate.useMutation({
    onSuccess: () => {
      toast.success(isAr ? "تم تحديث الحدث." : "Adverse event updated.");
      utils.adverseEvents.all.invalidate();
      utils.admin.auditPage.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const decideAm = trpc.amendments.adminDecide.useMutation({
    onSuccess: () => {
      toast.success(isAr ? "تم تسجيل القرار." : "Decision recorded.");
      utils.amendments.all.invalidate();
      utils.admin.auditPage.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const severityBadge: Record<string, string> = {
    mild: "bg-emerald-100 text-emerald-700",
    moderate: "bg-yellow-100 text-yellow-700",
    serious: "bg-orange-100 text-orange-700",
    life_threatening: "bg-red-100 text-red-700",
    fatal: "bg-red-200 text-red-900",
  };

  return (
    <div className="space-y-6">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={openOnly} onChange={e => {
          setOpenOnly(e.target.checked); setAePages([]); setAmPages([]);
        }} />
        {isAr ? "إظهار الأحداث المفتوحة والتعديلات المعلّقة فقط" : "Only open events and pending amendments"}
      </label>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-orange-500" /> {isAr ? "الأحداث السلبية" : "Adverse Events"}
          </CardTitle>
          <CardDescription>
            {isAr ? "الأحداث المُبلَّغ عنها مرتبة من الأحدث إلى الأقدم." : "Reported events, newest first."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {aeQuery.isError ? <ReadError retry={aeQuery.refetch} /> : aeQuery.isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : !aes || aes.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">{isAr ? "لا توجد أحداث سلبية." : "No matching events."}</p>
          ) : (
            <div className="space-y-4">
              {aes.map(ae => (
                <div key={ae.id} className="p-4 rounded-lg border space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className={`text-xs capitalize ${severityBadge[ae.severity] || ""}`}>{String(ae.severity).replace(/_/g, " ")}</Badge>
                    <Badge variant="outline" className="text-xs capitalize">{String(ae.status).replace(/_/g, " ")}</Badge>
                    <button className="text-xs text-primary hover:underline" onClick={() => setLocation(`/application/${ae.applicationId}`)}>
                      {isAr ? "طلب" : "Application"} #{ae.applicationId}
                    </button>
                    <span className="text-xs text-muted-foreground">
                      {isAr ? "حدث في" : "Occurred"}: {ae.occurredAt ? new Date(ae.occurredAt).toLocaleDateString() : "—"}
                    </span>
                  </div>
                  <p className="text-sm">{ae.description}</p>
                  {ae.actionTaken && <p className="text-xs text-muted-foreground">{isAr ? "الإجراء:" : "Action taken:"} {ae.actionTaken}</p>}
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <Input
                      className="text-sm"
                      aria-label={isAr ? "ملاحظات يراها مقدم الطلب" : "Notes visible to applicant"}
                      placeholder={isAr ? "ملاحظات يراها مقدم الطلب" : "Notes visible to applicant"}
                      maxLength={20000}
                      value={aeNotes[ae.id] ?? ae.adminNotes ?? ""}
                      onChange={(e) => setAeNotes(prev => ({ ...prev, [ae.id]: e.target.value }))}
                    />
                    <Select
                      value={ae.status}
                      disabled={updateAe.isPending}
                      onValueChange={(status) => updateAe.mutate({ id: ae.id, status: status as typeof ae.status, adminNotes: aeNotes[ae.id] ?? ae.adminNotes ?? undefined })}
                    >
                      <SelectTrigger aria-label={isAr ? "حالة الحدث" : "Event status"} className="w-full sm:w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["reported", "under_review", "acknowledged", "escalated", "closed"].map(s => (
                          <SelectItem key={s} value={s} className="capitalize">{s.replace(/_/g, " ")}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" disabled={updateAe.isPending || aeNotes[ae.id] === undefined || aeNotes[ae.id] === (ae.adminNotes ?? "")}
                      onClick={() => updateAe.mutate({ id: ae.id, adminNotes: aeNotes[ae.id] })}>
                      {isAr ? "حفظ الملاحظات" : "Save notes"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <PageNavigation pages={aePages} setPages={setAePages} next={aeQuery.data?.[25] ? aeQuery.data[24].id : null} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-blue-500" /> {isAr ? "تعديلات البروتوكول" : "Protocol Amendments"}
          </CardTitle>
          <CardDescription>
            {isAr ? "طلبات التعديل المقدمة على الدراسات — الموافقة أو الرفض." : "Amendment requests against studies — approve or reject."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {amQuery.isError ? <ReadError retry={amQuery.refetch} /> : amQuery.isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : !ams || ams.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">{isAr ? "لا توجد تعديلات." : "No matching amendments."}</p>
          ) : (
            <div className="space-y-4">
              {ams.map(am => (
                <div key={am.id} className="p-4 rounded-lg border space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-xs capitalize">{am.type}</Badge>
                    <Badge variant="outline" className="text-xs capitalize">{String(am.status).replace(/_/g, " ")}</Badge>
                    <button className="text-xs text-primary hover:underline" onClick={() => setLocation(`/application/${am.applicationId}`)}>
                      {isAr ? "طلب" : "Application"} #{am.applicationId}
                    </button>
                    <span className="text-xs text-muted-foreground">{new Date(am.createdAt).toLocaleDateString()}</span>
                  </div>
                  <p className="text-sm font-medium">{am.title}</p>
                  <p className="text-xs text-muted-foreground">{am.rationale}</p>
                  {["submitted", "under_review"].includes(am.status) && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <Input
                        className="text-sm"
                        aria-label={isAr ? "أسباب القرار التي يراها مقدم الطلب" : "Decision notes visible to applicant"}
                        placeholder={isAr ? "أسباب القرار التي يراها مقدم الطلب" : "Decision notes visible to applicant"}
                        maxLength={20000}
                        value={amNotes[am.id] ?? ""}
                        onChange={(e) => setAmNotes(prev => ({ ...prev, [am.id]: e.target.value }))}
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={decideAm.isPending}
                          onClick={() => decideAm.mutate({ id: am.id, decision: "approved", adminNotes: amNotes[am.id] || undefined })}
                        >
                          <CheckCircle className="h-3.5 w-3.5 me-1" /> {isAr ? "موافقة" : "Approve"}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={decideAm.isPending}
                          onClick={() => decideAm.mutate({ id: am.id, decision: "rejected", adminNotes: amNotes[am.id] || undefined })}
                        >
                          <XCircle className="h-3.5 w-3.5 me-1" /> {isAr ? "رفض" : "Reject"}
                        </Button>
                      </div>
                    </div>
                  )}
                  {am.adminNotes && <p className="text-xs text-blue-700">{isAr ? "ملاحظات:" : "Notes:"} {am.adminNotes}</p>}
                </div>
              ))}
            </div>
          )}
          <PageNavigation pages={amPages} setPages={setAmPages} next={amQuery.data?.[25] ? amQuery.data[24].id : null} />
        </CardContent>
      </Card>
    </div>
  );
}

function hasUnverifiedDecision(app: {status:string, recordedDecision?:string | null}) {
  return ["approved","rejected","permanently_rejected","retracted"].includes(app.status) && !app.recordedDecision;
}

function ApplicationsTab({initialFilter}: {initialFilter:string}) {
  const { data: apps, isLoading, isError, refetch } = trpc.admin.allApplications.useQuery();
  const { data: members } = trpc.admin.allCommitteeMembers.useQuery();

  const [assignMemberId, setAssignMemberId] = useState("");
  const [, setLocation] = useLocation();
  const { lang } = useT();
  const isAr = lang === "ar";

  const manualAssign = trpc.admin.manualAssign.useMutation({
    onSuccess: () => {
      toast.success(isAr ? "تم تعيين عضو اللجنة." : "Committee member assigned.");
      setAssignMemberId("");
      refetch();
    },
    onError: (e) => toast.error(e.message),
  });

  const hideApp = trpc.admin.hideApplication.useMutation({
    onSuccess: () => { toast.success(isAr ? "تم إخفاء الطلب." : "Application hidden."); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  const [statusFilter, setStatusFilter] = useState(initialFilter);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(25);
  const [hideReason, setHideReason] = useState("");

  const filteredApps = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (apps ?? []).filter(a => {
      if (term && ![a.id, a.irbNumber, a.researchTitle, a.applicantName, a.applicantEmail].some(x => String(x ?? "").toLowerCase().includes(term))) return false;
      if (statusFilter === "preparing") return !a.submittedAt && canEditApplication(a) && a.status !== "resubmission_required";
      if (statusFilter === "revisions") return a.status === "resubmission_required" || Boolean(a.submittedAt && canEditApplication(a));
      if (statusFilter === "waiting") return a.awaitingDecision;
      if (statusFilter === "unverified") return hasUnverifiedDecision(a);
      if (statusFilter.startsWith("valid_")) return a.recordedDecision === statusFilter.slice(6);
      return statusFilter === "all" || a.status === statusFilter;
    });
  }, [apps, statusFilter, query]);
  if (isError) return <ReadError retry={refetch} />;

  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-lg font-semibold">{isAr ? `جميع الطلبات (${filteredApps.length})` : `All Applications (${filteredApps.length})`}</h2>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onValueChange={value=>{setLimit(25);setStatusFilter(value);}}>
            <SelectTrigger className="w-[180px] h-8 text-xs">
              <Filter className="h-3 w-3 me-1" />
              <SelectValue placeholder={isAr ? "تصفية" : "Filter"} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{isAr ? "الكل" : "All"}</SelectItem>
              <SelectItem value="preparing">{isAr?"المسودات قيد الإعداد":"All drafts in progress"}</SelectItem>
              <SelectItem value="revisions">{isAr?"معادة للتعديل":"Returned for revision"}</SelectItem>
              <SelectItem value="waiting">{isAr?"بانتظار القرار":"Awaiting decision"}</SelectItem>
              <SelectItem value="valid_approved">{isAr?"الموافقات الموثقة":"Signed approvals"}</SelectItem>
              <SelectItem value="valid_rejected">{isAr?"الرفض الموثق":"Signed rejections"}</SelectItem>
              <SelectItem value="valid_retracted">{isAr?"السحب الموثق":"Signed retractions"}</SelectItem>
              <SelectItem value="unverified">{isAr?"توثيق غير مكتمل":"Missing decision evidence"}</SelectItem>
              <SelectItem value="draft">{isAr ? "مسودة" : "Draft"}</SelectItem>
              <SelectItem value="under_review">{isAr ? "قيد المراجعة" : "Under Review"}</SelectItem>
              <SelectItem value="pending_admin">{isAr ? "بانتظار الإدارة" : "Pending Admin"}</SelectItem>
              <SelectItem value="approved">{isAr ? "معتمد" : "Approved"}</SelectItem>
              <SelectItem value="rejected">{isAr ? "مرفوض" : "Rejected"}</SelectItem>
              <SelectItem value="retracted">{isAr ? "مسحوب" : "Retracted"}</SelectItem>
              <SelectItem value="hidden">{isAr ? "مخفي" : "Hidden"}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Input aria-label={isAr?"البحث في الطلبات":"Search applications"} value={query}
        onChange={e=>{setLimit(25);setQuery(e.target.value);}} placeholder={isAr?"ابحث بالرقم، العنوان، الاسم أو البريد":"Search by number, title, name or email"} />
      {!filteredApps.length && <p role="status">{isAr?"لا توجد نتائج مطابقة.":"No matching applications."}</p>}
      {filteredApps.slice(0,limit).map((app: any) => (
        <Card key={app.id} className={`hover:shadow-sm transition-shadow ${(app.proceedDespiteStage1 || app.proceedDespiteStage2) ? 'border-red-300 dark:border-red-800 bg-red-50/30 dark:bg-red-950/10' : ''}`}>
          <CardContent className="py-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  {(app.proceedDespiteStage1 || app.proceedDespiteStage2) && (
                    <Badge className="bg-red-600 text-white text-xs animate-pulse">
                      <AlertTriangle className="h-3 w-3 me-1" /> RED FLAG
                    </Badge>
                  )}
                  <span className="font-semibold text-sm">{app.researchTitle || `${isAr ? "طلب" : "Application"} #${app.id}`}</span>
                  {app.irbNumber && <Badge variant="outline" className="font-mono text-xs">{app.irbNumber}</Badge>}
                </div>
                <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                  {hasUnverifiedDecision(app) ? (
                    <Badge variant="destructive" className="text-xs">
                      <AlertTriangle className="h-3 w-3 me-1" />
                      {isAr ? "قرار غير موثق • راجع مستندات القرار" : "Unverified decision • Check supporting records"}
                    </Badge>
                  ) : (
                    <Badge className={`text-xs ${STATUS_COLORS[app.status as ApplicationStatus] || ""}`}>
                      {STATUS_LABELS[app.status as ApplicationStatus] || app.status}
                    </Badge>
                  )}
                  <span>{app.applicantName} ({app.applicantEmail})</span>
                  <span>•</span>
                  <span>{new Date(app.createdAt).toLocaleDateString(isAr ? "ar-SA" : "en-US")}</span>
                  {app.stage1AiScore !== null && (
                    <span className={`font-medium ${app.stage1AiScore >= 90 ? 'text-emerald-700' : app.stage1AiScore >= 70 ? 'text-emerald-600' : app.stage1AiScore >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                      AI1: {app.stage1AiScore}
                    </span>
                  )}
                  {app.stage2AiScore !== null && (
                    <span className={`font-medium ${app.stage2AiScore >= 90 ? 'text-emerald-700' : app.stage2AiScore >= 70 ? 'text-emerald-600' : app.stage2AiScore >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                      AI2: {app.stage2AiScore}
                    </span>
                  )}
                </div>
                {(app.proceedDespiteStage1 || app.proceedDespiteStage2) && (
                  <div className="mt-1 text-xs text-red-600 dark:text-red-400">
                    {app.proceedDespiteStage1 && <span className="me-3">⚠ Bypassed Stage 1 AI: "{app.proceedDespiteStage1Reason?.substring(0, 80)}..."</span>}
                    {app.proceedDespiteStage2 && <span>⚠ Bypassed Stage 2 AI: "{app.proceedDespiteStage2Reason?.substring(0, 80)}..."</span>}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" aria-label={`${isAr ? "عرض الطلب" : "Open application"} #${app.id}`} onClick={() => setLocation(`/application/${app.id}`)}>
                  <Eye className="h-3 w-3" />
                </Button>

                {app.awaitingDecision && ["under_review","pending_admin"].includes(app.status) && (
                  <Button size="sm" onClick={()=>setLocation(`/review/${app.id}`)}>{isAr?"راجع وقرّر":"Review and decide"}</Button>
                )}
                {app.awaitingDecision && (app.status === "under_review" || app.status === "pending_admin") && members && (
                  <Dialog onOpenChange={()=>setAssignMemberId("")}>
                    <DialogTrigger asChild>
                      <Button size="sm" variant="outline"><UserPlus className="h-3 w-3 me-1" /> {isAr ? "تعيين" : "Assign"}</Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>{isAr ? "تعيين يدوي" : "Manual Assignment"}</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 pt-2">
                        <Select value={assignMemberId} onValueChange={setAssignMemberId}>
                          <SelectTrigger><SelectValue placeholder={isAr ? "اختر عضو" : "Select member"} /></SelectTrigger>
                          <SelectContent>
                            {members.filter((m: any) => m.isActive && m.isQualified && m.userId !== app.applicantId).map((m: any) => (
                              <SelectItem key={m.id} value={String(m.id)}>{m.userName} — {m.specialization || (isAr ? "عام" : "General")}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          className="w-full"
                          onClick={() => manualAssign.mutate({ applicationId: app.id, round: app.submissionCount, committeeMemberId: parseInt(assignMemberId) })}
                          disabled={!assignMemberId || manualAssign.isPending}
                        >
                          {isAr ? "تعيين العضو" : "Assign Member"}
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                )}

                {app.recordedDecision === "approved" && <WithdrawAction id={app.id} irbNumber={app.irbNumber} onDone={() => void refetch()} />}
                {["approved", "retracted"].includes(app.recordedDecision) && <CorrectAction id={app.id} />}
                {app.recordedDecision === "rejected" && <ReopenAction id={app.id} />}

                {!app.submittedAt && !app.irbNumber && ["draft","declaration_pending","stage1_pending","stage1_failed","stage2_pending","stage2_failed","submitted"].includes(app.status) && (
                  <Dialog onOpenChange={()=>setHideReason("")}>
                    <DialogTrigger asChild>
                      <Button aria-label={isAr?"أرشفة المسودة":"Archive draft"} size="sm" variant="ghost" className="text-muted-foreground">
                        <EyeOff className="h-3 w-3" />
                      </Button>
                    </DialogTrigger>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>{isAr ? "أرشفة المسودة" : "Archive draft"}</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 pt-2">
                        <p className="text-sm text-muted-foreground">
                          {isAr ? "ستُؤرشف هذه المسودة غير المقدمة مع حفظ سبب الأرشفة." : "Archive this unsubmitted draft with a recorded reason."}
                        </p>
                        <div className="space-y-2">
                          <Label>{isAr ? "السبب (١٠ أحرف على الأقل)" : "Reason (at least 10 characters)"}</Label>
                          <Textarea maxLength={2000} value={hideReason} onChange={(e) => setHideReason(e.target.value)} />
                        </div>
                        <Button
                          className="w-full" variant="outline"
                          onClick={() => { hideApp.mutate({ applicationId: app.id, reason: hideReason }); setHideReason(""); }}
                          disabled={hideReason.trim().length < 10 || hideApp.isPending}
                        >
                          <EyeOff className="h-4 w-4 me-2" /> {isAr ? "إخفاء" : "Hide"}
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                )}


              </div>
            </div>
          </CardContent>
        </Card>
      ))}

      {(!apps || apps.length === 0) && (
        <Card><CardContent className="py-12 text-center text-muted-foreground">{isAr ? "لا توجد طلبات بعد." : "No applications yet."}</CardContent></Card>
      )}
      {filteredApps.length>limit && <Button variant="outline" onClick={()=>setLimit(v=>v+25)}>{isAr?"عرض المزيد":"Load more"}</Button>}
    </div>
  );
}

function RoleDialog({ person, close }: {person:AppointmentTarget | null; close:()=>void}) {
  const isAr = useT().lang === "ar";
  return <Dialog open={!!person} onOpenChange={open => {if (!open) close()}}>
    {person && <DialogContent dir={isAr?"rtl":"ltr"} className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{isAr?"تغيير الدور":"Change role"}</DialogTitle></DialogHeader>
      <AppointmentForm key={person.id} person={person} admin done={close}/>
    </DialogContent>}
  </Dialog>;
}

function CommitteeTab() {
  const { data: members, isLoading, isError, refetch } = trpc.admin.allCommitteeMembers.useQuery();
  const [target, setTarget] = useState<AppointmentTarget | null>(null);
  const { lang } = useT();
  const isAr = lang === "ar";
  const active = members?.filter(m => m.isActive) ?? [];

  return (
    <div className="space-y-6">
      <RoleDialog person={target} close={()=>setTarget(null)} />
      <AppointmentSearch admin />
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{isAr ? `أعضاء اللجنة (${active.length})` : `Committee Members (${active.length})`}</CardTitle>
        </CardHeader>
        <CardContent>
          {isError ? <ReadError retry={()=>void refetch()} /> : isLoading ? <Loader2 className="animate-spin" /> : active.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">{isAr ? "لا يوجد أعضاء لجنة بعد." : "No committee members yet."}</p>
          ) : (
            <div className="space-y-3">
              {active.map(m => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border break-words">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{m.title ? `${m.title} ` : ""}{m.userName || "Unknown"}</span>
                      {m.isQualified && <Badge>{levelLabel(m.isSenior ? "senior" : "committee",isAr)}</Badge>}
                      {(!m.isQualified) && <Badge variant="outline" className="text-xs">{isAr ? "يحتاج تعييناً موثقاً" : "Appointment required"}</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                      {m.specialization && <span>{m.specialization}</span>}
                      {m.institution && <span>{m.institution}</span>}
                      <span>{m.userEmail}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-2 text-xs text-muted-foreground">
                      <span>{isAr ? "معين:" : "Assigned:"} <strong>{m.totalAssignments}</strong></span>
                      <span>{isAr ? "استجاب:" : "Responded:"} <strong>{m.totalResponses}</strong></span>
                      <span>{isAr ? "وافق:" : "Approved:"} <strong className="text-emerald-600">{m.totalApprovals}</strong></span>
                      <span>{isAr ? "رفض:" : "Rejected:"} <strong className="text-red-600">{m.totalRejections}</strong></span>
                      {(m.averageResponseTimeMs ?? 0) > 0 && (
                        <span>{isAr ? "متوسط الاستجابة:" : "Avg Response:"} <strong>{Math.round((m.averageResponseTimeMs ?? 0) / 3600000)}h</strong></span>
                      )}
                    </div>
                  </div>
                  {m.userRole === "user" && (
                    <Button size="sm" variant="outline"
                      onClick={() => setTarget({
                        id: m.userId, name: m.userName, email: m.userEmail, role: m.userRole,
                        seat: m.id, isSenior: m.isSenior, isQualified: m.isQualified,
                      })}>
                      {isAr ? "تغيير الدور" : "Change role"}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

type AdminTarget = { id: number; memberNumber: number; name: string | null; email: string | null };

function RevokeAdministratorDialog({ target, close }: {target: AdminTarget; close: () => void}) {
  const { lang } = useT();
  const ar = lang === "ar";
  const utils = trpc.useUtils();
  const [confirm, setConfirm] = useState("");
  const expected = `REVOKE-${target.memberNumber}`;
  const revoke = trpc.admin.revokeAdministrator.useMutation({
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        utils.admin.allUsers.invalidate(),
        utils.admin.allCommitteeMembers.invalidate(),
        utils.admin.operations.invalidate(),
        utils.admin.auditPage.invalidate(),
        utils.governance.invalidate(),
      ]);
      toast.success(ar ? "أُزيلت صلاحيات الإدارة واللجنة. لا يزال حساب الباحث متاحاً." : "Staff access removed. The applicant account is preserved.");
      close();
    },
    onError: () => void utils.admin.allUsers.invalidate(),
  });
  return <Dialog open onOpenChange={open => { if (!open && !revoke.isPending) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto" dir={ar ? "rtl" : "ltr"}>
      <DialogHeader><DialogTitle>{ar ? "سحب صلاحيات الإدارة" : "Remove administrator access"}</DialogTitle></DialogHeader>
      <p className="break-words font-semibold"><bdi>#{target.memberNumber}</bdi> · {target.name} · <bdi>{target.email}</bdi></p>
      <p className="text-sm text-muted-foreground">{ar
        ? "سيعود الحساب إلى دور مقدّم طلب، وتنتهي جلساته وعضويته في اللجنة وتكليفاته المعلقة. تبقى الطلبات والتوصيات السابقة محفوظة. لا يمكن إعادة منح صلاحيات الإدارة من هذه الصفحة."
        : "The account returns to applicant access. All sessions, committee appointments and pending assignments end. Existing applications and recorded recommendations are preserved. You cannot restore administrator privileges from this page."}</p>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (confirm === expected && !revoke.isPending) {
          revoke.mutate({userId: target.id, memberNumber: target.memberNumber, confirm});
        }
      }}>
        <label className="text-sm font-medium">
          {ar ? "للتأكيد اكتب" : "Type to confirm"} <bdi className="font-mono">{expected}</bdi>
          <Input dir="ltr" autoComplete="off" autoCapitalize="off" spellCheck={false} name="confirmRevoke" value={confirm}
            onChange={e => setConfirm(e.currentTarget.value)} required disabled={revoke.isPending} />
        </label>
        {revoke.isError && <p role="alert" className="text-sm text-destructive">{ar
          ? "تعذر تأكيد التغيير. حدّث القائمة وتحقق من صلاحيات الحساب قبل المحاولة مجدداً."
          : "Could not confirm the change. Refresh and check this account’s access before retrying."}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={revoke.isPending} onClick={close}>{ar ? "إلغاء" : "Cancel"}</Button>
          <Button type="submit" variant="destructive" disabled={confirm !== expected || revoke.isPending}>
            {ar ? "تأكيد سحب الصلاحيات" : "Confirm removal"}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function UsersTab({owner}: {owner: boolean}) {
  const [adminTarget, setAdminTarget] = useState<AdminTarget | null>(null);
  const { data: allUsers, isLoading, isError, refetch } = trpc.admin.allUsers.useQuery();
  const [target, setTarget] = useState<AppointmentTarget | null>(null);
  const [search, setSearch] = useState("");
  const { lang } = useT();
  const isAr = lang === "ar";

  // Export the current user list to a real .xlsx (SpreadsheetML) the user can
  // open in Excel. Reflects any active search filter.
  const exportUsersExcel = () => {
    const rows = filteredUsers;
    const headers = ["ID", "Name", "Email", "Role", "Login Method", "Joined", "Last Login"];
    const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const cell = (v: unknown) => `<Cell><Data ss:Type="String">${esc(v)}</Data></Cell>`;
    const row = (cells: unknown[]) => `<Row>${cells.map(cell).join("")}</Row>`;
    const body = rows.map(u => row([
      u.memberNumber,
      u.name || "",
      u.email || "",
      u.isOwner ? "Owner" : levelLabel(u.level,isAr),
      u.loginMethod || "",
      u.createdAt ? new Date(u.createdAt).toISOString().slice(0, 10) : "",
      u.lastSignedIn ? new Date(u.lastSignedIn).toISOString().replace("T", " ").slice(0, 19) : "",
    ])).join("");
    const xml =
      `<?xml version="1.0"?>\n<?mso-application progid="Excel.Sheet"?>\n` +
      `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
      `<Worksheet ss:Name="Users"><Table>${row(headers)}${body}</Table></Worksheet></Workbook>`;
    const blob = new Blob(["﻿", xml], { type: "application/vnd.ms-excel;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `irb-users-${new Date().toISOString().slice(0, 10)}.xls`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const filteredUsers = useMemo(() => {
    if (!allUsers) return [];
    if (!search.trim()) return allUsers;
    const q = search.trim().toLowerCase();
    return allUsers.filter(u =>
      (u.name?.toLowerCase().includes(q)) ||
      (u.email?.toLowerCase().includes(q)) ||
      (u.level?.toLowerCase().includes(q) || levelLabel(u.level, isAr).toLowerCase().includes(q) || String(u.memberNumber).startsWith(q.replace(/^#/, "")))
    );
  }, [allUsers, search, isAr]);

  if (isError) return <ReadError retry={()=>void refetch()} />;
  if (isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return (
    <Card>
      {owner && adminTarget && <RevokeAdministratorDialog target={adminTarget} close={() => setAdminTarget(null)} />}
      <RoleDialog person={target} close={()=>setTarget(null)} />
      <CardHeader>
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div>
            <CardTitle className="text-lg">{isAr ? "إدارة المستخدمين" : "User Management"}</CardTitle>
            <CardDescription>{isAr ? `${allUsers?.length || 0} مستخدم مسجل` : `${allUsers?.length || 0} registered users`}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder={isAr ? "الاسم أو البريد أو الرقم أو الدور" : "Name, email, number or role"}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full sm:w-64"
            />
            <Button variant="outline" size="sm" onClick={exportUsersExcel} disabled={!filteredUsers.length}>
              <Download className="h-4 w-4 me-1" />
              {isAr ? "تصدير Excel" : "Export Excel"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="rounded-lg border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-start p-3 font-medium">{isAr ? "المعرف" : "ID"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "الاسم" : "Name"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "البريد الإلكتروني" : "Email"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "الدور" : "Role"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "إدارة الصلاحيات" : "Manage access"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "تاريخ التسجيل" : "Joined"}</th>
                <th className="text-start p-3 font-medium">{isAr ? "آخر دخول" : "Last Login"}</th>

              </tr>
            </thead>
            <tbody>
              {filteredUsers.map(u => (
                <tr key={u.id} className="border-t hover:bg-muted/20 transition-colors">
                  <td className="p-3 font-mono text-xs">{u.memberNumber ?? "—"}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary">
                        {(u.name || "?").charAt(0).toUpperCase()}
                      </div>
                      <span className="font-medium">{u.name || "—"}</span>
                    </div>
                  </td>
                  <td className="p-3 text-muted-foreground">{u.email || "—"}</td>
                  <td className="p-3">
                    <Badge
                      variant={u.isOwner ? "default" : u.role === "admin" ? "default" : "secondary"}
                      className={`text-xs ${u.isOwner ? "bg-forest-900 hover:bg-forest-900" : ""}`}
                    >
                      {u.isOwner ? (isAr ? "المالك" : "Owner") : levelLabel(u.level,isAr)}
                    </Badge>
                  </td>
                  <td className="p-3">
                    {owner && !u.isOwner && u.role === "admin" && u.memberNumber ? (
                      <Button variant="outline" size="sm" className="text-destructive" onClick={() => {
                        if (u.memberNumber) setAdminTarget({ id: u.id, memberNumber: u.memberNumber, name: u.name, email: u.email });
                      }}>
                        {isAr ? "سحب صلاحيات الإدارة" : "Remove admin access"}
                      </Button>
                    ) : u.isOwner || u.role !== "user" ? (
                      <span className="text-xs text-muted-foreground">{isAr ? "حساب محمي" : "Protected account"}</span>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => setTarget(u)}>
                        {isAr ? "تغيير الدور" : "Change role"}
                      </Button>
                    )}
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{new Date(u.createdAt).toLocaleDateString(isAr ? "ar-SA" : "en-US")}</td>
                  <td className="p-3 text-xs text-muted-foreground">{new Date(u.lastSignedIn).toLocaleString(isAr ? "ar-SA" : "en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredUsers.length === 0 && (
            <div className="text-center py-8 text-muted-foreground">
              {search ? (isAr ? "لا توجد نتائج للبحث." : "No users match your search.") : (isAr ? "لا يوجد مستخدمون بعد." : "No users yet.")}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SupportTicketsTab() {
  const { t, lang } = useT();
  const isAr = lang === "ar";
  const [institutionsOnly, setInstitutionsOnly] = useState(false);
  const { data: tickets, isLoading, isError, refetch } = trpc.admin.supportTickets.useQuery();
  const updateStatus = trpc.support.updateStatus.useMutation({
    onSuccess: () => { toast.success(isAr ? "تم تحديث التذكرة" : "Ticket updated"); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  const statusColor: Record<string, string> = {
    open: "bg-amber-100 text-amber-800",
    in_progress: "bg-blue-100 text-blue-800",
    resolved: "bg-emerald-100 text-emerald-800",
    closed: "bg-gray-100 text-gray-700",
  };

  if (isLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  if (isError) return <Button onClick={() => refetch()}>{isAr ? "تعذّر التحميل. أعد المحاولة" : "Could not load requests. Retry"}</Button>;
  const institutions = (tickets ?? []).filter(isInstitutionTicket);
  const list = institutionsOnly ? institutions : tickets ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-5 w-5" /> {t("admin.tickets")}
        </CardTitle>
        <CardDescription>
          {isAr ? "تحقّق من صفة ممثل الجهة قبل المتابعة. تغيير حالة التذكرة لا ينشئ شراكة." : "Verify each representative independently. Changing a ticket status grants no partnership or access."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <label className="inline-flex items-center gap-2 mb-5 text-sm font-medium">
          <input type="checkbox" checked={institutionsOnly} onChange={e => setInstitutionsOnly(e.target.checked)} />
          {isAr ? "طلبات المشاركة المؤسسية فقط" : "Institutional requests only"} ({institutions.length})
        </label>
        {list.length === 0 ? (
          <p className="text-center text-muted-foreground py-8">{isAr ? "لا توجد تذاكر بعد." : "No support tickets yet."}</p>
        ) : (
          <div className="space-y-4">
            {list.map((ticket) => (
              <div key={ticket.id} className="border rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    {isInstitutionTicket(ticket) && <Badge variant="outline">DIRB-{ticket.id} · {isAr ? "طلب مشاركة" : "Participation request"}</Badge>}
                    <div dir="auto" className="font-semibold break-all">{ticket.subject}</div>
                    <div className="text-sm text-muted-foreground">
                      <bdi>{ticket.name}</bdi> · <bdi className="break-all">{ticket.email}</bdi> · {ticket.category}
                      {isInstitutionTicket(ticket) && (
                        <a href={`mailto:${encodeURIComponent(ticket.email).replaceAll("%40", "@")}?subject=Digital%20IRB%20DIRB-${ticket.id}`} className="ms-2 underline">
                          {isAr ? "فتح مسودة رد" : "Draft a reply"}
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className={statusColor[ticket.status] || ""}>{ticket.status.replace(/_/g, " ")}</Badge>
                    <Select
                      value={ticket.status}
                      onValueChange={(v) => updateStatus.mutate({ id: ticket.id, status: v as any })}
                    >
                      <SelectTrigger className="w-[140px] h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">{isAr ? "مفتوحة" : "Open"}</SelectItem>
                        <SelectItem value="in_progress">{isAr ? "قيد المعالجة" : "In progress"}</SelectItem>
                        <SelectItem value="resolved">{isAr ? "محلولة" : "Resolved"}</SelectItem>
                        <SelectItem value="closed">{isAr ? "مغلقة" : "Closed"}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <p className="text-sm whitespace-pre-wrap">{ticket.message}</p>
                <div className="text-xs text-muted-foreground">
                  #{ticket.id} · {new Date(ticket.createdAt).toLocaleString(isAr ? "ar-SA" : "en-US")}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
