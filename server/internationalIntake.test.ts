import { describe, expect, it, vi } from "vitest";
import { buildPrefillMap } from "../shared/resourcePrefill";
import type { TrpcContext } from "./_core/context";
import { addResearchAuthor } from "./db";
import { appRouter } from "./routers";

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getApplicationById: vi.fn(async () => ({ applicantId: 12, status: "draft" })),
  getAuthorsByApplication: vi.fn(async () => []),
  addResearchAuthor: vi.fn(async () => 27),
}));

describe("International research applications", () => {
  it.each([
    [undefined, null],
    ["   ", null],
    ["  France ", "France"],
    ["الأردن", "الأردن"],
    ["Saudi Arabia", "Saudi Arabia"],
  ] as const)("uses only the co-investigator country supplied by the applicant (%s)", async (country, expected) => {
    const caller = appRouter.createCaller({
      user: { id: 12, role: "user" }, req: { headers: {} }, res: {},
    } as TrpcContext);
    await caller.authors.add({
      applicationId: 55, name: "Researcher", email: "researcher@example.org", country,
    });
    expect(addResearchAuthor).toHaveBeenLastCalledWith(expect.objectContaining({ country: expected }));
  });

  it("records an ethics training declaration without attributing a specific credential", () => {
    const form = buildPrefillMap("irb-application-form", { declarationNbceCertification: true });
    expect(form.ethics_declaration).toContain("Research ethics training declared (NCBE or equivalent)");
    expect(form.ethics_declaration).not.toContain("NCBE certification declared");
    expect(buildPrefillMap("irb-application-form", {}).ethics_declaration).not.toContain("training declared");
  });
});
