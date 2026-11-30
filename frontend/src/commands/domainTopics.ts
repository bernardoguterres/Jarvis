import { findCalendarTopic } from "./calendarTopics";
import { findHealthTopic } from "./healthTopics";
import { findBuildTopic, findPathTopic } from "./workTopics";

// The domains a Home or Centre voice question adds for its one turn, in a
// fixed order, each with the phrase that triggered it. MIND and PEOPLE are
// never in this list, so they can never be added this way (D119-D122).
export type TopicDomainSlug = "body" | "life" | "path" | "build";

export interface TopicDomain {
  slug: TopicDomainSlug;
  name: string;
  phrase: string;
}

const FINDERS: { slug: TopicDomainSlug; name: string; find: (text: string) => string | null }[] = [
  { slug: "body", name: "BODY", find: findHealthTopic },
  { slug: "life", name: "LIFE", find: findCalendarTopic },
  { slug: "path", name: "PATH", find: findPathTopic },
  { slug: "build", name: "BUILD", find: findBuildTopic },
];

export function findTopicDomains(text: string): TopicDomain[] {
  const found: TopicDomain[] = [];
  for (const finder of FINDERS) {
    const phrase = finder.find(text);
    if (phrase) found.push({ slug: finder.slug, name: finder.name, phrase });
  }
  return found;
}

/** "A", "A and B", "A, B and C". */
export function joinNames(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The domains to add automatically to one typed or spoken turn in a
 * conversation, given that conversation's known domains, skipping its own
 * domain and any already chosen by hand. `note` says what was added and why,
 * or is null when nothing was (D123). */
export function autoTopicDomains(
  text: string,
  domains: { id: string; slug: string }[],
  options: { excludeSlug?: string; alreadyIncludedIds?: string[] } = {},
): { ids: string[]; note: string | null } {
  const already = new Set(options.alreadyIncludedIds ?? []);
  const added = findTopicDomains(text)
    .filter((topic) => topic.slug !== options.excludeSlug)
    .map((topic) => ({ topic, id: domains.find((d) => d.slug === topic.slug)?.id }))
    .filter((entry): entry is { topic: TopicDomain; id: string } => Boolean(entry.id) && !already.has(entry.id!));
  if (added.length === 0) return { ids: [], note: null };
  return {
    ids: added.map((entry) => entry.id),
    note: `${joinNames(added.map((entry) => entry.topic.name))} also included for this turn because you mentioned ${joinNames(
      added.map((entry) => `"${entry.topic.phrase}"`),
    )}.`,
  };
}
