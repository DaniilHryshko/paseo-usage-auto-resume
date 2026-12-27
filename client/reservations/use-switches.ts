import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { listSwitchesRpc } from "../../shared/model-switch";
import { changesSubscription } from "../../shared/rpc";
import { switchesQueryKey } from "../common/query-keys";

export function useSwitches(hostId: string) {
  const list = useRpc(listSwitchesRpc);
  const cache = useQueryClient();
  const refresh = () => void cache.invalidateQueries({ queryKey: switchesQueryKey(hostId) });
  const { status } = useSubscription(changesSubscription, {}, refresh);
  useEffect(() => { if (status === "live") refresh(); }, [status]);
  return useQuery({ queryKey: switchesQueryKey(hostId), queryFn: () => list({}), refetchInterval: 60_000 });
}
