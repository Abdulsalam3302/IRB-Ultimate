// Keep preparation distinct from a request to a registered committee.
// Real deployments default closed, including a forgotten or misspelled mode.
export function preparationEnabled() {
  return process.env.IRB_INTAKE_MODE === "preparation";
}

export function advisoryEnabled() {
  return preparationEnabled() && process.env.IRB_SYNTHETIC_PILOT !== "true";
}

export function draftOnly() {
  const mode = process.env.IRB_INTAKE_MODE;
  if (mode !== undefined) return mode !== "open";
  return (
    process.env.NODE_ENV === "production" ||
    (process.env.IRB_HOST === "vps" &&
      process.env.IRB_SYNTHETIC_PILOT !== "true")
  );
}

export function issuanceEnabled() {
  return (
    !draftOnly() &&
    process.env.IRB_ISSUANCE_ENABLED === "true" &&
    process.env.IRB_SYNTHETIC_PILOT !== "true"
  );
}

export function operationalScope() {
  return {
    intake: preparationEnabled()
      ? "preparation"
      : draftOnly()
        ? "draft"
        : "open",
    advisorySubmission: advisoryEnabled(),
    formalSubmission: !draftOnly(),
    certificateIssuance: issuanceEnabled(),
  };
}
