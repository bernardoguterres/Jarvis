// PATH and BUILD counterparts of healthTopics.ts and calendarTopics.ts. A
// Home voice question about applications, studies or career only got
// "switch to PATH", and one about projects or code only got "switch to
// BUILD". When Bernardo's own words clearly name one of these, that one turn
// includes that domain (D122). Fixed word lists, never a model call.

const PATH_TOPIC_PATTERNS: RegExp[] = [
  /\bucl\b/,
  /\b(?:my|job|phd|msc|masters?|internship|fellowship|university|uni|grad(?:uate)? scheme) applications?\b/,
  /\bapplications? (?:deadline|deadlines|status|portal|form)\b/,
  /\bapplied (?:to|for)\b/,
  /\bdeadlines?\b/,
  /\binterviews?\b/,
  /\bcareer\b/,
  /\b(?:my|a) job\b/,
  /\bjob (?:offers?|search|hunt|hunting|applications?|interviews?|market)\b/,
  /\bjobs\b/,
  /\bcv\b/,
  /\bresume\b/,
  /\bcover letters?\b/,
  /\binternships?\b/,
  /\bfellowships?\b/,
  /\bmsc\b/,
  /\bmy (?:masters|degree|course|modules?|studies|grades?|dissertation|thesis)\b/,
  /\bexams?\b/,
  /\bcoursework\b/,
  /\bdissertation\b/,
  /\bthesis\b/,
  /\buniversity\b/,
];

const BUILD_TOPIC_PATTERNS: RegExp[] = [
  /\bprojects?\b/,
  /\bcodebase\b/,
  /\bcoding\b/,
  /\bmy code\b/,
  /\btokeni[sz]er\b/,
  /\balpha\b/,
  /\bfoundation model\b/,
  /\bmodel weights\b/,
  /\brepo(?:sitory)?\b/,
  /\bbackend\b/,
  /\bfrontend\b/,
  /\bpull requests?\b/,
  /\bcommits?\b/,
  /\bbugs?\b/,
  /\bdeploy(?:ment|ed|ing)?\b/,
  /\bbusiness ideas?\b/,
  /\bstartup\b/,
  /\bside projects?\b/,
  /\bhackathon\b/,
];

function negated(normalized: string, words: string): boolean {
  return new RegExp(`\\b(?:don'?t|do not|never|without|no need to)\\b[^.?!]{0,30}\\b(?:${words})\\b`).test(normalized);
}

function earliest(normalized: string, patterns: RegExp[]): string | null {
  let best: { index: number; phrase: string } | null = null;
  for (const pattern of patterns) {
    const match = pattern.exec(normalized);
    if (match && (best === null || match.index < best.index)) best = { index: match.index, phrase: match[0] };
  }
  return best?.phrase ?? null;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "'");
}

/** The PATH phrase found in `text` (lowercased), or null. */
export function findPathTopic(text: string): string | null {
  const normalized = normalize(text);
  if (negated(normalized, "applications?|career|cv|deadlines?|interviews?|studies|ucl")) return null;
  return earliest(normalized, PATH_TOPIC_PATTERNS);
}

/** The BUILD phrase found in `text` (lowercased), or null. */
export function findBuildTopic(text: string): string | null {
  const normalized = normalize(text);
  if (negated(normalized, "projects?|code|codebase|repo|work")) return null;
  return earliest(normalized, BUILD_TOPIC_PATTERNS);
}
