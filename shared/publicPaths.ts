export const ABOUT_PATHS = { en: "/about-us", ar: "/ar/about-us" } as const;
export const ABOUT_ROUTES = ["/about", ABOUT_PATHS.en, ABOUT_PATHS.ar];

/** The original /about entry uses the visitor's preferred language. */
export function aboutLanguage(path: string) {
  if (path === ABOUT_PATHS.en) return "en";
  if (path === ABOUT_PATHS.ar) return "ar";
}

/** Exact public routes, without bilingual page copy in the private workspace bundle. */
export const PUBLIC_PATHS: string[] = [
  "/",
  "/resources",
  ...ABOUT_ROUTES,
  "/policy",
  "/disclaimer",
  "/institutions",
  "/support",
  "/verify",
  "/resources/guideline/how-to-get-irb-approval-saudi-arabia",
  "/resources/guideline/irb-application-checklist",
  "/resources/guideline/exempt-expedited-full-board-review",
  "/resources/guideline/nbce-ethical-guidelines",
  "/resources/guideline/declaration-of-helsinki",
  "/resources/guideline/ich-gcp",
  "/resources/guideline/data-privacy",
  "/resources/guideline/privacy-policy",
];

/** Keep private, lookup and arbitrary routes out of first-party telemetry. */
export const ANALYTICS_PATHS = PUBLIC_PATHS.filter(path => path !== "/verify");

export function analyticsPath(path: string): string | null {
  const bare = path.split(/[?#]/, 1)[0];
  return ANALYTICS_PATHS.includes(bare) ? bare : null;
}

export function getWorkspaceMetadata(
  path: string,
  language: "en" | "ar" = "en"
) {
  const isAr = language === "ar";
  return {
    path: path.split(/[?#]/, 1)[0] || "/",
    title: `${isAr ? "مساحة العمل" : "Workspace"} | IRB Saudi Arabia`,
    description: isAr
      ? "مساحة عمل خاصة لإدارة طلبات أخلاقيات البحث."
      : "Private workspace for managing research ethics applications.",
    robots: "noindex, nofollow, noarchive",
    indexable: false,
  };
}
