import { useState } from "react";
import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { BadgeCheck, LockKeyhole } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useT } from "@/contexts/LanguageContext";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Decision = inferRouterInputs<AppRouter>["admin"]["finalDecision"];
type Credentials = Pick<
  Decision,
  | "issuingInstitution"
  | "ncbeRegistrationReference"
  | "signatoryAuthorizationReference"
>;
type Props = {
  id: number;
  round: number;
  category: Decision["assessedCategory"];
  attention: boolean;
  mayExpedite: boolean;
  owner: boolean;
  authority: (Credentials & { committeeName: string }) | null;
  revision?: number;
  busy: boolean;
  onApprove: (input: Decision) => void;
  onOther: () => void;
};

export function DirectApproval({
  id,
  round,
  category,
  attention,
  mayExpedite,
  owner,
  authority,
  revision,
  busy,
  onApprove,
  onOther,
}: Props) {
  const ar = useT().lang === "ar";
  const [board, setBoard] = useState(false);
  const expedited = mayExpedite && !attention && !board;
  // Never reuse another signer's inputs or reuse this case's attestation.
  const saved = trpc.admin.signingDefaults.useQuery(undefined, {
    enabled: !owner,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (!owner && saved.isLoading)
    return (
      <p role="status">
        {ar ? "جارٍ تحميل بيانات التوقيع…" : "Loading your signing details…"}
      </p>
    );
  const fields = [
    ["issuingInstitution", ar ? "الجهة المصدرة" : "Issuing institution"],
    [
      "ncbeRegistrationReference",
      ar ? "مرجع تسجيل اللجنة" : "NCBE registration reference",
    ],
    [
      "signatoryAuthorizationReference",
      ar ? "مرجع تفويضك" : "Your signing authorization reference",
    ],
  ] as const;
  const reference = `ED-${id}-R${round}`;
  return (
    <form
      className="space-y-4"
      autoComplete="off"
      onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        const read = (key: string) => String(data.get(key) ?? "").trim();
        if (!data.has("verified")) return;
        const basis = expedited ? "expedited_review" : "signed_minutes";
        onApprove({
          applicationId: id,
          round,
          assessedCategory: category,
          decision: "approved",
          decisionBasis: basis,
          independent: true,
          signatoryVerified: true,
          approvalPacketVerified: true,
          ...(authority && { authorityRevision: revision }),
          issuingInstitution:
            authority?.issuingInstitution ?? read("issuingInstitution"),
          ncbeRegistrationReference:
            authority?.ncbeRegistrationReference ??
            read("ncbeRegistrationReference"),
          signatoryAuthorizationReference:
            authority?.signatoryAuthorizationReference ??
            read("signatoryAuthorizationReference"),
          ...(expedited
            ? { expeditedEligibilityVerified: true as const }
            : { signedMinutesVerified: true as const }),
          minutesReference: expedited ? reference : read("reference"),
          notes: expedited
            ? `Expedited approval by the authorized reviewer for application #${id}, round ${round}.`
            : `Committee approval recorded from signed minutes for application #${id}, round ${round}.`,
          ...(attention && { escalationResolution: read("resolution") }),
          confirm: `DECIDE-${id}`,
        });
      }}
    >
      <section className="space-y-2 rounded-xl border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>
            {expedited
              ? ar
                ? "الموافقة المعجّلة"
                : "Expedited approval"
              : ar
                ? "تسجيل موافقة اللجنة"
                : "Record committee approval"}
          </strong>
          <span className="text-xs text-muted-foreground">
            <bdi>#{id}</bdi> · {ar ? "الجولة" : "Round"} {round}
          </span>
        </div>
        {authority && (
          <div data-prefill="authority">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <LockKeyhole size={14} aria-hidden />
              {ar
                ? "تمت تعبئة بيانات التوقيع الخاصة بك"
                : "Your private signing details are filled in"}
            </p>
            <div>
              <bdi>{authority.committeeName}</bdi> ·{" "}
              <bdi>{authority.issuingInstitution}</bdi>
            </div>
          </div>
        )}
        {mayExpedite && !attention && (
          <button
            type="button"
            className="underline underline-offset-4 text-primary"
            disabled={busy}
            onClick={() => setBoard(!board)}
          >
            {expedited
              ? ar
                ? "استخدام محضر اللجنة الموقّع"
                : "Use signed committee minutes"
              : ar
                ? "العودة للتقييم المعجّل"
                : "Use expedited review"}
          </button>
        )}
      </section>
      {!authority && (
        <fieldset className="space-y-2">
          <legend className="font-medium">
            {ar ? "بيانات التوقيع الخاصة بك" : "Your private signing details"}
          </legend>
          {saved.data?.signatoryAuthorizationReference && (
            <p>
              {ar
                ? "تحقّق من سريان بياناتك المحفوظة وعدّلها عند الحاجة."
                : "Check that your previous references are current. Edit them if needed."}
            </p>
          )}
          {fields.map(([key, label]) => (
            <label key={key} className="block">
              {label}
              <Input
                required
                name={key}
                dir="auto"
                minLength={key === "issuingInstitution" ? 2 : 1}
                maxLength={200}
                defaultValue={saved.data?.[key] ?? ""}
              />
            </label>
          ))}
        </fieldset>
      )}
      <fieldset
        key={expedited ? "expedited" : "minutes"}
        className="space-y-3"
        disabled={busy}
      >
        {expedited ? (
          <p>
            {ar ? "مرجع القرار الإلكتروني" : "Electronic decision reference"}{" "}
            <bdi>{reference}</bdi>
          </p>
        ) : (
          <label className="block font-medium">
            {ar
              ? "مرجع محضر الموافقة الموقّع"
              : "Signed approval minutes reference"}
            <Input
              className="mt-1"
              name="reference"
              dir="auto"
              required
              minLength={5}
              maxLength={200}
              pattern=".*[\p{L}\p{N}].*"
            />
            <span className="text-xs font-normal text-muted-foreground">
              {ar
                ? "أدخل مرجع المحضر فقط. تُحفظ الأسماء والأصوات في المحضر الأصلي."
                : "Use the private record ID. Names and vote counts stay in the original."}
            </span>
          </label>
        )}
        {attention && (
          <label className="block rounded-lg border border-amber-400/50 p-3">
            <span className="font-medium">
              {ar
                ? "كيف عالجت اللجنة ملاحظات الفحص؟"
                : "How did the committee resolve the screening concerns?"}
            </span>
            <Textarea
              className="my-1"
              name="resolution"
              dir="auto"
              required
              minLength={20}
              maxLength={2000}
            />
            <span className="text-xs text-muted-foreground">
              {ar
                ? "سجل داخلي. اذكر ما تحققت منه اللجنة وأي ضمانات مطلوبة في ٢٠ حرفًا على الأقل."
                : "Private. Summarize the evidence reviewed and any safeguards in at least 20 characters."}
            </span>
          </label>
        )}
        <label className="flex items-start gap-3 leading-relaxed">
          <input
            name="verified"
            type="checkbox"
            required
            className="mt-1 size-5 shrink-0 accent-primary"
          />
          <span>
            {ar
              ? "أنا مفوض بالتوقيع ولا يوجد لدي تعارض مصالح. راجعت البروتوكول والمخاطر والتسجيل والسير الذاتية والتدريب ووثائق الاستقطاب والموافقة المطلوبة. "
              : "I am an authorized signer with no conflict. I checked the protocol, risks, registration, CVs, training and required recruitment and consent documents. "}
            {expedited
              ? ar
                ? "بصفتي الرئيس أو المقيّم المعيّن منه، تحققت من أن الخطر في حده الأدنى وأن البحث مؤهل للتقييم المعجّل دون استثناءات مانعة، وأوافق عليه."
                : "As chair or chair-designated reviewer, I verified minimal risk, eligibility and no exclusions for expedited review. I approve this study."
              : ar
                ? "تحققت من أن المحضر الموقّع والمؤرخ يثبت النصاب وحضور الرئيس أو نائبه والأغلبية المطلوبة للموافقة على هذه النسخة ومرفقاتها."
                : "I verified that the dated, signed minutes document quorum, the chair or delegate’s presence and the required majority approving this version and its annexes."}
          </span>
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={busy}
          className="h-auto min-h-11 whitespace-normal"
        >
          <BadgeCheck aria-hidden />
          {busy
            ? ar
              ? "جارٍ الحفظ…"
              : "Recording…"
            : ar
              ? "اعتماد وإصدار الشهادة"
              : "Approve & issue certificate"}
        </Button>
        <Button
          type="button"
          disabled={busy}
          variant="outline"
          onClick={onOther}
        >
          {ar ? "الرفض أو القرار المفصّل" : "Reject or record details"}
        </Button>
      </div>
    </form>
  );
}
