import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

const empty = { name: "", email: "", phone: "", institution: "", department: "", country: "" };
const fields = [
  { key: "name", en: "Name", ar: "الاسم", max: 255 },
  { key: "email", en: "Email", ar: "البريد الإلكتروني", max: 320, type: "email" },
  { key: "institution", en: "Institution (optional)", ar: "المؤسسة (اختياري)", max: 255 },
  { key: "department", en: "Department (optional)", ar: "القسم (اختياري)", max: 255 },
  { key: "phone", en: "Phone (optional)", ar: "الهاتف (اختياري)", max: 64, type: "tel" },
  { key: "country", en: "Country (optional)", ar: "الدولة (اختياري)", max: 128 },
] as const;

export function CoAuthors({ appId, isAr }: { appId: number; isAr: boolean }) {
  const utils = trpc.useUtils();
  const { data: authors = [] } = trpc.authors.getByApplication.useQuery({ applicationId: appId });
  const add = trpc.authors.add.useMutation();
  const remove = trpc.authors.remove.useMutation();
  const [draft, setDraft] = useState<typeof empty | null>(null);
  const refresh = () => utils.authors.getByApplication.invalidate({ applicationId: appId });
  const failed = () => toast.error(isAr ? "لم يُحفظ التغيير. تحقق من البيانات وأعد المحاولة." : "The change was not saved. Check the details and try again.");

  const save = async () => {
    if (!draft || add.isPending) return;
    if (!draft.name.trim() || !draft.email.trim()) {
      toast.error(isAr ? "أدخل الاسم والبريد الإلكتروني." : "Enter a name and an email.");
      return;
    }
    try {
      await add.mutateAsync({ applicationId: appId, name: draft.name.trim(), email: draft.email.trim(),
        ...Object.fromEntries((["phone", "institution", "department", "country"] as const)
          .flatMap(key => draft[key].trim() ? [[key, draft[key].trim()]] : [])) });
      setDraft(null);
      await refresh();
    } catch { failed(); }
  };

  return (
    <section aria-labelledby="co-authors" className="space-y-3">
      <h3 id="co-authors" className="font-medium">{isAr ? "الباحثون المشاركون" : "Co-investigators"}</h3>
      {authors.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {authors.map(author => (
            <li key={author.id} className="flex items-center justify-between gap-2 p-3 text-sm">
              <span className="min-w-0 break-words">
                <bdi className="font-medium">{author.name}</bdi>
                <span className="block text-muted-foreground"><bdi>{author.email}</bdi>{author.institution && <> · <bdi>{author.institution}</bdi></>}</span>
              </span>
              <Button type="button" variant="ghost" size="icon" className="shrink-0"
                aria-label={isAr ? `حذف ${author.name}` : `Remove ${author.name}`} disabled={remove.isPending}
                onClick={() => void remove.mutateAsync({ id: author.id, applicationId: appId }).then(refresh, failed)}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!draft ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...empty })}>
          <Plus className="size-4" aria-hidden />{isAr ? "إضافة باحث" : "Add a person"}
        </Button>
      ) : (
        <div className="space-y-3 rounded-lg border p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(field => (
              <div key={field.key} className="space-y-1">
                <Label htmlFor={`author-${field.key}`}>{isAr ? field.ar : field.en}</Label>
                <Input id={`author-${field.key}`} maxLength={field.max} type={"type" in field ? field.type : "text"}
                  dir={"type" in field ? "ltr" : "auto"} value={draft[field.key]}
                  onChange={event => setDraft({ ...draft, [field.key]: event.target.value })} />
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={add.isPending} onClick={() => void save()}>{isAr ? "حفظ" : "Save person"}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>{isAr ? "إلغاء" : "Cancel"}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
