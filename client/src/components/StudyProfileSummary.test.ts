import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyStudySite, type StudyProfile } from "@shared/studyProfile";
import { StudyProfileSummary } from "./StudyProfileSummary";

const sample: StudyProfile = {
  sector: "Healthcare",
  specialty: "Nursing",
  piQualification: "PhD",
  scope: "international",
  sites: [
    {
      ...emptyStudySite(),
      name: "Synthetic <site> & group",
      source: "Hospital records",
      region: "Riyadh",
      city: "Al Kharj",
      role: "data",
    },
    {
      ...emptyStudySite(),
      name: "Synthetic author team",
      country: "Jordan",
      city: "Amman",
      role: "conduct",
      access: "authorized",
      reference: "Sample permission",
    },
  ],
};
const render = (json?: string | null, ar = false) =>
  renderToStaticMarkup(createElement(StudyProfileSummary, { json, ar }));

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

describe("private site summary", () => {
  it("preserves the source, conduct and reported access of each site", () => {
    const text = render(JSON.stringify(sample));
    expect(text).toContain("Data source only");
    expect(text).toContain("Study conduct only");
    expect(text).toContain("Hospital records");
    expect(text).toContain("Al Kharj, Riyadh, Saudi Arabia");
    expect(text).toContain("Amman, Jordan");
    expect(text).toContain("Permission pending");
    expect(text).toContain("bg-amber-100");
    expect(text).toContain(
      "Ethics approval does not grant database access or replace site permission."
    );
    expect(text).toContain("Permission obtained");
    expect(text).toContain("Sample permission");
    expect(text).toContain("Synthetic &lt;site&gt; &amp; group");
    expect(text).toContain("print:hidden");
    expect(text).not.toMatch(/<site>|studyProfileJson|<input|<a /);
  });
  it("localizes the fields, qualification, geography and access for Arabic", () => {
    const text = render(JSON.stringify(sample), true);
    expect(text).toContain('dir="rtl"');
    expect(text).toContain("التمريض");
    expect(text).toContain("دكتوراه");
    expect(text).toContain("الرياض، السعودية");
    expect(text).toContain("موقع تنفيذ فقط");
    expect(text).toContain("قيد طلب الإذن");
  });
  it("does not invent access or print unvalidated details for legacy versions", () => {
    expect(render(null)).toContain("No study sites recorded");
    expect(render("{INVALID_PRIVATE_DATA")).not.toContain(
      "INVALID_PRIVATE_DATA"
    );
    const invalid = JSON.stringify({ ...sample, privateValue: "UNEXPECTED" });
    expect(render(invalid)).not.toMatch(
      /UNEXPECTED|Permission obtained|Sample permission/
    );
  });
});
