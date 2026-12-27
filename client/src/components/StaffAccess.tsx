import { useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { latinDigits, NativeStaffTotp, problemText, readSetup, SetupCode, staffTotpRequest, type StaffTotpProblem } from "@/components/NativeStaffTotp";

type Task = { kind: "add" } | { kind: "confirm"; challenge: string; setup: string; qr: string } | { kind: "remove"; id: number; name: string };

/** Profile card: who can sign in to this staff account, and from how many devices. */
export function StaffAccess() {
  const { lang } = useT();
  const ar = lang === "ar";
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const access = trpc.access.mine.useQuery(undefined, { enabled: !!user, retry: false });
  const [setup, setSetup] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [problem, setProblem] = useState<StaffTotpProblem>();
  const [busy, setBusy] = useState(false);
  const code = useRef<HTMLInputElement>(null);
  const label = useRef<HTMLInputElement>(null);
  const leave = () => { window.location.href = "/auth"; };
  const signOut = trpc.access.signOutEverywhere.useMutation({
    onSuccess: leave,
    onError: () => toast.error(ar ? "تعذر تسجيل الخروج. حاول مجدداً." : "Could not sign out. Try again."),
  });
  const data = access.data;
  if (!user || !data?.staff) return null;
  const verified = user.authLevel === "aal2";
  const number = (n: number) => n.toLocaleString(ar ? "ar-SA" : "en-US");

  const open = (next: Task | null) => { setTask(next); setProblem(undefined); };
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !task || !code.current) return;
    const value = code.current.value;
    code.current.value = "";
    setBusy(true); setProblem(undefined);
    try {
      if (task.kind === "add") {
        const next = readSetup(await staffTotpRequest({ step: "add", name: label.current!.value.trim(), code: value }));
        open({ kind: "confirm", challenge: next.challenge, setup: next.setup!, qr: next.qr! });
        return;
      }
      const result = await staffTotpRequest(task.kind === "confirm"
        ? { step: "confirm", challenge: task.challenge, code: value }
        : { step: "remove", id: task.id, code: value });
      if (result.signedOut) return leave();
      toast.success(task.kind === "confirm" ? (ar ? "أُضيف تطبيق المصادقة" : "Authenticator added") : (ar ? "أُزيل تطبيق المصادقة" : "Authenticator removed"));
      open(null);
      await Promise.all([access.refetch(), utils.auth.me.invalidate()]);
    } catch (failure) {
      setProblem(typeof failure === "number" || typeof failure === "string" ? failure as StaffTotpProblem : 503);
    } finally { setBusy(false); }
  }

  if (setup) return <NativeStaffTotp openId={user.openId} onDone={() => { setSetup(false); void access.refetch(); }} />;
  return <Card id="staff-access" className="mb-8">
    <CardHeader>
      <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="size-5 text-primary" aria-hidden />{ar ? "أمان الدخول" : "Sign-in safety"}</CardTitle>
      <CardDescription>{ar
        ? `أنت مسجّل الدخول على ${number(data.devices)} من الأجهزة. تبقى مسجّل الدخول إلى أن تسجّل الخروج، فاقفل هاتفك دائماً.`
        : `Signed in on ${number(data.devices)} ${data.devices === 1 ? "device" : "devices"}. You stay signed in until you sign out, so always lock your phone.`}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4 text-sm">
      {data.native && !data.enrolled && <div className="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
        <p className="font-medium">{ar ? "ننصح بإضافة خطوة ثانية عند الدخول" : "We recommend a second step at sign-in"}</p>
        <p className="text-muted-foreground">{ar
          ? "بعدها لا تكفي كلمة المرور وحدها لفتح أدوات الإدارة. تستغرق دقيقة، ومرة واحدة لكل جهاز. بعد الإعداد تصبح مطلوبة، فأضف هاتفاً ثانياً احتياطياً."
          : "After this, your password alone cannot open the staff tools. It takes a minute, once per device. Once set up it is required, so add a second phone as a backup."}</p>
        <Button size="sm" onClick={() => setSetup(true)}>{ar ? "إعداد الآن" : "Set it up"}</Button>
      </div>}
      {data.native && data.enrolled && !verified && <div className="space-y-2">
        <p>{ar ? "أدخل رمزاً لعرض تطبيقات المصادقة وإدارتها." : "Enter a code to see and manage the authenticators."}</p>
        <Button size="sm" variant="outline" onClick={() => setSetup(true)}>{ar ? "تأكيد" : "Verify"}</Button>
      </div>}
      {data.authenticators.length > 0 && <div className="space-y-2">
        <h3 className="font-medium">{ar ? "تطبيقات المصادقة" : "Authenticators"}</h3>
        <ul className="divide-y rounded-lg border">
          {data.authenticators.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span className="min-w-0 [overflow-wrap:anywhere]"><bdi className="font-medium">{item.name}</bdi>
              <span className="block text-xs text-muted-foreground">{ar ? `الأجهزة: ${number(item.devices)}` : `Devices: ${number(item.devices)}`}{item.lastUsedAt &&
                ` · ${ar ? "آخر استخدام" : "Last used"} ${new Date(item.lastUsedAt).toLocaleDateString(ar ? "ar-SA" : "en-US")}`}</span></span>
            <Button size="sm" variant="ghost" disabled={busy} aria-label={ar ? `إزالة ${item.name}` : `Remove ${item.name}`} onClick={() => open({ kind: "remove", id: item.id, name: item.name })}>{ar ? "إزالة" : "Remove"}</Button>
          </li>)}
        </ul>
        {!task && <Button size="sm" variant="outline" onClick={() => open({ kind: "add" })}>{ar ? "إضافة هاتف أو زميل" : "Add a phone or a colleague"}</Button>}
      </div>}
      {task && <form key={task.kind} onSubmit={submit} aria-busy={busy} className="space-y-3 rounded-lg border p-4">
        {task.kind === "confirm" && <SetupCode setup={task.setup} qr={task.qr} ar={ar} />}
        {task.kind === "remove" && <p>{ar ? <>إزالة <bdi>{task.name}</bdi>؟ يُسجَّل خروج الأجهزة التي دخلت به.</> : <>Remove <bdi>{task.name}</bdi>? Devices that signed in with it are signed out.</>}</p>}
        {task.kind === "add" && <div className="space-y-2">
          <Label htmlFor="authenticator-name">{ar ? "اسم صاحب الهاتف" : "Whose phone is it?"}</Label>
          <Input id="authenticator-name" ref={label} required maxLength={80} autoComplete="off" disabled={busy} autoFocus placeholder={ar ? "مثال: د. أحمد" : "For example, Dr Ahmad"} />
        </div>}
        <Label htmlFor="authenticator-code">{task.kind === "confirm" ? (ar ? "الرمز من الهاتف الجديد" : "Code from the new phone") : (ar ? "رمز من تطبيق المصادقة الحالي" : "Code from your current authenticator")}</Label>
        <Input id="authenticator-code" ref={code} required dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={busy} onChange={e => { e.target.value = latinDigits(e.target.value); }} />
        {problem && <p role="alert" className="text-destructive">{problemText(problem, ar, "code")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" variant={task.kind === "remove" ? "destructive" : "default"} disabled={busy}>{task.kind === "remove" ? (ar ? "إزالة" : "Remove") : (ar ? "متابعة" : "Continue")}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => open(null)}>{ar ? "إلغاء" : "Cancel"}</Button>
        </div>
      </form>}
      <div className="space-y-2 border-t pt-4">
        <p className="text-muted-foreground">{ar ? "فقدت جهازاً أو دخلت من جهاز مشترك؟" : "Lost a device, or used a shared one?"}</p>
        <Button size="sm" variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate()}>{ar ? "تسجيل الخروج من كل الأجهزة" : "Sign out everywhere"}</Button>
      </div>
    </CardContent>
  </Card>;
}

/** Administrator tools for one account. Shown with the member's activity. */
export function MemberAccess({ userId }: { userId: number }) {
  const { lang } = useT();
  const ar = lang === "ar";
  const account = trpc.access.account.useQuery({ userId }, { retry: false, gcTime: 0 });
  const [reason, setReason] = useState("");
  const [resetting, setResetting] = useState(false);
  const failed = () => toast.error(ar ? "تعذر تنفيذ الطلب. حدّث الصفحة وحاول مجدداً." : "That did not work. Refresh and try again.");
  const signOut = trpc.access.signOutAccount.useMutation({ onError: failed, onSuccess: () => { void account.refetch(); toast.success(ar ? "سُجّل الخروج من كل الأجهزة" : "Signed out on every device"); } });
  const reset = trpc.access.resetAuthenticators.useMutation({ onError: failed, onSuccess: () => { setResetting(false); void account.refetch(); toast.success(ar ? "أُعيد الضبط وأُبلغ العضو" : "Reset. The member has been told."); } });
  if (!account.data?.canSignOut) return null;
  return <section aria-label={ar ? "الدخول" : "Sign-in"} className="space-y-3 rounded-lg border p-3 text-sm">
    <p className="text-muted-foreground">{ar
      ? `الأجهزة المسجّلة: ${account.data.devices.toLocaleString("ar-SA")} · تطبيقات المصادقة: ${account.data.authenticators.length.toLocaleString("ar-SA")}`
      : `Signed-in devices: ${account.data.devices} · Authenticators: ${account.data.authenticators.length}`}</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate({ userId })}>{ar ? "تسجيل خروجه من كل الأجهزة" : "Sign out everywhere"}</Button>
      {account.data.canReset && !resetting && <Button size="sm" variant="outline" onClick={() => setResetting(true)}>{ar ? "إعادة ضبط الدخول بخطوتين" : "Reset two-factor sign-in"}</Button>}
    </div>
    {resetting && <form className="space-y-2" onSubmit={e => { e.preventDefault(); reset.mutate({ userId, reason }); }}>
      <p>{ar ? "تأكد أولاً من هوية صاحب الحساب بمكالمة أو حضورياً. إذا كان شخص آخر يعرف كلمة المرور، فاطلب منه إعادة تعيينها أولاً." : "First confirm who is asking, by phone or in person. If someone else may know the password, have the member reset it first."}</p>
      <Label htmlFor="factor-reset-reason">{ar ? "السبب" : "Reason"}</Label>
      <Input id="factor-reset-reason" value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={500} required disabled={reset.isPending} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={reset.isPending}>{ar ? "إعادة الضبط" : "Reset"}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={reset.isPending} onClick={() => setResetting(false)}>{ar ? "إلغاء" : "Cancel"}</Button>
      </div>
    </form>}
  </section>;
}
