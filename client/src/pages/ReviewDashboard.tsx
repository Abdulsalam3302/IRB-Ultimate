import { useEffect } from "react";
import { CheckCircle, Loader2, XCircle } from "lucide-react";
import { Link, useLocation, useSearch } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { CertificateRegister } from "@/components/CertificateRegister";
import { ChairWorkspace } from "@/components/ChairWorkspace";
import { OtherWork, SeniorActionNotice } from "@/components/CommitteeWork";
import { AppealQueue, AppointmentSearch } from "@/components/Governance";
import { Navbar } from "@/components/Navbar";
import { NotificationCenter } from "@/components/NotificationCenter";
import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WaitingList } from "@/components/WaitingList";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

/** Committee home. One list of what is waiting; everything else is a tab away. */
export default function ReviewDashboard() {
  const { user, isAuthenticated, loading, error, refresh } = useAuth();
  const [, setLocation] = useLocation();
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const search = new URLSearchParams(useSearch());
  const old = search.get("assignment");
  const profile = trpc.governance.profile.useQuery(undefined, { enabled: isAuthenticated, retry: false, gcTime: 0, refetchOnMount: "always" });
  // Links from older notices named an assignment. Open that study instead.
  useEffect(() => {
    if (old && /^[1-9]\d{0,9}$/.test(old)) setLocation(`/review/${old}`, { replace: true });
  }, [old, setLocation]);

  const spinner = <div role="status" className="flex justify-center py-12"><Loader2 aria-hidden className="size-8 animate-spin text-primary" /><span className="sr-only">{l("Loading", "جارٍ التحميل")}</span></div>;
  const failure = (retry: () => unknown) => (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-8">
      {l("Could not load data.", "تعذّر تحميل البيانات.")}
      <Button variant="outline" onClick={() => retry()}>{l("Try again", "إعادة المحاولة")}</Button>
    </div>
  );
  if (loading) return spinner;
  if (error) return failure(refresh);
  if (!isAuthenticated) return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <p>{l("Sign in to see your reviews.", "سجّل الدخول لعرض مراجعاتك.")}</p>
      <Button className="h-12" onClick={() => setLocation("/auth")}>{l("Sign in", "تسجيل الدخول")}</Button>
    </main>
  );
  if (profile.isError) return failure(profile.refetch);
  const admin = user?.role === "admin";
  if (!admin && !profile.data?.appointed) return <><Navbar /><main role="status" className="container py-12">
    {profile.isLoading ? spinner : l("An active committee appointment is required.", "يلزم تعيين ساري المفعول في اللجنة.")}
  </main></>;
  if (user?.staffMfaRequired && user.authLevel !== "aal2") return <StaffMfaNotice />;

  const senior = admin || profile.data?.level === "senior";
  const owner = admin && user.isOwner === true;
  const tabs = [
    ["waiting", l("Waiting", "بالانتظار")],
    ["mine", l("My reviews", "مراجعاتي")],
    ...(senior ? [["other", l("Held and approved", "المعلّقة والمعتمدة")], ["appeals", l("Appeals", "التظلمات")], ["team", l("Members", "الأعضاء")]] : []),
    ...(owner ? [["certificates", l("Certificates", "الشهادات")]] : []),
  ];
  const wanted = search.get("tab") ?? "";
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container mx-auto max-w-4xl py-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">{l("Committee reviews", "مراجعات اللجنة")}</h1>
          <NotificationCenter />
        </div>
        <Tabs key={wanted} defaultValue={tabs.some(([key]) => key === wanted) ? wanted : "waiting"} dir={ar ? "rtl" : "ltr"} className="gap-5">
          <TabsList className="h-auto w-fit max-w-full flex-wrap justify-start [&>button]:min-h-10">
            {tabs.map(([key, label]) => <TabsTrigger key={key} value={key}>{label}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="waiting" className="space-y-4">
            <WaitingList admin={admin} />
            {senior && !admin && <SeniorActionNotice />}
          </TabsContent>
          <TabsContent value="mine"><MyReviews /></TabsContent>
          {senior && <TabsContent value="other"><OtherWork admin={admin} /></TabsContent>}
          {senior && <TabsContent value="appeals"><AppealQueue /></TabsContent>}
          {senior && <TabsContent value="team"><AppointmentSearch admin={admin} /></TabsContent>}
          {owner && <TabsContent value="certificates" className="space-y-5"><CertificateRegister /><ChairWorkspace /></TabsContent>}
        </Tabs>
      </main>
    </div>
  );
}

function MyReviews() {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const history = trpc.review.myAllReviews.useQuery(undefined, { retry: false, gcTime: 0 });
  const mine = (history.data ?? []).filter(review => review.status === "approved" || review.status === "rejected");
  if (history.isError) return (
    <p role="alert" className="flex flex-wrap items-center gap-3 text-sm">{l("Could not load your reviews.", "تعذّر تحميل مراجعاتك.")}
      <Button size="sm" variant="outline" onClick={() => void history.refetch()}>{l("Try again", "إعادة المحاولة")}</Button></p>
  );
  if (!history.data) return <p role="status" className="text-sm">{l("Loading", "جارٍ التحميل")}</p>;
  if (!mine.length) return <p role="status" className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
    {l("Studies you voted on that are still open appear here.", "تظهر هنا الدراسات التي صوّت عليها ولا تزال مفتوحة.")}</p>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {mine.map(review => (
        <li key={review.id} className="space-y-1 p-4 text-sm [overflow-wrap:anywhere]">
          <Link href={`/review/${review.applicationId}`} dir="auto" className="block text-start font-medium underline-offset-4 hover:underline">
            {review.application?.researchTitle || `#${review.applicationId}`}
          </Link>
          <p className={`flex items-center gap-1.5 ${review.status === "approved" ? "text-emerald-800 dark:text-emerald-300" : "text-destructive"}`}>
            {review.status === "approved" ? <CheckCircle aria-hidden className="size-4" /> : <XCircle aria-hidden className="size-4" />}
            {review.status === "approved" ? l("You recommended approval", "أوصيت بالموافقة") : l("You recommended rejection", "أوصيت بالرفض")}
          </p>
          {review.comments && <p dir="auto" className="text-start text-muted-foreground">{review.comments}</p>}
        </li>
      ))}
    </ul>
  );
}
