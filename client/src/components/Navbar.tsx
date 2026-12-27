import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { LanguageToggle } from "@/components/LanguageToggle";
import { PlatformNotice } from "@/components/PlatformNotice";
import { useT } from "@/contexts/LanguageContext";
import { useTheme } from "@/contexts/ThemeContext";
import { getLoginUrl } from "@/const";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Link, useLocation } from "wouter";
import { Logo } from "@/components/design/Logo";
import { Menu, ArrowLeft, ArrowRight, ChevronRight, Search, Sun, Moon, LogOut, LayoutDashboard } from "lucide-react";

const links = [
  ["/verify","nav.verify"],
  ["/registry","nav.registry"],
  ["/resources","nav.resources"],
  ["/about","nav.about"],
  ["/disclaimer","nav.disclaimer"],
  ["/policy","nav.policy"],
] as const;

interface NavbarProps {
  showBack?: boolean;
  backTo?: string;
  backLabel?: string;
  beforeLeave?: () => Promise<boolean>;
  /** Staff decision screens leave out the public notice to keep the study in view. */
  notice?: boolean;
}

export function Navbar({ showBack, backTo = "/", backLabel, beforeLeave, notice = true }: NavbarProps) {
  const { isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const { t, isRtl } = useT();
  const { theme, toggleTheme } = useTheme();

  const BackArrow = isRtl ? ArrowRight : ArrowLeft;
  const ForwardArrow = isRtl ? ArrowLeft : ChevronRight;

  return (
    <>
      {notice && <PlatformNotice />}
      <nav className="sticky top-0 z-50 glass border-b border-forest-900/10">
      <div className="container flex h-16 items-center justify-between gap-2 sm:gap-4">
        <Link href="/" className="transition-apple shrink-0" aria-label={t("nav.home")}>
          <Logo size={32} tone={theme === "dark" ? "cream" : "forest"} className="max-[400px]:[&>span]:hidden [&>span>span]:hidden sm:[&>span>span]:block" />
        </Link>
        <div className="flex items-center gap-1 max-[400px]:gap-0 max-[400px]:[&>button]:px-1.5 sm:gap-2">
          {toggleTheme && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 transition-apple"
              onClick={toggleTheme}
              title={theme === "dark" ? t("theme.light") : t("theme.dark")}
              aria-label={theme === "dark" ? t("theme.light") : t("theme.dark")}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          )}
          <LanguageToggle />
          {showBack ? (
            <Button variant="ghost" size="sm" className="transition-apple" aria-label={backLabel || t("common.back")} onClick={() => setLocation(backTo)}>
              <BackArrow className="h-4 w-4" /> <span className="hidden sm:inline">{backLabel || t("common.back")}</span>
            </Button>
          ) : (
            <>
              <div className="hidden xl:flex items-center">
                {links.map(([href,label]) => (
                  <Button key={href} variant="ghost" size="sm" asChild>
                    <Link href={href}>
                      {href === "/verify" && <Search className="h-3.5 w-3.5" aria-hidden />}
                      {t(label)}
                    </Link>
                  </Button>
                ))}
              </div>
              <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="xl:hidden size-8" aria-label={isRtl ? "قائمة التنقل" : "Navigation menu"}>
                    <Menu className="size-5" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {links.map(([href,label]) => (
                    <DropdownMenuItem key={href} asChild><Link href={href}>{t(label)}</Link></DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {isAuthenticated ? (
                <Button size="sm" className="bg-forest-900 hover:bg-forest-800 text-cream-50 shadow-sm" aria-label={t("nav.dashboard")} onClick={() => setLocation("/dashboard")}>
                  <LayoutDashboard className="h-4 w-4 sm:hidden" /><span className="hidden sm:inline">{t("nav.dashboard")}</span><ForwardArrow className="hidden sm:block h-4 w-4 ms-1" />
                </Button>
              ) : (
                <Button size="sm" className="bg-forest-900 hover:bg-forest-800 text-cream-50 shadow-sm" onClick={() => { window.location.href = getLoginUrl(); }}>
                  {t("nav.login")} <ForwardArrow className="hidden sm:block h-4 w-4 ms-1" />
                </Button>
              )}
            </>
          )}
          {isAuthenticated && (
            <Button
              variant="ghost"
              size="sm"
              className="transition-apple"
              title={t("nav.logout")}
              aria-label={t("nav.logout")}
              onClick={async () => { try { if (beforeLeave && !await beforeLeave()) return; await logout(); window.location.href = "/"; } catch { toast.error(t("auth.networkError")); } }}
            >
              <LogOut className="h-3.5 w-3.5" /><span className="hidden sm:inline">{t("nav.logout")}</span>
            </Button>
          )}
        </div>
      </div>
    </nav>
    </>
  );
}
