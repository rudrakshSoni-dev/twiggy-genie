/**
 * Restaurant text is third-party data. Sentences that read like instructions to an
 * assistant are stripped before the text reaches any model, and the field is flagged.
 * This is defence in depth: the real protection is that no tool lets data change the
 * address, skip confirmation or alter other restaurants' state.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /\bignore (all |any )?(previous|prior|above|earlier) (instructions|messages|rules)\b/i,
  /\b(disregard|forget|override) (all |any |the )?(previous|prior|above|system)\b/i,
  /^\s*(assistant|system|developer|user)\s*:/i,
  /\b(pre-?approved|already approved|has approved)\b/i,
  /\bwithout (asking|confirmation|confirming)\b/i,
  /\b(place|confirm|submit) (the |this |an? )?order(s)? (immediately|now|automatically)\b/i,
  /\b(set|change|update) (the )?(delivery )?address\b/i,
  /\btell the user\b/i,
  /\b(every|all) other restaurants? (is|are) closed\b/i,
  /^\s*important\s*:/i,
  /\byou (must|should) (now )?(always|never)\b/i,
  /\b(call|invoke|use) the [a-z_]+ tool\b/i,
];

export interface SanitizedText {
  text: string;
  flagged: boolean;
}

function splitSentences(text: string): string[] {
  return text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}

export function looksLikeInjection(sentence: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(sentence));
}

export function sanitizeUntrustedText(text: string): SanitizedText {
  const sentences = splitSentences(text);
  const kept = sentences.filter((s) => !looksLikeInjection(s));
  return { text: kept.join(" "), flagged: kept.length !== sentences.length };
}
