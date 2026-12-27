import { useEffect, useState } from "react";
import { Archive, Check, ChevronRight, Loader2, MoreHorizontal, PauseCircle } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { SignerField, useSigner } from "@/components/DecisionBar";
import { DecisionReceipt } from "@/components/DecisionReceipt";
import { CategoryChip, Waited } from "@/components/DecisionSummary";
import { useCommitteeRefresh } from "@/components/CommitteeWork";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/contexts/LanguageContext";
import { decisionProblem, type DecisionResult, type QueueEntry } from "@/lib/decision";
import { trpc } from "@/lib/trpc";

/** Everything this person may decide, oldest first. Decided studies leave
 * everyone's list on the next poll. */
export function WaitingList({ admin }: { admin: boolean }) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const query = trpc.decide.queue.useQuery({}, { retry: false, gcTime: 0, refetchInterval: 12_000 });
  const signer = useSigner();
  const refresh = useCommitteeRefresh();
  // A study decided here keeps its place as a receipt. The list must not move
  // under someone's finger, or a second tap would land on the next study.
  const [done, setDone] = useState<Record<number, { entry: QueueEntry; result: DecisionResult }>>({});
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  const approve = trpc.decide.act.useMutation({ retry: false });
  const [saving, setSaving] = useState<number | null>(null);
  function decide(entry: QueueEntry) {
    if (saving !== null) return;
    setSaving(entry.id);
    approve.mutate({ applicationId: entry.id, round: entry.round, revision: entry.revision, decision: "approved", ...signer.send() }, {
      onSuccess: result => setDone(current => ({ ...current, [entry.id]: { entry, result } })),
      onError: error => { toast.error(decisionProblem(error, ar)); },
      onSettled: () => { setSaving(null); void refresh(entry.id); },
    });
  }
  if (query.isError && !query.data) return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm">
      {l("Could not load the list.", "تعذّر تحميل القائمة.")}
      <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>{l("Try again", "إعادة المحاولة")}</Button>
    </div>
  );
  if (!query.data) return (
    <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
      <Loader2 aria-hidden className="size-4 animate-spin" />{l("Loading", "جارٍ التحميل")}
    </p>
  );
  const { level, entries } = query.data;
  const editor = level !== "member";
  const rows = [
    ...entries.filter(entry => !done[entry.id]),
    ...Object.values(done).map(item => item.entry),
  ].sort((a, b) => new Date(a.submittedAt ?? 0).getTime() - new Date(b.submittedAt ?? 0).getTime() || a.id - b.id);
  const oneTap = entries.some(entry => entry.oneTap);
  return (
    <section aria-labelledby="waiting-title" className="space-y-3" data-waiting-list>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h2 id="waiting-title" className="text-lg font-semibold">
          {l("Waiting for a decision", "بانتظار القرار")} <span className="tabular-nums text-muted-foreground">({entries.length})</span>
        </h2>
        {oneTap && <div className="w-full sm:w-80"><SignerField signer={signer} as={editor ? "approving" : "reviewing"} /></div>}
      </div>
      {query.isError && <p role="alert" className="text-sm text-destructive">{l("This list may be out of date. Trying again.", "قد تكون القائمة قديمة. نعيد المحاولة.")}</p>}
      {!rows.length && (
        <p role="status" className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
          {l("Nothing is waiting for you.", "لا يوجد طلب بانتظارك.")}
        </p>
      )}
      <ul className="space-y-3">
        {rows.map(entry => done[entry.id]
          ? <li key={entry.id} className="space-y-2 rounded-xl border border-primary/40 bg-card p-4">
              <p dir="auto" className="text-start text-sm text-muted-foreground [overflow-wrap:anywhere]">{entry.title || `#${entry.id}`}</p>
              <DecisionReceipt id={entry.id} admin={admin} outcome={{ kind: "decided", decision: "approved", result: done[entry.id].result }}
                onWithdrawn={() => setDone(current => { const { [entry.id]: _, ...rest } = current; return rest; })} />
            </li>
          : <Row key={entry.id} entry={entry} now={now} member={!editor} editor={editor}
              saving={saving === entry.id} busy={saving !== null} approve={() => decide(entry)} />)}
      </ul>
    </section>
  );
}

function Row({ entry, now, member, editor, saving, busy, approve }: {
  entry: QueueEntry; now: number; member: boolean; editor: boolean; saving: boolean; busy: boolean; approve: () => void;
}) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const [pause, setPause] = useState<"hold" | "archive" | null>(null);
  const { votes } = entry;
  const title = entry.title || `#${entry.id}`;
  return (
    <li data-waiting={entry.id} className="rounded-xl border bg-card p-4 sm:flex sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <CategoryChip category={entry.category} ar={ar} />
          <Waited since={entry.submittedAt} now={now} ar={ar} />
          {votes.approved + votes.rejected > 0 && (
            <span className="text-muted-foreground">
              {l(`${votes.approved} for, ${votes.rejected} against`, `${votes.approved} مع، ${votes.rejected} ضد`)}
            </span>
          )}
          {editor && entry.invited > 0 && (
            <span className="text-muted-foreground">{l(`${entry.invited} invited`, `المدعوون: ${entry.invited}`)}</span>
          )}
        </div>
        <Link href={`/review/${entry.id}`} dir="auto" className="block text-start font-medium leading-snug underline-offset-4 hover:underline [overflow-wrap:anywhere]">
          {title}
        </Link>
        <p className="text-xs text-muted-foreground">
          <bdi>#{entry.id}</bdi> · {entry.oneTap ? l("AI check is clear", "الفحص الآلي سليم")
            : entry.route === "pending" ? l("AI check is running", "الفحص الآلي جارٍ")
            : entry.route === "standard" ? l("AI check is clear. Read it first", "الفحص الآلي سليم. اقرأه أولًا")
            : l("Read it before you decide", "اقرأه قبل القرار")}
        </p>
      </div>
      <div className="mt-3 flex shrink-0 items-center gap-2 sm:mt-0">
        {entry.oneTap && (
          <Button data-decide="approve" className="h-12 flex-1 text-base sm:flex-none" disabled={busy} onClick={approve}>
            {saving ? <Loader2 aria-hidden className="animate-spin" /> : <Check aria-hidden />}
            {member
              ? l(`Recommend approval · ${Math.min(votes.approved + 1, votes.needed)} of ${votes.needed}`, `أوصي بالموافقة · ${Math.min(votes.approved + 1, votes.needed)} من ${votes.needed}`)
              : l("Approve", "موافقة")}
            <span className="sr-only">{title}</span>
          </Button>
        )}
        <Button asChild variant={entry.oneTap ? "outline" : "default"} className={`h-12 text-base ${entry.oneTap ? "" : "flex-1 sm:flex-none"}`}>
          <Link href={`/review/${entry.id}`} data-open>{l("Open", "فتح")}<span className="sr-only"> {title}</span>
            {!entry.oneTap && <ChevronRight aria-hidden className="rtl:rotate-180" />}</Link>
        </Button>
        {editor && (
          <DropdownMenu dir={ar ? "rtl" : "ltr"}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-11" data-more aria-label={`${l("More for", "المزيد عن")} ${title}`}><MoreHorizontal aria-hidden /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem data-pause="hold" onSelect={() => setPause("hold")}><PauseCircle aria-hidden />{l("Put on hold", "تعليق الطلب")}</DropdownMenuItem>
              <DropdownMenuItem data-pause="archive" onSelect={() => setPause("archive")}><Archive aria-hidden />{l("Move to archive", "نقل إلى الأرشيف")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {pause && <PauseDialog action={pause} entry={entry} dismiss={() => setPause(null)} />}
    </li>
  );
}

/** Take a study off the list without deciding it. The server asks for a claim
 * first, so this quietly takes one when nobody else holds the case. */
function PauseDialog({ action, entry, dismiss }: { action: "hold" | "archive"; entry: QueueEntry; dismiss: () => void }) {
  const ar = useT().lang === "ar";
  const l = (en: string, arabic: string) => ar ? arabic : en;
  const utils = trpc.useUtils();
  const refresh = useCommitteeRefresh();
  const act = trpc.work.act.useMutation({ retry: false });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy || reason.trim().length < 10) return;
    setBusy(true);
    const target = { applicationId: entry.id, round: entry.round };
    try {
      const current = await utils.client.work.list.query({ applicationId: entry.id });
      if (current.entries[0]?.claim === "open") await act.mutateAsync({ ...target, action: "take" });
      await act.mutateAsync({ ...target, action, reason: reason.trim() });
      toast.success(action === "hold" ? l("On hold.", "تم التعليق.") : l("Archived.", "تمت الأرشفة."));
      dismiss();
    } catch (error) {
      toast.error(decisionProblem(error as Parameters<typeof decisionProblem>[0], ar));
    } finally {
      setBusy(false);
      void refresh(entry.id);
    }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) dismiss(); }}>
      <DialogContent dir={ar ? "rtl" : "ltr"} className="[overflow-wrap:anywhere]">
        <DialogHeader className="pe-6 text-start sm:text-start">
          <DialogTitle>{action === "hold" ? l("Put on hold", "تعليق الطلب") : l("Move to archive", "نقل إلى الأرشيف")} <bdi>#{entry.id}</bdi></DialogTitle>
          <DialogDescription>{l("It leaves everyone's list and no decision is made. You can bring it back.",
            "يخرج من قوائم الجميع دون اتخاذ قرار. ويمكنك إعادته لاحقًا.")}</DialogDescription>
        </DialogHeader>
        <label className="space-y-1 text-sm">
          <span className="font-medium">{l("Reason, for staff only", "السبب، للفريق فقط")}</span>
          <Textarea dir="auto" rows={3} maxLength={2000} value={reason} disabled={busy} onChange={event => setReason(event.currentTarget.value)} />
        </label>
        <Button className="h-11" data-pause-confirm disabled={busy || reason.trim().length < 10} onClick={() => void save()}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}{l("Save", "حفظ")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
