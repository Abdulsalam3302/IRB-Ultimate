import { useState } from "react";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { institutionProblem } from "@shared/institutions";

/** Accept Arabic and Persian digits, spaces and pasted text. */
export const cleanCode = (value: string) => value
  .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
  .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
  .replace(/\D/g, "").slice(0, 6);

/** A small prompt that never blocks the page. It disappears once the address is proven. */
export function VerifyEmail({ onVerified }: { onVerified?: () => void }) {
  const ar = useT().lang === "ar";
  const say = (en: string, arabic: string) => ar ? arabic : en;
  const utils = trpc.useUtils();
  const status = trpc.account.verifyEmailStatus.useQuery(undefined, { retry: false });
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const done = () => {
    setError("");
    void utils.account.verifyEmailStatus.invalidate();
    void utils.institution.mine.invalidate();
    toast.success(say("Email verified", "تم تأكيد البريد"));
    onVerified?.();
  };
  const fail = (cause: { message: string }) => setError(institutionProblem(cause, ar));
  const send = trpc.account.verifyEmailSend.useMutation({ onError: fail, onSuccess: result => {
    setError(""); setCode("");
    if (result.status === "verified") done();
  } });
  const confirm = trpc.account.verifyEmailConfirm.useMutation({ onError: fail, onSuccess: done });
  if (!status.data || status.data.verified || !status.data.email) return null;
  const busy = send.isPending || confirm.isPending;
  return (
    <section id="verify-email" aria-labelledby="verify-email-title" className="scroll-mt-24 rounded-xl border border-primary/25 bg-primary/5 p-4 text-sm space-y-3">
      <h2 id="verify-email-title" className="flex items-center gap-2 text-base font-semibold">
        <MailCheck aria-hidden className="h-5 w-5 shrink-0 text-primary" />{say("Verify your email", "أكّد بريدك الإلكتروني")}
      </h2>
      <p className="break-words">
        {send.data?.status === "sent" ? say("We sent a code to ", "أرسلنا رمزاً إلى ") : say("Needed before you can join or run a committee. We will send a code to ", "يلزم التأكيد قبل الانضمام إلى لجنة أو إدارتها. سنرسل رمزاً إلى ")}
        <bdi className="font-medium [overflow-wrap:anywhere]">{status.data.email}</bdi>
      </p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        if (!busy && code.length === 6) confirm.mutate({ code });
      }}>
        <Button type="button" className="h-11" variant={send.data ? "outline" : "default"} disabled={busy} onClick={() => send.mutate()}>
          {send.isPending ? say("Sending…", "جارٍ الإرسال…") : send.data ? say("Send again", "إرسال مجدداً") : say("Send code", "إرسال الرمز")}
        </Button>
        <label className="grow basis-32">
          <span className="block mb-1">{say("6-digit code", "الرمز (٦ أرقام)")}</span>
          <Input className="h-11 text-base tracking-[0.3em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code"
            value={code} aria-invalid={!!error} aria-describedby={error ? "verify-email-error" : undefined}
            onChange={event => setCode(cleanCode(event.target.value))} />
        </label>
        <Button className="h-11" disabled={busy || code.length !== 6}>
          {confirm.isPending ? say("Checking…", "جارٍ التحقق…") : say("Verify", "تأكيد")}
        </Button>
      </form>
      {error && <p id="verify-email-error" role="alert" className="text-destructive">{error}</p>}
    </section>
  );
}

/** Shown to staff when the person they are adding has not proven their address. */
export function SendCodeTo({ email }: { email: string }) {
  const ar = useT().lang === "ar";
  const invite = trpc.account.verifyEmailInvite.useMutation();
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={invite.isPending || invite.isSuccess} onClick={() => invite.mutate({ email })}>
        {invite.isPending ? (ar ? "جارٍ الإرسال…" : "Sending…") : ar ? "إرسال رمز التأكيد إليه" : "Send them a verification code"}
      </Button>
      {invite.isSuccess && <p role="status">{invite.data.status === "verified"
        ? ar ? "أكّد هذا الشخص بريده. أعد المحاولة الآن." : "This person has just verified their email. Try again now."
        : ar ? "أُرسل الرمز. يدخله الشخص في ملفه الشخصي، ثم أعد المحاولة هنا." : "Code sent. They enter it in their profile, then you try again here."}</p>}
      {invite.isError && <p role="alert" className="text-destructive">{institutionProblem(invite.error, ar)}</p>}
    </div>
  );
}
