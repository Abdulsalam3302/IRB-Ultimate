import { DraftProcessingNotice } from "@/components/PrivacyNoticeLink";
import { CommitteeChoice } from "@/components/CommitteeChoice";
import { StudyProfileFields } from "@/components/StudyProfileFields";
import {
  parseStudyProfile, studyLabel, studyOptions, studyProfileIssue, studyProfileSchema,
  type StudyProfile,
} from "@shared/studyProfile";
import { canEditApplication } from "@shared/applicationWorkflow";
import { STAGE1_FIELDS, getRequiredFieldIssue } from "@shared/applicationRequirements";
import {
  researchTypeLabel,
  reviewCategoryLabel,
} from "@shared/applicationLabels";
import { stage1FieldLabel, labelStage1Text } from "@shared/stage1Fields";
import { useApplicationUpload } from "@/hooks/useApplicationUpload";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Checkbox } from "@/components/ui/checkbox";
import { trpc } from "@/lib/trpc";
import { useLocation, useParams } from "wouter";
import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { Navbar } from "@/components/Navbar";
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle,
  Loader2,
  Upload,
  Plus,
  Trash2,
  UserPlus,
  Users,
  FileUp,
  AlertCircle,
  Info,
  Sparkles,
} from "lucide-react";
import { Stage2ReviewResult } from "@/components/Stage2ReviewResult";
import {
  reviewView,
  storedReview,
  type ReviewView,
} from "@/lib/aiReviewPresentation";
import {
  RESEARCH_TYPE_LABELS,
  RESEARCH_TYPE_REQUIREMENTS,
} from "@shared/types";
import type { IrbCategory, ResearchType } from "@shared/types";

interface AuthorForm {
  name: string;
  email: string;
  phone: string;
  institution: string;
  department: string;
  country: string;
}
const emptyAuthor: AuthorForm = {
  name: "",
  email: "",
  phone: "",
  institution: "",
  department: "",
  country: "",
};

export default function ApplyStage1() {
  const { id } = useParams<{ id: string }>();
  const appId = /^\d+$/.test(id || "") ? Number(id) : 0;
  return <Stage1Editor appId={appId} key={appId} />;
}

// The retrospective answer can be read by the drafting assistant. Only offer
// known generic categories, never site names, custom sources or references.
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
      !email || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      (enteredName && enteredEmail) || (enteredName && enteredName !== name) ||
      (enteredEmail && enteredEmail.toLowerCase() !== email.toLowerCase())) return null;
  return { principalInvestigator: enteredName || name, piEmail: enteredEmail || email };
}

export function ProvisionalReviewPath({ category, isAr }: { category: IrbCategory; isAr: boolean }) {
  return (
    <div className="space-y-2">
      <Label htmlFor="irbCategory">
        {isAr ? "مسار المراجعة المبدئي" : "Provisional review path"}
      </Label>
      <output
        id="irbCategory"
        tabIndex={-1}
        aria-describedby="review-path-help"
        className="flex min-h-10 items-center rounded-md border bg-muted/50 px-3 py-2 text-sm"
      >
        {reviewCategoryLabel(category, isAr)}
      </output>
      <p id="review-path-help" className="text-sm text-muted-foreground">
        {category === "full_board"
          ? isAr
            ? "تظهر المراجعة الكاملة افتراضيًا. بعد التقديم، يمكن للجنة تقييم أهلية دراستك للمراجعة المعجّلة."
            : "Full board is the default. After submission, the committee can assess whether your study qualifies for expedited review."
          : isAr
            ? "تحدّد اللجنة مسار المراجعة المناسب بعد التقديم."
            : "The committee confirms the appropriate review path after submission."}
      </p>
    </div>
  );
}

function Stage1Editor({ appId }: { appId: number }) {
  const [, setLocation] = useLocation();
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const { lang } = useT();
  const isAr = lang === "ar";

  const query = trpc.application.getById.useQuery(
    { id: appId },
    {
      enabled: isAuthenticated && appId > 0 && Number.isSafeInteger(appId),
      // Initialize from a fresh read, then preserve edits during background updates.
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    }
  );
  const app = query.isFetchedAfterMount ? query.data : undefined;
  const { data: existingAuthors } = trpc.authors.getByApplication.useQuery(
    { applicationId: appId },
    { enabled: isAuthenticated && appId > 0 && Number.isSafeInteger(appId) }
  );

  const [form, setForm] = useState({
    researchType: "",
    irbCategory: "full_board",
    researchTitle: "",
    principalInvestigator: "",
    piEmail: "",
    piInstitution: "",
    piDepartment: "",
    fundingSource: "",
    estimatedDuration: "",
    questionnaireFileUrl: "",
    retrospectiveDataSource: "",
    clinicalTrialDetails: "",
    supplementaryFilesJson: "",
    labHeadApproval: false,
    labHeadName: "",
    labHeadEmail: "",
    labHeadPhone: "",
  });
  const [aiResult, setAiResult] = useState<ReviewView | null>(null);
  const [profile, setProfile] = useState<StudyProfile | null>(null);
  const profileBaseline = useRef<string | null>(null);
  const [profileEdited, setProfileEdited] = useState(false);
  const actionLock = useRef(false);
  const [continuing, setContinuing] = useState(false);
  const [showAiResult, setShowAiResult] = useState(false);
  const [newAuthor, setNewAuthor] = useState<AuthorForm>({ ...emptyAuthor });
  const [showAuthorForm, setShowAuthorForm] = useState(false);
  const [uploading, setUploading] = useState(false);
  // One-shot hydration guard: re-running on every refetch destroys
  // in-flight typing. Only hydrate once per appId.
  const initialisedFor = useRef<number | null>(null);

  useEffect(() => {
    if (!app) return;
    if (initialisedFor.current === app.id) return;
    profileBaseline.current = app.studyProfileJson ?? null;
    setProfile(parseStudyProfile(app.studyProfileJson));
    setProfileEdited(false);
    setForm({
      researchType: app.researchType || "",
      irbCategory: app.irbCategory || "full_board",
      researchTitle: app.researchTitle || "",
      principalInvestigator: app.principalInvestigator || "",
      piEmail: app.piEmail || "",
      piInstitution: app.piInstitution || "",
      piDepartment: app.piDepartment || "",
      fundingSource: app.fundingSource || "",
      estimatedDuration: app.estimatedDuration || "",
      questionnaireFileUrl: app.questionnaireFileUrl || "",
      retrospectiveDataSource: app.retrospectiveDataSource || "",
      clinicalTrialDetails: app.clinicalTrialDetails || "",
      supplementaryFilesJson: app.supplementaryFilesJson || "",
      labHeadApproval: app.labHeadApproval || false,
      labHeadName: app.labHeadName || "",
      labHeadEmail: app.labHeadEmail || "",
      labHeadPhone: app.labHeadPhone || "",
    });
    setAiResult(
      storedReview(app.stage1AiFeedback, app.stage1AiScore, app.stage1Passed)
    );
    setShowAiResult(Boolean(app.stage1AiFeedback));
    initialisedFor.current = app.id;
  }, [app]);

  const saveStage1 = trpc.application.saveStage1.useMutation();
  const runAiReview = trpc.application.runStage1Review.useMutation();
  const uploadFile = useApplicationUpload(appId);
  const addAuthor = trpc.authors.add.useMutation();
  const removeAuthor = trpc.authors.remove.useMutation();
  const aiEnhanceStage1 = trpc.application.aiEnhanceStage1.useMutation();
  const utils = trpc.useUtils();

  // AI Enhance & Re-review state.
  const [enhanceProgress, setEnhanceProgress] = useState<string | null>(null);
  const [enhanceAlert, setEnhanceAlert] = useState(false); // yellow review banner
  const enhancedValues = useRef<Record<string, string>>({});
  const preEnhanceSnapshot = useRef<typeof form | null>(null);
  const [undoExpiresAt, setUndoExpiresAt] = useState<number | null>(null);
  // Live elapsed seconds while AI work is in flight (smoother perceived wait).
  const [aiElapsedSec, setAiElapsedSec] = useState(0);
  const aiBusy =
    runAiReview.isPending || aiEnhanceStage1.isPending || saveStage1.isPending;
  useEffect(() => {
    if (!aiBusy) {
      setAiElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setAiElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [aiBusy]);

  const handleAiEnhance = async () => {
    if (actionLock.current) return;
    actionLock.current = true;
    // Snapshot pre-enhance state for the 60s undo pill.
    preEnhanceSnapshot.current = { ...form };
    try {
      if (!(await saveRequiredFields())) return;
      setEnhanceProgress(isAr ? "تحسين الحقول..." : "Enhancing fields…");
      const before = { ...form };
      const result = await aiEnhanceStage1.mutateAsync({ id: appId });
      // Apply enhanced fields to local state — only the gateway fields the
      // server function actually targets.
      const enhanced = result.fields as Record<string, string>;
      enhancedValues.current = {};
      setForm(current => {
        const next = { ...current };
        for (const [key, value] of Object.entries(enhanced)) {
          if (
            Object.hasOwn(current, key) &&
            typeof value === "string" &&
            value &&
            typeof current[key as keyof typeof current] === "string" &&
            current[key as keyof typeof current] ===
              before[key as keyof typeof before] &&
            value !== before[key as keyof typeof before]
          ) {
            (next as Record<string, unknown>)[key] = value;
            enhancedValues.current[key] = value;
          }
        }
        return next;
      });
      setEnhanceAlert(true);
      setUndoExpiresAt(Date.now() + 60_000);
      // Update the AI result card with the new review.
      if (result.review) {
        setAiResult(reviewView(result.review));
        setShowAiResult(true);
      }
      // Refresh getById so the persisted version shows on next mount.
      utils.application.getById.invalidate({ id: appId });
      toast.success(isAr ? "تم التحسين والمراجعة" : "Enhanced & re-reviewed");
    } catch {
      toast.error(
        isAr
          ? "تعذر إكمال التحسين. بقيت إجاباتك هنا؛ أعد المحاولة."
          : "Enhancement could not be completed. Your answers remain here; retry when ready."
      );
    } finally {
      setEnhanceProgress(null);
      actionLock.current = false;
    }
  };

  const handleUndoEnhance = () => {
    if (!preEnhanceSnapshot.current) return;
    const original = preEnhanceSnapshot.current;
    setForm(current => {
      const next = { ...current };
      for (const [key, value] of Object.entries(enhancedValues.current)) {
        if (current[key as keyof typeof current] === value)
          (next as Record<string, unknown>)[key] =
            original[key as keyof typeof original];
      }
      return next;
    });
    setEnhanceAlert(false);
    setUndoExpiresAt(null);
    toast.success(isAr ? "تم التراجع" : "Reverted to your original values");
  };

  // Auto-expire the undo pill at 60s.
  useEffect(() => {
    if (!undoExpiresAt) return;
    const t = setTimeout(
      () => setUndoExpiresAt(null),
      undoExpiresAt - Date.now()
    );
    return () => clearTimeout(t);
  }, [undoExpiresAt]);

  const safeParseSupplementary = (
    raw: string | null | undefined
  ): { name: string; url: string }[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const uploadFiles = async (files: File[], field: "questionnaireFileUrl" | "supplementaryFilesJson") => {
    if (uploading || continuing || files.length === 0) return;
    if (field === "supplementaryFilesJson" && files.length + safeParseSupplementary(form.supplementaryFilesJson).length > 25) {
      toast.error(isAr ? "الحد الأقصى 25 ملفاً تكميلياً." : "You can attach up to 25 supplementary files.");
      return;
    }
    // Keep one encoded file in memory and block navigation until the whole batch finishes.
    setUploading(true);
    try {
      for (const file of files) await handleFileUpload(file, field);
    } finally {
      setUploading(false);
    }
  };

  const handleFileUpload = async (
    file: File,
    field: "questionnaireFileUrl" | "supplementaryFilesJson"
  ) => {
    try {
      const result = await uploadFile(
        file,
        field === "supplementaryFilesJson" ? "supplementary" : "questionnaire"
      );
      if (field === "supplementaryFilesJson") {
        setForm(prev => {
          const existing = safeParseSupplementary(prev.supplementaryFilesJson);
          existing.push({ name: file.name, url: result.url });
          return { ...prev, supplementaryFilesJson: JSON.stringify(existing) };
        });
      } else {
        setForm(prev => ({ ...prev, [field]: result.url }));
      }
      toast.success(
        isAr
          ? `تم رفع الملف "${file.name}" بنجاح`
          : `File "${file.name}" uploaded successfully`
      );
    } catch {
      toast.error(isAr
        ? `تعذّر رفع «${file.name}». تحقّق من نوع الملف وحجمه (حتى 15 ميغابايت) ثم أعد المحاولة.`
        : `Could not upload “${file.name}”. Check the format and size (up to 15 MB), then retry.`);
    }
  };

  const handleAddAuthor = async () => {
    if (!newAuthor.name || !newAuthor.email) {
      toast.error(
        isAr
          ? "اسم المؤلف والبريد الإلكتروني مطلوبان"
          : "Author name and email are required"
      );
      return;
    }
    try {
      await addAuthor.mutateAsync({
        applicationId: appId,
        name: newAuthor.name,
        email: newAuthor.email,
        phone: newAuthor.phone || undefined,
        institution: newAuthor.institution || undefined,
        department: newAuthor.department || undefined,
        country: newAuthor.country.trim() || undefined,
      });
      setNewAuthor({ ...emptyAuthor });
      setShowAuthorForm(false);
      utils.authors.getByApplication.invalidate({ applicationId: appId });
      toast.success(
        isAr ? "تم إضافة المؤلف بنجاح" : "Author added successfully"
      );
    } catch (error: any) {
      toast.error(error.message || "Failed");
    }
  };

  const handleRemoveAuthor = async (authorId: number) => {
    try {
      await removeAuthor.mutateAsync({ id: authorId, applicationId: appId });
      utils.authors.getByApplication.invalidate({ applicationId: appId });
      toast.success(isAr ? "تم حذف المؤلف" : "Author removed");
    } catch (error: any) {
      toast.error(error.message || "Failed");
    }
  };

  const saveRequiredFields = async () => {
    const missing = STAGE1_FIELDS.find(key => getRequiredFieldIssue(form[key]));
    if (missing) {
      const label = stage1FieldLabel(missing, isAr);
      toast.error(isAr ? `أكمل الحقل المطلوب «${label}»` : `Complete the required field “${label}”`);
      document.getElementById(missing)?.focus();
      return false;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.piEmail.trim())) {
      toast.error(isAr ? "أدخل بريداً إلكترونياً صحيحاً للباحث." : "Enter a valid investigator email address.");
      document.getElementById("piEmail")?.focus();
      return false;
    }
    if (
      form.researchType === "survey_questionnaire" &&
      !form.questionnaireFileUrl
    ) {
      document.getElementById("questionnaireFileUrl")?.focus();
      toast.error(
        isAr
          ? "ملف الاستبيان مطلوب"
          : "Questionnaire file is required for Survey/Questionnaire research"
      );
      return false;
    }
    if (
      form.researchType === "retrospective" &&
      getRequiredFieldIssue(form.retrospectiveDataSource)
    ) {
      document.getElementById("retrospectiveDataSource")?.focus();
      toast.error(
        isAr
          ? "مصدر البيانات مطلوب"
          : "Data source is required for a retrospective study"
      );
      return false;
    }
    if (
      !(form.researchType in RESEARCH_TYPE_LABELS) ||
      !["exempt", "expedited", "full_board"].includes(form.irbCategory)
    ) {
      toast.error(
        isAr
          ? "اختر نوع البحث وفئة المراجعة الصحيحة"
          : "Select a valid research type and review category"
      );
      return false;
    }
    if (profileEdited && profile && !studyProfileSchema.safeParse(profile).success) {
      toast.error(studyProfileIssue(profile, isAr));
      document.getElementById("studyProfile")?.focus();
      return false;
    }
    try {
      const saved = await saveStage1.mutateAsync({
        id: appId,
        ...form,
        ...(profileEdited ? { studyProfile: profile, previousStudyProfile: profileBaseline.current } : {}),
        piEmail: form.piEmail.trim(),
        researchType: form.researchType as ResearchType,
        irbCategory: form.irbCategory as "exempt" | "expedited" | "full_board",
        labHeadApproval: form.labHeadApproval || undefined,
      });
      if (profileEdited && saved.studyProfileJson !== undefined) {
        profileBaseline.current = saved.studyProfileJson;
        setProfile(parseStudyProfile(saved.studyProfileJson));
        setProfileEdited(false);
      }
    } catch (error) {
      if ((error as { data?: { code?: string } })?.data?.code !== "CONFLICT") throw error;
      toast.error(isAr
        ? "تغيّرت المسودة في مكان آخر. احتفظ بتعديلاتك قبل إعادة تحميل الصفحة."
        : "This draft changed elsewhere. Copy your edits before reloading the page.");
      return false;
    }
    return true;
  };
  const handleSaveAndReview = async () => {
    if (actionLock.current) return;
    actionLock.current = true;
    try {
      if (!(await saveRequiredFields())) return;
      toast.success(
        isAr
          ? "حُفظت المعلومات. جارٍ طلب المراجعة الاختيارية…"
          : "Information saved. Requesting optional review…"
      );
      const result = reviewView(await runAiReview.mutateAsync({ id: appId }));
      setAiResult(result);
      setShowAiResult(true);
      if (result.status === "completed")
        toast.success(
          isAr ? "الملاحظات الاسترشادية جاهزة" : "Advisory feedback is ready"
        );
    } catch {
      toast.error(
        isAr
          ? "تعذر إكمال الحفظ أو المراجعة. بقيت إجاباتك في هذه الصفحة؛ أعد المحاولة."
          : "Saving or review could not be completed. Your answers remain on this page; please retry."
      );
    } finally {
      actionLock.current = false;
    }
  };
  const handleContinue = async () => {
    if (actionLock.current || uploading) return;
    actionLock.current = true;
    setContinuing(true);
    try {
      if (await saveRequiredFields()) setLocation(`/apply/${appId}/stage2`);
    } catch {
      toast.error(
        isAr
          ? "تعذر حفظ المعلومات. بقيت إجاباتك هنا؛ أعد المحاولة قبل المتابعة."
          : "Information could not be saved. Your answers remain here; retry before continuing."
      );
    } finally {
      actionLock.current = false;
      setContinuing(false);
    }
  };
  const fieldLabel = (key: string) => stage1FieldLabel(key, isAr);
  const formatReviewText = (text: string) => labelStage1Text(text, isAr);

  const researchType = form.researchType as ResearchType;
  const suggestedSource = researchType === "retrospective" && !form.retrospectiveDataSource.trim()
    ? retrospectiveSourceTypes(profile, isAr) : "";
  const requirements = researchType
    ? RESEARCH_TYPE_REQUIREMENTS[researchType]
    : null;
  const supplementaryFiles = safeParseSupplementary(
    form.supplementaryFilesJson
  );

  useEffect(() => {
    if (!app) return;
    const timer = requestAnimationFrame(() =>
      document.getElementById(window.location.hash.slice(1))?.focus()
    );
    return () => cancelAnimationFrame(timer);
  }, [app?.id]);

  if (query.isLoading || authLoading || (query.isFetching && !query.isFetchedAfterMount)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!app || !user || app.applicantId !== user.id || (query.isError && !initialisedFor.current))
    return (
      <>
        <Navbar />
        <main className="container py-12">
          <p>
            {isAr
              ? "تعذر فتح الطلب. تحقق من تسجيل الدخول ثم أعد المحاولة."
              : "This application could not be opened. Check that you are signed in and retry."}
          </p>
          <a href="/dashboard" className="underline">
            {isAr ? "لوحة التحكم" : "Dashboard"}
          </a>
        </main>
      </>
    );

  if (!canEditApplication(app)) return (
    <><Navbar /><main className="container py-12 space-y-3">
      <p>{isAr ? "هذا الطلب مغلق للتحرير." : "Editing is closed for this application."}</p>
      <Button onClick={() => setLocation(`/application/${appId}`)}>{isAr ? "عرض حالة الطلب" : "View application status"}</Button>
    </main></>
  );
  const investigator = matchingInvestigator(form, user);
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="container py-8 max-w-3xl mx-auto">
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-3">
            <Badge className="bg-primary text-primary-foreground">
              {isAr ? "المرحلة 1 من 2" : "Stage 1 of 2"}
            </Badge>
            <span className="text-sm text-muted-foreground">
              {isAr ? "تصنيف البحث" : "Research Classification"}
            </span>
          </div>
          <Progress value={50} className="h-2" />
        </div>

        <CommitteeChoice applicationId={appId} value={app.institutionId} disabled={continuing || aiBusy} />

        <Card className="mb-6">
          <CardHeader>
            <CardTitle>
              {isAr
                ? "نوع البحث والمعلومات الأساسية"
                : "Research Type & Basic Information"}
            </CardTitle>
            <CardDescription>
              {isAr
                ? "اختر تصميم الدراسة وأكمل بيانات الباحث."
                : "Choose your study design and complete the investigator details."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="researchType">
                  {isAr ? "نوع البحث *" : "Research Type *"}
                </Label>
                <Select
                  disabled={continuing}
                  value={form.researchType}
                  onValueChange={v => setForm({ ...form, researchType: v })}
                >
                  <SelectTrigger id="researchType">
                    <SelectValue
                      placeholder={isAr ? "اختر النوع" : "Select type"}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(RESEARCH_TYPE_LABELS).map(
                      ([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {researchTypeLabel(key as ResearchType, isAr)}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>
              <ProvisionalReviewPath category={form.irbCategory as IrbCategory} isAr={isAr} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="researchTitle">
                {isAr ? "عنوان البحث *" : "Research Title *"}
              </Label>
              <Input
                disabled={continuing}
                dir="auto"
                id="researchTitle" maxLength={2000}
                name="researchTitle"
                placeholder={
                  isAr
                    ? "أدخل العنوان الكامل لبحثك"
                    : "Enter the full title of your research"
                }
                value={form.researchTitle}
                onChange={e =>
                  setForm({ ...form, researchTitle: e.target.value })
                }
              />
            </div>

            <div
              id="investigator"
              className="space-y-4 scroll-mt-28 pt-4 border-t border-forest-900/10"
            >
              <div className="font-mono text-[10.5px] tracking-[0.18em] uppercase text-ink-muted">
                {isAr
                  ? "القسم 2 · الباحث الرئيسي"
                  : "Section 2 · Principal investigator"}
              </div>
              {investigator && (
                <Button type="button" size="sm" variant="outline"
                  className="h-auto max-w-full whitespace-normal"
                  disabled={continuing || saveStage1.isPending}
                  onClick={() => {
                    setForm({ ...form, ...investigator });
                    document.getElementById(form.piInstitution.trim() ? "principalInvestigator" : "piInstitution")?.focus();
                  }}>
                  {isAr ? "أنا الباحث الرئيسي · استخدم اسمي وبريدي" : "I’m the PI · Use my name and email"}
                </Button>
              )}
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="principalInvestigator">
                    {isAr ? "الباحث الرئيسي *" : "Principal Investigator *"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="principalInvestigator" maxLength={255}
                    name="principalInvestigator"
                    placeholder={isAr ? "الاسم الكامل" : "Full name"}
                    value={form.principalInvestigator}
                    onChange={e =>
                      setForm({
                        ...form,
                        principalInvestigator: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="piEmail">
                    {isAr ? "البريد الإلكتروني للباحث *" : "PI Email *"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="piEmail" maxLength={320}
                    name="piEmail"
                    type="email"
                    placeholder="researcher@example.org"
                    value={form.piEmail}
                    onChange={e =>
                      setForm({ ...form, piEmail: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="piInstitution">
                    {isAr ? "المؤسسة *" : "Institution *"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="piInstitution" maxLength={255}
                    name="piInstitution"
                    placeholder={
                      isAr
                        ? "اسم الجامعة أو المستشفى"
                        : "University or hospital name"
                    }
                    value={form.piInstitution}
                    onChange={e =>
                      setForm({ ...form, piInstitution: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="piDepartment">
                    {isAr ? "القسم *" : "Department *"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="piDepartment" maxLength={255}
                    name="piDepartment"
                    placeholder={
                      isAr ? "القسم أو الشعبة" : "Department or division"
                    }
                    value={form.piDepartment}
                    onChange={e =>
                      setForm({ ...form, piDepartment: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="fundingSource">
                    {isAr ? "مصدر التمويل" : "Funding Source"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="fundingSource" maxLength={255}
                    name="fundingSource"
                    placeholder={
                      isAr ? "مثال: تمويل ذاتي" : "e.g., Self-funded, KACST"
                    }
                    value={form.fundingSource}
                    onChange={e =>
                      setForm({ ...form, fundingSource: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="estimatedDuration">
                    {isAr ? "المدة المتوقعة" : "Estimated Duration"}
                  </Label>
                  <Input
                    disabled={continuing}
                    dir="auto"
                    id="estimatedDuration" maxLength={128}
                    name="estimatedDuration"
                    placeholder={isAr ? "مثال: 12 شهر" : "e.g., 12 months"}
                    value={form.estimatedDuration}
                    onChange={e =>
                      setForm({ ...form, estimatedDuration: e.target.value })
                    }
                  />
                </div>
              </div>
            </div>

            <fieldset id="studyProfile" className="min-w-0 scroll-mt-28 space-y-2" tabIndex={-1}
              disabled={continuing || saveStage1.isPending}>
              <legend className="text-sm text-muted-foreground">
                {isAr ? "اختياري في المسودة. يمكنك إكماله قبل التقديم." : "Optional in drafts. You can finish this before submission."}
              </legend>
              {profileBaseline.current && !profile && !profileEdited ? (
                <p className="text-sm" role="alert">
                  {isAr
                    ? "تعذّر عرض تفاصيل الدراسة المحفوظة. لن تتغيّر عند حفظ هذه الصفحة."
                    : "Saved study details could not be displayed. Saving this page will leave them unchanged."}
                </p>
              ) : (
                <StudyProfileFields value={profile} ar={isAr} piInstitution={form.piInstitution}
                  onChange={next => { setProfile(next); setProfileEdited(true); }} />
              )}
            </fieldset>

            {/* Research-Type-Specific Fields */}
            {researchType &&
              requirements &&
              (requirements.mandatory.length > 0 ||
                requirements.optional.length > 0) && (
                <>
                  <Separator />
                  <div>
                    <div className="flex items-center gap-2 mb-3">
                      <Info className="h-4 w-4 text-primary" />
                      <h4 className="font-semibold text-sm">
                        {isAr
                          ? `متطلبات إضافية لـ ${researchTypeLabel(researchType, true)}`
                          : `Additional Requirements for ${RESEARCH_TYPE_LABELS[researchType]}`}
                      </h4>
                    </div>
                    {!isAr && requirements.description && (
                      <p className="text-sm text-muted-foreground mb-4">
                        {requirements.description}
                      </p>
                    )}

                    {researchType === "survey_questionnaire" && (
                      <div className="space-y-2">
                        <Label className="flex items-center gap-1">
                          {isAr ? "ملف الاستبيان *" : "Questionnaire File *"}{" "}
                          <AlertCircle className="h-3 w-3 text-red-500" />
                        </Label>
                        {form.questionnaireFileUrl ? (
                          <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                            <CheckCircle className="h-4 w-4 text-emerald-600" />
                            <span className="text-sm text-emerald-700 truncate flex-1">
                              {isAr ? "تم رفع الملف" : "File uploaded"}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setForm({ ...form, questionnaireFileUrl: "" })
                              }
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        ) : (
                          <div className="border-2 border-dashed rounded-lg p-6 text-center">
                            <FileUp className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                            <p className="text-sm text-muted-foreground mb-2">
                              {isAr
                                ? "ارفع أداة الاستبيان/المسح"
                                : "Upload your questionnaire/survey instrument"}
                            </p>
                            <input
                              type="file"
                              accept=".pdf,.doc,.docx,.xlsx,.xls"
                              className="hidden"
                              id="questionnaire-upload"
                              onChange={e => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void uploadFiles([file], "questionnaireFileUrl");
                              }}
                            />
                            <Button
                              id="questionnaireFileUrl"
                              variant="outline"
                              size="sm"
                              disabled={uploading}
                              onClick={() =>
                                document
                                  .getElementById("questionnaire-upload")
                                  ?.click()
                              }
                            >
                              {uploading ? (
                                <>
                                  <Loader2 className="h-3 w-3 me-1 animate-spin" />{" "}
                                  {isAr ? "جاري الرفع..." : "Uploading..."}
                                </>
                              ) : (
                                <>
                                  <Upload className="h-3 w-3 me-1" />{" "}
                                  {isAr ? "اختر ملف" : "Choose File"}
                                </>
                              )}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {researchType === "retrospective" && (
                      <div className="space-y-2">
                        <Label htmlFor="retrospectiveDataSource" className="flex items-center gap-1">
                          {isAr ? "مصدر البيانات *" : "Data Source *"}{" "}
                          <AlertCircle className="h-3 w-3 text-red-500" />
                        </Label>
                        <Textarea
                          disabled={continuing}
                          dir="auto"
                          id="retrospectiveDataSource" maxLength={20000}
                          name="retrospectiveDataSource"
                          placeholder={
                            isAr
                              ? "صف نوع البيانات دون أسماء الجهات أو الأشخاص"
                              : "Describe the data type without site or participant names"
                          }
                          value={form.retrospectiveDataSource}
                          onChange={e =>
                            setForm({
                              ...form,
                              retrospectiveDataSource: e.target.value,
                            })
                          }
                          rows={3}
                        />
                        {suggestedSource && (
                          <Button type="button" size="sm" variant="outline" disabled={continuing}
                            className="h-auto max-w-full whitespace-normal py-2 text-start"
                            onClick={() => setForm(current => current.retrospectiveDataSource.trim()
                              ? current : { ...current, retrospectiveDataSource: suggestedSource })}>
                            {isAr ? "استخدام أنواع المصادر" : "Use source types"} · {suggestedSource}
                          </Button>
                        )}
                      </div>
                    )}

                    {researchType === "clinical_trial" && (
                      <div className="space-y-4">
                        <div className="space-y-2">
                          <Label htmlFor="clinicalTrialDetails">
                            {isAr
                              ? "تفاصيل التجربة السريرية (اختياري)"
                              : "Clinical Trial Details (Optional)"}
                          </Label>
                          <Textarea
                            disabled={continuing}
                            dir="auto"
                            id="clinicalTrialDetails" maxLength={20000}
                            name="clinicalTrialDetails"
                            placeholder={
                              isAr
                                ? "قدم تفاصيل إضافية عن التجربة السريرية"
                                : "Provide additional details about the clinical trial"
                            }
                            value={form.clinicalTrialDetails}
                            onChange={e =>
                              setForm({
                                ...form,
                                clinicalTrialDetails: e.target.value,
                              })
                            }
                            rows={3}
                          />
                        </div>
                      </div>
                    )}

                    {researchType === "laboratory" && (
                      <div className="space-y-4">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="labHeadApproval"
                            checked={form.labHeadApproval}
                            onCheckedChange={checked =>
                              setForm({ ...form, labHeadApproval: !!checked })
                            }
                          />
                          <Label htmlFor="labHeadApproval" className="text-sm">
                            {isAr
                              ? "لقد حصلت على موافقة رئيس المختبر"
                              : "I have obtained approval from the Head of Laboratory"}
                          </Label>
                        </div>
                        {form.labHeadApproval && (
                          <div className="grid sm:grid-cols-2 gap-4 ps-6 border-s-2 border-primary/20">
                            <div className="space-y-2">
                              <Label htmlFor="labHeadName">
                                {isAr ? "اسم رئيس المختبر" : "Lab Head Name"}
                              </Label>
                              <Input
                                disabled={continuing}
                                dir="auto"
                                id="labHeadName" maxLength={255}
                                name="labHeadName"
                                placeholder={
                                  isAr ? "الاسم الكامل" : "Full name"
                                }
                                value={form.labHeadName}
                                onChange={e =>
                                  setForm({
                                    ...form,
                                    labHeadName: e.target.value,
                                  })
                                }
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="labHeadEmail">
                                {isAr ? "بريد رئيس المختبر" : "Lab Head Email"}
                              </Label>
                              <Input
                                disabled={continuing}
                                dir="auto"
                                id="labHeadEmail" maxLength={320}
                                name="labHeadEmail"
                                type="email"
                                placeholder="researcher@example.org"
                                value={form.labHeadEmail}
                                onChange={e =>
                                  setForm({
                                    ...form,
                                    labHeadEmail: e.target.value,
                                  })
                                }
                              />
                            </div>
                            <div className="space-y-2 sm:col-span-2">
                              <Label htmlFor="labHeadPhone">
                                {isAr ? "هاتف رئيس المختبر" : "Lab Head Phone"}
                              </Label>
                              <Input
                                disabled={continuing}
                                type="tel"
                                dir="ltr"
                                id="labHeadPhone" maxLength={64}
                                name="labHeadPhone"
                                placeholder={isAr ? "أدخل الرقم مع رمز الدولة (+)" : "Include + and country code"}
                                value={form.labHeadPhone}
                                onChange={e =>
                                  setForm({
                                    ...form,
                                    labHeadPhone: e.target.value,
                                  })
                                }
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

            <Separator />
            <div className="space-y-2">
              <Label>
                {isAr
                  ? "مرفقات ملف المراجعة"
                  : "Review packet attachments"}
              </Label>
              <p className="text-xs text-muted-foreground">
                {isAr
                  ? "أرفق المقترح والسير الذاتية المحدّثة والمؤرخة والموقّعة لجميع الباحثين، ومواد الاستقطاب ونماذج الموافقة الفارغة حسب الاقتضاء. لا ترفع سجلات المشاركين أو نماذج موافقة موقّعة منهم."
                  : "Attach the proposal, current signed and dated investigator CVs, recruitment materials and blank consent forms as applicable. Do not upload participant records or signed participant consent forms."}
              </p>
              {supplementaryFiles.length > 0 && (
                <div className="space-y-1">
                  {supplementaryFiles.map((f: any, i: number) => (
                    <div
                      key={i}
                      className="flex items-center gap-2 p-2 rounded bg-muted/50 text-sm"
                    >
                      <CheckCircle className="h-3 w-3 text-emerald-600" />
                      <span className="truncate flex-1">
                        {f.name}
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0"
                        onClick={() => {
                          setForm(prev => {
                            const current = safeParseSupplementary(
                              prev.supplementaryFilesJson
                            );
                            const updated = current.filter(
                              (_, idx) => idx !== i
                            );
                            return {
                              ...prev,
                              supplementaryFilesJson:
                                JSON.stringify(updated),
                            };
                          });
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <input
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                className="hidden"
                id="supplementary-upload"
                onChange={e => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = "";
                  void uploadFiles(files, "supplementaryFilesJson");
                }}
              />
              <Button
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() =>
                  document
                    .getElementById("supplementary-upload")
                    ?.click()
                }
              >
                {uploading ? (
                  <>
                    <Loader2 className="h-3 w-3 me-1 animate-spin" />{" "}
                    {isAr ? "جاري الرفع..." : "Uploading..."}
                  </>
                ) : (
                  <>
                    <Plus className="h-3 w-3 me-1" />{" "}
                    {isAr ? "إضافة ملفات" : "Add Files"}
                  </>
                )}
              </Button>
            </div>

            <DraftProcessingNotice />
            {showAiResult && aiResult && (
              <Stage2ReviewResult
                idPrefix="stage1"
                result={aiResult}
                isAr={isAr}
                fieldLabel={fieldLabel}
                formatText={formatReviewText}
                onField={key => document.getElementById(key)?.focus()}
              />
            )}

            {/* AI Enhance review-required banner */}
            {enhanceAlert && (
              <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700">
                <CardContent className="py-3 flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 text-sm">
                    <p className="font-semibold text-amber-900 dark:text-amber-200 mb-0.5">
                      {isAr
                        ? "أعد المراجعة قبل التقديم"
                        : "Please review before submitting"}
                    </p>
                    <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                      {isAr
                        ? "أعاد الذكاء الاصطناعي صياغة حقولك لتلبية معايير IRB. راجع كل حقل وعدّل أي شيء لا يطابق دراستك الفعلية. أنت مسؤول عن صحة جميع المحتويات."
                        : "AI rewrote your fields to better match IRB standards. Review every field and edit anything that doesn't match your actual study. You remain responsible for the truthfulness of all content."}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-amber-400"
                    onClick={() => setEnhanceAlert(false)}
                  >
                    {isAr ? "تمت المراجعة" : "I've reviewed"}
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* 60-second undo pill */}
            {undoExpiresAt && undoExpiresAt > Date.now() && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleUndoEnhance}
                  className="text-xs text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950 border border-amber-300 dark:border-amber-800 rounded-full px-3 py-1 hover:bg-amber-200 dark:hover:bg-amber-900"
                >
                  {isAr ? "تراجع عن التحسين" : "Undo AI enhance"}
                </button>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap gap-3 items-center justify-between pt-4 border-t">
              <Button
                variant="outline"
                onClick={() => setLocation("/dashboard")}
              >
                <ArrowLeft className="h-4 w-4 me-1" /> {isAr ? "رجوع" : "Back"}
              </Button>
              <div className="flex min-w-0 max-w-full flex-wrap gap-3">
                <Button
                  variant="outline"
                  className="h-auto min-h-9 max-w-full whitespace-normal"
                  onClick={handleSaveAndReview}
                  disabled={aiBusy || continuing || uploading}
                >
                  {saveStage1.isPending || runAiReview.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 me-2 animate-spin" />{" "}
                      {isAr
                        ? `جاري المراجعة… ${aiElapsedSec}ث`
                        : `Reviewing… ${aiElapsedSec}s`}
                    </>
                  ) : (
                    <>
                      <Brain className="h-4 w-4 me-2" />{" "}
                      {isAr ? "حفظ وفحص المسودة بالذكاء الاصطناعي" : "Save & check draft with AI"}
                    </>
                  )}
                </Button>
                {showAiResult &&
                  aiResult &&
                  typeof aiResult.score === "number" &&
                  aiResult.score < 90 && (
                    <Button
                      variant="default"
                      className="bg-amber-600 hover:bg-amber-700 text-white"
                      onClick={handleAiEnhance}
                      disabled={aiBusy || continuing || uploading}
                    >
                      {aiEnhanceStage1.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 me-2 animate-spin" />{" "}
                          {enhanceProgress ||
                            (isAr ? "جاري التحسين..." : "Enhancing…")}
                          {aiElapsedSec > 0 ? ` ${aiElapsedSec}s` : ""}
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4 me-1" />{" "}
                          {isAr ? "تحسين AI" : "AI Enhance"}
                        </>
                      )}
                    </Button>
                  )}
                <Button
                  className="h-auto min-h-9 max-w-full whitespace-normal"
                  onClick={() => void handleContinue()}
                  disabled={aiBusy || continuing || uploading}
                >
                  {continuing && (
                    <Loader2 className="h-4 w-4 me-2 animate-spin" />
                  )}
                  {isAr
                    ? "حفظ ومتابعة إلى المرحلة الثانية"
                    : "Save and continue to Stage 2"}
                  <ArrowRight className="h-4 w-4 ms-1" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Authors Section */}
        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-primary" />
                  {isAr ? "مؤلفو البحث" : "Research Authors"}
                </CardTitle>
                <CardDescription>
                  {isAr
                    ? "أضف جميع المؤلفين المشاركين والمتعاونين"
                    : "Add all co-authors and collaborators for this research"}
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowAuthorForm(!showAuthorForm)}
              >
                <UserPlus className="h-4 w-4 me-1" />{" "}
                {isAr ? "إضافة مؤلف" : "Add Author"}
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {existingAuthors && existingAuthors.length > 0 ? (
              <div className="space-y-3 mb-4">
                {existingAuthors.map(author => (
                  <div
                    key={author.id}
                    className="flex items-start justify-between p-3 rounded-lg border bg-card"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-sm">{author.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {author.email}
                      </p>
                      <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                        {author.institution && (
                          <span>{author.institution}</span>
                        )}
                        {author.department && (
                          <span>• {author.department}</span>
                        )}
                        {author.country && <span>• {author.country}</span>}
                      </div>
                      {author.phone && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          <bdi dir="ltr">{author.phone}</bdi>
                        </p>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-500 hover:text-red-700 shrink-0"
                      onClick={() => handleRemoveAuthor(author.id)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              !showAuthorForm && (
                <p className="text-sm text-muted-foreground text-center py-4">
                  {isAr
                    ? "لم يتم إضافة مؤلفين بعد."
                    : 'No authors added yet. Click "Add Author" to add research collaborators.'}
                </p>
              )
            )}

            {showAuthorForm && (
              <div className="border rounded-lg p-4 bg-muted/30 space-y-4">
                <h4 className="font-medium text-sm">
                  {isAr ? "مؤلف جديد" : "New Author"}
                </h4>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {isAr ? "الاسم *" : "Name *"}
                    </Label>
                    <Input
                      placeholder={isAr ? "الاسم الكامل" : "Full name"}
                      value={newAuthor.name}
                      onChange={e =>
                        setNewAuthor({ ...newAuthor, name: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {isAr ? "البريد الإلكتروني *" : "Email *"}
                    </Label>
                    <Input
                      type="email"
                      dir="ltr"
                      placeholder="researcher@example.org"
                      value={newAuthor.email}
                      onChange={e =>
                        setNewAuthor({ ...newAuthor, email: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="coAuthorPhone" className="text-xs">
                      {isAr ? "الهاتف" : "Phone"}
                    </Label>
                    <Input
                      id="coAuthorPhone"
                      type="tel"
                      dir="ltr"
                      maxLength={64}
                      placeholder={isAr ? "أدخل الرقم مع رمز الدولة (+)" : "Include + and country code"}
                      value={newAuthor.phone}
                      onChange={e =>
                        setNewAuthor({ ...newAuthor, phone: e.target.value })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {isAr ? "المؤسسة" : "Institution"}
                    </Label>
                    <Input
                      placeholder={
                        isAr ? "جامعة أو مستشفى" : "University or hospital"
                      }
                      value={newAuthor.institution}
                      onChange={e =>
                        setNewAuthor({
                          ...newAuthor,
                          institution: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {isAr ? "القسم" : "Department"}
                    </Label>
                    <Input
                      placeholder={isAr ? "القسم" : "Department"}
                      value={newAuthor.department}
                      onChange={e =>
                        setNewAuthor({
                          ...newAuthor,
                          department: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="coAuthorCountry" className="text-xs">
                      {isAr ? "الدولة" : "Country"}
                    </Label>
                    <Input
                      id="coAuthorCountry"
                      dir="auto"
                      maxLength={128}
                      placeholder={isAr ? "اختياري" : "Optional"}
                      value={newAuthor.country}
                      onChange={e =>
                        setNewAuthor({ ...newAuthor, country: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div className="flex gap-2 justify-end">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowAuthorForm(false);
                      setNewAuthor({ ...emptyAuthor });
                    }}
                  >
                    {isAr ? "إلغاء" : "Cancel"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleAddAuthor}
                    disabled={addAuthor.isPending}
                  >
                    {addAuthor.isPending ? (
                      <Loader2 className="h-3 w-3 me-1 animate-spin" />
                    ) : (
                      <Plus className="h-3 w-3 me-1" />
                    )}
                    {isAr ? "إضافة مؤلف" : "Add Author"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
