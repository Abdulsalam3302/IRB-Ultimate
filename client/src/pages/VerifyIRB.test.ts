import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { IssuedBy } from "./VerifyIRB";

const record = { committee: "Synthetic University Ethics Committee", methodLabel: "Agreement of two committee members", methodLabelAr: "اتفاق عضوين من اللجنة" };
const view = (value: typeof record | Record<keyof typeof record, null>, ar = false) => renderToStaticMarkup(createElement(IssuedBy, { record: value, ar }));

describe("public decision check", () => {
  beforeAll(() => { vi.stubGlobal("React", React); });
  afterAll(() => { vi.unstubAllGlobals(); });
  it("names the issuing committee and how the decision was taken in both languages", () => {
    expect(view(record)).toContain(record.committee);
    expect(view(record)).toContain(record.methodLabel);
    expect(view(record, true)).toContain(record.committee);
    expect(view(record, true)).toContain(record.methodLabelAr);
  });
  it("says nothing about older records that never stored them", () => {
    expect(view({ committee: null, methodLabel: null, methodLabelAr: null })).toBe("");
  });
});
