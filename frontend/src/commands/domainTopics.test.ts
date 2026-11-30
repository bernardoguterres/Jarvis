import { describe, expect, it } from "vitest";
import { findCalendarTopic } from "./calendarTopics";
import { autoTopicDomains, findTopicDomains, joinNames } from "./domainTopics";
import { findBuildTopic, findPathTopic } from "./workTopics";

const slugs = (text: string) => findTopicDomains(text).map((t) => t.slug);

describe("findPathTopic", () => {
  it.each([
    ["Do I have any application deadlines coming up?", "application deadlines"],
    ["How is my UCL application going?", "ucl"],
    ["When is my next interview?", "interview"],
    ["Can you help me update my CV?", "cv"],
    ["What jobs have I applied for?", "jobs"],
    ["How are my exams looking?", "exams"],
  ])("finds a PATH topic in %s", (text, phrase) => {
    expect(findPathTopic(text)).toBe(phrase);
  });

  it.each([
    "Is the backup job running?",
    "How did I sleep?",
    "Don't bring up my applications, just give me a tip",
  ])("finds nothing in %s", (text) => {
    expect(findPathTopic(text)).toBeNull();
  });
});

describe("findBuildTopic", () => {
  it.each([
    ["How are the model weights loading in my tokenizer project?", "model weights"],
    ["What's the next step on the Alpha project?", "alpha"],
    ["Any bugs left in the backend?", "bugs"],
    ["What should I build at the hackathon?", "hackathon"],
  ])("finds a BUILD topic in %s", (text, phrase) => {
    expect(findBuildTopic(text)).toBe(phrase);
  });

  it.each([
    "How did I sleep last night?",
    "What's on my calendar?",
    "Don't talk about my projects, just give me a focus tip",
  ])("finds nothing in %s", (text) => {
    expect(findBuildTopic(text)).toBeNull();
  });
});

describe("findCalendarTopic, day planning (D122)", () => {
  it.each([
    ["What should I do tomorrow?", "what should i do tomorrow"],
    ["How does my week look?", "how does my week look"],
    ["Help me plan the weekend", "plan the weekend"],
    ["What's happening this weekend?", "what's happening this"],
  ])("finds a calendar topic in %s", (text, phrase) => {
    expect(findCalendarTopic(text)).toBe(phrase);
  });
});

describe("findTopicDomains", () => {
  it("adds each named domain once, in a fixed order, and never MIND or PEOPLE", () => {
    expect(slugs("Did I sleep enough before my interview tomorrow at the hackathon? what's on")).toEqual(["body", "life", "path", "build"]);
    expect(slugs("How has my mood and my relationship been?")).toEqual([]);
    expect(slugs("What should I focus on?")).toEqual([]);
  });

  it("joins names the way the banner reads", () => {
    expect(joinNames(["BODY"])).toBe("BODY");
    expect(joinNames(["BODY", "LIFE"])).toBe("BODY and LIFE");
    expect(joinNames(["PATH", "BUILD", "LIFE"])).toBe("PATH, BUILD and LIFE");
  });
});

describe("autoTopicDomains (D123)", () => {
  const domains = [
    { id: "b", slug: "body" },
    { id: "m", slug: "mind" },
    { id: "p", slug: "people" },
    { id: "pa", slug: "path" },
    { id: "bu", slug: "build" },
    { id: "l", slug: "life" },
  ];

  it("adds the named domains with a note", () => {
    expect(autoTopicDomains("How did I sleep before my interview?", domains)).toEqual({
      ids: ["b", "pa"],
      note: 'BODY and PATH also included for this turn because you mentioned "sleep" and "interview".',
    });
  });

  it("skips the conversation's own domain and ones already chosen by hand", () => {
    expect(autoTopicDomains("How did I sleep?", domains, { excludeSlug: "body" })).toEqual({ ids: [], note: null });
    expect(autoTopicDomains("How did I sleep?", domains, { alreadyIncludedIds: ["b"] })).toEqual({ ids: [], note: null });
  });

  it("never adds MIND or PEOPLE", () => {
    expect(autoTopicDomains("How are my mood and my relationship?", domains).ids).toEqual([]);
  });
});
