import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Challenge = { challenge: string; setup: string | null; qr: string | null };

const codes = ["CODE_USED", "ALREADY_SET_UP", "NAME_TAKEN", "TOO_MANY", "LAST_ONE"] as const;
export type StaffTotpProblem = number | (typeof codes)[number];

/** One request to the authenticator service. Throws the problem to show. */
export async function staffTotpRequest(body: object) {
  const response = await fetch("/api/auth/staff-totp", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).catch(() => { throw 503 satisfies StaffTotpProblem; });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw (codes.includes(result?.code) ? result.code : response.status) as StaffTotpProblem;
  if (!result) throw 503 satisfies StaffTotpProblem;
  return result;
}

export function readSetup(result: any): Challenge {
  if (!/^[0-9a-f]{64}$/.test(result.challenge) ||
    !(result.setup === null && result.qr === null ||
      /^[A-Z2-7]{32}$/.test(result.setup) && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(result.qr))) throw 503 satisfies StaffTotpProblem;
  return result;
}

/** Accept Arabic digits from the keyboard and send Latin ones. */
export const latinDigits = (value: string) => value
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776));

export function problemText(problem: StaffTotpProblem, ar: boolean, step: "password" | "code") {
  switch (problem) {
    case "CODE_USED": return ar ? "استُخدم هذا الرمز للتو. انتظر الرمز التالي (حتى ٣٠ ثانية) ثم أدخله." : "This code was just used. Wait for the next code (up to 30 seconds), then enter it.";
    case "ALREADY_SET_UP": return ar ? "أعدّ زميل لك تطبيق المصادقة قبل لحظات. ابدأ من جديد واستخدم رمزاً منه، ثم أضف تطبيقك من ملفك." : "A colleague just set up the authenticator for this account. Start again with a code from it, then add your own from the profile.";
    case "NAME_TAKEN": return ar ? "هذا الاسم مستخدم. اختر اسماً آخر." : "That name is taken. Choose another.";
    case "TOO_MANY": return ar ? "وصل هذا الحساب إلى الحد الأقصى. أزل تطبيقاً لا يُستخدم أولاً." : "This account has reached its limit. Remove one that is no longer used first.";
    case "LAST_ONE": return ar ? "هذا التطبيق الوحيد. أضف تطبيقاً آخر أولاً ثم أزل هذا." : "This is the only one. Add another first, then remove this one.";
    case 408: return ar ? "انتهت المهلة. ابدأ من جديد." : "Time ran out. Start again.";
    case 429: return ar ? "محاولات كثيرة. أعد المحاولة بعد ١٥ دقيقة." : "Too many attempts. Try again in 15 minutes.";
    default: return problem >= 500
      ? (ar ? "تعذر التحقق مؤقتاً. حاول لاحقاً أو تواصل مع الدعم." : "Verification is temporarily unavailable. Retry later or contact support.")
      : step === "code"
        ? (ar ? "الرمز غير صحيح. تحقق من ساعة هاتفك واستخدم الرمز الحالي، أو ابدأ من جديد." : "That code did not work. Check your phone's clock and use the current code, or start again.")
        : (ar ? "تعذر تأكيد الحساب. تحقق من كلمة المرور أو سجّل الدخول مجدداً." : "Check your password or sign in again.");
  }
}

export function SetupCode({ setup, qr, ar }: { setup: string; qr: string; ar: boolean }) {
  return <div className="space-y-2 text-sm">
    <p>{ar ? "امسح الرمز بتطبيق المصادقة. لا تشارك صورة الرمز أو مفتاح الإعداد مع أي شخص." : "Scan this code with your authenticator. Never share the image or setup key."}</p>
    <img className="mx-auto max-w-full rounded" alt={ar ? "رمز إعداد سري" : "Private authenticator setup code"} width={230} height={230} src={qr} />
    <details><summary className="cursor-pointer">{ar ? "عرض مفتاح الإعداد اليدوي" : "Show manual setup key"}</summary>
      <p className="break-all select-all font-mono" dir="ltr">{setup}</p>
    </details>
  </div>;
}

/** No provider sign-in, analytics event, local persistence or third-party QR service. */
export function NativeStaffTotp({ openId, onDone }: { openId: string; onDone?: () => void }) {
  const { lang } = useT();
  const ar = lang === "ar";
  const utils = trpc.useUtils();
  const [pending, setPending] = useState<Challenge | null>(null);
  const [error, setError] = useState<StaffTotpProblem>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!pending) return;
    input.current?.focus();
    const timer = window.setTimeout(() => { setPending(null); setError(408); }, 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || !input.current) return;
    const value = input.current.value;
    input.current.value = "";
    inFlight.current = true;
    setError(undefined);
    setBusy(true);
    try {
      const result = await staffTotpRequest(pending
        ? { step: "verify", challenge: pending.challenge, code: value, ...(pending.setup && name.trim() ? { name: name.trim() } : {}) }
        : { step: "begin", openId, password: value });
      if (!pending) {
        setPending(readSetup(result));
        return;
      }
      if (result.ok !== true) throw 503;
      setPending(null);
      const session = await utils.auth.me.fetch();
      if (session?.openId !== openId || session.authLevel !== "aal2") throw 503;
      utils.auth.me.setData(undefined, session);
      onDone?.();
    } catch (problem) {
      setError(typeof problem === "number" || typeof problem === "string" ? problem as StaffTotpProblem : 503);
      if (problem === "ALREADY_SET_UP") setPending(null);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return <Card id="native-staff-verification" className="mb-5">
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5" />
        {ar ? "تأكيد دخول أعضاء اللجنة والإدارة" : "Verify staff access"}
      </CardTitle>
      <CardDescription>{pending
        ? (ar ? "أدخل الرمز من تطبيق المصادقة خلال خمس دقائق." : "Enter your authenticator code within five minutes.")
        : (ar ? "أكد كلمة مرورك ثم أدخل رمزاً من تطبيق المصادقة. مرة واحدة على هذا الجهاز، وتبقى مسجّل الدخول إلى أن تسجّل الخروج." : "Confirm your password, then enter a code from your authenticator app. Once on this device. You stay signed in until you sign out.")}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {pending?.setup && pending.qr && <SetupCode setup={pending.setup} qr={pending.qr} ar={ar} />}
      <form className="space-y-3" onSubmit={submit} aria-busy={busy}>
        {pending?.setup && <div className="space-y-2">
          <Label htmlFor="staff-authenticator-name">{ar ? "اسم صاحب هذا الهاتف" : "Whose phone is this?"}</Label>
          <Input id="staff-authenticator-name" value={name} onChange={e => setName(e.target.value)} maxLength={80} autoComplete="off" disabled={busy} placeholder={ar ? "مثال: د. أحمد" : "For example, Dr Ahmad"} />
        </div>}
        <Label htmlFor="staff-credential">{pending
          ? (ar ? "رمز مكوّن من ٦ أرقام" : "Six-digit code")
          : (ar ? "كلمة المرور الحالية" : "Current password")}</Label>
        {pending
          ? <Input key="code" id="staff-credential" ref={input} autoComplete="one-time-code" dir="ltr" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required disabled={busy}
              onChange={e => { e.target.value = latinDigits(e.target.value); }} />
          : <Input key="password" id="staff-credential" ref={input} type="password" autoComplete="current-password" maxLength={200} required disabled={busy} />}
        {error && <p role="alert" className="text-sm text-destructive">{problemText(error, ar, pending ? "code" : "password")}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{pending ? (ar ? "تأكيد" : "Verify") : (ar ? "متابعة" : "Continue")}</Button>
        {pending && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => { setPending(null); setError(undefined); }}>
          {ar ? "البدء من جديد" : "Start again"}
        </Button>}
      </form>
      {pending && !pending.setup && <LostPhone ar={ar} />}
    </CardContent>
  </Card>;
}

/** Asks an administrator to reset two-factor sign-in after confirming who is asking. */
function LostPhone({ ar }: { ar: boolean }) {
  const request = trpc.access.requestReset.useMutation();
  return <div className="space-y-2 border-t pt-4 text-sm text-muted-foreground">
    <p>{ar ? "فقدت هاتفك، أو لا تعرف هذا التطبيق؟ يتأكد مسؤول من هويتك ثم يعيد الضبط. لا ترسل أي رمز." : "Lost your phone, or this authenticator is not yours? An administrator confirms who you are, then resets it. Never send a code."}</p>
    {request.isSuccess
      ? <p role="status" className="font-medium text-foreground">{ar ? "وصل طلبك إلى المسؤولين." : "The administrators have your request."}</p>
      : <Button type="button" size="sm" variant="outline" disabled={request.isPending} onClick={() => request.mutate()}>{ar ? "طلب إعادة الضبط" : "Ask for a reset"}</Button>}
    {request.isError && <p role="alert" className="text-destructive">{ar ? "تعذر إرسال الطلب. تواصل مع الدعم." : "The request could not be sent. Contact support."}</p>}
  </div>;
}
