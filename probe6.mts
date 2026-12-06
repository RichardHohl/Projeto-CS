import { listGameEvents, parseEvents, parseTicks } from '@laihoe/demoparser2'
const p = 'fixtures/ninjas-in-pyjamas-vs-vitality-m2-nuke.dem'
const evs = listGameEvents(p)
const names = (Array.isArray(evs)?evs.map((e:any)=>e.name??e):[])
console.log('bomb events:', names.filter((n:string)=>/bomb|plant|defus/i.test(n)))
console.log('round events:', names.filter((n:string)=>/round/i.test(n)))
// bomb_planted fields
const rows = parseEvents(p, ['bomb_planted','bomb_defused','round_start','round_end'], [], ['total_rounds_played'])
const bp = rows.filter((r:any)=>r.event_name==='bomb_planted')
console.log('bomb_planted rows:', bp.length, JSON.stringify(bp[0]))
const bd = rows.filter((r:any)=>r.event_name==='bomb_defused')
console.log('bomb_defused rows:', bd.length, JSON.stringify(bd[0]))
// parseTicks position props
const t0=Date.now()
const ticks = parseTicks(p, ['X','Y','Z','health','is_alive','team_num'], [5000, 5100])
console.log('ticks ms='+(Date.now()-t0), 'rows='+ticks.length, JSON.stringify(ticks[0]))
