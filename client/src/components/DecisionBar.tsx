import { useEffect, useId, useRef, useState } from "react";
import { Check, Loader2, PenLine, Undo2, X } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/contexts/LanguageContext";
import {
  addReason, approveLabel, changeReasons, decisionProblem, openNotes, rejectReasons, savedSigner, saveSigner,
  uncertain, type DecisionCard, type DecisionResult,
} from "@/lib/decision";
import { trpc } from "@/lib/trpc";
import { useCommitteeRefresh } from "@/components/CommitteeWork";

export type Outcome =
  | { kind: "decided"; decision: "approved" | "rejected"; result: DecisionResult }
  | { kind: "changes" };

/** The name on the record. Offices share accounts, so it can be edited here. */
export function useSigner(accountName?: string | null) {
  const { user } = useAuth();
  const [edited, setEdited] = useState<string | null>(null);
  const value = edited ?? savedSigner(user?.id, accountName ?? user?.name);
  return {
    value,
    change: (name: string) => { setEdited(name); saveSigner(user?.id, name); },
    send: () => value.trim() ? { signerName: value.trim() } : {},
  };
}
export function SignerField({ signer, as = "approving" }: { signer: ReturnType<typeof useSigner>; as?: "approving" | "reviewing" | "signing" }) {
  const ar = useT().lang === "ar";
  const id = useId();
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <label htmlFor={id} className="shrink-0 text-muted-foreground">
        {{ approving: ar ? "الموافقة باسم" : "Approving as", reviewing: ar ? "المراجعة باسم" : "Reviewing as", signing: ar ? "باسم" : "Signing as" }[as]}
      </label>
      <span className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-dashed ps-2.5 pe-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 sm:max-w-72">
        <input id={id} dir="auto" maxLength={160} autoComplete="off" value={signer.value} data-signer
          placeholder={ar ? "اكتب اسمك" : "Type your name"}
          onChange={event => signer.change(event.currentTarget.value)}
          className={`h-9 w-full min-w-0 bg-transparent text-base font-medium outline-none sm:text-sm ${ar ? "text-right" : "text-left"}`} />
        <PenLine aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </span>
    </div>
  );
}

type Props = { card: DecisionCard; onOutcome: (outcome: Outcome) => void; onUnconfirmed?: () => void };

/** Approve, reject or ask for changes. One bar for every staff screen. Mount it
 * with a key of id, round and revision so typed text never moves to another study. */
export function DecisionBar({ card, onOutcome, onUnconfirmed }: Props) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const refresh = useCommitteeRefresh();
  const signer = useSigner(card.accountName);
  const [asking, setAsking] = useState<"rejected" | "changes" | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const sending = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (asking) box.current?.focus(); }, [asking]);

  const failed = async (error: Parameters<typeof decisionProblem>[0]) => {
    // Never resend by itself. Show the saved state, then let the person decide.
    setProblem(decisionProblem(error, ar));
    if (uncertain(error)) onUnconfirmed?.();
    await refresh(card.id);
    sending.current = false;
  };
  const done = (outcome: Outcome) => { onOutcome(outcome); void refresh(card.id); };
  const act = trpc.decide.act.useMutation({
    retry: false,
    onError: failed,
    onSuccess: (result, input) => done({ kind: "decided", decision: input.decision, result }),
  });
  const send = trpc.decide.requestChanges.useMutation({
    retry: false,
    onError: failed,
    onSuccess: () => done({ kind: "changes" }),
  });
  const busy = act.isPending || send.isPending || act.isSuccess || send.isSuccess;
  const member = card.level === "member";
  const { label, acknowledged } = approveLabel(card, ar);
  const voted = card.votes.mine;
  const target = { applicationId: card.id, round: card.round, revision: card.revision };
  const max = asking === "changes" ? 2000 : 4000;
  const short = text.trim().length < 10;

  function approve() {
    if (busy || sending.current) return;
    sending.current = true;
    setProblem("");
    act.mutate({ ...target, decision: "approved", ...(acknowledged && { acknowledged: true }), ...signer.send() });
  }
  function submitReason() {
    if (busy || sending.current || short) return;
    sending.current = true;
    setProblem("");
    if (asking === "changes") send.mutate({ ...target, reason: text.trim(), ...signer.send() });
    else act.mutate({ ...target, decision: "rejected", reason: text.trim(), ...signer.send() });
  }
  function toggle(next: "rejected" | "changes") {
    setText("");
    setProblem("");
    setAsking(asking === next ? null : next);
  }

  const reasons = asking === "changes" ? changeReasons : rejectReasons;
  const aiActions = asking === "changes" ? openNotes(card, ar).flatMap(note => note.action?.trim() || []) : [];
  const step = Math.min(card.votes.approved + 1, card.votes.needed);
  return (
    <section id="decision-bar" data-decision-bar tabIndex={-1} aria-label={l("Your decision", "قرارك")}
      className="sticky bottom-0 z-40 mt-6 max-h-[85dvh] overflow-y-auto border-t bg-background/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_24px_-16px_rgba(6,46,35,0.35)] backdrop-blur outline-none">
      <div className="container mx-auto max-w-3xl space-y-3">
        {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
        {voted ? (
          <p role="status" className="py-2 text-sm font-medium">
            {voted === "approved" ? l("You recommended approval.", "أوصيت بالموافقة.") : l("You recommended rejection.", "أوصيت بالرفض.")}{" "}
            {l("One more matching vote settles it.", "يكتمل القرار بصوت مماثل آخر.")}
          </p>
        ) : !card.intact ? (
          <p role="status" className="text-sm">
            {l("The saved copy of this version could not be verified, so it cannot be decided yet.",
              "تعذّر التحقق من النسخة المحفوظة لهذا الطلب، لذلك لا يمكن البت فيه الآن.")}
            {!member && " " + l("You can ask the applicant to send it again.", "يمكنك أن تطلب من الباحث إرساله من جديد.")}
          </p>
        ) : <SignerField signer={signer} as={member ? "reviewing" : asking ? "signing" : "approving"} />}

        {asking && !voted && (
          <form className="space-y-2" onSubmit={event => { event.preventDefault(); submitReason(); }}>
            <label htmlFor="decision-reason" className="text-sm font-medium">
              {asking === "changes" ? l("What should the applicant change?", "ما المطلوب تعديله؟")
                : l("Why? The applicant will read this.", "ما السبب؟ سيقرؤه الباحث.")}
            </label>
            <div role="group" aria-label={l("Common reasons", "أسباب شائعة")} className="flex flex-wrap gap-2">
              {reasons.map(({ chip, text: sentence }) => (
                <Button key={chip[0]} type="button" size="sm" variant="secondary" className="h-9 rounded-full" disabled={busy}
                  onClick={() => { setText(addReason(text, sentence[ar ? 1 : 0], max)); box.current?.focus(); }}>
                  {chip[ar ? 1 : 0]}
                </Button>
              ))}
              {aiActions.length > 0 && (
                <Button type="button" size="sm" variant="outline" className="h-9 rounded-full" disabled={busy} data-ai-reasons
                  onClick={() => { setText(aiActions.reduce((all, item) => addReason(all, item, max), text)); box.current?.focus(); }}>
                  {l("Add the AI notes", "أضف الملاحظات الآلية")}
                </Button>
              )}
            </div>
            <Textarea ref={box} id="decision-reason" dir="auto" rows={3} maxLength={max} value={text} disabled={busy}
              aria-describedby="decision-reason-hint" className="max-h-40 text-base sm:text-sm"
              onChange={event => setText(event.currentTarget.value)} />
            <p id="decision-reason-hint" className="text-xs text-muted-foreground">
              {l("One short sentence is enough.", "تكفي جملة قصيرة واحدة.")}
            </p>
            <div className="flex gap-2">
              <Button type="submit" data-send-reason variant={asking === "changes" ? "default" : "destructive"} className="h-12 flex-1 text-base" disabled={busy || short}>
                {busy && <Loader2 aria-hidden className="animate-spin" />}
                {asking === "changes" ? l("Send to the applicant", "إرسال إلى الباحث")
                  : member ? l("Recommend rejection", "أوصي بالرفض") : l("Reject", "رفض")}
              </Button>
              <Button type="button" variant="outline" className="h-12" disabled={busy} onClick={() => setAsking(null)}>{l("Back", "رجوع")}</Button>
            </div>
          </form>
        )}

        {!asking && !voted && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr]">
            {card.intact && <Button data-decide="approve" onClick={approve} disabled={busy}
              className="col-span-2 h-auto min-h-14 flex-col gap-0 whitespace-normal py-2 text-base font-semibold sm:col-span-1">
              <span className="flex items-center gap-2">
                {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <Check aria-hidden className="size-5" />}
                {busy ? l("Saving", "جارٍ الحفظ") : label}
              </span>
              <span className="text-xs font-normal opacity-90">
                {member
                  ? step < card.votes.needed ? l(`${step} of ${card.votes.needed}`, `${step} من ${card.votes.needed}`)
                    : l(`${step} of ${card.votes.needed}. This issues the certificate`, `${step} من ${card.votes.needed}. تصدر الشهادة فورًا`)
                  : l("Issues the certificate now", "تصدر الشهادة فورًا")}
              </span>
            </Button>}
            {card.intact && <Button data-decide="reject" variant="outline" className={`h-12 text-base sm:h-auto ${member ? "col-span-2 sm:col-span-1" : ""}`} disabled={busy} onClick={() => toggle("rejected")}>
              <X aria-hidden />{member ? l("Recommend rejection", "أوصي بالرفض") : l("Reject", "رفض")}
            </Button>}
            {!member && <Button data-decide="changes" variant="outline" className={`h-12 text-base sm:h-auto ${card.intact ? "" : "col-span-2 sm:col-span-1 sm:min-h-12"}`} disabled={busy} onClick={() => toggle("changes")}>
              <Undo2 aria-hidden />{l("Ask for changes", "طلب تعديل")}
            </Button>}
          </div>
        )}
      </div>
    </section>
  );
}
