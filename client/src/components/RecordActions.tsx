import { useState, type FormEvent, type ReactNode } from "react";
import { Ban, Loader2, PencilLine, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { SignerField, useSigner } from "@/components/DecisionBar";
import { useCommitteeRefresh } from "@/components/CommitteeWork";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

function Action({ trigger, title, note, children, open, setOpen, busy }: {
  trigger: ReactNode; title: string; note: string; children: ReactNode;
  open: boolean; setOpen: (open: boolean) => void; busy: boolean;
}) {
  const ar = useT().lang === "ar";
  return (
    <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent dir={ar ? "rtl" : "ltr"} className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader className="pe-6 text-start sm:text-start">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{note}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function useAction() {
  const ar = useT().lang === "ar";
  const refresh = useCommitteeRefresh();
  const [open, setOpen] = useState(false);
  const failed = (id: number) => (error: { message: string; data?: { code?: string } | null }) => {
    toast.error(error.data?.code === "CONFLICT"
      ? ar ? "تغيّر السجل. راجع حالته الحالية." : "This record changed. Check its current status."
      : ar ? "تعذّر الحفظ. راجع حالة الطلب قبل المحاولة مرة أخرى." : `Not saved. ${error.message}`);
    void refresh(id);
  };
  return { ar, l: (en: string, arabic: string) => ar ? arabic : en, refresh, open, setOpen, failed };
}

const Submit = ({ busy, danger, children }: { busy: boolean; danger?: boolean; children: ReactNode }) => (
  <Button type="submit" variant={danger ? "destructive" : "default"} className="h-11 w-full" disabled={busy}>
    {busy && <Loader2 aria-hidden className="animate-spin" />}{children}
  </Button>
);
const reasonOf = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return String(new FormData(event.currentTarget).get("reason") ?? "").trim();
};

/** End a recorded approval. The number stays public and shows as withdrawn. */
export function WithdrawAction({ id, irbNumber, onDone }: { id: number; irbNumber?: string | null; onDone?: () => void }) {
  const { l, refresh, open, setOpen, failed } = useAction();
  const signer = useSigner();
  const withdraw = trpc.admin.retractApplication.useMutation({
    retry: false,
    onError: failed(id),
    onSuccess: () => {
      setOpen(false);
      toast.success(l("Approval withdrawn.", "سُحبت الموافقة."));
      onDone?.();
      void refresh(id);
    },
  });
  return (
    <Action open={open} setOpen={setOpen} busy={withdraw.isPending}
      title={l("Withdraw this approval", "سحب هذه الموافقة")}
      note={l("The certificate stops being valid at once and the applicant is told. The record is kept.",
        "تتوقف صلاحية الشهادة فورًا ويُبلّغ الباحث. يبقى السجل محفوظًا.")}
      trigger={<Button size="sm" variant="outline" className="text-destructive" data-record="withdraw"><Ban aria-hidden />{l("Withdraw", "سحب")}</Button>}>
      <form className="space-y-3 text-sm" onSubmit={event => {
        const reason = reasonOf(event);
        if (!withdraw.isPending && reason.length >= 10) withdraw.mutate({ applicationId: id, reason, ...signer.send() });
      }}>
        {irbNumber && <p><bdi dir="ltr" className="break-all font-mono text-xs">{irbNumber}</bdi></p>}
        <label className="block space-y-1">
          <span className="font-medium">{l("Reason, shown to the applicant", "السبب، وسيظهر للباحث")}</span>
          <Textarea name="reason" dir="auto" required minLength={10} maxLength={2000} rows={3} />
        </label>
        <SignerField signer={signer} member={false} />
        <Submit busy={withdraw.isPending} danger>{l("Withdraw approval", "سحب الموافقة")}</Submit>
      </form>
    </Action>
  );
}

/** Put a rejected application back in the queue for a fresh decision. */
export function ReopenAction({ id }: { id: number }) {
  const { l, refresh, open, setOpen, failed } = useAction();
  const reopen = trpc.admin.reopenDecision.useMutation({
    retry: false,
    onError: failed(id),
    onSuccess: () => { setOpen(false); toast.success(l("Back in the queue.", "أُعيد إلى القائمة.")); void refresh(id); },
  });
  return (
    <Action open={open} setOpen={setOpen} busy={reopen.isPending}
      title={l("Reopen this decision", "إعادة فتح القرار")}
      note={l("The rejection is lifted and the study goes back to the committee.", "يُلغى الرفض وتعود الدراسة إلى اللجنة.")}
      trigger={<Button size="sm" variant="outline" data-record="reopen"><RotateCcw aria-hidden />{l("Reopen", "إعادة فتح")}</Button>}>
      <form className="space-y-3 text-sm" onSubmit={event => {
        const reason = reasonOf(event);
        if (!reopen.isPending && reason.length >= 10) reopen.mutate({ applicationId: id, reason });
      }}>
        <label className="block space-y-1">
          <span className="font-medium">{l("Reason, kept in the log", "السبب، ويُحفظ في السجل")}</span>
          <Textarea name="reason" dir="auto" required minLength={10} maxLength={2000} rows={3} />
        </label>
        <Submit busy={reopen.isPending}>{l("Reopen", "إعادة فتح")}</Submit>
      </form>
    </Action>
  );
}

const details = [
  ["researchTitle", "Study title", "عنوان الدراسة"],
  ["principalInvestigator", "Lead researcher", "الباحث الرئيسي"],
  ["piInstitution", "Institution", "المؤسسة"],
  ["piDepartment", "Department", "القسم"],
] as const;

/** Fix a typing mistake on the record. Only edited fields are sent. */
export function CorrectAction({ id }: { id: number }) {
  const { l, open, setOpen } = useAction();
  return (
    <Action open={open} setOpen={setOpen} busy={false}
      title={l("Correct details", "تصحيح البيانات")}
      note={l("Fix a spelling mistake. The old and new values are kept in the log.", "صحّح خطأ كتابيًا. تُحفظ القيمة القديمة والجديدة في السجل.")}
      trigger={<Button size="sm" variant="ghost" data-record="correct"><PencilLine aria-hidden />{l("Correct details", "تصحيح البيانات")}</Button>}>
      <CorrectForm id={id} done={() => setOpen(false)} />
    </Action>
  );
}
function CorrectForm({ id, done }: { id: number; done: () => void }) {
  const { ar, l, refresh, failed } = useAction();
  const app = trpc.application.getById.useQuery({ id }, { retry: false, gcTime: 0, refetchOnWindowFocus: false });
  const correct = trpc.admin.correctRecord.useMutation({
    retry: false,
    onError: failed(id),
    onSuccess: () => { done(); toast.success(l("Details corrected.", "صُححت البيانات.")); void refresh(id); },
  });
  if (app.isError) return <p role="alert" className="text-sm">{l("Could not load the details.", "تعذّر تحميل البيانات.")}</p>;
  if (!app.data) return <p role="status" className="text-sm">{l("Loading", "جارٍ التحميل")}</p>;
  const current = app.data;
  return (
    <form className="space-y-3 text-sm" onSubmit={event => {
      const reason = reasonOf(event);
      const data = new FormData(event.currentTarget);
      const changes = Object.fromEntries(details.flatMap(([key]) => {
        const value = String(data.get(key) ?? "").trim();
        return value && value !== (current[key] ?? "") ? [[key, value]] : [];
      }));
      if (!Object.keys(changes).length) { toast.info(l("Nothing changed.", "لم يتغيّر شيء.")); return; }
      if (!correct.isPending && reason.length >= 10) correct.mutate({ applicationId: id, reason, changes });
    }}>
      {details.map(([key, en, arabic]) => (
        <label key={key} className="block space-y-1">
          <span className="font-medium">{ar ? arabic : en}</span>
          <Input name={key} dir="auto" maxLength={key === "researchTitle" ? 1000 : 255} defaultValue={current[key] ?? ""} />
        </label>
      ))}
      <label className="block space-y-1">
        <span className="font-medium">{l("Why is this being corrected?", "ما سبب التصحيح؟")}</span>
        <Input name="reason" dir="auto" required minLength={10} maxLength={2000} />
      </label>
      <Submit busy={correct.isPending}>{l("Save correction", "حفظ التصحيح")}</Submit>
    </form>
  );
}
