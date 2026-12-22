export function redactSecrets(text: string, maxLength = 128_000): string {
  return String(text ?? "")
    .replace(/sk-[a-zA-Z0-9_-]{8,}/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+/g, "[redacted-jwt]")
    .replace(/(api[_-]?key|password|secret|token)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/(?:كلمة (?:المرور|السر)|رمز الدخول)\s*[:=]\s*\S+/g, "[redacted]")
    .replace(/\b(?:sb_secret_|gh[pousr]_|github_pat_|re_)[a-zA-Z0-9_-]{12,}/g, "[redacted]")
    .replace(/\0/g, "")
    .slice(0, maxLength);
}

// Only match unlabelled numbers with an international prefix or the local
// mobile format. Preserve plain counts, dates and decimal measurements.
// \p{Nd} includes Arabic-Indic and Eastern Arabic-Indic digits.
const phonePattern = /(?:(?:\+|(?<![\p{L}\p{Nd}_.])[0٠۰]{2})[\p{Zs}(]{0,2}[1-9١-٩۱-۹](?:[\p{Zs}()‐‑–-]{0,3}\p{Nd}){7,14}|(?<![\p{L}\p{Nd}_.])[0٠۰][5٥۵](?:[\p{Zs}‐‑–-]{0,2}\p{Nd}){8})(?!\p{Nd})/gu;

// Omit the entire turn instead of attempting to redact part of a patient record.
// This catches common labelled identifiers. Free text still requires applicant care.
export function containsChatIdentifier(text: string): boolean {
  const value = text.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
  return value.search(phonePattern) !== -1
    || /(?:\b(?:phone|mobile|tel(?:ephone)?)(?:\s*(?:no\.?|number))?|الهاتف|الجوال)\s*(?:is\s+)?[:=#-]?\s*[+(]?\p{Nd}(?:[\p{Zs}().-]{0,3}\p{Nd}){6}/iu.test(value)
    || /\b(?:mrn|patient\s*(?:id|no\.?|number)|medical record(?: number)?|national\s*id|iqama|passport(?:\s*(?:id|no\.?|number))?)\s*(?:is\s+)?[:=#-]?\s*[a-z-]{0,6}\p{Nd}{3}/iu.test(value)
    || /(?:رقم\s*)?(?:الهوية|الإقامة|السجل الطبي|الملف الطبي|رقم المريض|جواز السفر)\s*[:=#-]?\s*[a-z-]{0,6}\p{Nd}{3}/iu.test(value)
    || /(?:patient(?:['’]s)? name|participant name|اسم المريض|اسم المشارك)\s*(?:is\s+|[:=])\s*\S/i.test(value)
    || /[\w.+-]{1,100}@[\w.-]+\.[a-z]{2,}/i.test(value);
}

// Give every provider call the same final check, including free text embedded
// inside JSON. Fail before transmission if an apparent medical ID is present.
// No pattern match can guarantee that arbitrary prose has been anonymized.
export function protectModelText(input: string): string {
  const text = redactSecrets(input, input.length)
    .replace(/[\w.+-]{1,100}@[\w.-]{1,190}\.[a-z]{2,}/gi, "[email removed]")
    .replace(phonePattern, "[phone removed]");
  if (containsChatIdentifier(text.replace(/["'\\]/g, ""))) {
    throw new Error("Remove identifying information before requesting AI assistance");
  }
  return text;
}
