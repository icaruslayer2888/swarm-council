import { describe, it, expect } from "vitest";
import {
  buildSkillDefinition,
  loadBundledSkills,
  matchSkills,
  parseSkillMarkdown,
} from "../skills";

describe("skills parser and router", () => {
  it("loads all 6 concise bundled skills under 800 tokens each", () => {
    const skills = loadBundledSkills();
    expect(skills).toHaveLength(6);
    for (const s of skills) {
      expect(s.name).toBeTruthy();
      expect(s.description).toBeTruthy();
      expect(s.estimatedTokens).toBeLessThanOrEqual(800);
    }
  });

  it("validates frontmatter and warns on bulky custom skills", () => {
    expect(parseSkillMarkdown("# No frontmatter").ok).toBe(false);
    expect(parseSkillMarkdown("---\nname: only-name\n---\nBody").ok).toBe(false);

    const bigBody = "Rule line. ".repeat(700);
    const built = buildSkillDefinition(
      `---\nname: huge-skill\ndescription: too long\ntags: [test]\n---\n${bigBody}`,
      "custom",
    );
    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.warnings.length).toBeGreaterThan(0);
    }
  });

  it("returns 0 skills for unrelated prompts and respects cap + budget", () => {
    const skills = loadBundledSkills();
    expect(
      matchSkills("Tell me a short bedtime story about a sleepy turtle.", skills, {
        budgetTokens: 2000,
      }),
    ).toEqual([]);

    const matched = matchSkills(
      "Compare microservices vs monolith architecture trade-offs and review security risks",
      skills,
      { budgetTokens: 2000 },
    );
    expect(matched.length).toBeGreaterThanOrEqual(1);
    expect(matched.length).toBeLessThanOrEqual(3);
  });

  it("always includes pinned enabled skills even on unrelated prompts", () => {
    const skills = loadBundledSkills();
    const target = skills[0];
    const matched = matchSkills("hello", skills, {
      pinnedIds: new Set([target.id]),
      budgetTokens: 2000,
    });
    expect(matched.some((m) => m.skill.id === target.id && m.reason === "pinned")).toBe(
      true,
    );
  });
});
