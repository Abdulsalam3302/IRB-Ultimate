import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Challenge = { challenge: string; setup: string | null; qr: string | null };

/** No provider sign-in, analytics event, local persistence or third-party QR service. */
export function NativeStaffTotp({ openId }: { openId: string }) {
  const { lang } = useT();
  const ar = lang === "ar";
  const utils = trpc.useUtils();
  const [pending, setPending] = useState<Challenge | null>(null);
  const [error, setError] = useState<number>();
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
      const response = await fetch("/api/auth/staff-totp", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending
          ? { step: "verify", challenge: pending.challenge, code: value }
          : { step: "begin", openId, password: value }),
      });
      if (!response.ok) {
        setError(response.status);
        return;
      }
      const result = await response.json();
      if (!pending) {
        if (!/^[0-9a-f]{64}$/.test(result.challenge) ||
          !(result.setup === null && result.qr === null ||
            /^[A-Z2-7]{32}$/.test(result.setup) && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(result.qr))) {
          throw new Error("Invalid challenge");
        }
        setPending(result);
        return;
      }
      if (result.ok !== true) throw new Error("Verification unavailable");
      setPending(null);
      const session = await utils.auth.me.fetch();
      if (session?.openId !== openId || session.authLevel !== "aal2") throw new Error("Session unavailable");
      utils.auth.me.setData(undefined, session);
    } catch {
      setError(503);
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
        : (ar ? "أكد كلمة مرور حسابك ثم استخدم تطبيق المصادقة. تستمر الجلسة حتى ٣٠ دقيقة." : "Confirm your password and use an authenticator app. Staff sessions last up to 30 minutes.")}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {pending?.setup && pending.qr && <div className="space-y-2 text-sm">
        <p>{ar ? "امسح الرمز بتطبيق المصادقة. لا تشارك صورة الرمز أو مفتاح الإعداد مع أي شخص." : "Scan this code with your authenticator. Never share the image or setup key."}</p>
        <img className="mx-auto max-w-full rounded" alt={ar ? "رمز إعداد سري" : "Private authenticator setup code"} width={230} height={230} src={pending.qr} />
        <details><summary className="cursor-pointer">{ar ? "عرض مفتاح الإعداد اليدوي" : "Show manual setup key"}</summary>
          <p className="break-all select-all font-mono" dir="ltr">{pending.setup}</p>
        </details>
      </div>}
      <form className="space-y-3" onSubmit={submit} aria-busy={busy}>
        <Label htmlFor="staff-credential">{pending
          ? (ar ? "رمز مكوّن من ٦ أرقام" : "Six-digit code")
          : (ar ? "كلمة المرور الحالية" : "Current password")}</Label>
        {pending
          ? <Input key="code" id="staff-credential" ref={input} autoComplete="one-time-code" dir="ltr" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required disabled={busy}
              onChange={e => { e.target.value = e.target.value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776)); }} />
          : <Input key="password" id="staff-credential" ref={input} type="password" autoComplete="current-password" maxLength={200} required disabled={busy} />}
        {error && <p role="alert" className="text-sm text-destructive">{error === 429
          ? (ar ? "محاولات كثيرة. أعد المحاولة بعد ١٥ دقيقة." : "Too many attempts. Try again in 15 minutes.")
          : error >= 500
            ? (ar ? "تعذر التحقق مؤقتاً. حاول لاحقاً أو تواصل مع الدعم." : "Verification is temporarily unavailable. Retry later or contact support.")
            : error === 408
              ? (ar ? "انتهت المهلة. ابدأ من جديد." : "The challenge expired. Start again.")
              : pending
                ? (ar ? "تحقق من ساعة هاتفك واستخدم رمزاً جديداً أو ابدأ من جديد." : "Check your device clock and use a fresh code, or start again.")
                : (ar ? "تعذر تأكيد الحساب. تحقق من كلمة المرور أو سجّل الدخول مجدداً." : "Check your password or sign in again.")}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{pending ? (ar ? "تأكيد" : "Verify") : (ar ? "متابعة" : "Continue")}</Button>
        {pending && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => { setPending(null); setError(undefined); }}>
          {ar ? "البدء من جديد" : "Start again"}
        </Button>}
      </form>
      {pending && !pending.setup && <p className="text-sm text-muted-foreground">{ar ? "فقدت الجهاز؟ تواصل مع مسؤول مؤسستك للتحقق من هويتك. لا ترسل أي رمز." : "Lost your device? Contact your institutional administrator for identity verification. Never send a code."}</p>}
    </CardContent>
  </Card>;
}
