import type { DeviceState } from "@/lib/devices/types";
import { DEVICE_STATE_LABELS } from "@/lib/validation/devices";
import { Badge } from "@/components/ui/badge";

const VARIANTS = { online: "outline", offline: "destructive", retired: "secondary" } as const;

/** Whether a Pi is online, asleep, offline or retired, in words. */
export function DeviceStatus({ state, asleep }: { state: DeviceState; asleep: boolean }) {
  if (asleep) return <Badge variant="secondary">Asleep</Badge>;
  return <Badge variant={VARIANTS[state]}>{DEVICE_STATE_LABELS[state]}</Badge>;
}
