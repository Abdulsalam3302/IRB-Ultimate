import { useState } from "react";
import {
  invalidateSignOff,
  type Credentials,
  type Decision,
  type useApprovalDraft,
} from "./decisionDraft";
import { BadgeCheck, LockKeyhole } from "lucide-react";
import { useT } from "@/contexts/LanguageContext";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Props = {
  id: number;
  round: number;
  category: Decision["assessedCategory"];
  attention: boolean;
  mayExpedite: boolean;
  recordsReview?: boolean;
  draft: ReturnType<typeof useApprovalDraft>;
  saved?: Credentials;
  board: boolean;
  setBoard: (board: boolean) => void;
  authority: (Credentials & { committeeName: string }) | null;
  revision?: number;
  busy: boolean;
  onApprove: (input: Decision) => void;
  onOther: () => void;
};

function RecordsChecks({ ar }: { ar: boolean }) {
  const checks = [
    [
      "scopeVerified",
      ar
        ? "تحققت من اختصاص اللجنة وأذونات المواقع وجهة حفظ السجلات، بما فيها إذن الوصول الخارجي عند الحاجة. تقتصر المقارنة على سجلات روتينية سابقة جُمعت لغير البحث. تسري الموافقة على العمل المتبقي فقط، دون أثر رجعي."
        : "I verified committee jurisdiction, site and custodian permissions, including any external access. This comparison uses only existing routine records collected for nonresearch purposes. Approval covers future work only.",
    ],
    [
      "privacyVerified",
      ar
        ? "تحققت من إخفاء هوية المرضى والموظفين قبل تسليم السجلات، بما في ذلك النصوص الحرة والمعرّفات غير المباشرة. لا يمكن ربط البيانات بالأفراد. راجعت إجراءات الحفظ والإتلاف الآمنين."
        : "I verified that patients and staff are anonymous before handoff, including in free text and indirect identifiers. No linkage to individuals is possible. I checked secure retention and disposal.",
    ],
    [
      "consentWaiverGranted",
      ar
        ? "قررت اللجنة المخوّلة الإعفاء من الموافقة بعد التبصير لهذه السجلات التي لا يمكن منها تحديد هوية الأفراد."
        : "The authorized committee granted an informed consent waiver for these unidentifiable records.",
    ],
  ] as const;
  return (
    <fieldset className="space-y-3 rounded-lg border p-3">
      <legend className="px-1 font-medium">
        {ar ? "تحقّق الرئيس من السجلات" : "Chair’s records checks"}
      </legend>
      <p className="text-sm">
        {ar
          ? "للمقارنة التاريخية فقط، دون تجربة أو إجراء جديد. استبعد جميع موانع المادة ١٠/٢٣، بما فيها إضافة دواء أو جهاز جديد، أو إجراء باضع أو تداخلي، أو تغيير الجرعة بما يزيد الضرر، أو البحث عن أخطار محتملة جديدة."
          : "Historical comparison only, with no trial or new procedure. Rule out every Article 10/23 exclusion, including a new drug or device, invasive or interventional procedure, harmful dose change or investigation of new potential risks."}
      </p>
      <label className="block font-medium">
        {ar
          ? "مرجع إذن الوصول إلى السجلات وموافقات المواقع"
          : "Custodian access and site authorization reference"}
        <Input
          className="mt-1"
          name="sourceReference"
          dir="auto"
          required
          minLength={5}
          maxLength={200}
          pattern=".*[\p{L}\p{N}].*"
          onChange={event => {
            const form = event.currentTarget.form;
            for (const [name] of checks) {
              const input = form?.elements.namedItem(name);
              if (input instanceof HTMLInputElement) input.checked = false;
            }
          }}
        />
        <span className="text-xs font-normal text-muted-foreground">
          {ar
            ? "مرجع داخلي فقط. أدرج مرجع إذن الوصول الخارجي عند الحاجة دون أسماء أو بيانات شخصية."
            : "Private reference only. Include any external access authorization. Omit names and personal data."}
        </span>
      </label>
      {checks.map(([name, text]) => (
        <label key={name} className="flex items-start gap-3 leading-relaxed">
          <input
            name={name}
            type="checkbox"
            required
            className="mt-1 size-5 shrink-0 accent-primary"
          />
          <span>{text}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function DirectApproval({
  id,
  round,
  category,
  attention,
  mayExpedite,
  recordsReview,
  draft,
  saved,
  board,
  setBoard,
  authority,
  revision,
  busy,
  onApprove,
  onOther,
}: Props) {
  const ar = useT().lang === "ar";
  // A records candidate always starts on the signed-minutes route. Only a
  // chair with a current private signing record can start the assessment.
  const [recordsSelected, setRecordsSelected] = useState(false);
  const canAssessRecords = recordsReview === true && !!authority && !!revision;
  const assessingRecords = canAssessRecords && recordsSelected;
  const expedited =
    assessingRecords || (!recordsReview && mayExpedite && !attention && !board);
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
      onChange={invalidateSignOff}
      onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        const data = new FormData(event.currentTarget);
        const read = (key: string) => String(data.get(key) ?? "").trim();
        if (!data.has("verified")) return;
        if (
          assessingRecords &&
          (!data.has("scopeVerified") ||
            !data.has("privacyVerified") ||
            !data.has("consentWaiverGranted"))
        )
          return;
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
          ...((attention || assessingRecords) && {
            escalationResolution: read("resolution"),
          }),
          ...(assessingRecords && {
            recordsReview: {
              sourceReference: read("sourceReference"),
              scopeVerified: true as const,
              privacyVerified: true as const,
              consentWaiverGranted: true as const,
            },
          }),
          confirm: `DECIDE-${id}`,
        });
      }}
    >
      <section className="space-y-2 rounded-xl border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>
            {assessingRecords
              ? ar
                ? "تقييم السجلات للمراجعة المعجّلة"
                : "Expedited records assessment"
              : expedited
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
        {canAssessRecords && (
          <div className="space-y-2">
            <p className="text-sm">
              {ar
                ? "يتطلب هذا المسار تحقق الرئيس من الأهلية. إذا بقي أي شك، أحِل الطلب إلى اللجنة أو اطلب توضيحًا."
                : "The chair must verify eligibility. If anything is unclear, refer to the committee or request clarification."}
            </p>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 whitespace-normal"
              data-records-review
              disabled={busy}
              onClick={() => setRecordsSelected(!assessingRecords)}
            >
              {assessingRecords
                ? ar
                  ? "استخدام محضر اللجنة الموقّع"
                  : "Use signed committee minutes"
                : ar
                  ? "تقييم السجلات للمراجعة المعجّلة"
                  : "Assess records for expedited review"}
            </Button>
          </div>
        )}
        {!recordsReview && mayExpedite && !attention && (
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
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="font-medium">
            {ar ? "بيانات التوقيع الخاصة بك" : "Your private signing details"}
          </legend>
          {saved?.signatoryAuthorizationReference && (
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
                {...draft(key, saved?.[key])}
              />
            </label>
          ))}
        </fieldset>
      )}
      <fieldset
        key={assessingRecords ? "records" : expedited ? "expedited" : "minutes"}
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
              {...draft("minutes")}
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
        {assessingRecords && <RecordsChecks ar={ar} />}
        {(attention || assessingRecords) && (
          <label className="block rounded-lg border border-amber-400/50 p-3">
            <span className="font-medium">
              {assessingRecords
                ? ar
                  ? "كيف تحققت من الأهلية وعالجت ملاحظات الفحص؟"
                  : "How did you establish eligibility and resolve the screening concerns?"
                : ar
                  ? "كيف عالجت اللجنة ملاحظات الفحص؟"
                  : "How did the committee resolve the screening concerns?"}
            </span>
            <Textarea
              className="my-1"
              name="resolution"
              {...(assessingRecords ? {} : draft("resolution"))}
              dir="auto"
              required
              minLength={20}
              maxLength={2000}
            />
            <span className="text-xs text-muted-foreground">
              {assessingRecords
                ? ar
                  ? "سجل داخلي. وثّق المنهجية وضمانات السرية وأي بحث أو تحليل سابق وما تبقّى من العمل، وأساس الإعفاء من الموافقة. ٢٠ حرفًا على الأقل دون بيانات شخصية."
                  : "Private. Address the methods, confidentiality, any prior research or analysis, remaining work and the basis for the waiver. At least 20 characters. Omit personal data."
                : ar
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
            {assessingRecords
              ? ar
                ? "بصفتي رئيس اللجنة، تحققت من أن الخطر في حده الأدنى وأن البحث مؤهل للمراجعة المعجّلة دون أي مانع. أوافق على العمل المتبقي فقط."
                : "As chair, I verified minimal risk, eligibility and no exclusions for expedited review. I approve only the remaining work."
              : expedited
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
