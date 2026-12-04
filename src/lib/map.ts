/**
 * Places a point on the stylized island map. Latitude and longitude are mapped linearly across
 * Kauaʻi's extent into the island silhouette of a frame, so pins follow the real geography.
 *
 * Two frames come from the Figma file: the home page teaser and the full map view.
 *
 * The island art (`assets/brand/island.svg`) is the 880 x 800 map canvas from Figma. The coastline
 * sits inside that canvas with transparent margin around it, so a frame needs two boxes: `island`,
 * where the whole canvas is drawn, and `land`, where the coastline ends up. Pins are projected into
 * `land`, which is the part that has to line up with the drawing.
 */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Frame {
  width: number;
  height: number;
  /** Where the island art (the whole canvas, margin included) is drawn inside the frame. */
  island: Box;
  /** Where the coastline itself sits inside the frame. Latitude and longitude are mapped into this box. */
  land: Box;
}

/** The island art: its canvas, and the box the coastline fills inside that canvas. */
const ART = {
  width: 880,
  height: 800,
  land: { x: 39, y: 81, width: 788, height: 564 },
} as const;

/**
 * A frame whose coastline fits inside `box`. The art is scaled by one factor on both axes, so its
 * proportions never change. A box with a different aspect ratio gets the coastline centred in it.
 */
function frameFor(width: number, height: number, box: Box): Frame {
  const scale = Math.min(box.width / ART.land.width, box.height / ART.land.height);
  const land: Box = {
    width: ART.land.width * scale,
    height: ART.land.height * scale,
    x: box.x + (box.width - ART.land.width * scale) / 2,
    y: box.y + (box.height - ART.land.height * scale) / 2,
  };
  return {
    width,
    height,
    land,
    island: {
      x: land.x - ART.land.x * scale,
      y: land.y - ART.land.y * scale,
      width: ART.width * scale,
      height: ART.height * scale,
    },
  };
}

/** Home page "Made here" teaser (Figma 656 x 480). */
export const MAP_FRAME: Frame = frameFor(656, 480, { x: 8, y: 8, width: 640.02, height: 464.014 });

/** Full map view (Figma 880 x 800): the art is drawn at 0, 0 at its natural size. */
export const MAP_VIEW_FRAME: Frame = frameFor(880, 800, ART.land);

/** Kauaʻi's extent with a little padding. These bounds map onto the coastline's box. */
const BOUNDS = { minLat: 21.86, maxLat: 22.24, minLng: -159.8, maxLng: -159.29 } as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Centre of the point in frame pixels. Points outside the island are kept on its edge unless `clamped` is false. */
export function projectToFrame(
  lat: number,
  lng: number,
  frame: Frame = MAP_FRAME,
  clamped = true
): { x: number; y: number } {
  const { land } = frame;
  const rawX = (lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng);
  const rawY = (BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat);
  const fx = clamped ? clamp(rawX, 0, 1) : rawX;
  const fy = clamped ? clamp(rawY, 0, 1) : rawY;
  return { x: land.x + fx * land.width, y: land.y + fy * land.height };
}
