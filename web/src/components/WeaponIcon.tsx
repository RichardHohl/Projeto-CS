import { useState } from 'react'

/**
 * Weapon icons for kill feeds. Images are the game's own econ icons,
 * mirrored on cs2cdn.com (Valve VPK assets):
 *   https://cs2cdn.com/econ/weapons/base_weapons/weapon_<name>.png
 * Unknown weapons fall back to text via onError.
 */
const ICON_BASE = 'https://cs2cdn.com/econ/weapons/base_weapons'

/** Special knives live under weapon_knife_<name>.png. */
const KNIFE_NAMES = new Set([
  'bayonet', 'classic', 'flip', 'gut', 'karambit', 'm9_bayonet', 'huntsman',
  'falchion', 'bowie', 'butterfly', 'shadow_daggers', 'paracord', 'survival',
  'nomad', 'skeleton', 'ursus', 'navaja', 'stiletto', 'talon', 'kukri',
])

function iconName(raw?: string | null): string | null {
  let key = (raw ?? '').replace(/^weapon_/, '').toLowerCase()
  if (!key || key === 'world' || key === 'trigger_hurt') return null
  if (key === 'knife_ct') key = 'knife'
  else if (KNIFE_NAMES.has(key)) key = `knife_${key}`
  return `weapon_${key}`
}

export function WeaponIcon({ weapon, size = 18 }: { weapon?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false)
  const name = iconName(weapon)
  if (!name || failed) {
    return <span className="weapon-text">[{weapon ?? '?'}]</span>
  }
  return (
    <img
      className="weapon-icon"
      src={`${ICON_BASE}/${name}.png`}
      width={size}
      height={size}
      alt={weapon ?? ''}
      title={weapon ?? ''}
      onError={() => setFailed(true)}
    />
  )
}

/** Small red crosshair badge marking a headshot kill. */
export function HsIcon() {
  return (
    <svg className="hs-icon" width="11" height="11" viewBox="0 0 16 16" aria-label="Headshot">
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="#ff6b6b" strokeWidth="1.8" />
      <circle cx="8" cy="8" r="1.5" fill="#ff6b6b" />
      <path d="M8 0.5v4M8 11.5v4M0.5 8h4M11.5 8h4" stroke="#ff6b6b" strokeWidth="1.8" />
    </svg>
  )
}
