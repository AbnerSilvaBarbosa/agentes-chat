import { TOAST_SIDE } from "../../ui/fold-room";

/** On iPhones with a camera island, only the small reminder shares its line. */
export const CAMERA = { width: 126, height: 37, top: 11 };
export const PILL_HEIGHT = 48;

export type IslandShape = "none" | "pill" | "small" | "open";

/** Both reading states use the same edges, including on a fold. Only the waiting reminder shrinks. */
export function islandSize(
  shape: IslandShape,
  {
    width,
    camera,
    openHeight,
    openMax,
    touch,
  }: {
    width: number;
    camera: boolean;
    openHeight: number;
    openMax: number;
    touch: number;
  },
) {
  const w = Math.max(1, Math.min(width - 2 * TOAST_SIDE, 480));
  switch (shape) {
    case "none":
      return camera ? { w: CAMERA.width, h: CAMERA.height } : { w: touch, h: touch };
    case "small":
      return { w: Math.min(w, camera ? 250 : 200), h: camera ? CAMERA.height : touch };
    case "pill":
      return { w, h: Math.max(PILL_HEIGHT, touch) };
    case "open":
      return { w, h: Math.max(1, Math.min(openHeight, openMax)) };
  }
}
