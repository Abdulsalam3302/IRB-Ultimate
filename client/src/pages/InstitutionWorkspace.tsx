import { useState } from "react";
import { Link } from "wouter";
import { Check, Copy, Loader2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Navbar } from "@/components/Navbar";
import { SeatChoice } from "@/components/SeatChoice";
import { StaffMfaNotice } from "@/components/StaffMfaNotice";
import { SendCodeTo } from "@/components/VerifyEmail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getLoginUrl } from "@/const";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionProblem, isInstitutionProblem } from "@shared/institutions";

const card = "rounded-2xl border bg-card p-5 space-y-4";

/** A senior member's own committee: share the link, add and remove people. */
export default function InstitutionWorkspace() {
  const { lang } = useT();
  const ar = lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const { user, loading, isAuthenticated } = useAuth();
  const needsMfa = Boolean(user?.staffMfaRequired && user.authLevel !== "aal2");
  const mine = trpc.institution.mine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const senior = mine.data?.seat?.isSenior && mine.data.seat.status === "active";
  const page = (children: React.ReactNode) => <div className="min-h-screen bg-background"><Navbar /><main className="container max-w-3xl py-8 space-y-6">{children}</main></div>;
  if (loading || (isAuthenticated && mine.isLoading)) return page(<div role="status" className="py-12"><Loader2 aria-hidden className="mx-auto h-8 w-8 animate-spin text-primary" /><span className="sr-only">{say("Loading", "جارٍ التحميل")}</span></div>);
  if (!isAuthenticated) return page(<section className={card}>
    <h1 className="text-xl font-semibold">{say("Sign in to open your institution", "سجّل الدخول لفتح صفحة الجهة")}</h1>
    <Button asChild className="h-11"><a href={getLoginUrl("/institution")}>{say("Sign in", "تسجيل الدخول")}</a></Button>
  </section>);
  if (!senior) return page(<section className={card}>
    <h1 className="text-xl font-semibold">{mine.data?.seat?.status === "suspended" ? say("This institution is suspended", "هذه الجهة موقوفة") : say("No active institution on this account", "لا توجد جهة مفعّلة لهذا الحساب")}</h1>
    <p>{say("Only a senior member of an active institution can open this page.", "هذه الصفحة لعضو أول في جهة مفعّلة.")}</p>
    <Button asChild className="h-11"><Link href="/institutions">{say("Check your request", "متابعة طلبك")}</Link></Button>
  </section>);
  if (needsMfa) return <StaffMfaNotice />;
  return page(<Workspace />);
}

export function applicationLink(origin: string, institutionId: number) {
  return `${origin}/apply-to/${institutionId}`;
}

function Workspace() {
  const { lang } = useT();
  const ar = lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const list = trpc.institution.members.useQuery(undefined, { retry: false });
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<number>();
  const remove = trpc.institution.removeMember.useMutation({
    onSuccess: () => { setRemoving(undefined); toast.success(say("Member removed", "أُزيل العضو")); void list.refetch(); },
    onError: cause => { toast.error(institutionProblem(cause, ar)); void list.refetch(); },
  });
  if (list.isLoading) return <Loader2 role="status" aria-label={say("Loading", "جارٍ التحميل")} className="mx-auto h-8 w-8 animate-spin text-primary" />;
  if (!list.data) return <div role="alert" className={card}>
    <p>{institutionProblem(list.error, ar)}</p>
    <Button variant="outline" onClick={() => void list.refetch()}>{say("Try again", "إعادة المحاولة")}</Button>
  </div>;
  const { institution, members } = list.data;
  const link = applicationLink(window.location.origin, institution.id);
  return <>
    <header className="space-y-1">
      <h1 className="text-2xl font-bold break-words">{ar ? institution.nameAr || institution.name : institution.name}</h1>
      {institution.committeeName && <p className="text-muted-foreground break-words"><bdi>{institution.committeeName}</bdi></p>}
      <Button asChild className="h-11 mt-3"><Link href="/reviews">{say("Review applications", "مراجعة الطلبات")}</Link></Button>
    </header>

    <section className={card}>
      <h2 className="text-lg font-semibold">{say("Application link", "رابط التقديم")}</h2>
      <p className="text-sm text-muted-foreground">{say("Share it with your researchers. It chooses your committee for them.", "شاركه مع باحثيك. يختار لجنتكم لهم تلقائياً.")}</p>
      <div className="flex flex-wrap gap-2">
        <Input readOnly dir="ltr" aria-label={say("Application link", "رابط التقديم")} className="h-11 grow basis-56 text-sm" value={link} onFocus={event => event.currentTarget.select()} />
        <Button className="h-11" variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); }
          catch { toast.error(say("Select the link and copy it.", "حدّد الرابط وانسخه.")); }
        }}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}<span aria-live="polite">{copied ? say("Copied", "نُسخ") : say("Copy", "نسخ")}</span>
        </Button>
      </div>
    </section>

    <AddMember onAdded={() => void list.refetch()} />

    <section className={card}>
      <h2 className="text-lg font-semibold">{say("Members", "الأعضاء")} ({members.length})</h2>
      <ul className="divide-y">
        {members.map(member => <li key={member.id} className="flex flex-wrap items-center gap-3 py-3">
          <div className="min-w-0 grow basis-48">
            <p className="font-medium break-words">{member.name || member.email}{member.isMe && ` (${say("you", "أنت")})`}</p>
            <p className="text-sm text-muted-foreground"><bdi className="[overflow-wrap:anywhere]">{member.email}</bdi></p>
          </div>
          <Badge variant={member.isSenior ? "default" : "outline"}>{member.isSenior ? say("Senior", "عضو أول") : say("Member", "عضو")}</Badge>
          {!member.isMe && (removing === member.id
            ? <span className="flex flex-wrap gap-2">
              <Button variant="destructive" className="h-11" disabled={remove.isPending} onClick={() => remove.mutate({ memberId: member.id })}>{say("Confirm removal", "تأكيد الإزالة")}</Button>
              <Button variant="ghost" className="h-11" disabled={remove.isPending} onClick={() => setRemoving(undefined)}>{say("Keep", "إبقاء")}</Button>
            </span>
            : <Button variant="outline" className="h-11" aria-label={`${say("Remove", "إزالة")} ${member.name || member.email}`} onClick={() => setRemoving(member.id)}>{say("Remove", "إزالة")}</Button>)}
        </li>)}
      </ul>
    </section>
  </>;
}

export function AddMember({ onAdded }: { onAdded: () => void }) {
  const ar = useT().lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const [email, setEmail] = useState("");
  const [isSenior, setSenior] = useState(false);
  const add = trpc.institution.addMember.useMutation({
    retry: false,
    onSuccess: () => { setEmail(""); setSenior(false); toast.success(say("Member added", "أُضيف العضو")); onAdded(); },
  });
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">{say("Add a colleague", "إضافة زميل")}</h2>
      <p className="text-sm text-muted-foreground">{say("Give each person their own account. They sign up and verify their email first.", "لكل شخص حسابه الخاص. ينشئ حسابه ويؤكّد بريده أولاً.")}</p>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!add.isPending) add.mutate({ email: email.trim(), isSenior }); }}>
        <label className="block text-sm font-medium">{say("Email", "البريد الإلكتروني")}
          <Input className="mt-2 h-11 text-base" type="email" dir="ltr" required maxLength={320} autoComplete="off" value={email}
            onChange={event => { setEmail(event.target.value); add.reset(); }} />
        </label>
        <SeatChoice name="member-level" senior={isSenior} onChange={setSenior} />
        {add.isError && <p role="alert" className="text-sm text-destructive">{institutionProblem(add.error, ar)}</p>}
        {isInstitutionProblem(add.error, "unverified") && add.variables && <SendCodeTo key={add.variables.email} email={add.variables.email} />}
        <Button className="h-11 w-full sm:w-auto" disabled={add.isPending || !email.trim()}>
          {add.isPending ? <Loader2 aria-hidden className="animate-spin" /> : <UserPlus aria-hidden />}{say("Add", "إضافة")}
        </Button>
      </form>
    </section>
  );
}
