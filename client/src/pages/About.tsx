import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  ArrowDown,
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  Linkedin,
  UserRound,
  FilePenLine,
  ScanText,
  Timer,
  UsersRound,
  Bell,
  FileCheck2,
  ShieldCheck,
  Compass,
  Landmark,
  Focus,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { SiteFooter } from "@/components/design/SiteFooter";
import { RiyadhSkyline } from "@/components/design/RiyadhSkyline";
import { useT } from "@/contexts/LanguageContext";
import { AUTHOR } from "@shared/branding";
import { about } from "@shared/about";
import { ethicsReferences } from "@shared/ethicsReferences";
import "./About.css";

const number = (n: number) => String(n).padStart(2, "0");
const principles = [Compass, Landmark, Focus];
const stages = [
  UserRound,
  FilePenLine,
  ScanText,
  Timer,
  UsersRound,
  Bell,
  FileCheck2,
  ShieldCheck,
];

function DigitalJourney() {
  const { isRtl: ar } = useT();
  const i = ar ? 1 : 0;
  const [active, select] = useState(0);
  const Next = ar ? ArrowLeft : ArrowRight;
  const Icon = stages[active];
  const step = about.journey[active];
  const next = (active + 1) % stages.length;
  return (
    <div className="ip-journey">
      <ol aria-label={ar ? "مراحل الطلب" : "Application stages"}>
        {about.journey.map((stage, j) => (
          <li key={stage.title[0]}>
            <button
              type="button"
              aria-pressed={active === j}
              aria-controls="journey-detail"
              onClick={() => select(j)}
            >
              <bdi>{number(j + 1)}</bdi>
              {stage.title[i]}
              <Next size={17} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
      <div className="ip-dark ip-stage">
        <div id="journey-detail" aria-live="polite" aria-atomic="true">
          <div className="ip-stage-count">
            <Icon size={34} strokeWidth={1.4} aria-hidden />
            <bdi>
              {number(active + 1)} / {number(stages.length)}
            </bdi>
          </div>
          <h3>{step.title[i]}</h3>
          <p>{step.text[i]}</p>
        </div>
        <button type="button" className="ip-link" onClick={() => select(next)}>
          {next
            ? ar
              ? "المرحلة التالية"
              : "Next stage"
            : ar
              ? "العودة إلى البداية"
              : "Back to start"}{" "}
          <Next size={18} aria-hidden />
        </button>
      </div>
    </div>
  );
}

function Sources() {
  const { isRtl: ar } = useT();
  const i = ar ? 1 : 0;
  return (
    <div className="ip-sources">
      {(["saudi", "international"] as const).map(group => (
        <div key={group}>
          <h3>
            {group === "saudi"
              ? ar
                ? "المملكة العربية السعودية"
                : "Saudi Arabia"
              : ar
                ? "مراجع دولية"
                : "International guidance"}
          </h3>
          {ethicsReferences
            .filter(r => r.group === group)
            .map(r => (
              <a
                href={r.url}
                key={r.id}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                <span>
                  <strong>{r.title[i]}</strong>
                  {r.text[i]}
                </span>
                <ArrowUpRight size={18} aria-hidden />
              </a>
            ))}
          {group === "saudi" && (
            <aside>
              <h3>{about.quality.title[i]}</h3>
              <p>{about.quality.text[i]}</p>
            </aside>
          )}
        </div>
      ))}
    </div>
  );
}

export default function About() {
  // The browser may process a shared fragment before this lazy route mounts.
  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    if (target?.matches(".irb-profile section")) target.scrollIntoView();
  }, []);
  const { isRtl: ar } = useT();
  const i = ar ? 1 : 0;
  const Next = ar ? ArrowLeft : ArrowRight;
  const chapters = [
    ["mission", "Our mission", "رسالتنا"],
    ["founder", "Our founder", "المؤسس"],
    ["protection", "Participant protection", "حماية المشاركين"],
    ["digital", "Digital journey", "الرحلة الرقمية"],
    ["standards", "Standards", "المعايير"],
    ["network", "Our network", "شبكتنا"],
  ];
  return (
    <>
      <Navbar />
      <main className="irb-profile" dir={ar ? "rtl" : "ltr"}>
        <header className="ip-dark ip-cover">
          <div className="ip-wrap ip-cover-grid">
            <div>
              <span className="ip-overline">
                {ar ? "عن منصة IRB السعودية" : "About IRB Saudi Arabia"}
              </span>
              <h1>
                {about.title[i].split(/(?<=\.) /).map(line => (
                  <span key={line}>{line} </span>
                ))}
              </h1>
              <p>{about.intro[i]}</p>
              <div className="ip-actions">
                <a href="#mission" className="ip-cta">
                  {ar ? "تعرّف على رسالتنا" : "Explore our mission"}
                  <ArrowDown size={17} aria-hidden />
                </a>
                <a href="#founder" className="ip-link">
                  {ar ? "كلمة المؤسس" : "Founder’s message"}
                  <Next size={18} aria-hidden />
                </a>
              </div>
            </div>
            <RiyadhSkyline />
          </div>
        </header>
        <nav
          className="ip-index"
          aria-label={ar ? "أقسام الصفحة" : "On this page"}
        >
          <div className="ip-wrap">
            {chapters.map(([id, en, arabic]) => (
              <a key={id} href={"#" + id}>
                {ar ? arabic : en}
              </a>
            ))}
          </div>
        </nav>
        <section id="mission" className="ip-wrap ip-pad">
          <div className="ip-intro">
            <div>
              <span className="ip-overline">
                {ar ? "المبادرة" : "The initiative"}
              </span>
              <h2>{about.identity.title[i]}</h2>
            </div>
            <div>
              <p className="ip-lead">{about.identity.text[i]}</p>
              <p>{about.identityMore[i]}</p>
            </div>
          </div>
          <div className="ip-thirds">
            {about.purpose.map((item, j) => {
              const Icon = principles[j];
              return (
                <article key={item.title[0]}>
                  <Icon size={29} strokeWidth={1.4} aria-hidden />
                  <h3>{item.title[i]}</h3>
                  <p>{item.text[i]}</p>
                </article>
              );
            })}
          </div>
          {(
            [
              [
                "Our strategic objectives",
                "أهدافنا الاستراتيجية",
                about.objectives,
              ],
              ["Our core values", "قيمنا", about.values],
            ] as const
          ).map(([en, arabic, list]) => (
            <details key={en}>
              <summary>
                {ar ? arabic : en}
                <ChevronDown size={22} aria-hidden />
              </summary>
              <ol>
                {list.map((item, j) => (
                  <li key={item.title[0]}>
                    <bdi>{number(j + 1)}</bdi>
                    <div>
                      <h4>{item.title[i]}</h4>
                      <p>{item.text[i]}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          ))}
        </section>
        <section id="founder" className="ip-tint">
          <div className="ip-wrap ip-pad ip-founder">
            <div>
              <img
                src="/abdulsalam-aleid.jpg"
                width="768"
                height="612"
                loading="lazy"
                decoding="async"
                alt={about.founder[i]}
              />
              <h2>{about.founder[i]}</h2>
              <p>{about.founderRole[i]}</p>
              <a
                href={AUTHOR.linkedin}
                target="_blank"
                rel="noopener noreferrer"
                className="ip-link"
              >
                <Linkedin aria-hidden size={17} />
                LinkedIn <ArrowUpRight aria-hidden size={16} />
              </a>
            </div>
            <div>
              <span className="ip-overline">
                {ar ? "كلمة المؤسس" : "Founder’s message"}
              </span>
              <blockquote>
                <p>{about.message[i]}</p>
                <p>{about.letter[i]}</p>
              </blockquote>
              <h3>{ar ? "عن المؤسس" : "About the founder"}</h3>
              <p>{about.bio[i]}</p>
              <p>{about.founding[i]}</p>
            </div>
          </div>
        </section>
        <section id="protection" className="ip-wrap ip-pad">
          <span className="ip-overline">
            {ar ? "حقوق المشاركين وكرامتهم" : "Rights and dignity"}
          </span>
          <h2>
            {ar ? "حماية المشاركين في البحوث" : "Human research protection"}
          </h2>
          <div className="ip-thirds">
            {about.protection.map((item, j) => (
              <article key={item.title[0]}>
                <bdi>{number(j + 1)}</bdi>
                <h3>{item.title[i]}</h3>
                <p>{item.text[i]}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="digital" className="ip-tint">
          <div className="ip-wrap ip-pad">
            <div className="ip-intro">
              <div>
                <span className="ip-overline">
                  {ar ? "رحلة الباحث" : "The researcher’s journey"}
                </span>
                <h2>{about.digital.title[i]}</h2>
              </div>
              <p>{about.digital.text[i]}</p>
            </div>
            <DigitalJourney />
            <div className="ip-duo">
              <div>
                <h3>{about.intelligence.title[i]}</h3>
                <p>{about.intelligence.text[i]}</p>
              </div>
              <div>
                <h3>{about.communication.title[i]}</h3>
                <p>{about.communication.text[i]}</p>
              </div>
            </div>
            <aside className="ip-privacy">
              <ShieldCheck aria-hidden size={23} />
              <p>
                {about.privacy[i]}{" "}
                <Link href="/resources/guideline/privacy-policy">
                  {ar ? "سياسة الخصوصية" : "Privacy policy"}
                </Link>
              </p>
            </aside>
          </div>
        </section>
        <section id="standards" className="ip-wrap ip-pad">
          <div className="ip-intro">
            <div>
              <span className="ip-overline">
                {ar ? "مراجعنا" : "Our references"}
              </span>
              <h2>{about.standards.title[i]}</h2>
            </div>
            <p>{about.standards.text[i]}</p>
          </div>
          <Sources />
        </section>
        <section id="network" className="ip-dark">
          <div className="ip-wrap ip-pad">
            <span className="ip-overline">
              {ar ? "التعاون المؤسسي" : "Institutional collaboration"}
            </span>
            <h2>{about.international.title[i]}</h2>
            <div className="ip-duo">
              <p>{about.international.text[i]}</p>
              <p>{about.network[i]}</p>
            </div>
            <div className="ip-actions">
              <Link href="/institutions" className="ip-cta">
                {ar ? "انضم كمؤسسة" : "Partner with us"}{" "}
                <Next aria-hidden size={18} />
              </Link>
              <Link href="/resources#international" className="ip-link">
                {ar ? "دليل الدراسات الدولية" : "International study guide"}
                <Next aria-hidden size={16} />
              </Link>
              <a href="mailto:committee@irb-sa.org" className="ip-link">
                <bdi>committee@irb-sa.org</bdi>
              </a>
            </div>
            <div className="ip-promise">
              <span className="ip-overline">
                {ar ? "وعدنا" : "Our promise"}
              </span>
              <p>{about.promise[i]}</p>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
