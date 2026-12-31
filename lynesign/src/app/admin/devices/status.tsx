import type { DeviceState } from "@/lib/devices/types";
import { DEVICE_STATE_LABELS } from "@/lib/validation/devices";
import { Badge } from "@/components/ui/badge";

const VARIANTS = { online: "outline", offline: "destructive", retired: "secondary" } as const;

/** Whether a Pi is online, offline or retired, in words. */
export function DeviceStatus({ state }: { state: DeviceState }) {
  return <Badge variant={VARIANTS[state]}>{DEVICE_STATE_LABELS[state]}</Badge>;
}
