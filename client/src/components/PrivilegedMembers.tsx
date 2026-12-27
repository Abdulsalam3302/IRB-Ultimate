import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { PageNavigation, ReadError } from "./OwnerOversight";
import { MemberAccess } from "./StaffAccess";
import { Button } from "./ui/button";
import {
  Card,
  CardHeader,
  CardContent,
  CardTitle,
  CardDescription,
} from "./ui/card";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
} from "./ui/dialog";
import { Input } from "./ui/input";

function useLabels() {
  const { lang } = useT();
  const l = (en: string, ar: string) => (lang === "ar" ? ar : en);
  return {
    l,
    roles: {
      admin: l("Administrator", "مسؤول"),
      senior: l("Senior committee", "عضو لجنة أول"),
      committee: l("Reviewer", "مراجع"),
      user: l("Applicant", "متقدّم"),
      unknown: l("Role unrecorded", "الدور غير مسجّل"),
    },
  };
}
const actions: Record<string, [string, string]> = {
  work_claimed: ["Claimed case", "تولّى الطلب"],
  reviewer_claimed: ["Claimed review", "تولّى المراجعة"],
  work_released: ["Released case", "أعاد الطلب للقائمة"],
  work_held: ["Put on hold", "علّق الطلب"],
  work_resumed: ["Resumed case", "استأنف الطلب"],
  work_archived: ["Archived case", "أرشف الطلب"],
  work_restored: ["Restored case", "استعاد الطلب"],
  manual_assignment: ["Assigned reviewer", "عيّن مراجعًا"],
  revision_requested: ["Requested revision", "طلب تعديلًا"],
  review_approved: ["Recommended approval", "أوصى بالموافقة"],
  review_rejected: ["Recommended rejection", "أوصى بالرفض"],
  admin_approved: ["Approved application", "وافق على الطلب"],
  admin_rejected: ["Rejected application", "رفض الطلب"],
  admin_retracted: ["Retracted approval", "سحب الموافقة"],
  resubmission_allowed: ["Allowed resubmission", "سمح بإعادة التقديم"],
  appeal_upheld: ["Upheld decision on appeal", "أيّد القرار بعد الاعتراض"],
  appeal_reopened: [
    "Reopened case after appeal",
    "أعاد فتح الطلب بعد الاعتراض",
  ],
  amendment_decided: ["Decided amendment", "بتّ في التعديل"],
  chair_authority_removed: ["Removed a signing record", "أزال سجل تفويض"],
  chair_authority_recorded: ["Recorded chair authorization", "وثّق تفويض رئيس اللجنة"],
  senior_appointed: ["Appointed senior member", "عيّن عضو لجنة أول"],
  senior_changed_to_committee: [
    "Changed senior to reviewer",
    "غيّر دور عضو أول إلى مراجع",
  ],
  committee_member_added: ["Appointed reviewer", "عيّن عضو لجنة"],
  committee_member_removed: ["Ended appointment", "أنهى العضوية"],
  committee_directory_search: ["Searched directory", "بحث في دليل الأعضاء"],
  admin_hidden: ["Hid application", "أخفى الطلب"],
  admin_deleted: ["Removed application from view", "أزال الطلب من العرض"],
  review_sla_reassign: [
    "Reassigned overdue reviews",
    "أعاد إسناد المراجعات المتأخرة",
  ],
  report_export_requested: ["Requested report export", "طلب تصدير تقرير"],
  ae_admin_update: ["Updated safety report", "حدّث بلاغ السلامة"],
  ai_swarm_review_requested: [
    "Requested additional AI review",
    "طلب مراجعة إضافية بالذكاء الاصطناعي",
  ],
  ai_swarm_review_run: [
    "Ran additional AI review",
    "أجرى مراجعة إضافية بالذكاء الاصطناعي",
  ],
  advisory_feedback_shared: [
    "Shared advisory feedback",
    "شارك ملاحظات استشارية",
  ],
  application_created: ["Started application", "أنشأ طلبًا"],
  application_submitted: ["Submitted application", "قدّم طلبًا"],
  staff_totp_enrolled: ["Added an authenticator", "أضاف تطبيق مصادقة"],
  staff_totp_verified: ["Signed in with two factors", "دخل بخطوتين"],
  staff_totp_removed: ["Removed an authenticator", "أزال تطبيق مصادقة"],
  staff_totp_reset: ["Reset a member's two-factor sign-in", "أعاد ضبط دخول عضو بخطوتين"],
  staff_totp_reset_requested: ["Asked for a two-factor reset", "طلب إعادة ضبط الدخول بخطوتين"],
  staff_totp_cleared_by_recovery: ["Authenticator removed after password reset", "أُزيل تطبيق المصادقة بعد إعادة تعيين كلمة المرور"],
  staff_signed_out_by_admin: ["Signed a member out everywhere", "سجّل خروج عضو من كل الأجهزة"],
  signed_out_everywhere: ["Signed out everywhere", "سجّل الخروج من كل الأجهزة"],
  administrator_revoked: ["Revoked administrator access", "ألغى صلاحية مسؤول"],
};

function MemberHistory({ id, label }: { id: number; label: string }) {
  const { l, roles } = useLabels();
  const [pages, setPages] = useState<number[]>([]);
  const logs = trpc.memberStatistics.activity.useQuery(
    { userId: id, before: pages.at(-1) },
    { retry: false, gcTime: 0 }
  );
  const when = new Intl.DateTimeFormat(l("en-GB", "ar-SA-u-ca-gregory"), {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "medium",
  });
  return (
    <>
      <DialogHeader className="pr-6">
        <DialogTitle className="text-start [overflow-wrap:anywhere]">
          <bdi>{label}</bdi>
        </DialogTitle>
        <DialogDescription className="text-start">
          {l(
            "Recorded activity by role at the time of each action. All times are in Riyadh.",
            "النشاط المسجّل حسب الدور وقت كل إجراء. جميع الأوقات بتوقيت الرياض."
          )}
        </DialogDescription>
      </DialogHeader>
      <MemberAccess userId={id} />
      {logs.isError ? (
        <ReadError retry={logs.refetch} />
      ) : logs.isLoading ? (
        <p role="status">{l("Loading activity…", "جارٍ تحميل النشاط…")}</p>
      ) : !logs.data?.entries.length ? (
        <p>{l("No recorded actions.", "لا توجد إجراءات مسجّلة.")}</p>
      ) : (
        <ol
          key={pages.at(-1) ?? 0}
          className="min-h-0 divide-y overflow-y-auto pe-2 text-sm"
        >
          {logs.data.entries.map(row => {
            const translated = Object.hasOwn(actions, row.action)
              ? actions[row.action]
              : undefined;
            const date = new Date(row.createdAt);
            return (
              <li key={row.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <strong className="[overflow-wrap:anywhere]">
                    {translated
                      ? l(...translated)
                      : row.action.replaceAll("_", " ")}
                  </strong>
                  {row.applicationId != null && (
                    <span className="tabular-nums text-primary">
                      {l("Case", "طلب")} <bdi>#{row.applicationId}</bdi>
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {roles[row.actorRole ?? "unknown"]} ·{" "}
                  <time dateTime={date.toISOString()}>{when.format(date)}</time>
                </p>
              </li>
            );
          })}
        </ol>
      )}
      <PageNavigation
        pages={pages}
        setPages={setPages}
        next={logs.data?.next ?? null}
      />
    </>
  );
}

type Filter = "admin" | "senior" | "committee" | "";
export function PrivilegedMembers() {
  const { user } = useAuth();
  const { l, roles } = useLabels();
  const [pages, setPages] = useState<number[]>([]);
  const [role, setRole] = useState<Filter>("");
  const [search, setSearch] = useState("");
  const members = trpc.memberStatistics.directory.useQuery(
    {
      role: role || undefined,
      search: search || undefined,
      before: pages.at(-1),
    },
    {
      enabled: user?.role === "admin",
      gcTime: 0,
      retry: false,
      refetchInterval: 60_000,
    }
  );
  if (user?.role !== "admin") return null;
  const placeholder = l("Name or member number", "الاسم أو رقم العضوية");
  return (
    <Card id="privileged-members">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {l("Privileged members", "الأعضاء ذوو الصلاحيات")}
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={members.isFetching}
            onClick={() => {
              setPages([]);
              if (!pages.length) void members.refetch();
            }}
          >
            <RefreshCw className="size-4" aria-hidden />
            {l("Refresh members", "تحديث الأعضاء")}
          </Button>
        </div>
        <CardDescription>
          {l(
            "Select a name to see activity. Each completed recommendation and final decision earns one credit. Claims and retractions earn none.",
            "اختر اسمًا لعرض النشاط. تُحتسب نقطة لكل توصية مكتملة أو قرار نهائي. لا تُحتسب نقاط لتولّي الطلب أو سحب الموافقة."
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={e => {
            e.preventDefault();
            setSearch(
              String(new FormData(e.currentTarget).get("member") ?? "").trim()
            );
            setPages([]);
          }}
          onReset={() => {
            setPages([]);
            setSearch("");
            setRole("");
          }}
        >
          <Input
            name="member"
            type="search"
            aria-label={placeholder}
            maxLength={100}
            placeholder={placeholder}
            className="min-w-0 flex-1 basis-52"
          />
          <select
            className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm"
            aria-label={l("Member role", "دور العضو")}
            value={role}
            onChange={e => {
              setRole(e.target.value as Filter);
              setPages([]);
            }}
          >
            <option value="">{l("All roles", "كل الأدوار")}</option>
            {(["committee", "senior", "admin"] as const).map(key => (
              <option key={key} value={key}>
                {roles[key]}
              </option>
            ))}
          </select>
          <Button type="submit">{l("Search", "بحث")}</Button>
          <Button type="reset" variant="ghost">
            {l("Clear", "مسح")}
          </Button>
        </form>
        {members.isError ? (
          <ReadError retry={members.refetch} />
        ) : members.isLoading ? (
          <p role="status">{l("Loading members…", "جارٍ تحميل الأعضاء…")}</p>
        ) : !members.data?.entries?.length ? (
          <p className="text-sm text-muted-foreground">
            {l("No matching members.", "لا يوجد أعضاء مطابقون.")}
          </p>
        ) : (
          <ul className="divide-y">
            {members.data.entries.map(person => {
              const label = [
                person.name?.trim() || l("Member", "عضو"),
                person.memberNumber && "#" + person.memberNumber,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li
                  key={person.id}
                  className="grid items-center gap-3 py-4 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
                >
                  <div className="min-w-0">
                    <Dialog>
                      <DialogTrigger className="max-w-full cursor-pointer text-start font-semibold text-primary underline underline-offset-4 [overflow-wrap:anywhere]">
                        <bdi>{label}</bdi>
                      </DialogTrigger>
                      <DialogContent
                        className="flex max-h-[85dvh] flex-col overflow-hidden sm:max-w-xl"
                        dir={l("ltr", "rtl")}
                      >
                        <MemberHistory id={person.id} label={label} />
                      </DialogContent>
                    </Dialog>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {roles[person.role]}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(
                      [
                        [l("Reviews", "التوصيات"), person.reviews],
                        [l("Decisions", "القرارات"), person.decisions],
                        [l("Retractions", "السحوبات"), person.retractions],
                        [
                          l("Credits", "النقاط"),
                          person.reviews + person.decisions,
                        ],
                      ] as const
                    ).map(([text, value]) => (
                      <div key={text}>
                        <dt className="text-xs text-muted-foreground">
                          {text}
                        </dt>
                        <dd className="text-base font-semibold tabular-nums">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
        <PageNavigation
          pages={pages}
          setPages={setPages}
          next={members.data?.next ?? null}
        />
      </CardContent>
    </Card>
  );
}
