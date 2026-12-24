import { AppointmentSearch, SeniorQueues } from "@/components/Governance";
import { CommitteeWork, SeniorActionNotice } from "@/components/CommitteeWork";
import { CertificateRegister } from "@/components/CertificateRegister";
import { ChairWorkspace } from "@/components/ChairWorkspace";
import { ChairDecision } from "@/components/ChairDecision";
import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { useLocation, useSearch } from "wouter";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { Navbar } from "@/components/Navbar";
import { NotificationCenter } from "@/components/NotificationCenter";
import { CheckCircle, XCircle, Loader2, Eye, Timer } from "lucide-react";

export default function ReviewDashboard() {
  const { user, isAuthenticated, loading, error, refresh } = useAuth();
  const [, setLocation] = useLocation();
  const { lang } = useT();
  const isAr = lang === "ar";
  const profile = trpc.governance.profile.useQuery(undefined, { enabled: isAuthenticated, retry:false, gcTime: 0, refetchOnMount: "always" });
  const chair = user?.role === "admin" && user.isOwner === true && profile.isFetchedAfterMount &&
    profile.data?.level === "admin" && profile.data.chairWorkspace;
  const signingEnabled = !!profile.data?.appointed && profile.data.issuanceEnabled;
  const otherSigner = profile.isFetchedAfterMount && !profile.data?.chairWorkspace && signingEnabled && (
    (user?.role === "user" && profile.data?.level === "senior") ||
    (user?.role === "admin" && user.isOwner === false && profile.data?.level === "admin")
  );
  const authorized = isAuthenticated && !loading && !error && !profile.isError && (user?.role === "admin" || !!profile.data?.appointed);
  const senior = user?.role === "admin" || profile.data?.level==="senior";
  const [confirmed,setConfirmed] = useState<Record<number,boolean>>({});
  const needsMfa = Boolean(user?.staffMfaRequired && user.authLevel !== "aal2");

  const utils = trpc.useUtils();
  const search = useSearch();
  const openRegister = new URLSearchParams(search).get("tab") === "certificates";
  const [target, setTarget] = useState(() => Number(new URLSearchParams(search).get("assignment")));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  const options = { enabled: authorized && !needsMfa, retry: false, refetchInterval: 12_000, gcTime: 0 };
  const pending = trpc.review.myPendingReviews.useQuery(undefined, options);
  const history = trpc.review.myAllReviews.useQuery(undefined, options);
  useEffect(() => {
    if (!target || !pending.data || pending.isFetching) return;
    const assignment = document.getElementById("assignment-" + target);
    if (assignment) {
      assignment.focus({ preventScroll: true });
      assignment.scrollIntoView({ block: "center" });
    } else {
      toast.info(isAr ? "لم يعد هذا التكليف متاحاً." : "This assignment is no longer available.");
    }
    setTarget(0);
  }, [target, pending.data, pending.isFetching, isAr]);
  const deadline = (review: { expiresAt: Date }) => new Date(review.expiresAt).getTime();
  const active = (pending.data ?? []).filter(r => r.status === "pending" && deadline(r) > now)
    .sort((a, b) => deadline(a) - deadline(b));
  const soon = active.filter(r => deadline(r) - now <= 4 * 3600000);
  const recommended = (history.data ?? []).filter(r =>
    (r.status === "approved" || r.status === "rejected") && (!r.expiresAt || deadline(r) > now));
  const reload = () => {
    setNow(Date.now());
    void pending.refetch();
    void history.refetch();
    void profile.refetch();
    if (chair) {
      void utils.chair.profile.invalidate();
      void utils.certificateRegister.list.invalidate();
    }
    void utils.work.list.invalidate();
    void utils.governance.cases.invalidate();
    void utils.governance.pending.invalidate();
    void utils.notification.invalidate();
  };
  const failure = (retry: () => unknown) => (
    <div role="alert" className="flex items-center justify-center flex-wrap gap-3 py-8">
      {isAr ? "تعذّر تحميل البيانات." : "Could not load data."}
      <Button variant="outline" onClick={() => retry()}>{isAr ? "إعادة المحاولة" : "Retry"}</Button>
    </div>
  );
  const spinner = <div role="status" className="flex justify-center py-12"><Loader2 aria-hidden className="h-8 w-8 animate-spin text-primary" /><span className="sr-only">{isAr ? "جار التحميل" : "Loading"}</span></div>;
  const count = (query: { isError: boolean; isLoading: boolean }, value: number) =>
    query.isError || query.isLoading ? "—" : value;
  const [comments, setComments] = useState<Record<number, string>>({});

  const submitReview = trpc.review.submitReview.useMutation({
    onSuccess: (_, { reviewId }) => {
      toast.success(isAr ? "تم تسجيل توصيتك." : "Your recommendation was recorded.");
      setComments(current => ({ ...current, [reviewId]: "" }));
      setConfirmed(current => ({ ...current, [reviewId]: false }));
      reload();
    },
    onError: (e) => { toast.error(e.message); reload(); },
  });

  if (loading) return spinner;
  if (error) return failure(refresh);
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md"><CardContent className="py-8 text-center">
          <Button className="mb-3" onClick={() => setLocation("/auth")}>{isAr ? "تسجيل الدخول" : "Sign in"}</Button>
          <p className="text-muted-foreground">{isAr ? "يرجى تسجيل الدخول للوصول إلى المراجعات." : "Please sign in to access reviews."}</p>
        </CardContent></Card>
      </div>
    );
  }

  if (profile.isError) return failure(profile.refetch);
  if (!authorized) return <><Navbar/><main role="status" className="container py-12">
    {profile.isLoading ? spinner : (isAr?"يلزم تعيين ساري المفعول في اللجنة.":"An active committee appointment is required.")}
  </main></>;
  if (needsMfa) return <StaffMfaNotice />;

  const getTimeRemaining = (expiresAt: Date) => {
    const diff = new Date(expiresAt).getTime() - now;
    if (diff <= 0) return isAr ? "منتهي" : "Expired";
    if (diff < 60000) return isAr ? "أقل من دقيقة متبقية" : "Less than a minute remaining";
    const hours = Math.floor(diff / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    return isAr ? `${hours} ساعة ${mins} دقيقة متبقية` : `${hours}h ${mins}m remaining`;
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="container py-8 max-w-4xl mx-auto">
        <div className="flex items-center flex-wrap gap-3 justify-between mb-6">
          <h1 className="text-2xl font-bold">{isAr ? "لوحة مراجعة اللجنة" : "Committee Review Panel"}</h1>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={reload} disabled={pending.isFetching || history.isFetching}>
              {isAr ? "تحديث" : "Refresh"}
            </Button>
            <NotificationCenter />
          </div>
        </div>

        {chair && <ChairWorkspace />}
        {user?.role !== "admin" && senior && <div className="mb-4"><SeniorActionNotice /></div>}
        <Tabs key={chair && openRegister ? "register" : "queue"} defaultValue={chair && openRegister ? "certificates" : "pending"} className="space-y-6">
          <TabsList className="flex flex-wrap h-auto w-fit max-w-full">
            <TabsTrigger value="pending">{isAr ? "القائمة والتكليفات" : "Queue & assignments"}</TabsTrigger>
            <TabsTrigger value="history">{isAr ? "السجل" : "History"} ({count(history, recommended.length)})</TabsTrigger>
            {senior && <TabsTrigger value="decisions">{isAr?"القرارات والتظلمات":"Decisions & appeals"}</TabsTrigger>}
            {senior && <TabsTrigger value="appointment">{isAr?"التعيينات":"Appointments"}</TabsTrigger>}
            {chair && <TabsTrigger value="certificates">{isAr ? "الشهادات" : "Certificates"}</TabsTrigger>}
          </TabsList>
          {chair && <TabsContent value="certificates"><CertificateRegister /></TabsContent>}
          {senior && <TabsContent value="decisions"><SeniorQueues/></TabsContent>}
          {senior && <TabsContent value="appointment"><AppointmentSearch admin={user?.role==="admin"}/></TabsContent>}

          <TabsContent value="pending">
            {active.length > 0 && <a className="mb-3 inline-block text-sm font-medium text-primary underline underline-offset-4" href="#personal-work">
              {isAr ? "الانتقال إلى تكليفاتي" : "Jump to my assignments"} ({active.length})
            </a>}
            <CommitteeWork
              onAssigned={setTarget}
              chairAction={chair || otherSigner ? item => (
                <ChairDecision key={signingEnabled ? profile.data?.level : "setup"} {...item} enabled={signingEnabled} />
              ) : undefined}
            />
            <h2 className="mb-3 mt-7 scroll-mt-24 font-semibold" id="personal-work">{isAr ? "تكليفاتي" : "My assignments"}</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
              {[
                [isAr ? "بانتظار توصيتك" : "Awaiting your recommendation", count(pending, active.length)],
                [isAr ? "تستحق خلال ٤ ساعات" : "Due within 4 hours", count(pending, soon.length)],
                [isAr ? "توصياتي للتكليفات السارية" : "Recommendations on active cases", count(history, recommended.length)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border p-3 flex items-center justify-between gap-2 sm:block">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="font-semibold text-xl tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {pending.isLoading ? spinner : pending.isError ? failure(pending.refetch) : !active.length ? (
              <p className="text-sm text-muted-foreground">
                {isAr ? "لا توجد تكليفات شخصية بانتظار توصيتك. راجع القائمة المشتركة أعلاه." : "No personal assignments need your recommendation. Check the shared queue above."}
              </p>
            ) : (
              <div className="space-y-4">
                {active.map((review) => (
                  <Card key={review.id} id={"assignment-" + review.applicationId} tabIndex={-1} className={deadline(review) - now <= 4 * 3600000 ? "border-amber-400" : ""}>
                    <CardContent className="py-5">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                          <h3 className="font-semibold">{review.application?.researchTitle || `Application #${review.applicationId}`}</h3>
                          <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground flex-wrap">
                            <span>{review.application?.principalInvestigator}</span>
                            <span>{review.application?.piInstitution}</span>
                            {review.application?.researchType && (
                              <Badge variant="outline" className="text-xs">{review.application.researchType.replace(/_/g, " ")}</Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 mt-2 text-xs">
                            {review.application?.stage1AiScore != null && <span>{isAr ? "المرحلة 1:" : "AI Stage 1:"} <strong>{review.application.stage1AiScore}/100</strong></span>}
                            {review.application?.stage2AiScore != null && <span>{isAr ? "المرحلة 2:" : "AI Stage 2:"} <strong>{review.application.stage2AiScore}/100</strong></span>}
                          </div>
                          <div className="flex items-center gap-2 mt-2">
                            <Timer className="h-3 w-3 text-yellow-600" />
                            <span className="text-xs text-amber-800 dark:text-amber-300 font-medium">{getTimeRemaining(review.expiresAt)}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button size="sm" variant="ghost" onClick={() => setLocation(`/application/${review.applicationId}`)}>
                            <Eye className="h-3 w-3 me-1" /> {isAr ? "عرض" : "View"}
                          </Button>
                          <Dialog>
                            <DialogTrigger asChild><Button size="sm">{isAr ? "مراجعة" : "Review"}</Button></DialogTrigger>
                            <DialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
                              <DialogHeader><DialogTitle>{isAr ? "تقديم المراجعة" : "Submit Review"}</DialogTitle></DialogHeader>
                              {user?.role !== "admin" && senior && <SeniorActionNotice />}
                              <div className="space-y-4 pt-2">
                                <div className="p-3 rounded-lg bg-muted/50">
                                  <p className="font-medium text-sm">{review.application?.researchTitle}</p>
                                  <p className="text-xs text-muted-foreground mt-1">{review.application?.principalInvestigator} • {review.application?.piInstitution}</p>
                                </div>
                                <div className="space-y-2">
                                  <Label>{isAr ? "أسباب التوصية (١٠ أحرف على الأقل)" : "Reasons for recommendation (at least 10 characters)"}</Label>
                                  <Textarea maxLength={4000} placeholder={isAr ? "قدم ملاحظاتك أو مخاوفك..." : "Provide feedback or concerns..."} value={comments[review.id] || ""} onChange={(e) => setComments({ ...comments, [review.id]: e.target.value })} rows={4} />
                                </div>
                                <label className="flex gap-2 text-sm"><input type="checkbox" checked={!!confirmed[review.id]} onChange={e=>setConfirmed({...confirmed,[review.id]:e.target.checked})}/>{isAr?"راجعت الطلب ولا يوجد تعارض مصالح.":"I reviewed this protocol and have no conflict of interest."}</label>
                                <div className="flex flex-col sm:flex-row gap-3">
                                  <Button className="flex-1" onClick={() => submitReview.mutate({ reviewId: review.id, decision: "approved", comments: comments[review.id], independent:true })} disabled={submitReview.isPending||!confirmed[review.id]||(comments[review.id]?.trim().length??0)<10}>
                                    <CheckCircle className="h-4 w-4 me-2" /> {isAr ? "أوصي بالقبول" : "Recommend approval"}
                                  </Button>
                                  <Button variant="destructive" className="flex-1" onClick={() => submitReview.mutate({ reviewId: review.id, decision: "rejected", comments: comments[review.id], independent:true })} disabled={submitReview.isPending||!confirmed[review.id]||(comments[review.id]?.trim().length??0)<10}>
                                    <XCircle className="h-4 w-4 me-2" /> {isAr ? "أوصي بالرفض" : "Recommend rejection"}
                                  </Button>
                                </div>
                              </div>
                            </DialogContent>
                          </Dialog>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="history">
            {history.isLoading ? spinner : history.isError ? failure(history.refetch) : !recommended?.length ? (
              <Card><CardContent className="py-12 text-center text-muted-foreground">{isAr ? "لا توجد توصيات على التكليفات السارية." : "No recommendations on active assignments."}</CardContent></Card>
            ) : (
              <div className="space-y-3">
                {recommended.map((review) => (
                  <Card key={review.id}>
                    <CardContent className="py-4">
                      <div className="flex items-center justify-between">
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                          <p className="font-medium text-sm">{review.application?.researchTitle || `App #${review.applicationId}`}</p>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <Badge variant="outline" className={`text-xs capitalize ${
                              review.status === "approved" ? "border-emerald-200 text-emerald-700" :
                              review.status === "rejected" ? "border-red-200 text-red-700" :
                              "border-yellow-200 text-yellow-700"
                            }`}>
                              {review.status === "approved" && <CheckCircle className="h-3 w-3 me-1" />}
                              {review.status === "rejected" && <XCircle className="h-3 w-3 me-1" />}
                              {review.status === "approved"
                                ? (isAr ? "توصية بالقبول" : "Recommended approval")
                                : (isAr ? "توصية بالرفض" : "Recommended rejection")}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {review.respondedAt ? new Date(review.respondedAt).toLocaleString() : (isAr ? "لم يتم الرد" : "No response")}
                            </span>
                          </div>
                          {review.comments && <p className="text-xs text-muted-foreground mt-1">{review.comments}</p>}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
