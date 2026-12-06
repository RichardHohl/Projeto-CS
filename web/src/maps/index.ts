/**
 * Radar map registry.
 *
 * Transform (same as awpy / HLTV overview files):
 *   px = (worldX - posX) / scale
 *   py = (posY - worldY) / scale
 * producing pixel coords in a 1024x1024 radar image. posX/posY/scale come
 * from the game's `resource/overviews/<map>.txt` (pos_x = upper-left world
 * coordinate, scale = world units per radar pixel). The PNGs are the
 * pre-processed radar images (rotate/zoom already baked in).
 *
 * Radar PNGs are NOT committed to the repo (Valve assets). Place them in
 * web/public/maps/ — see README "Replay 2D" for the download command.
 */
export const RADAR_SIZE = 1024

export interface MapConfig {
  /** demo map name, e.g. 'de_dust2' */
  id: string
  displayName: string
  /** radar image for the upper/default level, served from /maps/ */
  image: string
  /** optional lower-level radar (multi-level maps like Nuke) */
  imageLower?: string
  /** world Z below this value renders on imageLower */
  levelSplitZ?: number
  posX: number
  posY: number
  scale: number
}

// Values from awpy-data map_data.json (ClientVersion 2000951), which mirrors
// the overview .txt files inside the game's VPK archives.
export const MAPS: Record<string, MapConfig> = {
  de_dust2: {
    id: 'de_dust2',
    displayName: 'Dust II',
    image: '/maps/de_dust2.png',
    posX: -2476,
    posY: 3239,
    scale: 4.4,
  },
  de_ancient: {
    id: 'de_ancient',
    displayName: 'Ancient',
    image: '/maps/de_ancient.png',
    posX: -2953,
    posY: 2164,
    scale: 5.0,
  },
  de_mirage: {
    id: 'de_mirage',
    displayName: 'Mirage',
    image: '/maps/de_mirage.png',
    posX: -3230,
    posY: 1713,
    scale: 5.0,
  },
  de_cache: {
    id: 'de_cache',
    displayName: 'Cache',
    image: '/maps/de_cache.png',
    posX: -2000,
    posY: 3250,
    scale: 5.5,
  },
  de_inferno: {
    id: 'de_inferno',
    displayName: 'Inferno',
    image: '/maps/de_inferno.png',
    posX: -2087,
    posY: 3870,
    scale: 4.9,
  },
  de_anubis: {
    id: 'de_anubis',
    displayName: 'Anubis',
    image: '/maps/de_anubis.png',
    posX: -2796,
    posY: 3328,
    scale: 5.22,
  },
  de_overpass: {
    id: 'de_overpass',
    displayName: 'Overpass',
    image: '/maps/de_overpass.png',
    posX: -4831,
    posY: 1781,
    scale: 5.2,
  },
  de_train: {
    id: 'de_train',
    displayName: 'Train',
    image: '/maps/de_train.png',
    imageLower: '/maps/de_train_lower.png',
    levelSplitZ: -50,
    posX: -2308,
    posY: 2078,
    scale: 4.082077,
  },
  de_vertigo: {
    id: 'de_vertigo',
    displayName: 'Vertigo',
    image: '/maps/de_vertigo.png',
    imageLower: '/maps/de_vertigo_lower.png',
    levelSplitZ: 11700,
    posX: -3168,
    posY: 1762,
    scale: 4.0,
  },
  de_nuke: {
    id: 'de_nuke',
    displayName: 'Nuke',
    image: '/maps/de_nuke.png',
    imageLower: '/maps/de_nuke_lower.png',
    levelSplitZ: -495,
    posX: -3453,
    posY: 2887,
    scale: 7.0,
  },
}

export function getMap(mapName: string): MapConfig | null {
  return MAPS[mapName] ?? null
}

/** Which radar image a world Z belongs to ('lower' | 'upper'). */
export function radarLevel(cfg: MapConfig, z: number): 'upper' | 'lower' {
  if (cfg.imageLower && cfg.levelSplitZ != null && z < cfg.levelSplitZ) return 'lower'
  return 'upper'
}

/** Convert CS2 world coords to radar pixel coords (0..1024 space). */
export function worldToMap(cfg: MapConfig, x: number, y: number): { px: number; py: number } {
  return {
    px: (x - cfg.posX) / cfg.scale,
    py: (cfg.posY - y) / cfg.scale,
  }
}
