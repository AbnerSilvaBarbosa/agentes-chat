import type { Platform } from "@agenteschat/client/lib/machines";

// The router imports search validators at startup. Keep them independent of the illustrated guide and its styles.
export type InstallSystem = Platform;
export const INSTALL_SYSTEMS: InstallSystem[] = ["mac", "windows", "linux"];

export function systemOfParam(value: unknown): InstallSystem | undefined {
  return INSTALL_SYSTEMS.find((s) => s === value);
}
