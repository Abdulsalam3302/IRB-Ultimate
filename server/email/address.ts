import { domainToASCII, domainToUnicode } from "node:url";
import { z } from "zod";

// Keep the existing mailbox grammar, extending only the final domain label
// to accept an internationalized TLD in its ASCII (xn--) representation.
function validMailbox(value: string) {
  if (value.length > 320 || /[^\x21-\x7e]/.test(value)) return false;
  if (z.regexes.email.test(value)) return true;

  const [local, domain, extra] = value.split("@");
  if (!domain || extra !== undefined || local.length > 64 || domain.length > 253 ||
      !z.regexes.email.test(`${local}@example.test`)) return false;
  const labels = domain.toLowerCase().split(".");
  if (labels.length < 2 || !labels.at(-1)?.startsWith("xn--")) return false;
  return labels.every(label => {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return false;
    if (!label.startsWith("xn--")) return true;
    const decoded = domainToUnicode(label);
    return /[^\x00-\x7f]/.test(decoded) && domainToASCII(decoded) === label;
  });
}

export const mailboxSchema = z.string().max(320).refine(validMailbox, "Invalid email address");
