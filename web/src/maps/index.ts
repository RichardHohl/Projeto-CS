/**
 * Radar map registry. Each map needs a radar PNG in web/public/maps/ and a
 * world→pixel calibration.
 *
 * Calibration model (adjust per map after visual check):
 *   px = (worldX - originX) * scale
 *   py = imageHeight - (worldY - originY) * scale   // game Y is up, image Y is down
 *
 * `image` is served from /maps/<file> (put files in web/public/maps/).
 */
export interface MapConfig {
  /** demo map name, e.g. 'de_dust2' */
  id: string
  displayName: string
  image: string
  imageWidth: number
  imageHeight: number
  /** world units per pixel is 1/scale; scale = pixels per world unit */
  originX: number
  originY: number
  scale: number
  /** optional: flip X axis if the radar is mirrored */
  flipX?: boolean
}

// TODO(calibration): constants below are PLACEHOLDERS — replace after the
// radar PNGs are added and positions are visually validated.
export const MAPS: Record<string, MapConfig> = {
  de_dust2: {
    id: 'de_dust2',
    displayName: 'Dust II',
    image: '/maps/dust2.png',
    imageWidth: 1024,
    imageHeight: 1024,
    originX: -2500,
    originY: 2500,
    scale: 0.12,
  },
  de_ancient: {
    id: 'de_ancient',
    displayName: 'Ancient',
    image: '/maps/ancient.png',
    imageWidth: 1024,
    imageHeight: 1024,
    originX: -3000,
    originY: 3000,
    scale: 0.1,
  },
  de_nuke: {
    id: 'de_nuke',
    displayName: 'Nuke',
    image: '/maps/nuke.png',
    imageWidth: 1024,
    imageHeight: 1024,
    originX: -3500,
    originY: 3500,
    scale: 0.09,
  },
}

export function getMap(mapName: string): MapConfig | null {
  return MAPS[mapName] ?? null
}

/** Convert CS2 world coords to radar pixel coords. */
export function worldToMap(cfg: MapConfig, x: number, y: number): { px: number; py: number } {
  const px = (x - cfg.originX) * cfg.scale
  const py = cfg.imageHeight - (y - cfg.originY) * cfg.scale
  return { px: cfg.flipX ? cfg.imageWidth - px : px, py }
}
