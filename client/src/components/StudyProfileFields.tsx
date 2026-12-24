import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  emptyStudyProfile, emptyStudySite, isSaudiSite, studyLabel, studyOptions,
  studyProfileSchema, type StudyProfile, type StudySite,
} from "@shared/studyProfile";

type Props = {
  value: StudyProfile | null;
  onChange: (next: StudyProfile | null) => void;
  ar: boolean;
  piInstitution: string;
};

type OptionKey = keyof typeof studyOptions;
type FixedOptionKey = "scope" | "role" | "access";
type ChoiceValue<K extends OptionKey> = K extends FixedOptionKey ? keyof typeof studyOptions[K] & string : string;
const selectStyle = "h-10 w-full min-w-0 truncate rounded-md border border-input bg-background px-2 text-base shadow-xs focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

// Free-text choices keep the same stored keys across languages. Only a custom
// answer gets a second input, and switching languages never translates its value.
function Choice<K extends OptionKey>({ label, group, value, onChange, ar, customLimit }: {
  label: string;
  group: K;
  value: string;
  onChange: (value: ChoiceValue<K>) => void;
  ar: boolean;
  customLimit?: K extends FixedOptionKey ? never : number;
}) {
  const id = useId();
  const options = studyOptions[group];
  const [editingOther, setEditingOther] = useState(false);
  const custom = customLimit && (editingOther || (value && !Object.hasOwn(options, value)));
  return (
    <div className="min-w-0 space-y-2">
      <Label className="leading-snug" htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={selectStyle}
        value={custom ? "__other" : value}
        onChange={event => {
          const next = event.target.value;
          const other = next === "__other";
          setEditingOther(other);
          onChange((other ? "" : next) as ChoiceValue<K>);
        }}
      >
        {customLimit && <option value="">{ar ? "اختر" : "Select"}</option>}
        {Object.keys(options).map(key => (
          <option key={key} value={key}>{studyLabel(group, key, ar)}</option>
        ))}
        {customLimit && <option value="__other">{ar ? "أخرى…" : "Other…"}</option>}
      </select>
      {custom && (
        <Input
          aria-label={ar ? `أدخل ${label}` : `Enter ${label}`}
          placeholder={ar ? "اكتب إجابتك" : "Enter your answer"}
          dir="auto"
          maxLength={customLimit}
          value={value}
          onChange={event => {
            setEditingOther(true);
            onChange(event.target.value as ChoiceValue<K>);
          }}
        />
      )}
    </div>
  );
}

function RemoveButton({ label, ar, remove }: { label: string; ar: boolean; remove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm">{label}{ar ? "؟" : "?"}</span>
      <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(false)}>
        {ar ? "إلغاء" : "Cancel"}
      </Button>
      <Button type="button" size="sm" variant="destructive" onClick={() => { setConfirm(false); remove(); }}>
        {ar ? "تأكيد الحذف" : "Confirm removal"}
      </Button>
    </div>
  ) : (
    <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirm(true)}>
      {label}
    </Button>
  );
}

function SiteFields({ site, update, previous, ar, piInstitution, scope, remove }: {
  site: StudySite;
  update: (patch: Partial<StudySite>) => void;
  previous?: StudySite;
  ar: boolean;
  piInstitution: string;
  scope: StudyProfile["scope"];
  remove?: () => void;
}) {
  const id = useId();
  const saudi = isSaudiSite(site.country);
  const [showReference, setShowReference] = useState(Boolean(site.reference));
  const institution = piInstitution.trim();
  const canCopy = previous && (previous.city || previous.region) &&
    !site.city && !site.region && (!site.country || site.country === previous.country || saudi);
  // Offer a shortcut for repeated hospital or registry types. Access,
  // references and custom source names always belong to just one site.
  const reusableSource = site.role !== "conduct" && !site.source && previous &&
    previous.role !== "conduct" && Object.hasOwn(studyOptions.source, previous.source)
      ? previous.source : null;
  const invalidReference = !studyProfileSchema.shape.sites.element.shape.reference.safeParse(site.reference).success;
  return (
    <div className="space-y-4 px-3 pb-4 sm:px-4">
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>{ar ? "اسم الجهة أو مجموعة البيانات" : "Organization or dataset name"}</Label>
        <Input id={`${id}-name`} dir="auto" maxLength={200} value={site.name}
          onChange={event => update({ name: event.target.value })} />
        {!site.name.trim() && institution && institution.length <= 200 && (
          <Button type="button" size="sm" variant="outline" onClick={() => update({ name: institution })}>
            {ar ? "استخدام جهة الباحث الرئيسي" : "Use PI institution"}
          </Button>
        )}
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Choice ar={ar} label={ar ? "دور الموقع" : "Site role"} group="role" value={site.role}
          onChange={role => update(role === "conduct" ? { role, source: "" } : { role })} />
        {site.role !== "conduct" && (
          <Choice ar={ar} label={ar ? "نوع مصدر البيانات" : "Data source type"} group="source" value={site.source}
            customLimit={240} onChange={source => update({ source })} />
        )}
      </div>
      {reusableSource && (
        <Button type="button" variant="outline" size="sm" className="h-auto max-w-full whitespace-normal"
          onClick={() => update({ source: reusableSource })}>
          {ar ? "استخدام النوع السابق" : "Use previous type"} · {studyLabel("source", reusableSource, ar)}
        </Button>
      )}
      <div className="space-y-2">
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${id}-country`}>{ar ? "الدولة" : "Country"}</Label>
            <Input id={`${id}-country`} dir="auto" maxLength={120} value={site.country}
              onChange={event => update({ country: event.target.value })} />
          </div>
          {saudi ? (
            <Choice ar={ar} label={ar ? "المنطقة" : "Region"} group="region" value={site.region}
              customLimit={120} onChange={region => update({ region })} />
          ) : (
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${id}-region`}>{ar ? "المنطقة" : "Region"}</Label>
              <Input id={`${id}-region`} dir="auto" maxLength={120} value={site.region}
                onChange={event => update({ region: event.target.value })} />
            </div>
          )}
          <div className="min-w-0 space-y-2">
            <Label htmlFor={`${id}-city`}>{ar ? "المدينة" : "City"}</Label>
            <Input id={`${id}-city`} dir="auto" maxLength={120} value={site.city}
              onChange={event => update({ city: event.target.value })} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {scope === "local"
            ? ar ? "يكفي تحديد المنطقة أو المدينة." : "A region or city is enough."
            : ar ? "المنطقة والمدينة اختياريتان." : "Region and city are optional."}
        </p>
        {canCopy && (
          <Button type="button" size="sm" variant="outline"
            onClick={() => update({ country: previous.country, region: previous.region, city: previous.city })}>
            {ar ? "نسخ موقع الجهة السابقة" : "Use previous location"}
          </Button>
        )}
      </div>
      <Choice ar={ar} label={ar ? "حالة الإذن" : "Access permission"} group="access" value={site.access}
        onChange={access => update({ access })} />
      <details open={showReference} onToggle={event => setShowReference(event.currentTarget.open)}>
        <summary className="cursor-pointer py-1 text-sm font-medium">
          {ar ? "مرجع الجهة أو البيانات (اختياري)" : "Organization or dataset reference (optional)"}
        </summary>
        <div className="mt-2 space-y-2">
          <Label htmlFor={`${id}-reference`} className="leading-snug">
            {ar ? "القسم المسؤول أو معرّف البيانات أو رابط عام" : "Custodian office, dataset ID or public page"}
          </Label>
          <Input id={`${id}-reference`} dir="auto" autoComplete="off" maxLength={320}
            value={site.reference} onChange={event => update({ reference: event.target.value })}
            aria-invalid={invalidReference} aria-describedby={`${id}-hint`} />
          <p id={`${id}-hint`} className={invalidReference ? "text-sm text-destructive" : "text-xs text-muted-foreground"}>
            {ar ? "احذف بيانات الدخول وأي جزء من الرابط يبدأ بعلامة ? أو #." : "Omit credentials and any URL text starting with ? or #."}
          </p>
        </div>
      </details>
      {remove && <RemoveButton ar={ar} label={ar ? "حذف هذا الموقع" : "Remove this site"} remove={remove} />}
    </div>
  );
}

// Only reusable attributes. The new site needs its own identity, permissions
// and evidence, even when hospitals share a city or a records system.
export function anotherSiteHere(site: StudySite | undefined) {
  if (!site?.country.trim() || !(site.city.trim() || site.region.trim())) return null;
  return {
    ...emptyStudySite(),
    country: site.country, region: site.region, city: site.city, role: site.role,
    source: site.role !== "conduct" && Object.hasOwn(studyOptions.source, site.source) ? site.source : "",
  };
}

export function StudyProfileFields({ value, onChange, ar, piInstitution }: Props) {
  const id = useId();
  const [active, setActive] = useState(0);
  const heading = ar ? "تفاصيل الدراسة ومواقعها" : "Study details and sites";
  const root = useRef<HTMLElement>(null);
  // Move focus in the same commit that opens the site. A queued frame can
  // steal focus from a fast typist or browser agent editing the next field.
  const focusAfterEdit = useRef<string | null>(null);
  useLayoutEffect(() => {
    const selector = focusAfterEdit.current;
    focusAfterEdit.current = null;
    if (selector) root.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [value, active]);
  const sites = value?.sites ?? [];
  const similar = anotherSiteHere(sites[active]);
  const add = (site: StudySite) => {
    if (!value || sites.length >= 30) return;
    setActive(sites.length);
    onChange({ ...value, sites: [...sites, site] });
    focusAfterEdit.current = '[role="group"]:not([hidden]) input';
  };

  return (
    <section ref={root} dir={ar ? "rtl" : "ltr"} aria-labelledby={id}
      className="min-w-0 space-y-4 rounded-xl border bg-muted/25 p-3 sm:p-4">
      <div className="space-y-1">
        <h3 id={id} className="flex items-center gap-2 font-semibold">
          <MapPin className="size-4 text-primary" aria-hidden="true" />{heading}
        </h3>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {ar
            ? "حدّد أين تُنفّذ الدراسة ومن أين تحصل على البيانات. لا تُدخل أي بيانات للمشاركين."
            : "Identify where the study takes place and where the data comes from. Leave out all participant details."}
        </p>
      </div>
      {!value ? (
        <Button type="button" variant="outline" onClick={() => {
          setActive(0);
          onChange(emptyStudyProfile());
          focusAfterEdit.current = "select";
        }}>
          <Plus aria-hidden="true" />{ar ? "إضافة تفاصيل الدراسة" : "Add study details"}
        </Button>
      ) : (
        <>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Choice ar={ar} label={ar ? "قطاع الدراسة" : "Sector"} group="sector" value={value.sector}
              customLimit={120} onChange={sector => onChange({ ...value, sector })} />
            <Choice ar={ar} label={ar ? "التخصص الرئيسي" : "Major specialty"} group="specialty" value={value.specialty}
              customLimit={120} onChange={specialty => onChange({ ...value, specialty })} />
            <Choice ar={ar} label={ar ? "مؤهل الباحث الرئيسي (اختياري)" : "PI qualification (optional)"}
              group="piQualification" value={value.piQualification} customLimit={120}
              onChange={piQualification => onChange({ ...value, piQualification })} />
            <Choice ar={ar} label={ar ? "نطاق الدراسة" : "Study scope"} group="scope" value={value.scope}
              onChange={scope => onChange({ ...value, scope })} />
          </div>
          <div className="space-y-2">
            {sites.map((site, index) => {
              const expanded = index === active;
              const location = [site.city, site.region && (isSaudiSite(site.country)
                ? studyLabel("region", site.region, ar) : site.region),
                value.scope === "international" && (ar && isSaudiSite(site.country) ? "السعودية" : site.country)
              ].filter(Boolean).join(ar ? "، " : ", ");
              const title = ar ? `الموقع ${index + 1}` : `Site ${index + 1}`;
              return (
                <div key={index} className="min-w-0 rounded-lg border bg-background">
                  <button id={`${id}-site-${index}`} type="button" aria-expanded={expanded}
                    aria-controls={`${id}-body-${index}`} onClick={() => setActive(expanded ? -1 : index)}
                    className="flex w-full min-w-0 items-center gap-2 rounded-lg p-3 text-start text-sm font-medium sm:p-4">
                    <span className="shrink-0">{title}</span>
                    <span className="min-w-0 flex-1">
                      <bdi className="block truncate">{site.name}</bdi>
                      {!expanded && (
                        <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                          {location && <bdi className="min-w-0 truncate">{location}</bdi>}
                          <span>{studyLabel("role", site.role, ar)}</span>
                          <span className={site.access === "pending" ? "text-amber-800 dark:text-amber-300" : undefined}>
                            {studyLabel("access", site.access, ar)}
                          </span>
                        </span>
                      )}
                    </span>
                    <ChevronDown className={expanded ? "size-4 shrink-0 rotate-180" : "size-4 shrink-0"} aria-hidden="true" />
                  </button>
                  <div role="group" id={`${id}-body-${index}`} aria-labelledby={`${id}-site-${index}`} hidden={!expanded}>
                    {expanded && (
                      <SiteFields key={sites.length} site={site} previous={sites[index - 1]} ar={ar} piInstitution={piInstitution} scope={value.scope}
                        update={patch => onChange({ ...value, sites: sites.map((s, i) => i === index ? { ...s, ...patch } : s) })}
                        remove={sites.length > 1 ? () => {
                          setActive(Math.max(0, index - 1));
                          onChange({ ...value, sites: sites.filter((_, i) => i !== index) });
                          focusAfterEdit.current = '[aria-expanded="true"]';
                        } : undefined} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {sites.length < 30 ? (
              <div className="flex min-w-0 flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => add(emptyStudySite())}>
                  <Plus aria-hidden="true" />{ar ? "إضافة موقع أو مصدر" : "Add site or source"}
                </Button>
                {similar && (
                  <Button type="button" variant="outline" size="sm" className="h-auto max-w-full whitespace-normal"
                    onClick={() => add(similar)}>
                    <Plus aria-hidden="true" />
                    {ar ? "إضافة موقع مماثل في المنطقة نفسها" : "Add similar site in this area"}
                  </Button>
                )}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{ar ? "الحد الأقصى 30 موقعًا" : "Maximum of 30 sites"}</span>
            )}
            <RemoveButton label={ar ? "حذف تفاصيل الدراسة" : "Remove study details"} ar={ar} remove={() => {
              onChange(null);
              focusAfterEdit.current = "button";
            }} />
          </div>
        </>
      )}
    </section>
  );
}
