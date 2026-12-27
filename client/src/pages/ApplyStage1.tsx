import { CommitteeChoice } from "@/components/CommitteeChoice";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import type { inferRouterOutputs } from "@trpc/server";
import { ArrowRight, CheckCircle, FileUp, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { AppRouter } from "../../../server/routers";
import { useAuth } from "@/_core/hooks/useAuth";
import { ApplySteps, SaveStatus } from "@/components/ApplySteps";
import { CoAuthors } from "@/components/CoAuthors";
import { Navbar } from "@/components/Navbar";
import { StudyProfileFields } from "@/components/StudyProfileFields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/contexts/LanguageContext";
import { useApplicationUpload } from "@/hooks/useApplicationUpload";
import { createDraftSaver, type DraftSaveStatus } from "@/lib/draftSaver";
import { trpc } from "@/lib/trpc";
import { researchTypeLabel } from "@shared/applicationLabels";
import { getRequiredFieldIssue } from "@shared/applicationRequirements";
import { canEditApplication } from "@shared/applicationWorkflow";
import { stage1FieldLabel } from "@shared/stage1Fields";
import {
  parseStudyProfile, studyLabel, studyOptions, studyProfileIssue, studyProfileSchema, type StudyProfile,
} from "@shared/studyProfile";
import { RESEARCH_TYPE_LABELS, type ResearchType } from "@shared/types";

type Application = inferRouterOutputs<AppRouter>["application"]["getById"];
const textKeys = [
  "researchTitle", "principalInvestigator", "piEmail", "piInstitution", "piDepartment", "fundingSource",
  "estimatedDuration", "retrospectiveDataSource", "clinicalTrialDetails", "questionnaireFileUrl",
  "supplementaryFilesJson", "nbceCertificateUrl", "labHeadName", "labHeadEmail", "labHeadPhone",
] as const;
type TextKey = (typeof textKeys)[number];
type Basics = Record<TextKey, string> & { researchType: ResearchType | ""; labHeadApproval: boolean };
type Draft = { basics: Basics; profile: StudyProfile | null };

// Asked for before the next step. Everything else can wait for the last step.
const needed = ["researchType", "researchTitle", "principalInvestigator", "piEmail", "piInstitution", "piDepartment"] as const;
const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

function basicsOf(app: Application): Basics {
  return {
    ...(Object.fromEntries(textKeys.map(key => [key, app[key] ?? ""])) as Record<TextKey, string>),
    researchType: app.researchType ?? "",
    labHeadApproval: app.labHeadApproval ?? false,
  };
}

/** Send what can be saved now. A half-typed email must not hold back the rest. */
function payload({ researchType, labHeadApproval, piEmail, ...basics }: Basics) {
  return {
    ...basics,
    ...(researchType ? { researchType } : {}),
    ...(!piEmail.trim() || validEmail(piEmail) ? { piEmail: piEmail.trim() } : {}),
    ...(researchType === "laboratory" ? { labHeadApproval } : {}),
  };
}

function attachments(raw: string): { name: string; url: string }[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// The data source answer can be read by the drafting assistant. Only offer
// generic categories, never site names, custom sources or references.
export function retrospectiveSourceTypes(value: StudyProfile | null, ar: boolean) {
  const types = value?.sites
    .filter(site => site.role !== "conduct" && Object.hasOwn(studyOptions.source, site.source))
    .map(site => studyLabel("source", site.source, ar));
  return Array.from(new Set(types)).join(ar ? "، " : ", ");
}

// A submitter may be a coordinator. Only offer the shortcut if neither
// existing field belongs to a different investigator.
export function matchingInvestigator(
  form: { principalInvestigator: string; piEmail: string },
  user: { name?: string | null; email?: string | null }
) {
  const name = user.name?.trim(), email = user.email?.trim();
  const enteredName = form.principalInvestigator.trim(), enteredEmail = form.piEmail.trim();
  if (!name || getRequiredFieldIssue(name) || name.length > 255 || /[\r\n]/.test(name) ||
      !email || email.length > 320 || !validEmail(email) ||
      (enteredName && enteredEmail) || (enteredName && enteredName !== name) ||
      (enteredEmail && enteredEmail.toLowerCase() !== email.toLowerCase())) return null;
  return { principalInvestigator: enteredName || name, piEmail: enteredEmail || email };
}

export default function ApplyStage1() {
  const { id } = useParams<{ id: string }>();
  const appId = /^\d+$/.test(id || "") ? Number(id) : 0;
  const { user, loading } = useAuth();
  const { lang } = useT();
  const isAr = lang === "ar";
  const [, setLocation] = useLocation();
  const query = trpc.application.getById.useQuery({ id: appId }, {
    enabled: Boolean(user && Number.isSafeInteger(appId) && appId > 0),
    // Start from a fresh read, then keep local edits during background updates.
    refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  if (loading || query.isLoading || (query.isFetching && !query.isFetchedAfterMount)) return (
    <div role="status" className="flex min-h-screen items-center justify-center gap-2">
      <Loader2 className="size-5 animate-spin" />{isAr ? "جارٍ التحميل…" : "Loading…"}
    </div>
  );
  const app = query.data;
  if (!user || !app || app.applicantId !== user.id) return (
    <>
      <Navbar />
      <main className="container space-y-3 py-12">
        <p>{isAr ? "تعذر فتح الطلب. تحقق من تسجيل الدخول ثم أعد المحاولة." : "This application could not be opened. Check that you are signed in and try again."}</p>
        <a href="/dashboard" className="underline">{isAr ? "طلباتي" : "My applications"}</a>
      </main>
    </>
  );
  if (!canEditApplication(app)) return (
    <>
      <Navbar />
      <main className="container space-y-3 py-12">
        <p>{isAr ? "هذا الطلب مغلق للتحرير." : "Editing is closed for this application."}</p>
        <Button onClick={() => setLocation(`/application/${appId}`)}>{isAr ? "عرض حالة الطلب" : "View application status"}</Button>
      </main>
    </>
  );
  return <BasicsEditor key={app.id} app={app} user={user} />;
}

function BasicsEditor({ app, user }: { app: Application; user: { name?: string | null; email?: string | null } }) {
  const appId = app.id;
  const [, setLocation] = useLocation();
  const { lang } = useT();
  const isAr = lang === "ar";
  const saveDraft = trpc.application.saveDraft.useMutation();
  const saveProfile = trpc.application.saveStudyProfile.useMutation({ retry: false });
  const upload = useApplicationUpload(appId);

  const [draft, setDraft] = useState<Draft>(() => ({ basics: basicsOf(app), profile: parseStudyProfile(app.studyProfileJson) }));
  const latest = useRef(draft);
  const storedProfile = useRef<string | null>(app.studyProfileJson ?? null);
  const savedProfile = useRef(JSON.stringify(draft.profile));
  const [status, setStatus] = useState<DraftSaveStatus>("saved");
  const [problem, setProblem] = useState<"conflict" | "save" | null>(null);
  const [shown, setShown] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const mounted = useRef(true);
  const { basics, profile } = draft;
  const profileUnreadable = Boolean(app.studyProfileJson && !parseStudyProfile(app.studyProfileJson));

  const persist = useRef(async (value: Draft) => {
    await saveDraft.mutateAsync({ id: appId, ...payload(value.basics) });
    const next = JSON.stringify(value.profile);
    if (next === savedProfile.current || (value.profile && !studyProfileSchema.safeParse(value.profile).success)) return;
    // Sites are saved against the version we loaded, so another tab is never overwritten.
    const saved = await saveProfile.mutateAsync({ id: appId, studyProfile: value.profile, previous: storedProfile.current });
    storedProfile.current = saved.studyProfileJson;
    savedProfile.current = next;
  });
  const saver = useRef<ReturnType<typeof createDraftSaver<Draft>> | null>(null);
  saver.current ??= createDraftSaver(draft, async value => {
    try {
      await persist.current(value);
      if (mounted.current) setProblem(null);
    } catch (error) {
      if (mounted.current) setProblem((error as { data?: { code?: string } }).data?.code === "CONFLICT" ? "conflict" : "save");
      throw error;
    }
  }, next => { if (mounted.current) setStatus(next); });

  const update = (change: (current: Draft) => Draft) => {
    latest.current = change(latest.current);
    setDraft(latest.current);
    saver.current!.update(latest.current);
  };
  const set = (patch: Partial<Basics>) => update(current => ({ ...current, basics: { ...current.basics, ...patch } }));

  useEffect(() => {
    mounted.current = true;
    const warn = (event: BeforeUnloadEvent) => {
      if (!saver.current!.isDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(window.location.hash.slice(1));
      target?.closest("details")?.setAttribute("open", "");
      target?.focus();
    });
    return () => {
      mounted.current = false;
      cancelAnimationFrame(frame);
      window.removeEventListener("beforeunload", warn);
      saver.current!.stop();
      void saver.current!.flush().catch(() => {});
    };
  }, []);

  const leave = async (path: string) => {
    if (leaving || uploading) return;
    setLeaving(true);
    try {
      await saver.current!.flush();
      setLocation(path);
    } catch {
      toast.error(isAr ? "لم تُحفظ آخر التغييرات. أعد المحاولة قبل المتابعة." : "Your latest changes were not saved. Try again before you continue.");
    } finally {
      if (mounted.current) setLeaving(false);
    }
  };
  const problemWith = (key: (typeof needed)[number]) => {
    const issue = getRequiredFieldIssue(basics[key]);
    if (issue) return isAr ? `أكمل «${stage1FieldLabel(key, true)}».` : `Add the ${stage1FieldLabel(key, false).toLowerCase()}.`;
    if (key === "piEmail" && !validEmail(basics.piEmail)) return isAr ? "أدخل بريداً إلكترونياً صحيحاً." : "Enter a valid email address.";
    return null;
  };
  const next = () => {
    const missing = needed.filter(problemWith);
    setShown(missing);
    if (missing.length) return document.getElementById(missing[0])?.focus();
    void leave(`/apply/${appId}/stage2`);
  };

  const addFiles = async (files: File[], key: "questionnaireFileUrl" | "supplementaryFilesJson" | "nbceCertificateUrl") => {
    if (uploading || !files.length) return;
    if (key === "supplementaryFilesJson" && files.length + attachments(basics.supplementaryFilesJson).length > 25)
      return void toast.error(isAr ? "الحد الأقصى 25 ملفاً." : "You can attach up to 25 files.");
    // One file at a time, and no moving on until the whole batch is stored.
    setUploading(true);
    try {
      for (const file of files) {
        try {
          const { url } = await upload(file, key === "supplementaryFilesJson" ? "supplementary" : key === "nbceCertificateUrl" ? "nbce_certificate" : "questionnaire");
          if (key === "supplementaryFilesJson")
            set({ supplementaryFilesJson: JSON.stringify([...attachments(latest.current.basics.supplementaryFilesJson), { name: file.name, url }]) });
          else set({ [key]: url });
        } catch {
          toast.error(isAr ? `تعذّر رفع «${file.name}». تحقق من نوع الملف وحجمه (حتى 15 ميغابايت).` : `Could not upload “${file.name}”. Check the file type and size (up to 15 MB).`);
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const field = (key: TextKey, options: { max: number; label?: string; hint?: string; example?: string; type?: string; rows?: number; optional?: boolean }) => {
    const error = shown.includes(key) ? problemWith(key as (typeof needed)[number]) : null;
    const shared = {
      id: key, name: key, value: basics[key], maxLength: options.max, disabled: leaving,
      dir: options.type ? "ltr" as const : "auto" as const, placeholder: options.example,
      "aria-invalid": Boolean(error), "aria-describedby": error || options.hint ? `${key}-note` : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [key]: event.target.value }),
    };
    return (
      <div className="min-w-0 space-y-2">
        <Label htmlFor={key}>
          {options.label ?? stage1FieldLabel(key, isAr)}
          {options.optional && <span className="font-normal text-muted-foreground">{isAr ? "(اختياري)" : "(optional)"}</span>}
        </Label>
        {options.rows ? <Textarea {...shared} rows={options.rows} /> : <Input {...shared} type={options.type ?? "text"} />}
        {(error || options.hint) && (
          <p id={`${key}-note`} role={error ? "alert" : undefined} className={`text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
            {error || options.hint}
          </p>
        )}
      </div>
    );
  };
  const filePicker = (key: "questionnaireFileUrl" | "supplementaryFilesJson" | "nbceCertificateUrl", label: string, accept: string, inputId: string, multiple = false) => (
    <>
      <input id={inputId} type="file" className="hidden" accept={accept} multiple={multiple} onChange={event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        void addFiles(files, key);
      }} />
      <Button id={key} type="button" variant="outline" size="sm" disabled={uploading || leaving} onClick={() => document.getElementById(inputId)?.click()}>
        {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileUp className="size-4" aria-hidden />}
        {uploading ? (isAr ? "جارٍ الرفع…" : "Uploading…") : label}
      </Button>
    </>
  );
  const storedFile = (label: string, remove: () => void) => (
    <p className="flex items-center gap-2 rounded-lg border p-2 text-sm">
      <CheckCircle className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Button type="button" variant="ghost" size="icon" disabled={uploading || leaving} onClick={remove} aria-label={isAr ? `حذف ${label}` : `Remove ${label}`}>
        <Trash2 className="size-4" aria-hidden />
      </Button>
    </p>
  );
  const type = basics.researchType;
  const suggestedSource = type === "retrospective" && !basics.retrospectiveDataSource.trim() ? retrospectiveSourceTypes(profile, isAr) : "";
  const profileProblem = profile && !studyProfileSchema.safeParse(profile).success ? studyProfileIssue(profile, isAr) : null;
  const me = matchingInvestigator(basics, user);
  const card = "space-y-5 rounded-xl border bg-card p-4 sm:p-6";

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container max-w-2xl space-y-6 py-6 sm:py-8">
        <ApplySteps current="stage1" isAr={isAr} disabled={leaving || uploading} go={step => void leave(`/apply/${appId}/${step}`)} />
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold sm:text-3xl">{isAr ? "ابدأ بالأساسيات" : "Start with the basics"}</h1>
          <SaveStatus status={status} isAr={isAr} />
        </header>
        {problem && (
          <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 p-3 text-sm">
            <p>{problem === "conflict"
              ? isAr ? "تغيّر هذا الطلب في نافذة أخرى. انسخ تعديلاتك ثم أعد تحميل الصفحة." : "This application changed in another window. Copy your edits, then reload the page."
              : isAr ? "لم تُحفظ آخر التغييرات. بقيت إجاباتك في هذه الصفحة." : "Your latest changes were not saved. They are still on this page."}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void saver.current!.flush().catch(() => {})}>{isAr ? "إعادة الحفظ" : "Save again"}</Button>
          </div>
        )}

        <CommitteeChoice applicationId={appId} value={app.institutionId} disabled={leaving} />

        <section className={card} aria-labelledby="your-study">
          <h2 id="your-study" className="text-lg font-semibold">{isAr ? "دراستك" : "Your study"}</h2>
          {field("researchTitle", { max: 2000, example: isAr ? "مثال: جودة النوم لدى الممرضين في الرياض" : "Example: Sleep quality of nurses in Riyadh" })}
          <div className="space-y-2">
            <Label htmlFor="researchType">{isAr ? "نوع الدراسة" : "Type of study"}</Label>
            <select id="researchType" name="researchType" value={type} disabled={leaving} aria-invalid={shown.includes("researchType") && !type}
              className="h-10 w-full rounded-md border border-input bg-background px-2 text-base focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              onChange={event => set({ researchType: event.target.value as ResearchType | "" })}>
              <option value="" disabled>{isAr ? "اختر النوع" : "Choose a type"}</option>
              {(Object.keys(RESEARCH_TYPE_LABELS) as ResearchType[]).map(key => <option key={key} value={key}>{researchTypeLabel(key, isAr)}</option>)}
            </select>
            {shown.includes("researchType") && !type && <p role="alert" className="text-sm text-destructive">{isAr ? "اختر نوع الدراسة." : "Choose the type of study."}</p>}
          </div>
          {type === "retrospective" && (
            <div className="space-y-2">
              {field("retrospectiveDataSource", { max: 20_000, rows: 2, label: isAr ? "مصدر البيانات ومن يأذن باستخدامها" : "Data source, and who gives permission",
                hint: isAr ? "لا تكتب أسماء مواقع أو مرضى." : "Leave out site names and patient names.",
                example: isAr ? "مثال: السجلات الإلكترونية بإذن من إدارة السجلات" : "Example: Electronic records, with permission from the records department" })}
              {suggestedSource && (
                <Button type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-2 text-start" disabled={leaving}
                  onClick={() => set({ retrospectiveDataSource: suggestedSource })}>
                  {isAr ? "استخدام أنواع المصادر" : "Use source types"} · {suggestedSource}
                </Button>
              )}
            </div>
          )}
          {type === "clinical_trial" && field("clinicalTrialDetails", { max: 20_000, rows: 2, label: isAr ? "تسجيل التجربة أو موافقة الغذاء والدواء" : "Trial registration or SFDA approval",
            example: isAr ? "مثال: ستُسجل في السجل السعودي للتجارب السريرية قبل البدء" : "Example: Will be registered in the Saudi Clinical Trials Registry before the start" })}
          {type === "survey_questionnaire" && (
            <div className="space-y-2">
              <p className="text-sm font-medium">{isAr ? "ملف الاستبيان" : "Questionnaire file"}</p>
              {basics.questionnaireFileUrl
                ? storedFile(isAr ? "تم رفع الاستبيان" : "Questionnaire uploaded", () => set({ questionnaireFileUrl: "" }))
                : filePicker("questionnaireFileUrl", isAr ? "رفع الاستبيان" : "Upload questionnaire", ".pdf,.doc,.docx,.xlsx,.xls", "questionnaire-upload")}
            </div>
          )}
          {type === "laboratory" && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <Checkbox id="labHeadApproval" checked={basics.labHeadApproval} disabled={leaving} onCheckedChange={checked => set({ labHeadApproval: checked === true })} />
                <Label htmlFor="labHeadApproval">{isAr ? "وافق رئيس المختبر على الدراسة" : "The head of laboratory agreed to this study"}</Label>
              </div>
              {basics.labHeadApproval && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {field("labHeadName", { max: 255 })}
                  {field("labHeadEmail", { max: 320, type: "email" })}
                  {field("labHeadPhone", { max: 64, type: "tel" })}
                </div>
              )}
            </div>
          )}
        </section>

        <section className={card} aria-labelledby="lead">
          <div>
            <h2 id="lead" className="text-lg font-semibold">{isAr ? "الباحث الرئيس" : "Lead researcher"}</h2>
            <p className="text-sm text-muted-foreground">{isAr ? "نملأ هذه البيانات من حسابك أو طلبك السابق. عدّلها إذا كان الباحث الرئيس شخصاً آخر." : "We fill this in from your account or last application. Change it if someone else leads the study."}</p>
          </div>
          {me && (
            <Button type="button" size="sm" variant="outline" disabled={leaving} onClick={() => set(me)}>
              {isAr ? "أنا الباحث الرئيس" : "I am the lead researcher"}
            </Button>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            {field("principalInvestigator", { max: 255, label: isAr ? "الاسم الكامل" : "Full name" })}
            {field("piEmail", { max: 320, type: "email", label: isAr ? "البريد الإلكتروني" : "Email" })}
            {field("piInstitution", { max: 255 })}
            {field("piDepartment", { max: 255 })}
          </div>
        </section>

        <details className="rounded-xl border bg-card p-4 sm:p-6">
          <summary className="cursor-pointer text-lg font-semibold">{isAr ? "تفاصيل ومرفقات اختيارية" : "Optional details and files"}</summary>
          <div className="space-y-6 pt-5">
            <div className="grid gap-5 sm:grid-cols-2">
              {field("fundingSource", { max: 255, example: isAr ? "مثال: تمويل ذاتي" : "Example: Self-funded" })}
              {field("estimatedDuration", { max: 128, example: isAr ? "مثال: 12 شهراً" : "Example: 12 months" })}
            </div>
            <CoAuthors appId={appId} isAr={isAr} />
            <fieldset id="studyProfile" tabIndex={-1} disabled={leaving} className="min-w-0 space-y-2">
              {profileUnreadable && !profile ? (
                <p role="alert" className="text-sm">{isAr ? "تعذّر عرض المواقع المحفوظة. لن تتغيّر عند حفظ هذه الصفحة." : "The saved sites could not be shown. Saving this page leaves them unchanged."}</p>
              ) : (
                <StudyProfileFields value={profile} ar={isAr} piInstitution={basics.piInstitution} onChange={next => update(current => ({ ...current, profile: next }))} />
              )}
              {profileProblem && <p role="alert" className="text-sm text-destructive">{profileProblem}</p>}
            </fieldset>
            <section className="space-y-3" aria-labelledby="files">
              <h3 id="files" className="font-medium">{isAr ? "ملفات" : "Files"}</h3>
              <p className="text-sm text-muted-foreground">{isAr ? "المقترح والسير الذاتية ونماذج الموافقة الفارغة. لا ترفع بيانات المشاركين." : "Proposal, CVs and blank consent forms. Do not upload participant data."}</p>
              {attachments(basics.supplementaryFilesJson).map((file, index) => (
                <div key={file.url}>{storedFile(file.name, () => set({ supplementaryFilesJson: JSON.stringify(attachments(latest.current.basics.supplementaryFilesJson).filter((_, i) => i !== index)) }))}</div>
              ))}
              <div className="flex flex-wrap gap-2">
                {filePicker("supplementaryFilesJson", isAr ? "إضافة ملفات" : "Add files", ".pdf,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx", "supplementary-upload", true)}
                {!basics.nbceCertificateUrl && filePicker("nbceCertificateUrl", isAr ? "إضافة شهادة التدريب" : "Add training certificate", ".pdf,.jpg,.jpeg,.png", "cert-upload")}
              </div>
              {basics.nbceCertificateUrl && storedFile(isAr ? "شهادة التدريب على أخلاقيات البحث" : "Research ethics training certificate", () => set({ nbceCertificateUrl: "" }))}
            </section>
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="ghost" disabled={leaving || uploading} onClick={() => void leave("/dashboard")}>{isAr ? "حفظ والعودة لاحقاً" : "Save and finish later"}</Button>
          <Button type="button" size="lg" disabled={leaving || uploading} onClick={next}>
            {leaving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {isAr ? "التالي: الدراسة" : "Next: the study"}
            <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
      </main>
    </div>
  );
}
