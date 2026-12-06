import { describe, expect, it } from 'vitest'
import { gzipSync, gunzipSync } from 'node:zlib'
import { buildReplayPayload, replayObjectPath, REPLAY_BUCKET } from '../src/replay/store.js'
import type { MatchAnalysis } from '../src/stats/types.js'

function fakeMatch(positions?: [number, string, number, number, number, number, number, number][]): MatchAnalysis {
  return {
    mapName: 'de_dust2',
    totalRounds: 1,
    scoreT: 1,
    scoreCT: 0,
    players: [],
    rounds: [
      {
        roundNumber: 1,
        winner: 'T',
        winnerTeam: 'A',
        tScoreAfter: 1,
        ctScoreAfter: 0,
        endTick: 1000,
        positions,
      },
    ],
    kills: [],
    damageEvents: [],
  } as unknown as MatchAnalysis
}

describe('replay payload', () => {
  it('builds {v:1, rounds:{n: samples}} only for rounds with positions', () => {
    const p: [number, string, number, number, number, number, number, number] = [100, '765', 1, 2, 3, 100, 1, 2]
    const m = fakeMatch([p])
    const payload = buildReplayPayload(m)
    expect(payload.v).toBe(1)
    expect(payload.rounds['1']).toEqual([p])
    expect(payload.rounds['2']).toBeUndefined()
  })

  it('returns empty rounds when no positions', () => {
    expect(buildReplayPayload(fakeMatch()).rounds).toEqual({})
    expect(buildReplayPayload(fakeMatch(undefined)).rounds).toEqual({})
  })

  it('object path is <userId>/<matchId>.json.gz', () => {
    expect(replayObjectPath('user-1', 'match-2')).toBe('user-1/match-2.json.gz')
    expect(replayObjectPath(undefined, 'm')).toBe('shared/m.json.gz')
    expect(REPLAY_BUCKET).toBe('replays')
  })

  it('gzip roundtrip preserves payload', () => {
    const payload = buildReplayPayload(fakeMatch([[1, 's', 0, 0, 0, 100, 1, 2]]))
    const buf = gzipSync(JSON.stringify(payload), { level: 9 })
    expect(JSON.parse(gunzipSync(buf).toString())).toEqual(payload)
  })
})
