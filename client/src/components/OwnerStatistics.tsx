import { useAuth } from "@/_core/hooks/useAuth";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { RefreshCw } from "lucide-react";
import { PrivilegedMembers } from "./PrivilegedMembers";
import { ReadError } from "./OwnerOversight";
import { Button } from "./ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./ui/card";

function Totals({ values }: { values: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 xl:grid-cols-5">
      {values.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-col-reverse justify-end gap-1 max-sm:last:col-span-2"
        >
          <dt className="text-sm leading-snug text-muted-foreground">
            {label}
          </dt>
          <dd className="text-2xl font-semibold tabular-nums tracking-tight">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Loaded only when the dashboard owner opens the Statistics tab. */
export function OwnerStatistics() {
  const { user } = useAuth();
  const { lang, t } = useT();
  const ar = lang === "ar";
  const l = (en: string, arabic: string) => (ar ? arabic : en);
  const locale = ar ? "ar-SA-u-ca-gregory" : "en";
  const number = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const monthName = new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const owner = user?.isOwner === true && user.role === "admin";
  const utils = trpc.useUtils();
  const query = trpc.reports.statistics.useQuery(undefined, {
    enabled: owner,
    retry: false,
    staleTime: 30000,
    refetchInterval: 60_000,
  });
  if (!owner) return null;
  if (query.isLoading)
    return (
      <p role="status" className="py-6">
        {l("Loading statistics…", "جارٍ تحميل الإحصائيات…")}
      </p>
    );
  if (query.isError || !query.data)
    return (
      <>
        <ReadError retry={query.refetch} />
        <PrivilegedMembers />
      </>
    );
  const { advisory, formal, months, timing } = query.data;
  const peak = Math.max(
    1,
    ...months.flatMap(row => [row.requests, row.applications])
  );
  const duration = formal.averageHours;
  const average =
    duration === null
      ? "—"
      : new Intl.NumberFormat(locale, {
          style: "unit",
          unit: duration < 1 ? "minute" : duration < 24 ? "hour" : "day",
          unitDisplay: "short",
          maximumFractionDigits: 1,
        }).format(
          duration < 1
            ? duration * 60
            : duration < 24
              ? duration
              : duration / 24
        );
  return (
    <div
      className="space-y-5"
      id="owner-statistics"
      aria-busy={query.isFetching}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            {l("Platform statistics", "إحصائيات المنصة")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {l(
              "Owner only · All retained records",
              "للمالك فقط · جميع السجلات المحفوظة"
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void query.refetch();
            void utils.memberStatistics.invalidate();
          }}
          disabled={query.isFetching}
        >
          <RefreshCw className="size-4" aria-hidden />
          {l("Refresh", "تحديث")}
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{l("Formal applications", "الطلبات الرسمية")}</CardTitle>
          <CardDescription>
            {l(
              "The approval rate uses signed approvals and rejections only. Withdrawn approvals and pending cases are excluded.",
              "تُحسب نسبة الموافقة من قرارات القبول والرفض الموقّعة فقط. تُستبعد الموافقات المسحوبة والطلبات المعلّقة."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Totals
            values={[
              [
                l("Submitted", "الطلبات المقدمة"),
                number.format(formal.applications),
              ],
              [l("Approved", "المقبولة"), number.format(formal.approved)],
              [
                l("Rejected", "المرفوضة"),
                number.format(formal.decided - formal.approved),
              ],
              [
                l("Approval rate", "نسبة الموافقة"),
                formal.decided
                  ? percent.format(formal.approved / formal.decided)
                  : "—",
              ],
              [l("Mean time to approval", "متوسط مدة الموافقة"), average],
              [
                l("Awaiting decision", "بانتظار القرار"),
                number.format(formal.pending),
              ],
              [l("On hold", "معلّقة"), number.format(formal.held)],
              [
                l("In revision", "قيد التعديل"),
                number.format(formal.revisions),
              ],
              [l("Retracted", "المسحوبة"), number.format(formal.retracted)],
              [l("Archived", "المؤرشفة"), number.format(formal.archived)],
              [
                l("Unverified decisions", "قرارات غير موثّقة"),
                number.format(formal.unverifiedDecisions),
              ],
            ]}
          />
        </CardContent>
      </Card>
      {timing && (
        <Card data-testid="decision-timing">
          <CardHeader>
            <CardTitle>{l("Decision times and open cases", "مدة اتخاذ القرار والطلبات المفتوحة")}</CardTitle>
            <CardDescription>
              {l(
                "Times run from the latest submission to a signed approval or rejection in the last 30 days. Open counts show current waits and exclude held and archived cases.",
                "تُحسب المدة من آخر تقديم حتى قرار قبول أو رفض موقّع خلال آخر ٣٠ يومًا. أعداد الانتظار الحالية تستثني الطلبات المعلّقة والمؤرشفة."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Totals values={[
              [l("Signed decisions", "قرارات موقّعة"), number.format(timing.total)],
              [l("Under 60 minutes", "أقل من ٦٠ دقيقة"), timing.total ? percent.format(timing.underHour / timing.total) : "—"],
              [l("Within 24 hours", "خلال ٢٤ ساعة"), timing.total ? percent.format(timing.within24h / timing.total) : "—"],
              [l("Waiting 45–59 min", "بانتظار القرار منذ ٤٥–٥٩ دقيقة"), number.format(timing.approachingHour)],
              [l("Waiting 60+ min", "بانتظار القرار منذ ساعة أو أكثر"), number.format(timing.pastHour)],
            ]} />
          </CardContent>
        </Card>
      )}
      <PrivilegedMembers />
      {advisory.versions > 0 && (
        <Card className="border-primary/20">
          <CardHeader>
            <CardTitle>
              {l("Advisory submissions", "الطلبات الاستشارية")}
            </CardTitle>
            <CardDescription>
              {l(
                "Each submitted revision counts once. Saved drafts and private pre-registration receipts are excluded.",
                "تُحتسب كل نسخة مُرسلة مرة واحدة. تُستبعد المسودات المحفوظة وإيصالات التسجيل الأولي الخاصة."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Totals
              values={[
                [
                  l("Distinct applications", "الطلبات دون تكرار"),
                  number.format(advisory.applications),
                ],
                [
                  l("Submitted versions", "النسخ المرسلة"),
                  number.format(advisory.versions),
                ],
                [
                  l("Queued or running", "في الانتظار أو قيد الفحص"),
                  number.format(advisory.processing),
                ],
                [
                  l("Flagged without feedback", "تحتاج متابعة دون ملاحظات"),
                  number.format(advisory.attention),
                ],
                [
                  l("With feedback", "نسخ بملاحظات"),
                  number.format(advisory.feedback),
                ],
              ]}
            />
          </CardContent>
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-2 items-start">
        <Card>
          <CardHeader>
            <CardTitle>{l("Submission trends", "اتجاهات التقديم")}</CardTitle>
            <CardDescription>
              {l(
                "Last 12 months in Riyadh time, including this month to date. Approvals follow the month of formal submission.",
                "آخر ١٢ شهرًا بتوقيت الرياض، بما فيها الشهر الحالي حتى اليوم. تُنسب الموافقة إلى شهر التقديم الرسمي."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <table className="w-full text-xs sm:text-sm tabular-nums">
              <caption className="sr-only">
                {l(
                  "Advisory versions and formal submissions by month",
                  "النسخ الاستشارية والطلبات الرسمية حسب الشهر"
                )}
              </caption>
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pb-2 text-start font-medium" scope="col">
                    {l("Month", "الشهر")}
                  </th>
                  <th className="pb-2 px-1 text-end font-medium" scope="col">
                    {l("Advisory", "استشاري")}
                  </th>
                  <th className="pb-2 px-1 text-end font-medium" scope="col">
                    {l("Formal", "رسمي")}
                  </th>
                  <th className="pb-2 text-end font-medium" scope="col">
                    {l("Approved", "مقبول")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {months
                  .slice()
                  .reverse()
                  .map(row => (
                    <tr key={row.month} className="border-t">
                      <th scope="row" className="py-2 text-start font-normal">
                        {monthName.format(
                          new Date(row.month + "-01T00:00:00Z")
                        )}
                      </th>
                      {[row.requests, row.applications].map((value, index) => (
                        <td className="px-1 text-end" key={index}>
                          <span className="relative block px-1">
                            <span
                              aria-hidden
                              className={`absolute inset-y-0 end-0 rounded-sm ${index === 0 ? "bg-emerald-500/15" : "bg-sky-500/15"}`}
                              style={{ width: `${(100 * value) / peak}%` }}
                            />
                            <span className="relative">
                              {number.format(value)}
                            </span>
                          </span>
                        </td>
                      ))}
                      <td className="text-end">
                        {number.format(row.approved)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{l("Research types", "أنواع البحوث")}</CardTitle>
            <CardDescription>
              {l(
                "Share of all formal submissions by study design.",
                "توزيع الطلبات الرسمية حسب تصميم الدراسة."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!formal.researchTypes.length ? (
              <p className="text-sm text-muted-foreground">
                {l(
                  "No formal submissions yet.",
                  "لا توجد طلبات رسمية حتى الآن."
                )}
              </p>
            ) : (
              <ul className="space-y-4">
                {formal.researchTypes.map(row => (
                  <li key={row.type ?? "unknown"}>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
                      <span>
                        {row.type
                          ? t("research." + row.type)
                          : l("Unspecified", "غير محدد")}
                      </span>
                      <span className="font-medium tabular-nums">
                        {number.format(row.total)} ·{" "}
                        {percent.format(row.total / formal.applications)}
                      </span>
                    </div>
                    <div
                      aria-hidden
                      className="mt-1.5 h-2 rounded-full bg-muted overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${(100 * row.total) / formal.applications}%`,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
