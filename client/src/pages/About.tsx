import { Link } from "wouter";
import { Navbar } from "@/components/Navbar";
import { SiteFooter } from "@/components/design/SiteFooter";
import { useT } from "@/contexts/LanguageContext";
import { AUTHOR } from "@shared/branding";
import { about } from "@shared/about";
import {
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  ShieldCheck,
  Scale,
  ScanText,
  Bell,
  FilePenLine,
  MessagesSquare,
  ClipboardCheck,
} from "lucide-react";

/** A protocol, consent conversation and participant at the centre of the review. */
function ProtocolIllustration() {
  return (
    <svg
      viewBox="0 0 520 450"
      className="w-full max-w-[31rem]"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="paper" x2="0.15" y2="1">
          <stop stopColor="#fffef8" />
          <stop offset="1" stopColor="#f0f4e8" />
        </linearGradient>
        <linearGradient id="folder" x2="0.9" y2="1">
          <stop stopColor="#23a480" />
          <stop offset="1" stopColor="#05664f" />
        </linearGradient>
        <pattern id="dots" width="19" height="19" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.2" fill="#a7dcc7" opacity=".48" />
        </pattern>
      </defs>
      <circle cx="260" cy="225" r="200" fill="url(#dots)" />
      <g fill="none" stroke="#82c3aa" strokeWidth="1">
        <circle cx="260" cy="225" r="201" opacity=".52" strokeDasharray="3 6" />
        <circle cx="260" cy="225" r="173" opacity=".51" />
        <path d="M64 261h-27v88h98m220-246h104v117h-42" strokeDasharray="4 4" />
      </g>
      <g transform="rotate(-10 250 230)">
        <path
          d="M93 143q0-14 14-14h94l27 26h165q15 0 15 15v194q0 16-16 16H109q-16 0-16-16Z"
          fill="#095946"
          stroke="#5fc3a1"
        />
        <rect
          x="126"
          y="100"
          width="225"
          height="255"
          rx="13"
          fill="#adddc5"
          transform="rotate(-5 240 230)"
        />
      </g>
      <g transform="rotate(6 255 220)">
        <rect
          x="154"
          y="64"
          width="224"
          height="276"
          rx="12"
          fill="#03291f"
          opacity=".3"
        />
        <rect
          x="148"
          y="58"
          width="224"
          height="276"
          rx="12"
          fill="url(#paper)"
        />
        <rect
          x="172"
          y="84"
          width="35"
          height="35"
          rx="6"
          stroke="#0a694f"
          strokeWidth="3"
          fill="none"
        />
        <path
          d="m181 101 6 7 12-15"
          stroke="#0e9469"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3.5"
          fill="none"
        />
        <path
          d="M224 94h91m-91 13h60"
          stroke="#0e513f"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path d="M174 141h171" stroke="#c4d7c8" />
        {[0, 1, 2].map(i => (
          <g key={i} transform={`translate(176 ${166 + i * 35})`}>
            <circle r="5" fill={i === 2 ? "#dca557" : "#5aa185"} />
            <path
              d={`M16 0h${[141, 110, 129][i]}`}
              stroke="#b3cbbd"
              strokeWidth="7"
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>
      <g transform="rotate(-5 253 302)">
        <path
          d="M91 251q0-17 17-17h86l23 23h186q17 0 17 17l-17 92q-2 17-18 17H128q-17 0-19-16Z"
          fill="url(#folder)"
          stroke="#68c3a3"
        />
        <path
          d="M133 276h48m-48 11h23"
          stroke="#b7ecda"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <g transform="translate(257 318)" fill="none" stroke="#cceede">
          <circle r="39" strokeDasharray="2 4" />
          <circle r="32" />
          <circle cy="-9" r="8" fill="#cceede" />
          <path
            d="M-16 14a16 15 0 0 1 32 0"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </g>
      <g transform="translate(398 140)">
        <path
          d="M-43-37h74q15 0 15 15v40q0 15-15 15H4l-22 18 4-18h-29q-15 0-15-15v-40q0-15 15-15Z"
          fill="#f3d28e"
        />
        {[-23, -6, 11].map(x => (
          <circle key={x} cx={x} cy="-2" r="4" fill="#0a513d" />
        ))}
      </g>
      <g stroke="#f4d491" strokeWidth="2">
        <path d="M83 77v32m-16-16h32M441 325v26m-13-13h26" />
      </g>
      <g fill="#f4d491">
        <circle cx="37" cy="349" r="4" />
        <circle cx="459" cy="103" r="4" />
      </g>
    </svg>
  );
}

const reading = [
  [
    "Saudi National Committee of Bioethics",
    "اللجنة الوطنية للأخلاقيات الحيوية",
    "https://ncbe.kacst.gov.sa/ar/",
  ],
  [
    "WMA Declaration of Helsinki",
    "إعلان هلسنكي للجمعية الطبية العالمية",
    "https://www.wma.net/policies-post/wma-declaration-of-helsinki/",
  ],
  [
    "AAHRPP accreditation guidance",
    "دليل الاعتماد لدى AAHRPP",
    "https://www.aahrpp.org/accreditation/get-accredited/getting-started",
  ],
] as const;

export default function About() {
  const { isRtl, t } = useT();
  const pick = (pair: readonly [string, string]) => pair[isRtl ? 1 : 0];
  const copy = (en: string, ar: string) => (isRtl ? ar : en);
  const Forward = isRtl ? ArrowLeft : ArrowRight;
  const heading =
    "font-display font-semibold text-3xl sm:text-4xl leading-tight rtl:leading-relaxed tracking-tight rtl:tracking-normal text-forest-900 dark:text-forest-100";
  const body = "text-base leading-7 rtl:leading-8 text-muted-foreground";
  const label =
    "text-xs font-semibold uppercase tracking-[.14em] rtl:tracking-normal text-forest-700 dark:text-forest-200";
  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      lang={isRtl ? "ar" : "en"}
      className="bg-background text-foreground"
    >
      <Navbar />
      <main>
        <section className="relative overflow-hidden bg-[#043c30] text-white">
          <div className="container grid items-center gap-3 pt-12 pb-4 sm:py-14 lg:py-16 lg:grid-cols-[1.12fr_1fr]">
            <div className="max-w-2xl">
              <p className="flex items-center gap-3 text-sm font-medium text-[#eed295]">
                <span className="h-px w-9 bg-current" aria-hidden />
                {t("nav.about")}
              </p>
              <h1 className="text-balance font-display mt-5 text-4xl font-semibold sm:text-5xl lg:text-6xl tracking-tight rtl:tracking-normal leading-[1.06] rtl:leading-[1.48]">
                {pick(about.title)}
              </h1>
              <p className="mt-6 leading-8 text-[#d7ebe3] text-lg text-pretty">
                {pick(about.intro)}
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4 text-sm font-medium">
                <a
                  href="#journey"
                  className="flex items-center gap-3 bg-[#fffcf4] rounded-lg text-forest-900 px-5 py-3 hover:bg-forest-100"
                >
                  {copy("Explore the process", "استكشف الخطوات")}
                  <Forward aria-hidden className="size-4" />
                </a>
                <Link
                  href="/institutions"
                  className="inline-flex items-center gap-2 underline underline-offset-4 decoration-white/40 hover:decoration-white"
                >
                  {copy("For institutions", "للمؤسسات")}
                  <Forward aria-hidden className="size-4" />
                </Link>
              </div>
            </div>
            <div className="mx-auto w-full max-w-[19rem] sm:max-w-sm lg:max-w-none flex justify-center">
              <ProtocolIllustration />
            </div>
          </div>
        </section>
        <section
          aria-label={copy("Why we exist", "دوافعنا")}
          className="container grid gap-8 py-14 lg:grid-cols-3 sm:py-20"
        >
          {about.purpose.map(({ title, text }) => (
            <article
              key={title[0]}
              className="border-t-2 border-forest-200 pt-5"
            >
              <h2 className="font-display font-semibold text-2xl text-forest-900 dark:text-forest-100">
                {pick(title)}
              </h2>
              <p className={body + " mt-3"}>{pick(text)}</p>
            </article>
          ))}
        </section>
        <section
          id="journey"
          className="scroll-mt-16 bg-forest-50 dark:bg-forest-950"
        >
          <div className="container py-14 sm:py-20 grid gap-10 lg:grid-cols-[5fr_6fr] lg:gap-20">
            <div>
              <p className={label}>{copy("How it works", "كيف تعمل المنصة")}</p>
              <h2 className={heading + " mt-4"}>
                {copy(
                  "One proposal, from draft to feedback",
                  "من المسودة إلى الملاحظات في طلب واحد"
                )}
              </h2>
              <p className={body + " mt-4"}>
                {copy(
                  "A paper file can pass through many hands before anyone spots a missing safeguard. A shared sequence of checks helps researchers catch gaps while they can still change the design.",
                  "قد يمرّ الملف الورقي على أكثر من شخص قبل ملاحظة نقص في حماية المشاركين. تساعد خطوات الفحص الرقمية الباحث على اكتشاف الثغرات في وقت لا يزال فيه تعديل التصميم ممكنًا."
                )}
              </p>
              <div className="mt-7 rounded-xl bg-background p-6 border border-forest-200/50">
                <div className="flex items-center gap-3 font-semibold">
                  <Bell
                    className="size-5 text-forest-700 dark:text-forest-100"
                    aria-hidden
                  />
                  {copy("Updates and timing", "الإشعارات والمدة المستهدفة")}
                </div>
                <p className={body + " mt-3"}>
                  {copy(
                    "Today, account messages arrive by email and review feedback appears in the dashboard. We plan to add opt-in WhatsApp alerts.",
                    "تصلك حاليًا رسائل الحساب بالبريد الإلكتروني وتظهر ملاحظات المراجعة في لوحة التحكم. نخطط لإتاحة إشعارات واتساب لمن يرغب فيها."
                  )}
                </p>
                <p className={body + " mt-3"}>
                  {copy(
                    "Our goal is an initial assessment in under 24 hours for complete, eligible requests. Timing varies, and formal ethics review follows the responsible committee’s schedule.",
                    "نستهدف إنجاز التقييم الأولي للطلبات المكتملة والمؤهلة في أقل من ٢٤ ساعة. تختلف المدة الفعلية وتخضع المراجعة الأخلاقية الرسمية لجدول اللجنة المسؤولة."
                  )}
                </p>
              </div>
            </div>
            <ol>
              {about.journey.map(({ title, text }, i) => {
                const Icon = [
                  FilePenLine,
                  ClipboardCheck,
                  ScanText,
                  MessagesSquare,
                ][i];
                return (
                  <li key={title[0]} className="flex gap-4 sm:gap-6">
                    <div className="flex flex-col items-center">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-forest-900 text-cream-50">
                        <Icon className="size-5" aria-hidden />
                      </span>
                      {i !== 3 && (
                        <span className="w-px flex-1 bg-forest-200 dark:bg-forest-700" />
                      )}
                    </div>
                    <div className={i === 3 ? "pt-1" : "pt-1 pb-8"}>
                      <h3 className="text-xl font-semibold">{pick(title)}</h3>
                      <p className={body + " mt-2"}>{pick(text)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>
        <section className="container py-14 sm:py-20">
          <h2 className={heading}>
            {copy("Questions that guide our work", "أسئلة توجّه عملنا")}
          </h2>
          <div className="mt-9 grid gap-9 md:grid-cols-3">
            {about.principles.map(({ title, text }, i) => {
              const Icon = [ShieldCheck, Scale, ScanText][i];
              return (
                <article key={title[0]}>
                  <Icon
                    aria-hidden
                    className="size-7 text-forest-700 dark:text-forest-100"
                  />
                  <h3 className="text-xl font-semibold mt-4">{pick(title)}</h3>
                  <p className={body + " mt-2"}>{pick(text)}</p>
                </article>
              );
            })}
          </div>
          <div className="mt-14 border-t pt-12 grid lg:grid-cols-2 gap-12">
            <div>
              <p className={label}>{copy("Founder", "المؤسس")}</p>
              <h2 className="font-display font-semibold text-2xl mt-3">
                {pick(about.founder)}
              </h2>
              <p className={body + " mt-3"}>
                {copy(
                  "A Saudi physician and researcher with a background in healthcare management and quality, Dr. Aleid founded IRB Saudi Arabia to help researchers spend less time moving paperwork and more time thinking through the people their research affects.",
                  "طبيب وباحث سعودي لديه خبرة في إدارة الرعاية الصحية والجودة. أسّس الدكتور العيد المنصة ليمنح الباحثين وقتًا أكبر للتفكير في أثر أبحاثهم على المشاركين، ويخفف عنهم عبء الإجراءات الورقية."
                )}
              </p>
              <a
                href={AUTHOR.linkedin}
                className="mt-4 inline-flex items-center gap-1 text-sm font-semibold underline underline-offset-4"
              >
                {copy(
                  "Founder’s profile on LinkedIn",
                  "صفحة المؤسس على لينكدإن"
                )}
                <ArrowUpRight aria-hidden className="size-4" />
              </a>
            </div>
            <div>
              <h2 className={label}>
                {copy("Ethical reference points", "المرجعيات الأخلاقية")}
              </h2>
              <p className={body + " mt-3"}>
                {copy(
                  "We draw on Saudi guidance and international principles for participant protection. These references do not indicate affiliation or accreditation.",
                  "نسترشد بالتوجيهات السعودية والمبادئ الدولية لحماية المشاركين. ولا تشير هذه المراجع إلى تبعية أو اعتماد."
                )}
              </p>
              <ul className="mt-3 divide-y">
                {reading.map(([en, ar, url]) => (
                  <li key={url}>
                    <a
                      className="flex items-center justify-between gap-4 py-3 text-sm font-medium hover:underline"
                      href={url}
                    >
                      {copy(en, ar)}
                      <ArrowUpRight className="size-4 shrink-0" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
