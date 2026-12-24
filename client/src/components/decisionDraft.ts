import { useState, type ChangeEvent, type FormEvent } from "react";
import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

export type Decision = inferRouterInputs<AppRouter>["admin"]["finalDecision"];
export type Credentials = Pick<
  Decision,
  | "issuingInstitution"
  | "ncbeRegistrationReference"
  | "signatoryAuthorizationReference"
>;

// Keep edits in this mounted appointment and submission round only. Signed
// minutes and delegated decisions have distinct references. No votes, sign-offs
// or rejection fields belong in the approval draft.
type ApprovalField = keyof Credentials | "minutes" | "delegated" | "resolution" | "rationale";
export function useApprovalDraft() {
  const [values, setValues] = useState<Partial<Record<ApprovalField, string>>>({});
  return (field: ApprovalField, fallback = "") => ({
    value: values[field] ?? fallback,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const value = event.currentTarget.value;
      setValues(previous => ({ ...previous, [field]: value }));
    },
  });
}

// Recheck the final attestation after editing any part of the underlying
// decision. Other checkboxes and the typed case number are confirmations.
export function invalidateSignOff(event: FormEvent<HTMLFormElement>) {
  if (event.target instanceof HTMLInputElement && ["verified", "packet", "confirm"].includes(event.target.name)) return;
  const signOff = event.currentTarget.elements.namedItem("verified");
  if (signOff instanceof HTMLInputElement) signOff.checked = false;
}
