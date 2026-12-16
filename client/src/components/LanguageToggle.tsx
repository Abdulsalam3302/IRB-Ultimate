import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { Globe } from "lucide-react";

export function LanguageToggle({ variant = "ghost", size = "sm" }: { variant?: "ghost" | "outline" | "default"; size?: "sm" | "default" | "icon" }) {
  const { lang, setLang, t } = useLanguage();
  const nextLanguage = lang === "en" ? "ar" : "en";

  return (
    <Button
      variant={variant}
      size={size}
      type="button"
      lang={nextLanguage}
      onClick={() => setLang(nextLanguage)}
      className="gap-1.5"
    >
      <Globe className="h-4 w-4" />
      <span>{t("nav.language")}</span>
    </Button>
  );
}
