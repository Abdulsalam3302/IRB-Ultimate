import { useEffect, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { getMutationKey } from "@trpc/react-query";
import { ExternalLink, PenLine } from "lucide-react";
import { DecisionPanel } from "@/components/Governance";
import { StudyProfileSummary } from "@/components/StudyProfileSummary";
import { parseStudyProfile, studyLabel } from "@shared/studyProfile";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

type Case = { id: number; round: number };

export function ChairDecision({ id, round, enabled, busy }: Case & { enabled: boolean; busy: boolean }) {
  const ar = useT().lang === "ar";
  const [open, setOpen] = useState(false);
  if (!enabled) {
    return (
      <Button asChild size="sm" variant="outline">
        <a href="#chair-workspace" onClick={() => {
          const workspace = document.getElementById("chair-workspace");
          if (workspace instanceof HTMLDetailsElement) {
            workspace.open = true;
            workspace.querySelector("summary")?.focus({ preventScroll: true });
          }
        }}>
          {ar ? "إعداد صلاحية التوقيع" : "Set up signing"}
        </a>
      </Button>
    );
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" data-work="decide" disabled={busy}>
          <PenLine aria-hidden />
          {ar ? "تسجيل القرار" : "Record decision"}
          <span className="sr-only"> #{id}</span>
        </Button>
      </DialogTrigger>
      {open && <ChairDecisionDialog id={id} round={round} dismiss={() => setOpen(false)} />}
    </Dialog>
  );
}

// Mount for one selected row only. The parent queue removes this dialog when
// a case is taken, paused, closed, or replaced by a new submission round.
export function ChairDecisionDialog({ id, round, dismiss }: Case & { dismiss: () => void }) {
  const ar = useT().lang === "ar";
  const utils = trpc.useUtils();
  const saving = useIsMutating({ mutationKey: getMutationKey(trpc.admin.finalDecision) }) > 0;
  const profile = trpc.governance.profile.useQuery(undefined, {
    retry: false, gcTime: 0, refetchOnMount: "always",
  });
  const application = trpc.application.getById.useQuery({ id }, {
    retry: false, gcTime: 0, refetchOnMount: "always",
    refetchInterval: query => query.state.data?.decisionRoute === "pending" ? 15_000 : false,
  });
  const app = application.data;
  const sites = parseStudyProfile(app?.studyProfileJson);
  const pending = sites?.sites.filter(site => site.access === "pending").length ?? 0;
  const fresh = profile.isFetchedAfterMount && application.isFetchedAfterMount;
  const failed = profile.isError || application.isError;
  const allowed = profile.data?.appointed && profile.data.issuanceEnabled &&
    (profile.data.level === "admin" || (!profile.data.chairWorkspace && profile.data.level === "senior"));
  const current = app && app.id === id && app.submissionCount === round && !!app.submittedAt &&
    !app.humanDecisionAt && ["pending_admin", "under_review"].includes(app.status) && !!app.decisionRoute;
  const stale = fresh && !failed && (!allowed || !current);
  useEffect(() => {
    if (stale) void utils.work.list.invalidate();
  }, [stale, utils]);
  return (
    <DialogContent
      dir={ar ? "rtl" : "ltr"}
      className="max-h-[90dvh] grid-cols-1 overflow-y-auto overscroll-contain p-4 sm:max-w-2xl sm:p-6 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 [&_select]:min-w-0"
      showCloseButton={!saving}
      onEscapeKeyDown={event => { if (saving) event.preventDefault(); }}
      onInteractOutside={event => event.preventDefault()}
    >
      <DialogHeader className="pr-6 text-start sm:text-start">
        <DialogTitle>{ar ? "تسجيل القرار" : "Record decision"} <bdi>#{id}</bdi></DialogTitle>
        <DialogDescription>
          {ar ? "الجولة" : "Round"} {round} · {ar
            ? "راجع الطلب ومستنداته قبل تسجيل قرارك."
            : "Review the application and supporting documents before recording your decision."}
        </DialogDescription>
      </DialogHeader>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          {ar ? "تعذّر التحقق من الطلب وصلاحية التوقيع." : "Could not verify the application and signing authority."}
          <Button variant="outline" disabled={application.isFetching || profile.isFetching}
            onClick={() => { void profile.refetch(); void application.refetch(); }}>
            {ar ? "إعادة المحاولة" : "Retry"}
          </Button>
        </div>
      ) : !fresh ? (
        <p role="status">{ar ? "جارٍ التحقق من الطلب…" : "Checking the current application…"}</p>
      ) : !allowed || !current ? (
        <p role="status">{ar ? "لم تعد هذه الجولة متاحة للبت فيها. راجع القائمة المحدّثة." : "This round is no longer available. Check the updated queue."}</p>
      ) : (
        <>
          <div className="min-w-0 space-y-1">
            <p dir="auto" className="font-medium">{app.researchTitle}</p>
            <a target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-4" href={`/application/${id}`}>
              {ar ? "مراجعة الطلب في علامة تبويب جديدة" : "Review application in a new tab"}
              <ExternalLink aria-hidden className="size-4 shrink-0" />
            </a>
          </div>
          {sites && (
            <details className="min-w-0 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
              <summary className="cursor-pointer font-medium">
                <bdi>{studyLabel("specialty", sites.specialty, ar)}</bdi>
                {" · "}{ar ? "المواقع" : "Sites"} {sites.sites.length}
                {pending > 0 && <span className="text-amber-800 dark:text-amber-300">
                  {" · "}{ar ? "أذونات معلقة" : "Permissions pending"} {pending}
                </span>}
              </summary>
              <div className="mt-3">
                <StudyProfileSummary json={app.studyProfileJson} ar={ar} />
              </div>
            </details>
          )}
          <DecisionPanel
            key={app.decisionRoute}
            app={app}
            preferDirect
            onResolved={() => { dismiss(); void utils.governance.profile.invalidate(); }}
          />
        </>
      )}
    </DialogContent>
  );
}
