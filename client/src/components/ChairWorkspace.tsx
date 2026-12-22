import { useRef, useState, type FormEvent } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { ChevronDown, LockKeyhole, PenLine, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

const riyadhDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Riyadh",
  calendar: "gregory",
});
type ChairProfile = inferRouterOutputs<AppRouter>["chair"]["profile"];

const fields = [
  ["issuingInstitution", "Issuing institution", "الجهة المصدرة", 2],
  ["committeeName", "Committee name", "اسم اللجنة", 2],
  ["ncbeRegistrationReference", "NCBE registration reference", "مرجع التسجيل لدى اللجنة الوطنية للأخلاقيات الحيوية", 3],
  ["signatoryAuthorizationReference", "Chair and signing authority reference", "مرجع تعيين الرئيس وتفويض التوقيع", 3],
] as const;

export function ChairWorkspace() {
  const { user, loading, error } = useAuth();
  if (loading || error || user?.isOwner !== true || user.role !== "admin") return null;
  return <PrivateChairRecord key={user.id} />;
}

function PrivateChairRecord() {
  const { lang } = useT();
  const ar = lang === "ar";
  const label = (en: string, arabic: string) => ar ? arabic : en;
  const profile = trpc.chair.profile.useQuery(undefined, {
    gcTime: 0, retry: false, refetchOnMount: "always",
  });

  if (profile.isLoading) return <p role="status">{label("Checking signing authority…", "جارٍ التحقق من صلاحية التوقيع…")}</p>;
  if (profile.isError || !profile.data || !Array.isArray(profile.data.profiles)) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 py-3 text-sm">
        {label("Could not confirm signing authority.", "تعذّر التحقق من صلاحية التوقيع.")}
        <Button variant="outline" disabled={profile.isFetching} onClick={() => void profile.refetch()}>
          {label("Try again", "إعادة المحاولة")}
        </Button>
      </div>
    );
  }

  const { active, record, revision, profiles, profileId } = profile.data;
  const status = active
    ? label("Active", "سارية")
    : record
      ? label("Inactive · Check appointment and dates", "غير سارية · راجع التعيين والتواريخ")
      : revision
        ? label("Signing inactive", "التوقيع غير مفعّل")
        : label("Designated · References needed", "بانتظار توثيق مراجع التعيين");
  // Removal can change the list without increasing the last signed revision.
  // Any change must dismiss stale confirmations, including the removal dialog.
  const version = [revision, active, profileId, ...profiles.map(p => p.revision)].join("-");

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
        <SigningRecords key={version} profile={profile.data} />
      </div>
    </details>
  );
}

function SigningRecords({ profile }: { profile: ChairProfile }) {
  const ar = useT().lang === "ar";
  const label = (en: string, arabic: string) => ar ? arabic : en;
  const { active, profiles, revision, profileId } = profile;
  const utils = trpc.useUtils();
  const [selected, setSelected] = useState(profileId);
  const [confirmed, confirm] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const record = profiles.find(p => p.id === selected)?.record;
  const switching = selected !== profileId;
  const today = riyadhDate.format(new Date());

  async function refresh() {
    confirm(false);
    await Promise.all([
      utils.chair.profile.invalidate(),
      utils.governance.invalidate(),
      utils.work.invalidate(),
      utils.review.invalidate(),
      utils.admin.invalidate(),
      utils.memberStatistics.invalidate(),
    ]);
  }
  async function failed(error: { data?: { code?: string } | null }) {
    confirm(false);
    if (error.data?.code === "CONFLICT") {
      toast.error(label("The records changed. Check the latest details and dates before confirming again.",
        "تغيّرت السجلات. راجع أحدث البيانات والتواريخ قبل التأكيد من جديد."));
      await refresh();
    }
  }
  const save = trpc.chair.record.useMutation({
    gcTime: 0,
    retry: false,
    onError: failed,
    async onSuccess() {
      await refresh();
      toast.success(label("Chair record saved.", "حُفظ سجل رئاسة اللجنة."));
    },
  });
  const remove = trpc.chair.remove.useMutation({
    gcTime: 0,
    retry: false,
    onError: failed,
    async onSuccess() {
      await refresh();
      toast.success(label("Signing record removed.", "أُزيل سجل التوقيع."));
    },
  });
  const busy = save.isPending || remove.isPending;
  function select(id: number | null) {
    confirm(false);
    save.reset();
    remove.reset();
    setSelected(id);
    heading.current?.focus();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || busy) return;
    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) ?? "").trim();
    remove.reset();
    save.mutate({
      revision,
      ...(selected != null ? { profileId: selected } : revision ? { newProfile: true as const } : {}),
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
    <>
      {profiles.length > 0 && (
        <section aria-labelledby="chair-saved-records" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="chair-saved-records" className="font-semibold">{label("Saved signing records", "سجلات التوقيع المحفوظة")}</h3>
            <Button type="button" size="sm" data-chair="add" variant="outline" disabled={busy} onClick={() => select(null)}>
              <Plus aria-hidden />{label("Add record", "إضافة سجل")}
            </Button>
          </div>
          <p className="text-muted-foreground">
            {label("Only one record can be active. The active record fills the signing details for future decisions.",
              "يمكن تفعيل سجل واحد فقط. تُعبّأ بيانات التوقيع للقرارات المقبلة تلقائيًا من السجل الساري.")}
          </p>
          <ul className="divide-y rounded-xl border">
            {profiles.map(item => {
              const current = item.id === profileId;
              const { issuingInstitution, committeeName, validFrom, validUntil } = item.record;
              return (
                <li key={item.id} data-chair-id={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
                    <p className="font-medium">
                      <bdi>{committeeName}</bdi>{" "}
                      {current && <span className="rounded-md bg-muted px-2 py-1 text-xs text-primary">
                        {active ? label("Active", "سارية") : label("Inactive", "غير سارية")}
                      </span>}
                    </p>
                    <p className="text-muted-foreground"><bdi>{issuingInstitution}</bdi></p>
                    <p className="text-xs text-muted-foreground">
                      <bdi>{validFrom}</bdi> – {validUntil ? <bdi>{validUntil}</bdi> : label("No expiry", "بلا تاريخ انتهاء")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button type="button" size="sm" data-chair="edit" variant="outline" disabled={busy} onClick={() => select(item.id)}>
                      {current ? label("Edit", "تعديل") : label("Use / edit", "استخدام أو تعديل")}
                      <span className="sr-only"> <bdi>{committeeName}</bdi></span>
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" size="sm" data-chair="remove" variant="ghost" className="text-destructive" disabled={busy}
                          onClick={() => confirm(false)}>
                          <Trash2 aria-hidden />{label("Remove", "إزالة")}
                          <span className="sr-only"> <bdi>{committeeName}</bdi></span>
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent dir={ar ? "rtl" : "ltr"}>
                        <AlertDialogHeader className="text-start sm:text-start [overflow-wrap:anywhere]">
                          <AlertDialogTitle>{label("Remove signing record?", "إزالة سجل التوقيع؟")}</AlertDialogTitle>
                          <AlertDialogDescription>
                            <bdi className="block font-semibold">{committeeName} · {issuingInstitution}</bdi>
                            {current && label("This immediately disables your chair signing authority. No other record will be activated automatically. ",
                              "ستتوقف صلاحية توقيعك كرئيس للجنة فورًا. لن يُفعّل أي سجل آخر تلقائيًا. ")}
                            {label("The record will be archived. Your account, past decisions, issued certificates and audit history will be kept.",
                              "سيُؤرشف السجل. سيبقى حسابك وقراراتك السابقة والشهادات الصادرة وسجل التدقيق محفوظة.")}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{label("Cancel", "إلغاء")}</AlertDialogCancel>
                          <AlertDialogAction data-chair="confirm-remove" disabled={busy}
                            className="bg-destructive text-white hover:bg-destructive/90"
                            onClick={() => {
                              save.reset();
                              remove.mutate({ revision, profileId: item.id, profileRevision: item.revision, confirmed: true });
                            }}>
                            {label("Remove record", "إزالة السجل")}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </li>
              );
            })}
          </ul>
          {remove.isError && <p role="alert" className="text-destructive">
            {label("Could not confirm removal. Check the latest records before retrying.",
              "تعذّر تأكيد الإزالة. راجع أحدث السجلات قبل إعادة المحاولة.")}
          </p>}
        </section>
      )}
      <h3 ref={heading} tabIndex={-1} className="scroll-mt-32 font-semibold">
        {record ? label("Edit signing record", "تعديل سجل التوقيع") : label("New signing record", "سجل توقيع جديد")}
      </h3>
      <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-muted-foreground">
          <LockKeyhole aria-hidden className="mt-0.5 size-4 shrink-0" />
          {label("References stay private. Enter document references only. Omit identity numbers and personal details.",
            "تبقى المراجع خاصة. أدخل مراجع المستندات فقط دون أرقام الهوية أو البيانات الشخصية.")}
        </p>
        <form key={selected ?? "new"} autoComplete="off" onSubmit={submit}>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={busy} onChange={() => confirm(false)}>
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
            <input type="checkbox" required checked={confirmed} disabled={busy} className="mt-1 size-4 shrink-0 accent-primary"
              onChange={event => confirm(event.target.checked)} />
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
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!confirmed || busy} className="w-full sm:w-auto">
              {save.isPending ? label("Saving…", "جارٍ الحفظ…")
                : switching ? label("Save and activate", "حفظ وتفعيل")
                : record ? label("Update chair record", "تحديث سجل الرئاسة") : label("Record signing authority", "توثيق صلاحية التوقيع")}
            </Button>
            {switching && <Button type="button" variant="outline" disabled={busy} onClick={() => select(profileId)}>
              {label("Cancel", "إلغاء")}
            </Button>}
          </div>
        </form>
    </>
  );
}
