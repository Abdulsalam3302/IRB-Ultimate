import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useCommitteeRefresh } from "@/components/CommitteeWork";
import { SeatChoice } from "./SeatChoice";
import { SendCodeTo } from "./VerifyEmail";
import { institutionMessages, institutionProblem, isInstitutionProblem } from "@shared/institutions";

export function levelLabel(level: string | undefined, ar: boolean) {
  switch (level) {
    case "admin":
      return ar ? "مسؤول النظام" : "Administrator";
    case "senior":
      return ar ? "عضو لجنة أول" : "Senior committee member";
    case "committee":
      return ar ? "عضو لجنة" : "Committee member";
    default:
      return ar ? "مقدم طلب" : "Applicant";
  }
}

function problem(error: { message: string }) {
  toast.error(error.message);
}
function useArabic() {
  return useT().lang === "ar";
}
const block = "space-y-3 py-5 text-sm break-words";

export function DirectoryProfile() {
  const ar = useArabic();
  const info = trpc.governance.profile.useQuery();
  const [draft, setDraft] = useState<string | null>(null);
  const save = trpc.governance.setPhone.useMutation({
    onError: problem,
    onSuccess: async () => {
      await info.refetch();
      setDraft(null);
      toast.success(ar ? "حُفظ رقم الاتصال" : "Contact updated");
    },
  });
  if (!info.data)
    return (
      <p role="status">
        {info.isError
          ? ar
            ? "تعذر تحميل الملف"
            : "Could not load profile"
          : "…"}
      </p>
    );
  return (
    <div className="sm:col-span-2 space-y-3">
      <p className="font-semibold">
        <bdi>#{info.data.memberNumber ?? "—"}</bdi> ·{" "}
        {levelLabel(info.data.level, ar)}
      </p>
      <form
        onSubmit={e => {
          e.preventDefault();
          if (draft !== null) save.mutate({ phone: draft });
        }}
        className="flex flex-wrap gap-2 items-end"
      >
        <label className="grow text-sm">
          {ar ? "الجوال (اختياري)" : "Mobile number (optional)"}
          <Input
            dir="ltr"
            type="tel"
            autoComplete="tel"
            value={draft ?? info.data.phone ?? ""}
            maxLength={36}
            placeholder={ar ? "الرمز الدولي ورقم الجوال" : "+ country code and phone number"}
            onChange={e => setDraft(e.target.value)}
          />
        </label>
        <Button disabled={save.isPending || draft === null}>
          {ar ? "حفظ" : "Save"}
        </Button>
      </form>
      <p className="text-muted-foreground text-xs">
        {ar
          ? "يمكن للمسؤولين المخولين البحث بالرقم لتعيين أعضاء اللجنة. امسح الرقم واحفظ لحذفه."
          : "Authorized staff can search by this number for committee appointments. Clear it and save to remove it."}
      </p>
    </div>
  );
}

export type AppointmentTarget = {
  id: number;
  name: string | null;
  email: string | null;
  seat: number | null;
  isSenior: boolean | null;
  isQualified: boolean | number;
  role: string;
};

function roleError(error: { message?: string; data?: { code?: string } | null }, ar: boolean) {
  if (Object.values(institutionMessages).some(item => item.en === error.message))
    return institutionProblem(error, ar);
  switch (error.data?.code) {
    case "CONFLICT":
      return ar
        ? "تغيّر التعيين. حدّث القائمة واختر الحساب من جديد."
        : "The appointment changed. Refresh the list and select the account again.";
    case "BAD_REQUEST":
      return ar
        ? "تحقّق من بيانات التعيين والمرجع."
        : "Check the appointment details and reference.";
    case "UNAUTHORIZED":
    case "FORBIDDEN":
      return ar
        ? "تحقق من صلاحياتك ومن جلسة تسجيل الدخول."
        : "Check your authorization and sign-in session.";
    default:
      return ar
        ? "تعذّر تأكيد التغيير. حدّث القائمة للتحقق قبل إعادة المحاولة."
        : "Could not confirm the change. Refresh the list before retrying.";
  }
}

/** An administrator changes the seat of someone in the account list. */
export function AppointmentForm({
  person,
  done,
}: {
  person: AppointmentTarget;
  admin?: boolean;
  done: () => void;
}) {
  const ar = useArabic();
  const utils = trpc.useUtils();
  const [level, setLevel] = useState("");
  const [error, setError] = useState("");
  const active = Boolean(person.seat && person.isQualified);
  const current = active ? (person.isSenior ? "senior" : "committee") : "user";
  const removing = level === "user";
  const applied = async () => {
    await Promise.all([
      utils.governance.profile.invalidate(),
      utils.work.invalidate(),
      utils.memberStatistics.invalidate(),
      utils.admin.allCommitteeMembers.invalidate(),
      utils.admin.allUsers.invalidate(),
      utils.admin.auditPage.invalidate(),
      utils.admin.operations.invalidate(),
    ]);
    toast.success(
      removing
        ? ar
          ? "أُلغيت صلاحيات اللجنة. بقي حساب الباحث متاحًا."
          : "Committee access removed. Applicant access is preserved."
        : ar
          ? "تم توثيق التعيين"
          : "Appointment recorded"
    );
    done();
  };
  const failed = (e: Parameters<typeof roleError>[0]) => {
    setError(roleError(e, ar));
    if (e.data?.code === "CONFLICT") {
      void utils.admin.allUsers.invalidate();
      void utils.admin.allCommitteeMembers.invalidate();
    }
  };
  const add = trpc.admin.addCommitteeMember.useMutation({
    onSuccess: applied,
    onError: failed,
  });
  const remove = trpc.admin.removeCommitteeMember.useMutation({
    onSuccess: applied,
    onError: failed,
  });
  const pending = add.isPending || remove.isPending;
  const choices = ["committee", "senior"].filter(l => l !== current);
  if (person.seat && person.role !== "admin") choices.push("user");
  if (person.role === "admin" && active)
    return <p>{ar ? "حساب إداري محمي" : "Protected administrator account"}</p>;
  return (
    <form
      className="space-y-3 text-sm break-words"
      onSubmit={e => {
        e.preventDefault();
        if (pending || !choices.includes(level)) return;
        setError("");
        const data = new FormData(e.currentTarget);
        if (removing) {
          if (person.seat && data.get("confirmRemoval") === "on")
            remove.mutate({
              id: person.seat,
              expectedSenior: !!person.isSenior,
            });
          return;
        }
        const qualificationReference = String(
          data.get("reference") || ""
        ).trim();
        add.mutate({
          userId: person.id,
          expectedSeat: person.seat
            ? { id: person.seat, isSenior: !!person.isSenior }
            : null,
          isSenior: level === "senior",
          qualificationReference: qualificationReference || undefined,
          specialization:
            String(data.get("specialization") || "").trim() || undefined,
          institution:
            String(data.get("institution") || "").trim() || undefined,
        });
      }}
    >
      <h3 className="font-semibold">
        {person.name} · <bdi>{person.email}</bdi>
      </h3>
      <p>
        {ar ? "الدور الحالي" : "Current role"} ·{" "}
        {levelLabel(person.role === "admin" ? "admin" : current, ar)}
      </p>
      <fieldset disabled={pending} className="grid gap-3">
        <label>
          {ar ? "الدور الجديد" : "New role"}
          <select
            name="level"
            required
            value={level}
            onChange={e => {
              setLevel(e.target.value);
              setError("");
            }}
            className="block border bg-background rounded-md p-2 w-full"
          >
            <option value="" disabled>
              {ar ? "اختر الدور" : "Select role"}
            </option>
            {choices.map(l => (
              <option key={l} value={l}>
                {levelLabel(l, ar)}
              </option>
            ))}
          </select>
        </label>
        {removing ? (
          <label className="flex gap-2 items-start">
            <input
              type="checkbox"
              name="confirmRemoval"
              required
              className="mt-1 shrink-0"
            />
            {ar
              ? "أؤكد إنهاء صلاحيات اللجنة وإلغاء التكليفات المعلّقة. يحتفظ الباحث بطلباته."
              : "I confirm removal of committee access and pending assignments. The applicant keeps their applications."}
          </label>
        ) : (
          <details>
            <summary className="cursor-pointer py-2">{ar ? "تفاصيل اختيارية" : "Optional details"}</summary>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                {ar ? "التخصص (اختياري)" : "Specialization (optional)"}
                <Input name="specialization" maxLength={255} />
              </label>
              <label>
                {ar ? "الجهة (اختياري)" : "Institution (optional)"}
                <Input name="institution" maxLength={255} />
              </label>
            </div>
            <label>
              {ar ? "مرجع التعيين (اختياري)" : "Appointment reference (optional)"}
              <Input name="reference" minLength={10} maxLength={2000} />
            </label>
          </details>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {person.email && isInstitutionProblem(add.error, "unverified") && <SendCodeTo email={person.email} />}
        <Button
          variant={removing ? "destructive" : "default"}
          disabled={pending}
        >
          {pending
            ? ar
              ? "جارٍ الحفظ…"
              : "Saving…"
            : removing
              ? ar
                ? "إلغاء صلاحيات اللجنة"
                : "Remove committee access"
              : ar
                ? "تأكيد التعيين"
                : "Confirm appointment"}
        </Button>
      </fieldset>
    </form>
  );
}

/** Type an email, pick the seat, done. Only administrators can look people up by name. */
export function AppointmentSearch({ admin = false }: { admin?: boolean }) {
  const ar = useArabic();
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const [senior, setSenior] = useState(false);
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query.trim());
  const add = trpc.admin.addCommitteeMember.useMutation({
    retry: false,
    onSuccess: async () => {
      setQuery("");
      setSenior(false);
      toast.success(ar ? "تمت الإضافة" : "Added to the committee");
      await Promise.all([
        utils.governance.profile.invalidate(),
        utils.work.invalidate(),
        utils.memberStatistics.invalidate(),
        ...(admin
          ? [utils.admin.allCommitteeMembers.invalidate(), utils.admin.allUsers.invalidate(), utils.admin.auditPage.invalidate(), utils.admin.operations.invalidate()]
          : []),
      ]);
    },
  });
  const search = trpc.governance.search.useMutation();
  const busy = add.isPending || search.isPending;
  const failure = add.error ?? search.error;
  return (
    <Card>
      <CardContent className={block}>
        <h2 className="text-lg font-semibold">
          {ar ? "إضافة عضو إلى اللجنة" : "Add a committee member"}
        </h2>
        <form
          className="space-y-4"
          onSubmit={e => {
            e.preventDefault();
            const text = query.trim();
            if (busy || text.length < 3) return;
            search.reset();
            add.reset();
            if (isEmail) add.mutate({ email: text, isSenior: admin && senior });
            else if (admin) search.mutate({ query: text });
          }}
        >
          <label className="block">
            {admin
              ? ar ? "البريد، أو ابحث بالاسم أو الجوال" : "Email, or search by name or mobile"
              : ar ? "البريد الإلكتروني" : "Email"}
            <Input
              className="mt-2 h-11 text-base"
              type={admin ? "text" : "email"}
              inputMode="email"
              dir="auto"
              autoComplete="off"
              minLength={3}
              maxLength={320}
              required
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                add.reset();
                search.reset();
              }}
            />
          </label>
          {admin && <SeatChoice name="appointment-level" senior={senior} onChange={setSenior} />}
          {failure && <p role="alert" className="text-destructive">{roleError(failure, ar)}</p>}
          {isInstitutionProblem(add.error, "unverified") && add.variables?.email && <SendCodeTo key={add.variables.email} email={add.variables.email} />}
          <Button className="h-11 w-full sm:w-auto" disabled={busy || query.trim().length < 3 || (!admin && !isEmail)}>
            {busy ? (ar ? "لحظة…" : "One moment…") : isEmail || !admin ? (ar ? "إضافة" : "Add") : ar ? "بحث" : "Search"}
          </Button>
        </form>
        {search.data?.length === 0 && (
          <p role="status">{ar ? "لا توجد نتائج" : "No accounts found"}</p>
        )}
        {search.data?.map(m => (
          <button
            type="button"
            key={m.id}
            disabled={!m.email}
            className="min-h-11 w-full text-start rounded-lg p-3 border hover:bg-muted"
            onClick={() => {
              setQuery(m.email!);
              search.reset();
            }}
          >
            <strong>{m.name}</strong> <bdi className="[overflow-wrap:anywhere]">{m.email}</bdi> ·{" "}
            {levelLabel(m.role === "admin" ? "admin" : m.isQualified ? (m.isSenior ? "senior" : "committee") : "user", ar)}
          </button>
        ))}
      </CardContent>
    </Card>
  );
}

export function AppealQueue() {
  const ar = useArabic();
  const refresh = useCommitteeRefresh();
  const appeals = trpc.governance.pending.useQuery(undefined, { refetchInterval: 12_000 });
  const resolve = trpc.governance.resolve.useMutation({
    onError: problem,
    onSuccess: (_, input) => {
      void refresh(input.applicationId);
      toast.success(ar ? "تم تسجيل النتيجة" : "Outcome recorded");
    },
  });
  const failed = ar
    ? "تعذر تحميل القائمة. أعد المحاولة."
    : "Could not load the queue. Please retry.";
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className={block}>
          <h2 className="text-lg font-semibold">
            {ar ? "التظلمات المستقلة" : "Independent appeals"}
          </h2>
          {appeals.isError
            ? failed
            : appeals.isLoading
              ? "…"
              : !appeals.data?.length
                ? ar
                  ? "لا توجد تظلمات متاحة"
                  : "No eligible appeals waiting"
                : appeals.data.map(a => (
                    <form
                      key={a.id}
                      className="space-y-3 border-t py-3"
                      onSubmit={e => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        resolve.mutate({
                          appealId: a.id,
                          applicationId: a.applicationId,
                          resolution: String(data.get("resolution")),
                          outcome:
                            data.get("outcome") === "reopened"
                              ? "reopened"
                              : "upheld",
                          independent: true,
                        });
                      }}
                    >
                      <Link
                        className="font-semibold underline text-primary"
                        href={`/application/${a.applicationId}`}
                      >
                        #{a.applicationId} · {ar ? "الجولة" : "Round"}{" "}
                        {a.submissionCount}
                      </Link>
                      <p>
                        {ar ? "أسباب الرفض" : "Original decision"} ·{" "}
                        {a.originalReason}
                      </p>
                      <p>
                        {ar ? "مبررات التظلم" : "Grounds"} · {a.grounds}
                      </p>
                      <label>
                        {ar ? "النتيجة" : "Outcome"}
                        <select
                          name="outcome"
                          required
                          defaultValue=""
                          className="block w-full bg-background rounded-md border p-2"
                        >
                          <option disabled value="">
                            {ar ? "اختر النتيجة" : "Select outcome"}
                          </option>
                          <option value="reopened">
                            {ar
                              ? "إعادة فتح الطلب للتعديل والمراجعة"
                              : "Reopen for revision and fresh review"}
                          </option>
                          <option value="upheld">
                            {ar ? "تأييد الرفض" : "Uphold rejection"}
                          </option>
                        </select>
                      </label>
                      <label>
                        {ar
                          ? "الأسباب المرسلة للباحث (٢٠ حرفًا على الأقل)"
                          : "Reasons shared with applicant (20 characters minimum)"}
                        <Textarea
                          name="resolution"
                          required
                          minLength={20}
                          maxLength={4000}
                        />
                      </label>
                      <label className="flex gap-2">
                        <input required type="checkbox" />
                        {ar
                          ? "لم أشارك في القرار السابق ولا يوجد تعارض مصالح."
                          : "I had no role in the original decision and have no conflict of interest."}
                      </label>
                      <Button disabled={resolve.isPending}>
                        {ar ? "تسجيل نتيجة التظلم" : "Record appeal outcome"}
                      </Button>
                    </form>
                  ))}
        </CardContent>
      </Card>
    </div>
  );
}

type CaseInfo = {
  id: number;
  submissionCount: number;
  status: string;
  rejectionReason?: string | null;
};
export function ApplicantAppeal({ app }: { app: CaseInfo }) {
  const ar = useArabic();
  const item = trpc.governance.myAppeal.useQuery({ applicationId: app.id });
  const file = trpc.governance.appeal.useMutation({
    onError: problem,
    onSuccess: () => {
      void item.refetch();
      toast.success(ar ? "تم إرسال التظلم" : "Appeal filed");
    },
  });
  return (
    <Card className="mb-5">
      <CardContent className={block}>
        <h2 className="font-semibold text-lg">
          {ar ? "القرار والتظلم" : "Decision and appeal"}
        </h2>
        <p className="whitespace-pre-wrap">{app.rejectionReason}</p>
        {item.isError ? (
          <button onClick={() => void item.refetch()}>
            {ar ? "إعادة المحاولة" : "Retry loading appeal"}
          </button>
        ) : item.isLoading ? (
          "…"
        ) : item.data ? (
          <div>
            <p>
              {item.data.outcome === "pending"
                ? ar
                  ? "بانتظار مراجعة مستقلة"
                  : "Waiting for independent review"
                : item.data.outcome === "upheld"
                  ? ar
                    ? "تم تأييد القرار"
                    : "Rejection upheld"
                  : ar
                    ? "أُعيد فتح الطلب"
                    : "Reopened for revision"}
            </p>
            <p>{item.data.grounds}</p>
            <strong>{item.data.resolution}</strong>
          </div>
        ) : (
          app.status !== "resubmission_required" && (
            <form
              className="space-y-3"
              onSubmit={e => {
                e.preventDefault();
                file.mutate({
                  applicationId: app.id,
                  round: app.submissionCount,
                  grounds: String(new FormData(e.currentTarget).get("grounds")),
                });
              }}
            >
              <label>
                {ar
                  ? "وضح أسباب طلب مراجعة مستقلة (٢٠ حرفًا على الأقل). يمكنك التظلم مرة لكل قرار."
                  : "Explain why this decision needs independent review (20 characters minimum). You can appeal once per decision."}
                <Textarea
                  name="grounds"
                  rows={4}
                  minLength={20}
                  maxLength={4000}
                  required
                />
              </label>
              <Button disabled={file.isPending || file.isSuccess}>
                {ar ? "تقديم تظلم" : "Submit appeal"}
              </Button>
            </form>
          )
        )}
        {app.status === "resubmission_required" && (
          <Link
            className="underline text-primary"
            href={`/apply/${app.id}/stage1`}
          >
            {ar ? "تعديل الطلب" : "Revise application"}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}
