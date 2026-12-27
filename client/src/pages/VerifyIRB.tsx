import { useLocation } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Navbar } from "@/components/Navbar";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { useState, useEffect, useRef } from "react";
import {
  Search, CheckCircle, XCircle, Download,
  Loader2, Calendar, Award, Ban
} from "lucide-react";
import { checkedCertificatePath, verificationNumber } from "@shared/verification";
import { SiteFooter } from "@/components/design/SiteFooter";

/** Who issued the decision and how. Older records have neither, so nothing is shown. */
export function IssuedBy({ record, ar }: { record: { committee: string | null; methodLabel: string | null; methodLabelAr: string | null }; ar: boolean }) {
  const rows = [
    [ar ? "اللجنة المصدرة" : "Issuing committee", record.committee],
    [ar ? "طريقة اتخاذ القرار" : "How it was decided", ar ? record.methodLabelAr : record.methodLabel],
  ].filter(([, value]) => value);
  if (!rows.length) return null;
  return (
    <dl className="grid gap-4 text-center sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-medium [overflow-wrap:anywhere]"><bdi>{value}</bdi></dd>
        </div>
      ))}
    </dl>
  );
}

export default function VerifyIRB() {
  const { t, lang } = useT();
  const [location] = useLocation();
  const isAr = lang === "ar";
  // Certificates print Riyadh time. Show the same Gregorian day here.
  const formatDate = (date: Date) => new Date(date).toLocaleDateString(isAr ? "ar-SA" : "en-US", {
    calendar: "gregory", timeZone: "Asia/Riyadh", year: "numeric", month: "long", day: "numeric",
  });
  const [searchValue, setSearchValue] = useState("");
  const [submittedValue, setSubmittedValue] = useState<string | null>(null);
  const searchTriggered = submittedValue !== null;
  const searchRevision = useRef(0);

  // Honour deep links: /verify?n=IRB-2026-001 (Registry, emails) AND
  // /verify/IRB-SA-2026-00123 (the QR code printed on certificates).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const pathMatch = window.location.pathname.match(/^\/verify\/([^/]+)$/);
    let pathValue = "";
    try { pathValue = pathMatch ? decodeURIComponent(pathMatch[1]) : ""; } catch { /* malformed URL */ }
    // A query parameter must not override the number printed in the QR path.
    const cleaned = verificationNumber(pathMatch ? pathValue : params.get("n") || params.get("irb") || "");
    searchRevision.current++;
    setSearchValue(cleaned ?? "");
    setSubmittedValue(cleaned);
  }, [location]);

  const { data: result, isFetching: isLoading, error, refetch } = trpc.verify.verifyIrb.useQuery(
    { irbNumber: submittedValue || "" },
    { enabled: submittedValue !== null, retry: false, staleTime: 0 }
  );

  const certDownload = trpc.verify.certificateDownload.useMutation();
  const download = (irbNumber: string, kind: "certificate" | "retraction") => {
    const revision = searchRevision.current;
    // Per-call handlers are discarded on unmount. Editing or repeating a
    // lookup must also invalidate a response that is still in flight.
    certDownload.mutate({ irbNumber, kind }, {
      onSuccess: ({ url }) => {
        if (revision !== searchRevision.current) return;
        try {
          window.location.assign(checkedCertificatePath(irbNumber, url));
        } catch {
          toast.error(isAr ? "تعذر فتح رابط الشهادة" : "Could not open the certificate download");
        }
      },
      onError: () => {
        if (revision !== searchRevision.current) return;
        // The approval may have been withdrawn since the original lookup.
        void refetch();
        toast.error(isAr ? "تعذر تنزيل الشهادة. تحقق من الحالة الحالية." : "Certificate download is unavailable. Check the current status.");
      },
    });
  };

  const handleSearch = () => {
    const value = verificationNumber(searchValue);
    if (!value) return;
    searchRevision.current++;
    setSearchValue(value);
    if (value === submittedValue) void refetch();
    else setSubmittedValue(value);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSearch();
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar showBack backTo="/" backLabel={t("common.backHome")} />

      <div className="container py-12 max-w-2xl mx-auto">
        <div className="text-center mb-8">
          <div className="h-16 w-16 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
            <Award className="h-8 w-8 text-primary" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight mb-2">{t("verify.title")}</h1>
          <p className="text-muted-foreground">{t("verify.desc")}</p>
        </div>

        <Card className="mb-8">
          <CardContent className="pt-6">
            <div className="flex flex-col sm:flex-row gap-3">
              <Input
                aria-label={t("verify.placeholder")}
                maxLength={80}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("verify.placeholder")}
                value={searchValue}
                onChange={(e) => { searchRevision.current++; setSearchValue(e.target.value); setSubmittedValue(null); }}
                onKeyDown={handleKeyDown}
                className="text-base h-12 font-mono"
                dir="ltr"
              />
              <Button size="lg" className="h-12 px-6" onClick={handleSearch} disabled={isLoading || !verificationNumber(searchValue)}>
                {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5 me-1" />}
                {isLoading ? t("verify.searching") : t("verify.button")}
              </Button>
            </div>
          </CardContent>
        </Card>

        {searchTriggered && error && <div role="alert" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-900">{isAr ? "خدمة التحقق غير متاحة حالياً. لم نتمكن من تأكيد حالة هذا السجل. أعد المحاولة لاحقاً." : "Verification is temporarily unavailable. The status of this record could not be confirmed. Please retry later."}</div>}
        {searchTriggered && !isLoading && !error && result && (
          <>
            {result.found && result.retracted ? (
              /* ─── RETRACTED APPLICATION ─── */
              <Card className="border-2 border-red-300">
                <CardHeader className="bg-red-50/80">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-red-100 flex items-center justify-center">
                      <Ban className="h-6 w-6 text-red-600" />
                    </div>
                    <div>
                      <CardTitle className="text-red-700">{t("retract.title")}</CardTitle>
                      <CardDescription className="text-red-600">{t("retract.notice")}</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-5">
                  <div className="flex items-center justify-center">
                    <Badge variant="outline" dir="ltr" className="max-w-full whitespace-normal break-all text-lg font-mono px-4 py-2 border-red-400 text-red-700">
                      {result.irbNumber}
                    </Badge>
                  </div>

                  <dl className="grid gap-4 text-center sm:grid-cols-2">
                    <div>
                      <dt className="text-sm text-muted-foreground">{t("verify.approvedDate")}</dt>
                      <dd className="font-medium">{formatDate(result.approvedAt)}</dd>
                    </div>
                    <div>
                      <dt className="text-sm text-muted-foreground">{t("retract.date")}</dt>
                      <dd className="font-medium text-red-700">{formatDate(result.retractedAt)}</dd>
                    </div>
                  </dl>
                  <IssuedBy record={result} ar={isAr} />

                  {result.hasRetractionCertificate && (
                    <>
                      <Separator />
                      <div className="text-center">
                        <Button
                          size="lg"
                          variant="destructive"
                          disabled={certDownload.isPending}
                          onClick={() => download(result.irbNumber, "retraction")}
                        >
                          {certDownload.isPending ? (
                            <Loader2 className="h-5 w-5 me-2 animate-spin" />
                          ) : (
                            <Download className="h-5 w-5 me-2" />
                          )}
                          {t("retract.downloadCert")}
                        </Button>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            ) : result.found ? (
              /* ─── APPROVED APPLICATION ─── */
              <Card className="border-2 border-emerald-200">
                <CardHeader className="bg-emerald-50/50">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-emerald-100 flex items-center justify-center">
                      <CheckCircle className="h-6 w-6 text-emerald-600" />
                    </div>
                    <div>
                      <CardTitle className="text-emerald-700">{t("verify.found")}</CardTitle>
                      <CardDescription className="text-emerald-600">
                        {t("verify.foundDesc")}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-5">
                  <div className="flex items-center justify-center">
                    <Badge variant="outline" dir="ltr" className="max-w-full whitespace-normal break-all text-lg font-mono px-4 py-2 border-primary text-primary">
                      {result.irbNumber}
                    </Badge>
                  </div>

                  <Separator />

                  <dl className="text-center">
                    <dt className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                      <Calendar aria-hidden="true" className="h-4 w-4" />
                      {t("verify.approvedDate")}
                    </dt>
                    <dd className="font-medium">{formatDate(result.approvedAt)}</dd>
                  </dl>
                  <IssuedBy record={result} ar={isAr} />

                  {result.hasCertificate && (
                    <>
                      <Separator />
                      <div className="text-center">
                        <Button
                          size="lg"
                          disabled={certDownload.isPending}
                          onClick={() => download(result.irbNumber, "certificate")}
                        >
                          {certDownload.isPending ? (
                            <Loader2 className="h-5 w-5 me-2 animate-spin" />
                          ) : (
                            <Download className="h-5 w-5 me-2" />
                          )}
                          {t("verify.download")}
                        </Button>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card className="border-2 border-red-200">
                <CardContent className="py-12 text-center">
                  <div className="h-16 w-16 rounded-2xl bg-red-100 flex items-center justify-center mx-auto mb-4">
                    <XCircle className="h-8 w-8 text-red-500" />
                  </div>
                  <h3 className="text-xl font-bold text-red-700 mb-2">{t("verify.notFound")}</h3>
                  <p className="text-muted-foreground max-w-md mx-auto">{t("verify.notFoundDesc")}</p>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
      <SiteFooter />
    </div>
  );
}
