import { Link } from "wouter";
import { Building2 } from "lucide-react";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

/** A way back to the institution page, shown only to its senior members. */
export function InstitutionLink() {
  const ar = useT().lang === "ar";
  const seat = trpc.institution.mine.useQuery(undefined, { retry: false, staleTime: 60_000 }).data?.seat;
  if (!seat?.isSenior || seat.status !== "active") return null;
  return (
    <Link href="/institution" className="flex min-h-11 items-center gap-3 rounded-xl border bg-card p-4 text-sm hover:bg-muted">
      <Building2 aria-hidden className="h-5 w-5 shrink-0 text-primary" />
      <span className="min-w-0"><strong className="block break-words">{ar ? seat.nameAr || seat.name : seat.name}</strong>{ar ? "الأعضاء ورابط التقديم" : "Members and application link"}</span>
    </Link>
  );
}
