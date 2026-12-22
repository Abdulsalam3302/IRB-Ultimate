import { describe, expect, it } from "vitest";
import { institutionApplication } from "../services/institution";
import { mailboxSchema } from "./address";
import { normalizedEmail } from "./config";
import { mailPayloadSchema } from "./templates";

describe("international email addresses", () => {
  const contact = institutionApplication.shape.email;
  const recipient = mailPayloadSchema.shape.to;

  it.each([
    "team+pilot@example.ac.uk",
    "research@xn--mgbh0fb.xn--mgberp4a5d4ar",
    "Member@Example.XN--P1AI",
    "user@dept.example.xn--fiqs8s",
  ])("preserves the supplied address and keeps existing mail normalization for %s", address => {
    expect(contact.parse(` ${address} `)).toBe(address);
    expect(recipient.parse(address)).toBe(address);
    expect(normalizedEmail(address)).toBe(address.toLowerCase());
  });

  it.each([
    "user@xn--p1ai",
    "user@example.xn--a",
    "user@example.xn--abc-",
    "user@xn--a.xn--p1ai",
    "user@\u212a.xn--p1ai",
    "user@.example.xn--p1ai",
    "user@bad-.xn--p1ai",
    `user@${"a".repeat(64)}.xn--p1ai`,
    `${"m".repeat(65)}@example.xn--p1ai`,
    "user..name@example.xn--p1ai",
    "user@domain@example.xn--p1ai",
    "مستخدم@example.xn--p1ai",
    "user@مثال.السعودية",
    "user@example.xn--p1ai\r\nBcc:other@example.com",
    "user@example.xn--p1ai\n",
    "user@example.xn--p1ai\x00",
  ])("rejects invalid or unsafe mailboxes %j", address => {
    expect(contact.safeParse(address).success).toBe(false);
    expect(recipient.safeParse(address).success).toBe(false);
    expect(() => normalizedEmail(address)).toThrow();
  });

  it("retains the shorter institution contact limit", () => {
    const domain = `${("a".repeat(60) + ".").repeat(3)}example.xn--p1ai`;
    const atLimit = `${"m".repeat(253 - domain.length)}@${domain}`;
    expect(contact.parse(atLimit)).toBe(atLimit);
    expect(contact.safeParse("m" + atLimit).success).toBe(false);
    expect(mailboxSchema.parse("m" + atLimit)).toBe("m" + atLimit);
    expect(mailboxSchema.safeParse("m".repeat(67) + atLimit).success).toBe(false);
  });
});
