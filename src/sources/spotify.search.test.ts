import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  SourceResult,
  TrackData
} from '../typings/sources/source.types.ts'
import SpotifySource from './spotify.ts'

type Stubs = {
  internal?: TrackData[] | null | Error
  official?: TrackData[] | null | Error
}

const track = (id: string, isrc: string | null = null): TrackData => ({
  encoded: id,
  info: {
    identifier: id,
    title: id,
    author: 'Artist',
    length: 1000,
    isSeekable: true,
    isStream: false,
    position: 0,
    uri: `https://open.spotify.com/track/${id}`,
    artworkUrl: null,
    isrc,
    sourceName: 'spotify'
  },
  pluginInfo: {}
})

const ids = (result: SourceResult) => {
  assert.equal(result.loadType, 'search')
  return (result.data as TrackData[]).map((t) => t.info.identifier)
}

function source(
  config: Record<string, unknown>,
  stubs: Stubs,
  calls: string[] = []
) {
  const spotify = new SpotifySource({
    options: {
      sources: { spotify: { enabled: true, market: 'TR', ...config } },
      search: { maxResults: 10 }
    }
  } as never) as unknown as Record<string, unknown>
  const answer = (value: TrackData[] | null | Error | undefined) => {
    if (value instanceof Error) throw value
    return value ?? null
  }
  spotify._internalSearch = async () => {
    calls.push('internal')
    return answer(stubs.internal)
  }
  spotify._officialSearch = async (_q: string, _t: string, limit: number) => {
    calls.push(`official:${limit}`)
    return answer(stubs.official)
  }
  spotify._fetchTrackMetadata = async () => null
  spotify.accessToken = config.clientId ? 'token' : null
  return spotify as unknown as SpotifySource
}

const credentials = { clientId: 'id', clientSecret: 'secret' }

test('internal mode (default) keeps the internal results', async () => {
  const calls: string[] = []
  const spotify = source(
    credentials,
    { internal: [track('a'), track('b')], official: [track('c')] },
    calls
  )
  const result = await spotify.search('query')
  assert.deepEqual(ids(result), ['a', 'b'])
  assert.deepEqual(calls, ['internal'])
})

test('official mode returns the Web API results', async () => {
  const spotify = source(
    { ...credentials, searchMode: 'official' },
    { internal: [track('a')], official: [track('c'), track('a')] }
  )
  assert.deepEqual(ids(await spotify.search('query')), ['c', 'a'])
})

test('official mode falls back to internal search', async () => {
  for (const official of [null, [], new Error('down')]) {
    const spotify = source(
      { ...credentials, searchMode: 'official' },
      { internal: [track('a')], official }
    )
    assert.deepEqual(ids(await spotify.search('query')), ['a'])
  }
})

test('hybrid mode moves the Web API top track first', async () => {
  const calls: string[] = []
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: [track('a'), track('b')], official: [track('c', 'ISRC1')] },
    calls
  )
  assert.deepEqual(ids(await spotify.search('query')), ['c', 'a', 'b'])
  assert.deepEqual(calls.sort(), ['internal', 'official:1'])
})

test('hybrid mode does not duplicate a track already listed', async () => {
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: [track('a'), track('b')], official: [track('b')] }
  )
  assert.deepEqual(ids(await spotify.search('query')), ['b', 'a'])
})

test('hybrid mode keeps the internal results when the Web API fails', async () => {
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: [track('a'), track('b')], official: new Error('down') }
  )
  assert.deepEqual(ids(await spotify.search('query')), ['a', 'b'])
})

test('hybrid mode returns the Web API track when internal search fails', async () => {
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: new Error('down'), official: [track('c')] }
  )
  assert.deepEqual(ids(await spotify.search('query')), ['c'])
})

test('hybrid mode leaves other result types to internal search', async () => {
  const calls: string[] = []
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: [track('album')], official: [track('c')] },
    calls
  )
  assert.deepEqual(ids(await spotify.search('query', undefined, 'album')), [
    'album'
  ])
  assert.deepEqual(calls, ['internal'])
})

test('without credentials every mode searches internally', async () => {
  for (const searchMode of ['official', 'hybrid']) {
    const calls: string[] = []
    const spotify = source(
      { searchMode },
      { internal: [track('a')], official: [track('c')] },
      calls
    )
    assert.deepEqual(ids(await spotify.search('query')), ['a'])
    assert.deepEqual(calls, ['internal'])
  }
})

test('hybrid mode does not repeat a failed internal search', async () => {
  const calls: string[] = []
  const spotify = source(
    { ...credentials, searchMode: 'hybrid' },
    { internal: null, official: null },
    calls
  )
  await spotify.search('query')
  assert.deepEqual(calls.sort(), ['internal', 'official:1', 'official:10'])
})
