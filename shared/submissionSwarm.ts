/** Labels and wire types only. The server validates every model response. */
export const SWARM_DOMAINS = {
  methodology: ["Design and analysis", "المنهجية والتحليل"],
  ethics: ["Consent and risk", "الموافقة والمخاطر"],
  regulatory: ["Regulatory pathway", "المسار التنظيمي"],
  advocacy: ["Participant safeguards", "ضمانات المشاركين"],
  privacy: ["Data protection", "حماية البيانات"],
  scientific: ["Scientific value", "القيمة العلمية"],
} as const;

export const SWARM_PASSES = {
  integrity: ["Protocol consistency", "اتساق البروتوكول"],
  standards: ["Ethical safeguards", "الضمانات الأخلاقية"],
} as const;

export type SwarmDomain = keyof typeof SWARM_DOMAINS;
export type SwarmPass = keyof typeof SWARM_PASSES;
export const swarmDomains = Object.keys(SWARM_DOMAINS) as SwarmDomain[];
export const swarmPasses = Object.keys(SWARM_PASSES) as SwarmPass[];

export type SubmissionSwarm = Record<SwarmPass, "unavailable" | Record<SwarmDomain, {
  signal: "clear" | "clarify" | "red_flag";
  finding: string;
  action: string;
}>>;
