import { describe, expect, it } from "vitest";
import {
  emptyStudyProfile, emptyStudySite, parseStudyProfile, studyLabel, studyOptions,
  studyProfileIssue, type StudyProfile, type StudySite,
} from "../shared/studyProfile";

const site: StudySite = {
  ...emptyStudySite(), name: "Example Hospital", region: "Riyadh", source: "Hospital records",
};
const profile: StudyProfile = {
  ...emptyStudyProfile(), specialty: "Surgery", sector: "Healthcare", sites: [site],
};
const issue = (values: Partial<StudyProfile>) => studyProfileIssue({ ...profile, ...values }, false);
describe("Study sites and investigator details", () => {
  it("keeps eligibility independent of an MD or PhD and supports user-defined categories", () => {
    expect(issue({ piQualification: "", sector: "Occupational safety", specialty: "Ergonomics" })).toBeNull();
    expect(studyLabel("specialty", "Genetics", true)).toBe("الوراثة");
    expect(studyLabel("specialty", "My own field", true)).toBe("My own field");
    expect(studyLabel("specialty", "__proto__", false)).toBe("__proto__");
    expect(Object.keys(studyOptions.region)).toHaveLength(13);
    expect(studyProfileIssue(null, false)).toBeNull();
    expect(studyProfileIssue(emptyStudyProfile(), true)).toMatch(/القطاع/);
  });
  it("accepts one source for the Kingdom and several domestic and international sites", () => {
    expect(issue({ scope: "national", sites: [{ ...site, region: "" }] })).toBeNull();
    expect(issue({ sites: [site, { ...site, city: "جدة", region: "Makkah", name: "مستشفى" }] })).toBeNull();
    expect(issue({ scope: "international", sites: [
      { ...site, role: "data" },
      { ...site, role: "conduct", name: "Statistics lab", country: "Jordan", source: "", region: "" },
    ] })).toBeNull();
    expect(issue({ sites: Array.from({length: 30}, (_,index) => ({...site, name:"Site "+index})) })).toBeNull();
  });
  it("links a real source and conduct location and detects incomplete or repeated entries", () => {
    expect(issue({ sites: [site, site] })).toMatch(/already/);
    expect(issue({ sites: [{ ...site, country: "Egypt" }] })).toMatch(/international/);
    expect(issue({ sites: [{ ...site, region: "" }] })).toMatch(/region/);
    expect(issue({ sites: [{ ...site, role: "data" }] })).toMatch(/conducted/);
    expect(issue({ sites: [{ ...site, role: "conduct" }] })).toMatch(/source/);
    expect(issue({ sites: [{ ...site, source: "[MISSING]" }] })).toMatch(/source/);
    expect(issue({ sites: [{ ...site, name: "" }] })).toMatch(/name/);
    expect(issue({ sites: Array(31).fill(site) })).toBeTruthy();
  });
  it("rejects injected fields, private signed references and malformed saved data", () => {
    for (const reference of ["https://example.org/?key=test", "https://u@example.org/file", "password: demo", "bad\nfield"]) {
      expect(parseStudyProfile(JSON.stringify({ ...profile, sites: [{ ...site, reference }] }))).toBeNull();
    }
    expect(parseStudyProfile(JSON.stringify({...profile, admin: true}))).toBeNull();
    expect(parseStudyProfile("not json")).toBeNull();
    expect(parseStudyProfile(JSON.stringify(profile))).toEqual(profile);
  });
});
