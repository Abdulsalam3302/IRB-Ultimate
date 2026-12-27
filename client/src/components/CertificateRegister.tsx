import { useState, type FormEvent } from "react";
import { Copy, Download, ExternalLink, FileCheck2, RotateCw, Search } from "lucide-react";
import { toast } from "sonner";
import { verificationNumber } from "@shared/verification";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

export function CertificateRegister() {
  const { user, loading, error } = useAuth();
  if (loading || error || user?.role !== "admin" || !user.isOwner) return null;
  return <PrivateRegister />;
}

function PrivateRegister() {
  const { lang } = useT();
  const ar = lang === "ar";
  const label = (en: string, arabic: string) => (ar ? arabic : en);
  // Match the Riyadh dates printed on the certificate.
  const dates = new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
    dateStyle: "medium",
    calendar: "gregory",
    timeZone: "Asia/Riyadh",
  });
  const [draft, setDraft] = useState("");
  const [number, setNumber] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [pages, setPages] = useState<{ approvedAt: Date; id: number }[]>([]);
  const query = trpc.certificateRegister.list.useQuery(
    { number, before: pages.at(-1) },
    { gcTime: 0, retry: false }
  );
  const utils = trpc.useUtils();
  const retry = trpc.certificateRegister.retry.useMutation({
    retry: false,
    onSuccess: () => {
      toast.success(label("Archive copy saved.", "حُفظت النسخة في الأرشيف."));
    },
    onError: () => {
      toast.error(label(
        "Could not confirm the archive copy. Check the register before retrying.",
        "تعذّر تأكيد حفظ النسخة في الأرشيف. راجع السجل قبل إعادة المحاولة."
      ));
    },
    // A concurrent withdrawal or a lost response may also change the register.
    onSettled: () => utils.certificateRegister.list.invalidate(),
  });
  const next = query.data?.next;
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = draft.trim() ? verificationNumber(draft) : undefined;
    if (normalized === null) {
      setInvalid(true);
      return;
    }
    if (normalized === number && !pages.length) void query.refetch();
    setInvalid(false);
    setDraft(normalized ?? "");
    setNumber(normalized);
    setPages([]);
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(label("IRB number copied.", "نُسخ رقم الموافقة."));
    } catch {
      toast.error(
        label(
          "Select and copy the number manually.",
          "حدّد الرقم وانسخه يدويًا."
        )
      );
    }
  }

  return (
    <section
      id="certificate-register"
      dir={ar ? "rtl" : "ltr"}
      aria-labelledby="register-heading"
      className="space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6"
    >
      <header className="space-y-1">
        <h2
          id="register-heading"
          className="flex items-center gap-2 text-lg font-semibold"
        >
          <FileCheck2 className="size-5 text-primary" aria-hidden />
          {label("Certificate register", "سجل الشهادات")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {label(
            "Each recorded approval receives an IRB number. Use that number for public verification. Application IDs are separate.",
            "يصدر رقم موافقة لكل موافقة مسجّلة. استخدمه للتحقق العام، فهو يختلف عن رقم الطلب."
          )}
        </p>
      </header>
      <form
        onSubmit={search}
        role="search"
        className="flex flex-wrap items-center gap-2"
      >
        <Input
          dir="ltr"
          aria-label={label("Exact IRB number", "رقم الموافقة كاملًا")}
          placeholder={label(
            "Enter the full IRB number",
            "أدخل رقم الموافقة كاملًا"
          )}
          className="min-w-40 flex-1 sm:max-w-sm"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          aria-invalid={invalid}
          onChange={event => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
        />
        <Button type="submit" disabled={query.isFetching}>
          <Search aria-hidden />
          {label("Search", "بحث")}
        </Button>
        {(number || draft || pages.length > 0) && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft("");
              setNumber(undefined);
              setPages([]);
              setInvalid(false);
            }}
          >
            {label("Show all", "عرض الكل")}
          </Button>
        )}
        {invalid && (
          <p role="alert" className="w-full text-sm text-destructive">
            {label(
              "Enter 6–64 letters, digits or hyphens.",
              "أدخل من ٦ إلى ٦٤ حرفًا لاتينيًا أو رقمًا أو شرطة."
            )}
          </p>
        )}
      </form>
      {query.isLoading ? (
        <p role="status">
          {label("Loading certificates…", "جارٍ تحميل الشهادات…")}
        </p>
      ) : query.isError || !query.data ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {label("Could not load certificates.", "تعذّر تحميل الشهادات.")}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            {label("Try again", "إعادة المحاولة")}
          </Button>
        </div>
      ) : !query.data.entries.length ? (
        <p role="status" className="rounded-lg bg-muted/50 p-4 text-sm">
          {number ? (
            <>
              {label("No certificate found for", "لا توجد شهادة بالرقم")}{" "}
              <bdi>{number}</bdi>
            </>
          ) : (
            label(
              "No certificates issued yet. The first number will appear here after approval.",
              "لم تصدر أي شهادات بعد. سيظهر الرقم الأول هنا بعد تسجيل الموافقة."
            )
          )}
        </p>
      ) : (
        <ul aria-busy={query.isFetching} className="divide-y border-y">
          {query.data.entries.map(entry => {
            const revoked = entry.status === "retracted";
            const saving = retry.isPending && retry.variables?.id === entry.id;
            const retryLabel = saving
              ? label("Saving copy…", "جارٍ حفظ النسخة…")
              : label("Retry saving copy", "إعادة محاولة حفظ النسخة");
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <bdi className="select-all break-all font-mono font-semibold">
                      {entry.number}
                    </bdi>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => void copy(entry.number)}
                      aria-label={
                        label("Copy number", "نسخ الرقم") + " " + entry.number
                      }
                    >
                      <Copy aria-hidden />
                    </Button>
                    <span
                      className={
                        "rounded-full px-2 py-1 text-xs font-medium " +
                        (revoked
                          ? "bg-destructive/10 text-destructive"
                          : "bg-primary/10 text-primary")
                      }
                    >
                      {revoked
                        ? label("Retracted · Inactive", "مسحوبة · غير سارية")
                        : label("Approved", "موافق عليها")}
                    </span>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {label("Application", "الطلب")} <bdi>#{entry.id}</bdi> ·{" "}
                    {label("Issued", "الإصدار")}{" "}
                    {dates.format(entry.approvedAt)}
                    {entry.retractedAt && (
                      <>
                        {" "}
                        · {label("Retracted", "السحب")}{" "}
                        {dates.format(entry.retractedAt)}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={`/verify?n=${encodeURIComponent(entry.number)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink aria-hidden />
                      {label("Verify number", "التحقق من الرقم")}
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={`/api/export/certificate/${entry.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Download aria-hidden />
                      {revoked
                        ? label("Withdrawal notice", "إشعار السحب")
                        : label("Certificate", "الشهادة")}
                    </a>
                  </Button>
                </div>
                {entry.copySaved === false && (
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm">
                    <p id={`archive-copy-${entry.id}`} role="status">
                      {saving
                        ? retryLabel
                        : label(
                            "Archive copy pending. Saving a copy leaves the decision unchanged.",
                            "نسخة الأرشيف بانتظار الحفظ. حفظ النسخة لا يغيّر القرار."
                          )}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`${retryLabel} ${entry.number}`}
                      aria-describedby={`archive-copy-${entry.id}`}
                      disabled={retry.isPending || query.isFetching}
                      onClick={() => retry.mutate({
                        id: entry.id,
                        number: entry.number,
                        status: entry.status,
                        approvedAt: entry.approvedAt,
                        retractedAt: entry.retractedAt,
                      })}
                    >
                      <RotateCw aria-hidden className={saving ? "motion-safe:animate-spin" : undefined} />
                      {retryLabel}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {(pages.length > 0 || next) && (
        <nav
          className="flex items-center justify-between gap-2"
          aria-label={label("Certificate pages", "صفحات الشهادات")}
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!pages.length || query.isFetching}
            onClick={() => setPages(pages.slice(0, -1))}
          >
            {label("Newer", "أحدث")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {label("Page", "صفحة")} {pages.length + 1}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!next || query.isFetching}
            onClick={() => next && setPages([...pages, next])}
          >
            {label("Older", "أقدم")}
          </Button>
        </nav>
      )}
    </section>
  );
}
