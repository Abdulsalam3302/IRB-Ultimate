import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { safeExternalUrl } from "@/lib/files";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";
import { useT } from "@/contexts/LanguageContext";
import {
  Loader2,
  ExternalLink,
  BookOpen,
  FlaskConical,
  GraduationCap,
  BookText,
  Sparkles,
} from "lucide-react";

const SOURCE_META = {
  pubmed: {
    label: "PubMed",
    icon: BookOpen,
    color:
      "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-900",
  },
  clinicaltrials: {
    label: "ClinicalTrials.gov",
    icon: FlaskConical,
    color:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  },
  semanticscholar: {
    label: "Semantic Scholar",
    icon: GraduationCap,
    color:
      "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-900",
  },
  openalex: {
    label: "OpenAlex",
    icon: BookText,
    color:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
  },
  elicit: {
    label: "Elicit",
    icon: Sparkles,
    color:
      "bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950 dark:text-pink-300 dark:border-pink-900",
  },
} as const;

export default function RelatedLiterature() {
  const { lang } = useT();
  const isAr = lang === "ar";
  const id = useId();
  const [keywords, setKeywords] = useState("");
  const search = trpc.literature.searchKeywords.useMutation({
    retry: false,
    gcTime: 0,
  });
  const query = keywords.trim();
  const invalid = search.error?.data?.code === "BAD_REQUEST";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <BookOpen className="h-4 w-4" aria-hidden />
          {isAr ? "البحث في الأدبيات العلمية" : "Search published research"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          role="search"
          className="space-y-2"
          onSubmit={event => {
            event.preventDefault();
            if (!search.isPending && query.length >= 2)
              search.mutate({ query, perSource: 4 });
          }}
        >
          <label className="text-sm font-medium" htmlFor={id}>
            {isAr ? "كلمات مفتاحية عامة" : "Public keywords"}
          </label>
          <p className="text-sm text-muted-foreground" id={id + "-notice"}>
            {isAr
              ? "عند البحث نرسل الكلمات التي تكتبها هنا فقط إلى قواعد بيانات خارجية مثل PubMed وClinicalTrials.gov وSemantic Scholar وOpenAlex وElicit. تجنّب الأسماء والبيانات الشخصية وتفاصيل الدراسة السرية."
              : "Search sends only the keywords you enter here to external services including PubMed, ClinicalTrials.gov, Semantic Scholar, OpenAlex and Elicit. Leave out names, personal information and confidential study details."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={id}
              type="search"
              dir="auto"
              autoComplete="off"
              required
              minLength={2}
              maxLength={120}
              disabled={search.isPending}
              aria-describedby={id + "-notice"}
              className="min-w-0 flex-[1_1_12rem]"
              placeholder={isAr ? "مثال، جودة النوم" : "e.g. sleep quality"}
              value={keywords}
              onChange={event => {
                if (!search.isIdle) search.reset();
                setKeywords(event.target.value);
              }}
            />
            <Button
              type="submit"
              disabled={query.length < 2 || search.isPending}
            >
              {search.isPending && (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              )}
              {search.isPending
                ? isAr
                  ? "جارٍ البحث…"
                  : "Searching…"
                : isAr
                  ? "بحث خارجي"
                  : "Search databases"}
            </Button>
          </div>
        </form>
        <div aria-live="polite">
          {search.isError && (
            <p className="text-sm text-muted-foreground">
              {invalid
                ? isAr
                  ? "استخدم كلمات عامة دون أي معلومات شخصية أو سرية."
                  : "Enter public keywords without personal details or secrets."
                : isAr
                  ? "تعذّر البحث الآن. حاول لاحقًا."
                  : "Search is unavailable. Please try again later."}
            </p>
          )}
          {search.data && <LiteratureResults data={search.data} isAr={isAr} />}
        </div>
      </CardContent>
    </Card>
  );
}

type SearchResults =
  inferRouterOutputs<AppRouter>["literature"]["searchKeywords"];

function LiteratureResults({
  data,
  isAr,
}: {
  data: SearchResults;
  isAr: boolean;
}) {
  const items = data.items;
  const totals = data.totals;
  const errors = data.errors;
  if (!items.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {Object.keys(errors).length > 0
          ? isAr
            ? "تعذّر الوصول إلى بعض المصادر. حاول لاحقًا."
            : "Some sources were unavailable. Please try again later."
          : isAr
            ? "لم نجد نتائج. جرّب كلمات أخرى."
            : "No matches found. Try different keywords."}
      </p>
    );
  }

  // Group items by source
  const bySource: Record<string, typeof items> = {};
  for (const it of items) {
    (bySource[it.source] ||= []).push(it);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 pt-1">
        {Object.entries(totals).map(([src, n]) => {
          const meta = SOURCE_META[src as keyof typeof SOURCE_META];
          if (!meta) return null;
          const Icon = meta.icon;
          return (
            <Badge
              key={src}
              variant="outline"
              className={`text-xs ${meta.color}`}
            >
              <Icon className="h-3 w-3 mr-1" />
              {meta.label} · {n.toLocaleString()}
            </Badge>
          );
        })}
      </div>

      {(Object.keys(SOURCE_META) as Array<keyof typeof SOURCE_META>)
        .filter(src => bySource[src]?.length)
        .map(src => {
          const meta = SOURCE_META[src];
          const Icon = meta.icon;
          return (
            <div key={src}>
              <div className="flex items-center gap-2 mb-2">
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {meta.label}
                </span>
              </div>
              <ul className="space-y-2.5">
                {bySource[src].map(it => (
                  <li key={`${it.source}-${it.id}`} className="text-sm">
                    <a
                      href={safeExternalUrl(it.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium hover:underline inline-flex items-baseline gap-1"
                    >
                      <span>{it.title}</span>
                      <ExternalLink className="h-3 w-3 opacity-60 self-center" />
                    </a>
                    <div className="text-xs text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2">
                      {it.authors && it.authors.length > 0 && (
                        <span>
                          {it.authors.slice(0, 2).join(", ")}
                          {it.authors.length > 2 ? " et al." : ""}
                        </span>
                      )}
                      {it.year && <span>· {it.year}</span>}
                      {it.venue && <span>· {it.venue}</span>}
                      {it.trialStatus && (
                        <Badge variant="outline" className="text-[10px] py-0">
                          {it.trialStatus}
                          {it.trialPhase ? ` · ${it.trialPhase}` : ""}
                        </Badge>
                      )}
                      {typeof it.citationCount === "number" && (
                        <span>· {it.citationCount.toLocaleString()} cites</span>
                      )}
                    </div>
                    {it.abstract && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                        {it.abstract}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      {Object.keys(errors).length > 0 && Object.keys(errors)[0] !== "input" && (
        <p className="text-[11px] text-muted-foreground">
          {isAr ? "مصادر غير متاحة:" : "Unavailable sources:"}{" "}
          {Object.keys(errors).join(", ")}
        </p>
      )}
    </div>
  );
}
