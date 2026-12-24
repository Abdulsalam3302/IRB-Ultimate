import { useEffect, useRef, useState } from "react";
import { LockKeyhole, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StudyProfileFields } from "@/components/StudyProfileFields";
import { trpc } from "@/lib/trpc";
import {
  isSaudiSite,
  parseStudyProfile,
  studyLabel,
  studyProfileIssue,
  studyProfileSchema,
  type StudyProfile,
} from "@shared/studyProfile";

type SummaryProps = { json?: string | null; ar: boolean };

export function StudyProfileSummary({ json, ar }: SummaryProps) {
  const profile = parseStudyProfile(json);
  if (!profile)
    return (
      <p className="text-sm text-muted-foreground">
        {json
          ? ar
            ? "تعذر عرض بيانات هذه النسخة."
            : "This version’s study details could not be displayed."
          : ar
            ? "لم تُسجّل تفاصيل المواقع في هذه النسخة."
            : "No study sites recorded for this version."}
      </p>
    );
  const fields = [
    ["sector", ar ? "القطاع" : "Sector"],
    ["specialty", ar ? "التخصص" : "Specialty"],
    ["piQualification", ar ? "مؤهل الباحث الرئيس" : "PI qualification"],
    ["scope", ar ? "نطاق الدراسة" : "Study scope"],
  ] as const;
  return (
    <div
      className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere] print:hidden"
      dir={ar ? "rtl" : "ltr"}
    >
      <dl className="grid grid-cols-2 gap-3">
        {fields.map(([key, label]) => (
          <div key={key}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium">
              <bdi>{studyLabel(key, profile[key], ar) || "—"}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      <ol className="divide-y border-t">
        {profile.sites.map((site, index) => {
          const location = [
            site.city,
            studyLabel("region", site.region, ar),
            ar && isSaudiSite(site.country) ? "السعودية" : site.country,
          ].filter(Boolean);
          return (
            <li key={index} className="space-y-1 pt-3 pb-2 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <p className="font-medium">
                  <bdi>
                    {site.name || (ar ? "موقع غير مسمى" : "Unnamed site")}
                  </bdi>
                </p>
                <span className="text-xs text-muted-foreground">
                  {studyLabel("role", site.role, ar)}
                </span>
              </div>
              {location.length > 0 && (
                <p className="text-muted-foreground">
                  <bdi>{location.join(ar ? "، " : ", ")}</bdi>
                </p>
              )}
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                {site.source && (
                  <span>
                    {ar ? "مصدر البيانات" : "Data source"} ·{" "}
                    <bdi>{studyLabel("source", site.source, ar)}</bdi>
                  </span>
                )}
                <span
                  className={
                    site.access === "pending"
                      ? "rounded bg-amber-100 px-1.5 font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-200"
                      : undefined
                  }
                >
                  {ar ? "الإذن المبلّغ عنه" : "Reported access"} ·{" "}
                  <bdi>{studyLabel("access", site.access, ar) || "—"}</bdi>
                </span>
              </p>
              {site.reference && (
                <p className="text-xs text-muted-foreground">
                  {ar ? "المرجع" : "Reference"} · <bdi>{site.reference}</bdi>
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {profile.sites.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {ar
            ? "الموافقة الأخلاقية لا تمنح حق الوصول إلى البيانات ولا تحل محل إذن الموقع."
            : "Ethics approval does not grant database access or replace site permission."}
        </p>
      )}
    </div>
  );
}

type EditorProps = SummaryProps & {
  appId: number;
  piInstitution: string | null;
  disabled?: boolean;
  onEditingChange: (editing: boolean) => void;
  onSaved?: () => void;
};

export function StudyProfileEditor({
  appId,
  json,
  ar,
  piInstitution,
  disabled,
  onEditingChange,
  onSaved,
}: EditorProps) {
  const utils = trpc.useUtils();
  const mutation = trpc.application.saveStudyProfile.useMutation({
    retry: false,
  });
  const [draft, setDraft] = useState<{
    value: StudyProfile | null;
    previous: string | null;
  } | null>(null);
  const [problem, setProblem] = useState<"conflict" | "save" | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const saved = parseStudyProfile(json);
  const issue = studyProfileIssue(draft ? draft.value : saved, ar);
  const invalid =
    !!draft?.value && !studyProfileSchema.safeParse(draft.value).success;
  const stale = draft && draft.previous !== (json ?? null);
  const busy = disabled || saving;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onEditingChange(false);
    };
  }, [onEditingChange]);
  const edit = (value: StudyProfile | null) => {
    setDraft(current => ({
      value,
      previous: current ? current.previous : (json ?? null),
    }));
    onEditingChange(true);
    setProblem(null);
  };
  const close = () => {
    setDraft(null);
    setProblem(null);
    onEditingChange(false);
  };
  const refresh = () =>
    Promise.all([
      utils.application.getById.invalidate({ id: appId }),
      utils.application.getSubmissionReadiness.invalidate({ id: appId }),
      utils.application.myApplications.invalidate(),
      utils.chatApplication.history.invalidate({ applicationId: appId }),
    ]);
  const save = async () => {
    if (
      !draft ||
      invalid ||
      stale ||
      busy ||
      inFlight.current ||
      problem === "conflict"
    )
      return;
    inFlight.current = true;
    setSaving(true);
    setProblem(null);
    try {
      const saved = await mutation.mutateAsync({
        id: appId,
        studyProfile: draft.value,
        previous: draft.previous,
      });
      await refresh();
      if (!mounted.current) return;
      onSaved?.();
      const current = utils.application.getById.getData({ id: appId });
      if (!current || current.studyProfileJson !== saved.studyProfileJson) {
        setProblem("conflict");
        return;
      }
      close();
      toast.success(ar ? "حُفظت تفاصيل الدراسة." : "Study details saved.");
    } catch (error) {
      const conflict =
        (error as { data?: { code?: string } }).data?.code === "CONFLICT";
      setProblem(conflict ? "conflict" : "save");
      if (conflict) await refresh();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  return (
    <section
      id="studyProfile"
      className="min-w-0 scroll-mt-32 space-y-3 rounded-xl border p-4 text-sm print:hidden"
    >
      {!draft && json && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            {ar ? "تفاصيل الدراسة ومواقعها" : "Study details and sites"}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => edit(saved)}
          >
            <Pencil aria-hidden />
            {ar ? "تعديل" : "Edit study details"}
          </Button>
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <LockKeyhole className="size-3.5 shrink-0" aria-hidden />
        {ar
          ? "بيانات خاصة بالطلب. أدخل أسماء المواقع هنا فقط واتركها خارج المحادثة ونص البروتوكول."
          : "Private to this application. Enter site names here and keep them out of chat and protocol text."}
      </p>
      {!draft && json ? (
        <StudyProfileSummary json={json} ar={ar} />
      ) : (
        <fieldset disabled={busy} className="min-w-0">
          <StudyProfileFields
            value={draft?.value ?? null}
            onChange={edit}
            ar={ar}
            piInstitution={piInstitution ?? ""}
          />
        </fieldset>
      )}
      {draft && !draft.value && draft.previous && (
        <p role="status">
          {ar
            ? "سيزيل الحفظ تفاصيل الدراسة من هذه المسودة."
            : "Saving will remove the study details from this draft."}
        </p>
      )}
      {issue && (
        <p
          role="status"
          className="font-medium text-amber-800 dark:text-amber-300"
        >
          {issue}
        </p>
      )}
      {draft && (
        <>
          {(stale && !saving) || problem === "conflict" ? (
            <p role="alert">
              {ar
                ? "تغيّرت البيانات المحفوظة. تجاهل تعديلاتك وراجع النسخة الجديدة."
                : "The saved details changed. Discard your edits and review the updated version."}
            </p>
          ) : (
            problem && (
              <p role="alert">
                {ar
                  ? "تعذر تأكيد الحفظ. تحقق من البيانات وحاول مجدداً."
                  : "Could not confirm the save. Check the details and try again."}
              </p>
            )
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || invalid || !!stale || problem === "conflict"}
              onClick={() => void save()}
            >
              {saving
                ? ar
                  ? "جارٍ الحفظ…"
                  : "Saving…"
                : ar
                  ? "حفظ تفاصيل الدراسة"
                  : "Save study details"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={close}
            >
              {ar ? "تجاهل التعديلات" : "Discard changes"}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
