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
