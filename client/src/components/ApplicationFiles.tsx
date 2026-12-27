import { FileText } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/contexts/LanguageContext";

type WithFiles = {
  questionnaireFileUrl?: string | null; supplementaryFilesJson?: string | null; nbceCertificateUrl?: string | null;
  additionalDocumentsUrl?: string | null; rejectionFileUrl?: string | null;
};
/** Links only to private uploads on this site or to an https address. */
const safe = (value: unknown): value is string => typeof value === "string" && ((/^\/uploads\/[^\\]+$/.test(value) && !value.includes("..")) || /^https:\/\/[^\s@]+$/.test(value));

export function applicationFiles(app: WithFiles, ar: boolean) {
  const files = ([
    [app.questionnaireFileUrl, ar ? "الاستبيان" : "Questionnaire"],
    [app.nbceCertificateUrl, ar ? "شهادة التدريب" : "Training certificate"],
    [app.additionalDocumentsUrl, ar ? "مستندات إضافية" : "Additional documents"],
    [app.rejectionFileUrl, ar ? "مستند الرفض السابق" : "Earlier rejection document"],
  ] as const).flatMap(([url, name]) => safe(url) ? [{ url, name: name as string }] : []);
  try {
    const extra: unknown = JSON.parse(app.supplementaryFilesJson || "[]");
    if (Array.isArray(extra)) for (const [index, item] of extra.entries()) {
      const url = typeof item === "string" ? item : item?.url;
      const name = typeof item?.name === "string" && item.name.trim() ? item.name : `${ar ? "مرفق" : "Attachment"} ${index + 1}`;
      if (safe(url)) files.push({ url, name });
    }
  } catch { /* An unreadable list shows no links. */ }
  return files;
}

export function ApplicationFiles({ app }: { app: WithFiles }) {
  const ar = useT().lang === "ar";
  const files = applicationFiles(app, ar);
  return (
    <Card id="files" tabIndex={-1} className="scroll-mt-24 outline-none">
      <CardHeader><CardTitle className="text-lg">{ar ? "الملفات" : "Files"} ({files.length})</CardTitle></CardHeader>
      <CardContent>
        {!files.length ? <p className="text-sm text-muted-foreground">{ar ? "لا توجد ملفات مرفقة." : "No files attached."}</p> : (
          <ul className="space-y-1">
            {files.map(({ url, name }) => (
              <li key={url}><a href={url} target="_blank" rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline underline-offset-4 [overflow-wrap:anywhere]">
                <FileText aria-hidden className="size-4 shrink-0" /><bdi>{name}</bdi></a></li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
