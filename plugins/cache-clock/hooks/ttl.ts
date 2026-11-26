// Idea and row layout adapted from ray-amjad/claude-code-mods (MIT), plugins/cache-clock.
// Each assistant row of the session transcript says which cache bucket its write went to,
// so the newest main-thread write tells the real lifetime. Returns minutes, or null if no row says.
export const ttlFromRows = (text: string): number | null => {
  const rows = text.split('\n')
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!rows[i].includes('"cache_creation"')) continue
    let row
    try {
      row = JSON.parse(rows[i])
    } catch {
      continue
    }
    if (row.type !== 'assistant' || row.isSidechain) continue
    const cc = row.message?.usage?.cache_creation ?? {}
    // 1h is checked first: a row that wrote to both buckets is on the longer lifetime
    if (cc.ephemeral_1h_input_tokens > 0) return 60
    if (cc.ephemeral_5m_input_tokens > 0) return 5
    // A pure cache read does not say which bucket: look further back
  }
  return null
}
