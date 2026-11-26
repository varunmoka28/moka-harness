// Adapted from schreibse/claude-code-mods ask-guard (MIT)
// Copyright (c) 2026 Stephan Schreiber

// Fences are skipped: code samples often contain question-like text.
const FENCE = /^\s*(```|~~~)/
// Quoted text is stripped: replies that quote or explain the trigger phrase must not match.
const QUOTED = /`[^`]*`|"[^"\n]*"|“[^”\n]*”|'[^'\n]*\?'/g
const ASK = /\b(shall i|should i|want me to|do you want me|would you like me|ok to|okay to|may i|go ahead and|proceed with|push (it|this|now)|commit (it|this|now))\b[^?\n]*\?/i

export function proseAsk(text: string): string | null {
  let isInFence = false
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      isInFence = !isInFence
      continue
    }
    // Block quotes repeat someone else's words; 'Needs you:' lines are already a proper ask.
    if (isInFence || /^\s*>/.test(line) || line.includes('Needs you:')) {
      continue
    }
    const match = ASK.exec(line.replace(QUOTED, ''))
    if (match) {
      return line.trim()
    }
  }
  return null
}
