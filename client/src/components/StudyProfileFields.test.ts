import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyStudyProfile, emptyStudySite, type StudyProfile } from "@shared/studyProfile";
import { anotherSiteHere, StudyProfileFields } from "./StudyProfileFields";
import { matchingInvestigator, retrospectiveSourceTypes } from "@/pages/ApplyStage1";

function render(value: StudyProfile | null, ar = false, piInstitution = "Synthetic institution") {
  return renderToStaticMarkup(createElement(StudyProfileFields, {
    value, ar, piInstitution, onChange: () => { throw new Error("Unexpected edit while rendering"); },
  }));
}

beforeEach(() => vi.stubGlobal("React", React));
afterEach(() => vi.unstubAllGlobals());

describe("Study details and sites", () => {
  it("never merges the signed-in applicant's account with another PI", () => {
    const user = { name: "Test Investigator", email: "pi@example.invalid" };
    const empty = { principalInvestigator: "", piEmail: "" };
    const filled = { principalInvestigator: user.name, piEmail: user.email };
    expect(matchingInvestigator(empty, user)).toEqual(filled);
    expect(matchingInvestigator({ ...empty, piEmail: user.email }, user)).toEqual(filled);
    expect(matchingInvestigator({ ...empty, principalInvestigator: "Someone else" }, user)).toBeNull();
    expect(matchingInvestigator({ ...empty, piEmail: "other@example.invalid" }, user)).toBeNull();
    expect(matchingInvestigator(filled, user)).toBeNull();
    expect(matchingInvestigator(empty, { ...user, email: null })).toBeNull();
  });

  it("adds a hospital in the same area without copying permissions, contacts or custom data", () => {
    const profile = emptyStudyProfile();
    const site = profile.sites[0];
    expect(anotherSiteHere(site)).toBeNull();
    Object.assign(site, { region: "Makkah", city: "Jeddah", name: "First hospital",
      source: "Hospital records", reference: "Private office", access: "authorized" });
    expect(anotherSiteHere(site)).toEqual({ ...emptyStudySite(), region: "Makkah", city: "Jeddah", source: "Hospital records" });
    expect(anotherSiteHere({ ...site, source: "Custom registry" })?.source).toBe("");
    expect(anotherSiteHere({ ...site, role: "conduct" })?.source).toBe("");
    expect(render(profile)).toContain("Add similar site in this area");
    expect(render(profile, true)).toContain("إضافة موقع مماثل");
  });
  it.each([false, true])("keeps legacy drafts opt-in (Arabic %s)", ar => {
    const html = render(null, ar);
    expect(html).toContain(ar ? "إضافة تفاصيل الدراسة" : "Add study details");
    expect(html).not.toMatch(/<select|<input|Synthetic institution/);
    expect(html).toContain(ar ? 'dir="rtl"' : 'dir="ltr"');
  });

  it.each([false, true])("shows bilingual choices with stable keys (Arabic %s)", ar => {
    const profile = emptyStudyProfile();
    profile.sector = "Healthcare";
    profile.specialty = "Custom specialty";
    profile.sites[0].region = "Riyadh";
    const html = render(profile, ar);
    expect(html).toContain(ar ? "استخدام جهة الباحث الرئيسي" : "Use PI institution");
    expect(html).toContain(ar ? "الرعاية الصحية" : "Healthcare");
    expect(html).toContain('value="Healthcare" selected');
    expect(html).toContain('value="Riyadh" selected');
    expect(html).toContain('value="Custom specialty"');
    expect(html).toContain('value="Saudi Arabia"');
    expect(html).toContain(ar ? "للمشاركين" : "participant details");
    expect(html).not.toContain("Synthetic institution");
    expect(html).not.toContain("required=\"\"");
    expect(html.match(/<button /g)?.length).toBe(html.match(/type="button"/g)?.length);
    for (const [, id] of html.matchAll(/for="([^"]+)"/g)) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("preserves saved values, hides source for conduct only, and protects existing site names", () => {
    const profile = emptyStudyProfile();
    Object.assign(profile.sites[0], {
      name: "Existing site", reference: "Dataset series 14", role: "conduct",
      country: "Example", region: "District A",
    });
    const html = render(profile);
    expect(html).toContain('value="Existing site"');
    expect(html).toContain('value="District A"');
    expect(html).toContain('value="Dataset series 14"');
    expect(html).not.toMatch(/Use PI institution|Data source type/);
    expect(render(emptyStudyProfile(), false, "x".repeat(201))).not.toContain("Use PI institution");
  });

  it.each([false, true])("keeps site location, role and access visible in collapsed cards (Arabic %s)", ar => {
    const profile = emptyStudyProfile();
    profile.scope = "international";
    profile.sites.push({
      ...emptyStudySite(), name: "Synthetic Medical Center", role: "data",
      region: "Makkah", city: "Jeddah", reference: "Private custodian",
    });
    const html = render(profile, ar);
    expect(html).toContain("Jeddah");
    expect(html).toContain(ar ? "مكة المكرمة" : "Makkah");
    expect(html).toContain(ar ? "مصدر بيانات فقط" : "Data source only");
    expect(html).toContain(ar ? "قيد طلب الإذن" : "Permission pending");
    expect(html).not.toContain("Private custodian");
  });

  it("renders one expanded editor even for 30 sites and stops additions at the limit", () => {
    const html = render({ ...emptyStudyProfile(), sites: Array.from({ length: 30 }, emptyStudySite) });
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(29);
    expect(html).toContain("Maximum of 30 sites");
    expect(html).not.toContain("Add site or source");
    expect(html).toContain("Remove this site");
  });

  it("offers only distinct standard source types for the AI-assisted retrospective field", () => {
    const profile = emptyStudyProfile();
    const sample = { ...emptyStudySite(), name: "Sensitive site", reference: "Private ID", source: "Hospital records" };
    profile.sites = [
      sample, { ...sample }, { ...sample, source: "Private custom source" },
      { ...sample, role: "conduct", source: "Survey or interview" },
      { ...sample, role: "data", source: "Public dataset" },
      { ...sample, source: "constructor" },
    ];
    expect(retrospectiveSourceTypes(profile, false)).toBe("Hospital records, Public dataset");
    expect(retrospectiveSourceTypes(profile, true)).toBe("السجلات الطبية، مجموعة بيانات عامة");
    expect(retrospectiveSourceTypes(null, false)).toBe("");
    profile.sites = [{ ...sample, source: "Custom" }];
    expect(retrospectiveSourceTypes(profile, true)).toBe("");
  });
});
