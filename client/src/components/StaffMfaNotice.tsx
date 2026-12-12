import { useT } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { MfaSettings } from "@/components/MfaSettings";
import { NativeStaffTotp } from "@/components/NativeStaffTotp";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

/** Verification appears only when the server requires it for the current account. */
export function StaffMfaNotice() {
  const { lang } = useT();
  const isAr = lang === "ar";
  const { user } = useAuth();
  const profile = trpc.governance.profile.useQuery(undefined, {
    enabled: !!user && user.role !== "admin", retry: false,
  });
  const allowed = user && (user.role === "admin" || profile.data?.appointed);
  return (
    <main className="min-h-screen flex items-center justify-center p-5">
      <div className="w-full max-w-lg">
        {allowed
          ? user.openId.startsWith("local:") && user.loginMethod === "password"
            ? <NativeStaffTotp key={user.openId} openId={user.openId} />
            : <MfaSettings />
          : <p role="status" className="mb-4">{profile.isLoading
            ? (isAr ? "جارٍ التحقق من صلاحياتك" : "Checking your access")
            : (isAr ? "يتطلب الوصول تعييناً سارياً في اللجنة." : "This area requires an active committee appointment.")}</p>}
        <Button asChild variant="outline" className="w-full">
          <a href="/dashboard">
            {isAr ? "العودة إلى لوحة التحكم" : "Back to dashboard"}
          </a>
        </Button>
      </div>
    </main>
  );
}
