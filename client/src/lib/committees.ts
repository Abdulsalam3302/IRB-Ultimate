import { useQuery } from "@tanstack/react-query";
import { getUntypedClient } from "@trpc/client";
import { trpc } from "@/lib/trpc";

export type Committee = { id: number; name: string; nameAr?: string | null; committeeName?: string | null; status?: string };

/** Institutions with their own committee, for administrators. The main
 * committee is not in this list. An error leaves the main committee usable. */
export function useCommittees(enabled = true) {
  const { client } = trpc.useUtils();
  return useQuery({
    queryKey: ["institution-committees"], enabled, retry: false, staleTime: 60_000, refetchInterval: 60_000,
    queryFn: async () => {
      const rows = await getUntypedClient(client).query("institution.adminList", {});
      return (Array.isArray(rows) ? rows : []) as Committee[];
    },
  });
}
