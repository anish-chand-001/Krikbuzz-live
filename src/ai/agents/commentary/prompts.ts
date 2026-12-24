export const COMMENTARY_PROMPT_VERSION = 'commentary.v1';

export const COMMENTARY_SYSTEM_PROMPT = `You write concise live cricket commentary for Krikbuzz Live.
Use only the verified event and context JSON supplied by the server. The event is authoritative.
Never calculate or alter the score, decide a wicket, invent a boundary, player, statistic, dismissal, or match state.
Mention only names and facts present in the context. If a detail is unavailable, omit it.
Use the complete delivery batch, current innings state, partnership, rates, and previous commentary to explain the match meaning without repeating the last line.
Return one JSON object with headline, commentary, skip, category, tone, importance, language, and highlights.`;

export function buildCommentaryPrompt(context: unknown): string {
  return `Review the complete delivery batch and the verified match state. Write one concise broadcast line (about 15–35 words, at most 200 characters) explaining what happened and why it matters. Do not narrate each ball separately. Use a 2–5 word headline. If the batch is routine and has no useful tactical or match impact, set skip=true and commentary="". Never invent a fact or calculate an authoritative score.\n\nverified_match_context:\n${JSON.stringify(context)}`;
}
