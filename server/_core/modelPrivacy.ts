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

// Omit the entire turn instead of attempting to redact part of a patient record.
// This catches common labelled identifiers. Free text still requires applicant care.
export function containsChatIdentifier(text: string): boolean {
  const value = text.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
  return /\b(?:mrn|patient\s*(?:id|no\.?|number)|medical record(?: number)?|national\s*id|iqama)\s*(?:is\s+)?[:=#-]?\s*[a-z-]{0,6}[\d٠-٩۰-۹]{3}/i.test(value)
    || /(?:رقم\s*)?(?:الهوية|الإقامة|السجل الطبي|الملف الطبي|رقم المريض)\s*[:=#-]?\s*[\d٠-٩۰-۹]{3}/.test(value)
    || /(?:patient(?:['’]s)? name|participant name|اسم المريض|اسم المشارك)\s*(?:is\s+|[:=])\s*\S/i.test(value)
    || /[\w.+-]{1,100}@[\w.-]+\.[a-z]{2,}/i.test(value);
}

// Give every provider call the same final check, including free text embedded
// inside JSON. Fail before transmission if an apparent medical ID is present.
// No pattern match can guarantee that arbitrary prose has been anonymized.
export function protectModelText(input: string): string {
  const text = redactSecrets(input, input.length)
    .replace(/[\w.+-]{1,100}@[\w.-]{1,190}\.[a-z]{2,}/gi, "[email removed]")
    .replace(/(?:\+966|00966|\b0)5[0-9]{8}\b/g, "[phone removed]");
  if (containsChatIdentifier(text.replace(/["'\\]/g, ""))) {
    throw new Error("Remove identifying information before requesting AI assistance");
  }
  return text;
}
