import { canEditApplication } from "@shared/applicationWorkflow";
import { useApplicationUpload } from "@/hooks/useApplicationUpload";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { trpc } from "@/lib/trpc";
import { useLocation, useParams } from "wouter";
import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useT } from "@/contexts/LanguageContext";
import { Navbar } from "@/components/Navbar";
import {
  ArrowLeft, ArrowRight, Shield, FileCheck, Upload,
  Loader2, CheckCircle, AlertTriangle, BookOpen, FileUp, Trash2
} from "lucide-react";

export default function Declaration() {
  const { id } = useParams<{ id: string }>();
  const appId = /^\d+$/.test(id || "") ? Number(id) : 0;
  return <DeclarationForm key={appId} appId={appId} />;
}

function DeclarationForm({ appId }: { appId: number }) {
  const [, setLocation] = useLocation();
  const { isAuthenticated, loading, user } = useAuth();
  const { t, lang } = useT();
  const isAr = lang === "ar";

  const query = trpc.application.getById.useQuery(
    { id: appId }, {
      enabled: isAuthenticated && appId > 0 && Number.isSafeInteger(appId),
      refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
    }
  );
  const app = query.isFetchedAfterMount && query.data?.applicantId === user?.id ? query.data : undefined;
  const hydrated = useRef(false);
  const submitting = useRef(false);
  const skipFormalStep = import.meta.env.VITE_IRB_INTAKE_MODE === "preparation";
  const complete = Boolean(app?.declarationCompletedAt && app.declarationHonesty &&
    app.declarationNbceCertification && app.declarationConsentTruth && app.declarationAcceptPolicy);

  const [honesty, setHonesty] = useState(false);
  const [nbce, setNbce] = useState(false);
  const [consent, setConsent] = useState(false);
  const [policy, setPolicy] = useState(false);
  const [certUrl, setCertUrl] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (app && !hydrated.current) {
      hydrated.current = true;
      setHonesty(!!app.declarationHonesty);
      setNbce(!!app.declarationNbceCertification);
      setConsent(!!app.declarationConsentTruth);
      setPolicy(!!app.declarationAcceptPolicy);
      setCertUrl(app.nbceCertificateUrl || "");
    }
  }, [app]);

  const saveDeclaration = trpc.application.saveDeclaration.useMutation();
  const uploadFile = useApplicationUpload(appId);

  const allChecked = honesty && nbce && consent && policy;

  const handleCertUpload = async (file: File) => {
    setUploading(true);
    try {
      const result = await uploadFile(file, "nbce_certificate");
      setCertUrl(result.url);
      toast.success(isAr ? "تم رفع الشهادة بنجاح" : "Certificate uploaded successfully");
    } catch {
      toast.error(isAr
        ? "تعذّر رفع الشهادة. تحقّق من نوع الملف وحجمه (حتى 15 ميغابايت) ثم أعد المحاولة."
        : "Could not upload the certificate. Check the format and size (up to 15 MB), then retry.");
    } finally {
      setUploading(false);
    }
  };

  const handleProceed = async () => {
    if (submitting.current || uploading || !app || !canEditApplication(app)) return;
    if (!allChecked) {
      toast.error(t("decl.allRequired"));
      return;
    }
    submitting.current = true;
    try {
      await saveDeclaration.mutateAsync({
        id: appId,
        declarationHonesty: honesty,
        declarationNbceCertification: nbce,
        declarationConsentTruth: consent,
        declarationAcceptPolicy: policy,
        nbceCertificateUrl: certUrl || undefined,
      });
      toast.success(isAr ? "تم حفظ الإقرار بنجاح" : "Declaration saved successfully");
      setLocation(`/apply/${appId}/stage1`);
    } catch {
      toast.error(isAr ? "تعذر حفظ الإقرارات. راجعها ثم أعد المحاولة." : "Unable to save your declarations. Review them and try again.");
    } finally {
      submitting.current = false;
    }
  };

  // Chat and returned edits can advance the status before declarations are complete.
  // Never substitute workflow stage for the investigator’s actual attestations.
  useEffect(() => {
    if (!app) return;
    if (!canEditApplication(app)) {
      setLocation(`/application/${appId}`, { replace: true });
    } else if (skipFormalStep || complete) {
      setLocation(`/apply/${appId}/stage1`, { replace: true });
    }
  }, [app, appId, complete, skipFormalStep, setLocation]);

  if (loading || query.isLoading || (query.isFetching && !query.isFetchedAfterMount) || (app && (!canEditApplication(app) || skipFormalStep || complete))) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }
  if (!app || query.isError) {
    return <><Navbar /><main role="alert" className="container py-10">
      <p>{isAr ? "تعذّر فتح إقرارات هذا الطلب." : "Unable to open declarations for this application."}</p>
      <a href="/dashboard" className="underline">{isAr ? "لوحة التحكم" : "Dashboard"}</a>
    </main></>;
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="container py-8 max-w-3xl mx-auto">
        {/* Progress */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-3">
            <Badge className="bg-amber-100 text-amber-700">{t("decl.phase")}</Badge>
            <span className="text-sm text-muted-foreground">{t("decl.subtitle")}</span>
          </div>
          <Progress value={15} className="h-2" />
        </div>

        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center">
                <Shield className="h-5 w-5 text-primary" />
              </div>
              <div>
                <CardTitle>{t("decl.title")}</CardTitle>
                <CardDescription className="mt-1">{t("decl.desc")}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Declaration 1: Honesty */}
            <div className="flex items-start gap-3 p-4 rounded-lg border bg-card hover:bg-accent/50 transition-colors">
              <Checkbox
                id="honesty"
                checked={honesty}
                onCheckedChange={(checked) => setHonesty(!!checked)}
                className="mt-0.5" disabled={saveDeclaration.isPending}
              />
              <div className="flex-1">
                <Label htmlFor="honesty" className="text-sm leading-relaxed cursor-pointer font-normal">
                  {t("decl.honesty")}
                </Label>
              </div>
              {honesty && <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />}
            </div>

            {/* Declaration 2: NCBE Certification */}
            <div className="flex items-start gap-3 p-4 rounded-lg border bg-card hover:bg-accent/50 transition-colors">
              <Checkbox
                id="nbce"
                checked={nbce}
                onCheckedChange={(checked) => setNbce(!!checked)}
                className="mt-0.5" disabled={saveDeclaration.isPending}
              />
              <div className="flex-1">
                <Label htmlFor="nbce" className="text-sm leading-relaxed cursor-pointer font-normal">
                  {t("decl.nbce")}
                </Label>
              </div>
              {nbce && <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />}
            </div>

            {/* Declaration 3: Consent */}
            <div className="flex items-start gap-3 p-4 rounded-lg border bg-card hover:bg-accent/50 transition-colors">
              <Checkbox
                id="consent"
                checked={consent}
                onCheckedChange={(checked) => setConsent(!!checked)}
                className="mt-0.5" disabled={saveDeclaration.isPending}
              />
              <div className="flex-1">
                <Label htmlFor="consent" className="text-sm leading-relaxed cursor-pointer font-normal">
                  {t("decl.consent")}
                </Label>
              </div>
              {consent && <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />}
            </div>

            {/* Declaration 4: Policy */}
            <div className="flex items-start gap-3 p-4 rounded-lg border bg-card hover:bg-accent/50 transition-colors">
              <Checkbox
                id="policy"
                checked={policy}
                onCheckedChange={(checked) => setPolicy(!!checked)}
                className="mt-0.5" disabled={saveDeclaration.isPending}
              />
              <div className="flex-1">
                <Label htmlFor="policy" className="text-sm leading-relaxed cursor-pointer font-normal">
                  {t("decl.policy")}
                </Label>
                <a href="/policy" target="_blank" rel="noopener noreferrer" className="text-primary underline text-sm">
                  {isAr ? "عرض السياسة في نافذة جديدة" : "View policy in a new tab"}
                </a>
              </div>
              {policy && <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />}
            </div>

            <Separator />

            {/* NCBE Certificate Upload (Optional) */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <FileCheck className="h-4 w-4 text-primary" />
                <Label className="text-sm font-medium">{t("decl.uploadCert")}</Label>
              </div>
              <p className="text-xs text-muted-foreground">{t("decl.uploadCertDesc")}</p>
              
              {certUrl ? (
                <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                  <span className="text-sm text-emerald-700 truncate flex-1">
                    {isAr ? "تم رفع الشهادة" : "Certificate uploaded"}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setCertUrl("")}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              ) : (
                <div className="border-2 border-dashed rounded-lg p-6 text-center">
                  <FileUp className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground mb-2">
                    {isAr ? "PDF أو صورة (اختياري)" : "PDF or image file (optional)"}
                  </p>
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="hidden"
                    id="cert-upload"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) handleCertUpload(file);
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={uploading || saveDeclaration.isPending}
                    onClick={() => document.getElementById("cert-upload")?.click()}
                  >
                    {uploading ? (
                      <><Loader2 className="h-3 w-3 me-1 animate-spin" /> {isAr ? "جاري الرفع..." : "Uploading..."}</>
                    ) : (
                      <><Upload className="h-3 w-3 me-1" /> {isAr ? "اختر ملف" : "Choose File"}</>
                    )}
                  </Button>
                </div>
              )}
            </div>

            <Separator />

            {/* Status Summary */}
            <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/50">
              {allChecked ? (
                <>
                  <CheckCircle className="h-5 w-5 text-emerald-600" />
                  <span className="text-sm font-medium text-emerald-700">
                    {isAr ? "جميع الإقرارات مقبولة — يمكنك المتابعة" : "All declarations accepted — you may proceed"}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-5 w-5 text-amber-600" />
                  <span className="text-sm text-amber-700">
                    {t("decl.allRequired")}
                  </span>
                </>
              )}
            </div>

            {/* Actions */}
            <div className="flex flex-wrap gap-3 items-center justify-between pt-4 border-t">
              <Button variant="outline" onClick={() => setLocation("/dashboard")}>
                <ArrowLeft className="h-4 w-4 me-1" /> {isAr ? "رجوع" : "Back"}
              </Button>
              <Button
                onClick={handleProceed}
                disabled={!allChecked || uploading || saveDeclaration.isPending}
              >
                {saveDeclaration.isPending ? (
                  <><Loader2 className="h-4 w-4 me-2 animate-spin" /> {isAr ? "جاري الحفظ..." : "Saving..."}</>
                ) : (
                  <>{t("decl.proceed")} <ArrowRight className="h-4 w-4 ms-1" /></>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
