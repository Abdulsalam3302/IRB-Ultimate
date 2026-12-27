import { Fragment, useEffect, useRef, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { Link } from "wouter";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { SeniorActionNotice, useCommitteeRefresh } from "@/components/CommitteeWork";
import { committeeVote } from "@shared/committeeVote";
import { DirectApproval } from "./DirectApproval";
import { SeatChoice } from "./SeatChoice";
import { SendCodeTo } from "./VerifyEmail";
import { institutionMessages, institutionProblem, isInstitutionProblem } from "@shared/institutions";
import { invalidateSignOff, useApprovalDraft, type Decision } from "./decisionDraft";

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

export function SeniorQueues({
  appealsOnly = false,
}: {
  appealsOnly?: boolean;
}) {
  const ar = useArabic();
  const refresh = useCommitteeRefresh();
  const cases = trpc.governance.cases.useQuery(undefined, {
    enabled: !appealsOnly,
    refetchInterval: 12_000,
  });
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
      {!appealsOnly && (
        <Card>
          <CardContent className={block}>
            <h2 className="text-lg font-semibold">
              {ar ? "بانتظار قرار اللجنة" : "Awaiting committee decision"}
            </h2>
            {cases.isError
              ? failed
              : cases.isLoading
                ? "…"
                : !cases.data?.length
                  ? ar
                    ? "لا توجد طلبات"
                    : "No applications waiting"
                  : cases.data.map(c => (
                      <Link
                        key={c.id}
                        href={`/application/${c.id}`}
                        className="block border-t py-3 text-primary hover:underline"
                      >
                        <bdi>#{c.id}</bdi> · {c.title} ·{" "}
                        {ar ? "الجولة" : "Round"} {c.round}
                      </Link>
                    ))}
          </CardContent>
        </Card>
      )}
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
  approvalPlan?: { mayExpedite: boolean; recordsReview?: boolean };
  decisionRoute?: "blocked" | "standard" | "attention" | "pending";
  id: number;
  submissionCount: number;
  status: string;
  irbCategory?: string | null;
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

type DecisionProps = { app: CaseInfo; preferDirect?: boolean; onResolved?: () => void };
type DecisionOutputs = inferRouterOutputs<AppRouter>;

export function DecisionPanel(props: DecisionProps) {
  const { app } = props;
  const profile = trpc.governance.profile.useQuery();
  const chair = trpc.chair.profile.useQuery(undefined, {
    enabled: !!profile.data?.chairWorkspace && !!profile.data.appointed,
    gcTime: 0,
    retry: false,
  });
  if (!profile.data || profile.isError || !["admin", "senior"].includes(profile.data.level))
    return null;
  // Clear edits, attestations and mutation state together at any change in scope.
  const scope = [
    app.id, app.submissionCount, app.irbCategory, app.decisionRoute, app.approvalPlan?.mayExpedite, app.approvalPlan?.recordsReview,
    profile.data.memberNumber, profile.data.appointmentKey, profile.data.level, profile.data.chairWorkspace,
    profile.data.appointed, profile.data.issuanceEnabled, chair.data?.revision, chair.data?.active,
  ].join("-");
  return <ScopedDecisionPanel key={scope} {...props} profile={{ data: profile.data }} chair={chair} />;
}

function ScopedDecisionPanel({ app, preferDirect = false, onResolved, profile, chair }: DecisionProps & {
  profile: { data: DecisionOutputs["governance"]["profile"] };
  chair: { data?: DecisionOutputs["chair"]["profile"]; isError: boolean };
}) {
  const ar = useArabic();
  const refresh = useCommitteeRefresh();
  const utils = trpc.useUtils();
  const authority = profile.data.chairWorkspace && chair.data?.active ? chair.data.record : null;
  const queue = trpc.work.list.useQuery({ applicationId: app.id }, {
    enabled: !!profile.data?.appointed && ["admin", "senior"].includes(profile.data.level),
    gcTime: 0,
    retry: false,
  });
  const entry = queue.data?.entries.find(item => item.id === app.id && item.round === app.submissionCount);
  const available = !queue.isError && queue.data?.editor && (entry?.claim === "open" || entry?.claim === "mine");
  const useDefaults = !!available && profile.data.appointed && profile.data.issuanceEnabled && !profile.data.chairWorkspace;
  const saved = trpc.admin.signingDefaults.useQuery(undefined, {
    enabled: useDefaults,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
  // A changed appointment must never use a previous query's cached result.
  const defaults = useDefaults && saved.isFetchedAfterMount && !saved.isError ? saved.data : undefined;
  const draft = useApprovalDraft();
  // A decision or new round in another tab ends this view, even if the
  // application itself finished screening and no longer polls for updates.
  const ended = queue.isSuccess && queue.data.editor && !entry;
  useEffect(() => {
    if (ended) void utils.application.getById.invalidate({ id: app.id });
  }, [ended, app.id, utils]);
  const [detailed, setDetailed] = useState(false);
  const [choice, setChoice] = useState("");
  const [category, setCategory] = useState(app.irbCategory ?? "");
  const [referred, setReferred] = useState(false);
  const eligibleForDelegation = choice === "approved" && app.irbCategory === "expedited" && app.decisionRoute === "standard" && app.approvalPlan?.mayExpedite !== false && !app.approvalPlan?.recordsReview;
  const decisionBasis = category !== app.irbCategory || !choice ? undefined
    : eligibleForDelegation && !referred ? "delegated" : "minutes";
  const [minutesSelected, setMinutesSelected] = useState(false);
  const needsVote = app.irbCategory === "full_board" || choice === "rejected" ||
    (decisionBasis === "minutes" && (preferDirect || referred || minutesSelected));
  function resetBasis() {
    setReferred(false);
    setMinutesSelected(false);
  }
  const sending = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const checking = ar
    ? "تعذّر تأكيد الحفظ. نتحقق من حالة الطلب. لا تكرر التوقيع."
    : "Save not confirmed. Checking the case. Do not sign again.";
  const reviewStatus = ar
    ? "راجع الحالة الحالية قبل أي محاولة أخرى. لم نُعد إرسال القرار."
    : "Check the current status before trying again. The decision was not resent.";
  async function checkOutcome() {
    setUncertain(true);
    const id = toast.loading(checking);
    // Read directly from the server. A previous case query can still be cached or
    // in flight when a response is lost during certificate generation.
    const current = await utils.client.application.getById.query({ id: app.id }).catch(() => null);
    const recorded = current && current.id === app.id && current.submissionCount === app.submissionCount &&
      current.decisionVerified && current.humanDecisionAt &&
      ["approved", "rejected", "permanently_rejected"].includes(current.status);
    void refresh(app.id);
    if (recorded) {
      const approved = current.status === "approved";
      const message = approved
        ? ar ? "الموافقة مسجّلة. لا تكرر التوقيع." : "Approval already recorded. Do not sign again."
        : ar ? "الرفض مسجّل. لا تكرر التوقيع." : "Rejection already recorded. Do not sign again.";
      toast.warning(message, {
        id, duration: 15000,
        description: approved && current.irbNumber
          ? <a href={`/verify?n=${encodeURIComponent(current.irbNumber)}`} className="underline" target="_blank" rel="noopener noreferrer">
              {ar ? "تحقق من الرقم" : "Verify number"} <bdi dir="ltr">{current.irbNumber}</bdi>
            </a>
          : <bdi>#{app.id}</bdi>,
      });
      onResolved?.();
      return;
    }
    toast.warning(reviewStatus, {
      id, duration: 15000,
      description: <a href={`/application/${app.id}`} className="underline">
        {ar ? "تحقق من الطلب" : "Check application"} <bdi>#{app.id}</bdi>
      </a>,
    });
  }
  const decide = trpc.admin.finalDecision.useMutation({
    retry: false,
    networkMode: "always",
    onError: error => {
      if (!error.data || error.data.httpStatus >= 500 || error.data.code === "TIMEOUT") {
        return checkOutcome();
      }
      sending.current = false;
      problem(error);
      if (error.data?.code === "CONFLICT" || error.data?.code === "FORBIDDEN") {
        void refresh(app.id);
        void utils.chair.profile.invalidate();
        onResolved?.();
      }
    },
    onSuccess: result => {
      void refresh(app.id);
      onResolved?.();
      const admin = profile.data?.level === "admin";
      const documentLink = admin || (profile.data?.level === "senior" && result.irbNumber) ? {
        duration: 15000,
        description: <div className="grid gap-1 break-all">
          {result.irbNumber && <a href={`/verify?n=${encodeURIComponent(result.irbNumber)}`} className="underline" target="_blank" rel="noopener noreferrer">
            {ar ? "تحقق من الرقم" : "Verify number"} <bdi dir="ltr">{result.irbNumber}</bdi>
          </a>}
          {admin && <a className="underline" target="_blank" rel="noopener noreferrer"
            href={`/api/export/certificate/${app.id}`}>
            {ar ? "فتح مستخرج القرار" : "Open decision extract"} <bdi>#{app.id}</bdi>
          </a>}
        </div>,
      } : undefined;
      if (result.certificatePending) toast.warning(ar ? "حُفظ القرار. تعذّر حفظ نسخة المستند. لا تكرر القرار." : "Decision recorded. The document copy could not be saved. Do not sign again.", documentLink);
      else toast.success(ar ? "تم توثيق قرار اللجنة وإنشاء المستند" : "Committee decision recorded and document generated", documentLink);
    },
  });
  const busy = decide.isPending || decide.isSuccess || uncertain;
  function submit(input: Decision) {
    if (!available || busy || sending.current) return;
    sending.current = true;
    decide.mutate(input);
  }
  return (
    <Card id="committee-decision" tabIndex={-1} className="scroll-mt-32">
      <CardContent className={block}>
        <h2 className="text-lg font-semibold">
          {ar ? "قرار اللجنة" : "Committee decision"}
        </h2>
        {profile.data.level === "senior" && <SeniorActionNotice />}
        {uncertain ? (
          <p role="alert">
            {decide.isPending ? checking : reviewStatus}{" "}
            <a className="underline" href={`/application/${app.id}`}>{ar ? "تحقق من الطلب" : "Check application"} <bdi>#{app.id}</bdi></a>
          </p>
        ) : !profile.data.appointed || !profile.data.issuanceEnabled ? (
          <p>
            {ar
              ? "يتطلب تسجيل القرارات تعييناً موثقاً وتفعيل الصلاحية المؤسسية."
              : "Recording a decision requires a verified appointment and enabled institutional authority."}
            {profile.data.chairWorkspace && <a href="/reviews#chair-workspace" className="block underline">{ar ? "تسجيل التفويض" : "Set up signing"}</a>}
          </p>
        ) : profile.data.chairWorkspace && (chair.isError || (!!chair.data?.revision && !authority)) ? (
          <a href="/reviews#chair-workspace" className="underline">{ar ? "تحقق من صلاحية التفويض قبل التوقيع" : "Check or renew your signing authority before recording a decision"}</a>
        ) : queue.isLoading || (profile.data.chairWorkspace && !chair.data) ? (
          <p role="status">{ar ? "جارٍ التحقق من حالة الطلب…" : "Checking case availability…"}</p>
        ) : queue.isError ? (
          <Button variant="outline" disabled={queue.isFetching} onClick={() => void queue.refetch()}>
            {ar ? "إعادة التحقق من حالة الطلب" : "Recheck case availability"}
          </Button>
        ) : !available ? (
          <p role="status">{ar ? "الطلب غير متاح للبت فيه الآن. راجع قائمة العمل لمعرفة حالته الحالية." : "This case is unavailable for a decision. Check its current status in the work queue."}</p>
        ) : !app.decisionRoute || app.decisionRoute === "blocked" ? (
          <p role="status">{ar ? "يلزم التحقق من سجل الفحص لهذه النسخة قبل القرار." : "Verify this version’s screening record before a decision."}</p>
        ) : app.decisionRoute === "pending" ? (
          <p role="status">{ar ? "الفحص جارٍ. ستتحدث هذه الصفحة تلقائيًا." : "Screening in progress. This page will update automatically."}</p>
        ) : useDefaults && !saved.isFetchedAfterMount ? (
          <p role="status">{ar ? "جارٍ تحميل بيانات التوقيع…" : "Loading your signing details…"}</p>
        ) : app.approvalPlan && !detailed && (app.irbCategory === "full_board" || app.irbCategory === "expedited" || app.irbCategory === "exempt") ? (
          <DirectApproval
            id={app.id} round={app.submissionCount} category={app.irbCategory}
            attention={app.decisionRoute === "attention"} mayExpedite={app.approvalPlan.mayExpedite}
            recordsReview={app.approvalPlan.recordsReview}
            draft={draft} saved={defaults} board={referred} setBoard={setReferred}
            authority={authority} revision={chair.data?.revision}
            busy={busy}
            onApprove={submit}
            onOther={() => { setMinutesSelected(false); setChoice(""); setCategory(app.irbCategory ?? ""); setDetailed(true); }}
          />
        ) : (
          <form
            className="space-y-4"
            autoComplete="off"
            onChange={invalidateSignOff}
            key={`${app.id}-${app.submissionCount}-${chair.data?.revision}`}
            onSubmit={e => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const assessedCategory = data.get("category");
              const decision = data.get("decision");
              if (!available || busy || !data.has("verified") ||
                  (decision !== "approved" && decision !== "rejected") || decision !== choice ||
                  (decision === "approved" && !data.has("packet")) ||
                  (needsVote && !data.has("chair"))) return;
              if (
                assessedCategory !== "full_board" &&
                assessedCategory !== "exempt" &&
                assessedCategory !== "expedited"
              )
                return;
              if (assessedCategory !== app.irbCategory) {
                toast.error(ar ? "تحقّق من تطابق فئة المراجعة مع الطلب." : "The review path must match the submitted category.");
                return;
              }
              const vote = needsVote ? committeeVote.safeParse({
                roster: Number(data.get("roster")), attending: Number(data.get("attending")),
                supporting: Number(data.get("supporting")), chairOrDelegatePresent: true,
                castingVoteForDecision: data.has("castingVote"),
              }) : null;
              if (vote && !vote.success) {
                toast.error(ar ? "تحقق من النصاب والأغلبية. لا يُستخدم صوت الترجيح إلا عند التعادل." : "Check quorum and the majority in the signed minutes. A casting vote is valid only for a tie.");
                return;
              }
              submit({
                applicationId: app.id,
                round: app.submissionCount,
                decision,
                ...(decisionBasis && data.get("decisionBasis") === decisionBasis && { decisionBasis }),
                assessedCategory,
                notes: String(data.get("reason")),
                ...(authority && { authorityRevision: chair.data?.revision }),
                issuingInstitution: authority?.issuingInstitution ?? String(data.get("issuingInstitution")),
                ncbeRegistrationReference: authority?.ncbeRegistrationReference ?? String(data.get("ncbeRegistrationReference")),
                signatoryAuthorizationReference: authority?.signatoryAuthorizationReference ?? String(data.get("signatoryAuthorizationReference")),
                minutesReference: String(data.get("reference")),
                independent: true,
                signatoryVerified: true,
                ...(data.has("packet") && { approvalPacketVerified: true as const }),
                ...(app.decisionRoute === "attention" && { escalationResolution: String(data.get("resolution")) }),
                ...(vote?.success && { committeeVote: vote.data }),
                confirm: String(data.get("confirm")),
              });
            }}
          >
            <fieldset className="min-w-0 space-y-4" disabled={busy}>
            <label>
              {ar ? "مسار المراجعة الموثق" : "Verified review path"}
              <select
                name="category"
                onChange={e => { setCategory(e.target.value); resetBasis(); }}
                required
                value={category}
                className="block w-full rounded-md border bg-background p-2"
              >
                <option value="" disabled>
                  {ar ? "حدد المسار" : "Select path"}
                </option>
                <option value="full_board">
                  {ar ? "اللجنة كاملة" : "Full board"}
                </option>
                <option value="expedited">
                  {ar ? "مراجعة معجلة" : "Expedited"}
                </option>
                <option value="exempt">{ar ? "إعفاء" : "Exempt"}</option>
              </select>
            </label>
            {detailed && <Button type="button" variant="outline" disabled={busy} onClick={() => setDetailed(false)}>
              {ar ? "العودة للموافقة المباشرة" : "Back to direct approval"}
            </Button>}
            <label>
              {ar ? "القرار الموثق" : "Recorded decision"}
              <select
                name="decision"
                onChange={e => { setChoice(e.target.value); setMinutesSelected(false); }}
                required
                value={choice}
                className="block w-full rounded-md border bg-background p-2"
              >
                <option value="" disabled>
                  {ar ? "اختر القرار" : "Select decision"}
                </option>
                <option value="approved">{ar ? "قبول" : "Approve"}</option>
                <option value="rejected">{ar ? "رفض" : "Reject"}</option>
              </select>
            </label>
            {category && category !== app.irbCategory && (
              <p role="alert" className="text-destructive">
                {ar ? "يجب أن يتطابق المسار مع الفئة المقدّمة." : "The review path must match the submitted category."}
              </p>
            )}
            {eligibleForDelegation && decisionBasis && (
              <label className="block">
                {ar ? "جهة إصدار الموافقة" : "Who approved this version?"}
                <select name="approvalSource" value={referred ? "minutes" : "delegated"}
                  onChange={e => { setReferred(e.target.value === "minutes"); setMinutesSelected(false); }}
                  className="block w-full rounded-md border bg-background p-2">
                  <option value="delegated">{ar ? "الرئيس أو المفوّض بالمراجعة المعجّلة" : "Chair or authorized expedited reviewer"}</option>
                  <option value="minutes">{ar ? "اللجنة بكامل هيئتها بعد الإحالة" : "Full committee after referral"}</option>
                </select>
              </label>
            )}
            {decisionBasis && (
              <fieldset key={`${category}-${choice}-${decisionBasis}`} className="rounded-lg border bg-muted/25 p-4">
                <legend className="px-1 font-medium">
                  {preferDirect || referred ? (ar ? "تسجيل قرار مباشر" : "Record a direct decision") : (ar ? "تسجيل قرار مباشر (اختياري)" : "Record a direct decision (optional)")}
                </legend>
                <label className="flex items-start gap-2">
                  <input name="decisionBasis" required={preferDirect || referred} type="checkbox" value={decisionBasis}
                    onChange={e => setMinutesSelected(decisionBasis === "minutes" && e.target.checked)}
                    className="mt-1 shrink-0" />
                  {decisionBasis === "delegated"
                    ? ar
                      ? "بصفتي رئيس اللجنة أو مفوّضاً منه، راجعت هذه النسخة شخصياً وأُجيزها ضمن صلاحيات المراجعة المعجّلة الموثّقة."
                      : "As the chair or an authorized delegate, I personally reviewed this version and approve it under my documented expedited review authority."
                    : ar
                      ? "أنقل قرار اللجنة من محضر موقّع لهذه النسخة. سأُدخل عدد الحضور والأصوات الفعلية أدناه."
                      : "I am recording the committee’s decision from signed minutes for this version. I will enter the actual attendance and vote counts below."}
                </label>
                {!preferDirect && !referred && <p className="mt-2 text-muted-foreground">
                  {ar ? "اترك الخيار دون تحديد لاعتماد توصيات المراجعين المسجّلة في المنصة." : "Leave unchecked to use the reviewer recommendations recorded on the platform."}
                </p>}
              </fieldset>
            )}
            <fieldset key={choice === "rejected" ? "reject" : "approve"} className="grid gap-3 rounded-lg border p-4">
              <legend className="px-1 font-medium">
                {ar ? "توثيق صلاحية إصدار القرار" : "Decision authority"}
              </legend>
              {authority ? (
                <div data-prefill="authority" className="space-y-2 text-sm">
                  <p className="font-medium text-primary">
                    {ar ? "عُبّئت بيانات التفويض تلقائيًا من سجلك الخاص" : "Signing details filled from your private record"}
                  </p>
                  <p className="break-words"><bdi>{authority.committeeName}</bdi> · <bdi>{authority.issuingInstitution}</bdi></p>
                  <details key={chair.data?.revision}>
                    <summary className="cursor-pointer underline">{ar ? "مراجعة المراجع الخاصة" : "Review private references"}</summary>
                    <div className="mt-2 grid gap-3">
                      <label>{ar ? "مرجع التسجيل" : "Registration reference"}
                        <Input readOnly dir="auto" autoComplete="off" value={authority.ncbeRegistrationReference} name="ncbeRegistrationReference" />
                      </label>
                      <label>{ar ? "مرجع التفويض" : "Authorization reference"}
                        <Input readOnly dir="auto" autoComplete="off" value={authority.signatoryAuthorizationReference} name="signatoryAuthorizationReference" />
                      </label>
                    </div>
                  </details>
                  <p className="text-muted-foreground">{ar
                    ? "أدخل القرار والمرجع والأصوات من السجل الموقّع لهذا الطلب. لا تُنسخ من قرار سابق."
                    : "Use the signed record for this application. Decisions, minutes and votes are never copied from another case."}</p>
                </div>
              ) : <>
              <p className="text-muted-foreground">
                {ar
                  ? "تُحفظ هذه البيانات في سجل التدقيق الخاص. أدخل المراجع كما وردت في الوثائق الرسمية."
                  : "These details stay in the private audit log. Copy each reference from the official records."}
              </p>
              <label>
                {ar ? "اسم المؤسسة المُصدرة للقرار" : "Issuing institution"}
                <Input required name="issuingInstitution" dir="auto" autoComplete="off" minLength={2} maxLength={200}
                  {...(choice === "rejected" ? { defaultValue: defaults?.issuingInstitution } : draft("issuingInstitution", defaults?.issuingInstitution))} />
              </label>
              <label>
                {ar ? "مرجع تسجيل اللجنة لدى اللجنة الوطنية للأخلاقيات الحيوية (NCBE)" : "NCBE committee registration reference"}
                <Input required name="ncbeRegistrationReference" dir="auto" autoComplete="off" maxLength={200}
                  {...(choice === "rejected" ? { defaultValue: defaults?.ncbeRegistrationReference } : draft("ncbeRegistrationReference", defaults?.ncbeRegistrationReference))} />
              </label>
              <label>
                {ar ? "مرجع تفويض الموقّع على القرار" : "Signatory authorization reference"}
                <Input required name="signatoryAuthorizationReference" dir="auto" autoComplete="off" maxLength={200}
                  {...(choice === "rejected" ? { defaultValue: defaults?.signatoryAuthorizationReference } : draft("signatoryAuthorizationReference", defaults?.signatoryAuthorizationReference))} />
              </label>
              </>}
              <label>
                {ar ? "مرجع محضر اللجنة أو القرار المفوّض" : "Minutes or delegated decision reference"}
                <Input key={`${category}-${choice}-${decisionBasis}`} required name="reference" dir="auto" autoComplete="off" minLength={5} maxLength={200}
                  {...(choice === "approved" && decisionBasis && draft(decisionBasis))} />
              </label>
            </fieldset>
            {/* Never carry private text, a vote or sign-off across different decisions. */}
            <Fragment key={`${category}-${choice}-${decisionBasis}-${needsVote}-${chair.data?.revision}`}>
              {choice === "approved" && <label className="flex gap-2">
                <input name="packet" type="checkbox" required />
                {ar
                  ? "تحقّقت من المقترح والسير الذاتية الموقّعة وإثبات التدريب الساري ومواد الاستقطاب والموافقة المطلوبة. يشير المرجع إلى القرار المؤرّخ والموقّع ومرفقاته ونماذج الموافقة المرقّمة حسب الاقتضاء."
                  : "I verified the proposal, signed CVs, valid training and applicable recruitment and consent materials. The reference identifies the dated, signed resolution and annexes, including numbered consent forms where applicable."}
              </label>}
              {needsVote && <fieldset className="space-y-3 rounded-lg border p-4">
                <legend>{ar ? "محضر اجتماع اللجنة" : "Full committee minutes"}</legend>
                <p className="text-sm">{ar ? "أدخل الأعداد الفعلية من المحضر الموقّع لهذه النسخة دون أسماء الأعضاء." : "Enter the actual counts from the signed minutes for this version. Omit member names."}</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label>{ar ? "عدد الأعضاء" : "Roster size"}<Input type="number" name="roster" min={5} max={10000} required /></label>
                  <label>{ar ? "الحضور" : "Attending"}<Input type="number" name="attending" min={3} max={10000} required /></label>
                  <label>{ar ? "أصوات التأييد قبل الترجيح" : "Votes for decision before tie-break"}<Input type="number" name="supporting" min={1} max={10000} required /></label>
                </div>
                <label className="flex gap-2"><input type="checkbox" name="chair" required />{ar ? "حضر الرئيس أو من ينوب عنه." : "The chair or delegate attended."}</label>
                <label className="flex gap-2"><input type="checkbox" name="castingVote" />{ar ? "رجّح الرئيس هذا القرار عند تساوي الأصوات." : "The chair broke a tie in favor of this decision."}</label>
              </fieldset>}
              {app.decisionRoute === "attention" && <label className="block">
                {ar ? "متابعة خاصة باللجنة. وثّق كيف عالجت اللجنة المخاوف أو أي نقص في الفحص." : "Private review record. Explain how the committee resolved the concerns or covered any missing checks."}
                <Textarea name="resolution" required minLength={20} maxLength={2000}
                  {...(choice === "approved" && draft("resolution"))} />
              </label>}
              {choice && <label className="block">
                {choice === "rejected"
                  ? ar ? "أسباب الرفض التي سيقرؤها الباحث (٢٠ حرفًا على الأقل). لا تذكر أسماء الأعضاء أو المراجع الداخلية." : "Rejection reasons shown to the applicant (at least 20 characters). Omit member names and internal references."
                  : ar ? "مبررات الموافقة الداخلية (٢٠ حرفًا على الأقل). أبلِغ الباحث بأي شروط في القرار الموقّع." : "Private approval rationale (at least 20 characters). Communicate any conditions to the applicant in the signed resolution."}
                <Textarea
                  name="reason"
                  {...(choice === "approved" && draft("rationale"))}
                  dir="auto"
                  autoComplete="off"
                  required
                  minLength={20}
                  maxLength={4000}
                />
              </label>}
              <label className="flex gap-2">
                <input name="verified" type="checkbox" required />
                {ar
                  ? "راجعت البروتوكول والمخاطر وتحققت من النصاب وتسجيل اللجنة وتوقيع القرار. أقرّ بأن المؤسسة فوّضت رئيس اللجنة أو من ينوب عنه بتوقيع هذا القرار، ولا يوجد لديّ تعارض مصالح."
                  : "I verified the protocol, risks, required quorum, committee registration and signed decision. I confirm the institution authorized the chair or delegate to sign this decision. I have no conflict of interest."}
              </label>
              <label>
                {ar ? "لإصدار القرار اكتب" : "To issue this decision type"}{" "}
                <bdi>DECIDE-{app.id}</bdi>
                <Input
                  name="confirm"
                  required
                  dir="ltr"
                  autoComplete="off"
                  pattern={`DECIDE-${app.id}`}
                />
              </label>
            </Fragment>
            <Button disabled={busy || (!!category && category !== app.irbCategory)}>
              {ar ? "إصدار القرار" : "Issue decision"}
            </Button>
            </fieldset>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
