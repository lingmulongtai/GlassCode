import { describe, expect, it } from "vite-plus/test";
import { extractProjectDecisions } from "./projectDecisions";

describe("projectDecisions", () => {
  it("indexes completed Q&A answers, explicit user decisions, and project context docs", () => {
    const result = extractProjectDecisions({
      messages: [
        { id: "m1", role: "assistant", text: "Should we use Static Glass or Blur?" },
        { id: "m2", role: "user", text: "Let's go with Static Glass on battery saver." },
      ],
      turnItems: [
        {
          id: "i1",
          type: "user_input",
          title: "Pick target release",
          detail: "v3.3.0 with Android + TestFlight",
          status: "completed",
        },
      ],
      candidatePaths: ["AGENTS.md", "src/index.ts", "README.md", "docs/DESIGN.md"],
    });

    expect(result.decisions).toHaveLength(2);
    expect(result.decisions.map((item) => item.kind)).toEqual(["decision-note", "qa-answer"]);
    expect(result.contextDocs.map((doc) => doc.name)).toEqual([
      "AGENTS.md",
      "README.md",
      "DESIGN.md",
    ]);
  });
});
