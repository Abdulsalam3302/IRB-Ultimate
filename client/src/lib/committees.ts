import { trpc } from "@/lib/trpc";

/** Institutions with their own committee, for administrators. The main
 * committee is not in this list. An error leaves the main committee usable. */
export function useCommittees(enabled = true) {
  return trpc.institution.adminList.useQuery({}, { enabled, retry: false, staleTime: 60_000, refetchInterval: 60_000 });
}
