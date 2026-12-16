import { afterEach, describe, expect, it, vi } from "vitest";
import { operationalScope } from "./intake";

describe("operational scope", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([undefined, "draft", "preparation", "typo", "OPEN"])(
    "keeps a production deployment closed in mode %s",
    mode => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("IRB_INTAKE_MODE", mode);
      vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
      expect(operationalScope()).toEqual({
        intake: mode === "preparation" ? mode : "draft",
        advisorySubmission: mode === "preparation",
        formalSubmission: false,
        certificateIssuance: false,
      });
    }
  );
  it("separates authorization to receive from authority to issue", () => {
    vi.stubEnv("IRB_INTAKE_MODE", "open");
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "false");
    expect(operationalScope()).toMatchObject({
      formalSubmission: true,
      certificateIssuance: false,
    });
    vi.stubEnv("IRB_ISSUANCE_ENABLED", "true");
    vi.stubEnv("IRB_SYNTHETIC_PILOT", "true");
    expect(operationalScope().certificateIssuance).toBe(false);
  });
});
