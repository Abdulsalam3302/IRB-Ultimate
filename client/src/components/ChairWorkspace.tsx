import { useState, type FormEvent } from "react";
import { ChevronDown, LockKeyhole, PenLine } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

const riyadhDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Riyadh",
  calendar: "gregory",
});

const fields = [
  ["issuingInstitution", "Issuing institution", "الجهة المصدرة", 2],
  ["committeeName", "Committee name", "اسم اللجنة", 2],
  ["ncbeRegistrationReference", "NCBE registration reference", "مرجع التسجيل لدى اللجنة الوطنية للأخلاقيات الحيوية", 3],
  ["signatoryAuthorizationReference", "Chair and signing authority reference", "مرجع تعيين الرئيس وتفويض التوقيع", 3],
] as const;

export function ChairWorkspace() {
  const { user, loading, error } = useAuth();
  if (loading || error || user?.isOwner !== true || user.role !== "admin") return null;
  return <PrivateChairRecord />;
}

function PrivateChairRecord() {
  const { lang } = useT();
  const ar = lang === "ar";
  const label = (en: string, arabic: string) => ar ? arabic : en;
  const utils = trpc.useUtils();
  const profile = trpc.chair.profile.useQuery(undefined, { gcTime: 0, retry: false });
  const [confirmedRevision, confirm] = useState<number | null>(null);
  const save = trpc.chair.record.useMutation({
    gcTime: 0,
    retry: false,
    async onSuccess() {
      confirm(null);
      await Promise.all([
        utils.chair.profile.invalidate(),
        utils.governance.profile.invalidate(),
        utils.governance.cases.invalidate(),
        utils.governance.pending.invalidate(),
        utils.work.list.invalidate(),
        utils.review.invalidate(),
        utils.admin.operations.invalidate(),
      ]);
      toast.success(label("Chair record saved.", "حُفظ سجل رئاسة اللجنة."));
    },
    onError(error) {
      confirm(null);
      if (error.data?.code === "CONFLICT") void profile.refetch();
    },
  });

  if (profile.isLoading) return <p role="status">{label("Checking signing authority…", "جارٍ التحقق من صلاحية التوقيع…")}</p>;
  if (profile.isError || !profile.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 py-3 text-sm">
        {label("Could not confirm signing authority.", "تعذّر التحقق من صلاحية التوقيع.")}
        <Button variant="outline" disabled={profile.isFetching} onClick={() => void profile.refetch()}>
          {label("Try again", "إعادة المحاولة")}
        </Button>
      </div>
    );
  }

  const { active, record, revision } = profile.data;
  const confirmed = confirmedRevision === revision;
  const today = riyadhDate.format(new Date());
  const status = active
    ? label("Active", "سارية")
    : record
      ? label("Inactive · Check appointment and dates", "غير سارية · راجع التعيين والتواريخ")
      : label("Designated · References needed", "بانتظار توثيق مراجع التعيين");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || save.isPending) return;
    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) ?? "").trim();
    save.mutate({
      revision,
      confirmed: true,
      issuingInstitution: read("issuingInstitution"),
      committeeName: read("committeeName"),
      ncbeRegistrationReference: read("ncbeRegistrationReference"),
      signatoryAuthorizationReference: read("signatoryAuthorizationReference"),
      qualificationReference: read("qualificationReference"),
      validFrom: read("validFrom"),
      validUntil: read("validUntil") || null,
    });
  }

  return (
    <details id="chair-workspace" open={!active} className="group mb-5 scroll-mt-32 rounded-2xl border bg-card text-card-foreground shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
        <PenLine aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold">{label("Chair & authorized signatory", "رئيس اللجنة والمفوّض بالتوقيع")}</span>
          <span className={active ? "text-sm font-medium text-primary" : "text-sm text-muted-foreground"}>{status}</span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t p-4 text-sm leading-relaxed sm:p-5">
        <p>{label(
          "Open a case to record a decision. Personally review eligible expedited cases before approving. For full board decisions and all rejections, use the signed minutes and actual vote counts.",
          "افتح الطلب لتوثيق القرار. راجع بنفسك الطلبات المؤهلة للمسار المعجّل قبل الموافقة عليها. لقرارات اللجنة بكامل هيئتها وجميع حالات الرفض، استند إلى المحضر الموقّع وأعداد الأصوات الفعلية."
        )}</p>
        <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-muted-foreground">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0" />
          {label("References stay private. Enter document references only. Omit identity numbers and personal details.",
            "تبقى المراجع خاصة. أدخل مراجع المستندات فقط دون أرقام الهوية أو البيانات الشخصية.")}
        </p>
        <form key={revision} autoComplete="off" onSubmit={submit}>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={save.isPending} onChange={() => confirm(null)}>
            {fields.map(([name, en, arabic, min]) => (
              <label key={name} className="flex min-w-0 flex-col justify-end gap-1 font-medium">
                {label(en, arabic)}
                <Input name={name} dir="auto" required minLength={min} maxLength={200} defaultValue={record?.[name] ?? ""} />
              </label>
            ))}
            <label className="space-y-1 font-medium sm:col-span-2">
              {label("Appointment or training reference (10–500 characters)", "مرجع التعيين أو التدريب (10–500 حرف)")}
              <Input name="qualificationReference" dir="auto" required minLength={10} maxLength={500} defaultValue={record?.qualificationReference ?? ""} />
            </label>
            <label className="min-w-0 space-y-1 font-medium">
              {label("Effective date", "تاريخ السريان")}
              <Input type="date" name="validFrom" dir="ltr" required max={today} defaultValue={record?.validFrom ?? ""} />
            </label>
            <label className="min-w-0 space-y-1 font-medium">
              {label("Valid through (optional)", "سارية حتى نهاية يوم (اختياري)")}
              <Input type="date" name="validUntil" dir="ltr" min={today} defaultValue={record?.validUntil ?? ""} />
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              {label("Use Saudi dates. Enter the earliest expiry of the registration, appointment or signing authority. Leave blank only if none expires.",
                "استخدم التواريخ بتوقيت السعودية. أدخل أقرب تاريخ انتهاء للتسجيل أو التعيين أو تفويض التوقيع. اتركه فارغًا فقط إذا كانت جميعها بلا تاريخ انتهاء.")}
            </p>
          </fieldset>
          <label className="my-4 flex items-start gap-2">
            <input type="checkbox" required checked={confirmed} disabled={save.isPending} className="mt-1 size-4 shrink-0 accent-primary"
              onChange={event => confirm(event.target.checked ? revision : null)} />
            {label("I confirm that the registration is current and these records authorize me to chair this committee and sign its decisions.",
              "أؤكد أن التسجيل ساري المفعول وأن هذه المستندات تخوّلني رئاسة هذه اللجنة وتوقيع قراراتها.")}
          </label>
          {save.isError && (
            <p role="alert" className="mb-3 text-destructive">
              {save.error.data?.code === "CONFLICT"
                ? label("This record changed. Review the latest details and confirm again.", "تغيّر السجل. راجع أحدث البيانات وأكّدها من جديد.")
                : label("Could not confirm the update. Check the references, dates and your session before retrying.", "تعذّر تأكيد التحديث. راجع المراجع والتواريخ وجلسة الدخول قبل إعادة المحاولة.")}
            </p>
          )}
          <Button type="submit" disabled={!confirmed || save.isPending} className="w-full sm:w-auto">
            {save.isPending ? label("Saving…", "جارٍ الحفظ…")
              : record ? label("Update chair record", "تحديث سجل الرئاسة") : label("Record signing authority", "توثيق صلاحية التوقيع")}
          </Button>
        </form>
      </div>
    </details>
  );
}
