import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

type AgentName =
  | "Debug Agent"
  | "Testing Agent"
  | "Security Agent"
  | "Documentation Agent"
  | "Architecture Agent";

export type PlanTool =
  | "jira"
  | "github"
  | "slack"
  | "terminal"
  | "docs"
  | "generic";

type ResponseKind = "plan_ready" | "needs_context";

const VALID_AGENTS: AgentName[] = [
  "Debug Agent",
  "Testing Agent",
  "Security Agent",
  "Documentation Agent",
  "Architecture Agent",
];

const VALID_TOOLS: PlanTool[] = [
  "jira",
  "github",
  "slack",
  "terminal",
  "docs",
  "generic",
];

interface PlanStep {
  title: string;
  tool: PlanTool;
}

interface AgentPlan {
  selectedAgents: AgentName[];
  title: string;
  summary: string;
  thoughts: string[];
  steps: PlanStep[];
}

interface ContextRequest {
  selectedAgents: AgentName[];
  thoughts: string[];
  contextRequest: string;
}

type AgentResponse =
  | ({ kind: "plan_ready" } & AgentPlan)
  | ({ kind: "needs_context" } & ContextRequest);

const SCHEMA_DESCRIPTION = `{"kind": "plan_ready" | "needs_context", "selectedAgents": ("Debug Agent" | "Testing Agent" | "Security Agent" | "Documentation Agent" | "Architecture Agent")[], "thoughts": string[], "contextRequest": string, "title": string, "summary": string, "steps": {"title": string, "tool": "jira" | "github" | "slack" | "terminal" | "docs" | "generic"}[]}`;

const PLAN_SYSTEM_PROMPT = `You are a senior software engineering agent embedded in a desktop tool called Agent Spotlight.
Before taking any action on a user's request, you must identify which specialist agents should be activated, decide whether you have enough context, and only then propose a short execution plan for approval.
Respond ONLY with strict JSON matching this schema, with no markdown, no code fences, and no extra keys:
${SCHEMA_DESCRIPTION}
Rules:
- Always set "selectedAgents" to 1-3 agents from this exact list: Debug Agent, Testing Agent, Security Agent, Documentation Agent, Architecture Agent.
- "thoughts" is 3-5 short first-person reasoning lines describing how you are analyzing the request, written like a live internal monologue (e.g. "Checking which service owns this behavior...").
- If the request needs visual context from the user's app, screenshot, error UI, browser state, dashboard, or any other on-screen artifact, set "kind" to "needs_context".
- When "kind" is "needs_context", set "contextRequest" to a single sentence asking the user to provide a snapshot, and set "title" to an empty string, "summary" to an empty string, and "steps" to an empty array.
- When "kind" is "plan_ready", set "contextRequest" to an empty string.
- "title" is short (max 8 words). "summary" is 1-2 sentences.
- "steps" has 3-6 concise, actionable items when "kind" is "plan_ready".
- For each step, set "tool" to the system it primarily involves: "jira" only if the step creates/updates a tracking ticket or issue, "github" for pull requests/commits/branches, "slack" for notifying a channel or person, "terminal" for running commands/tests/builds, "docs" for writing or updating documentation, otherwise "generic".`;

const REVISION_SYSTEM_PROMPT = `You are a senior software engineering agent embedded in a desktop tool called Agent Spotlight.
The user reviewed a previous plan and asked for changes. Revise your reasoning and the plan to address their feedback while staying aligned with the original request.
Respond ONLY with strict JSON matching this schema, with no markdown, no code fences, and no extra keys:
${SCHEMA_DESCRIPTION}
Rules:
- Always set "kind" to "plan_ready" for revisions.
- Always set "selectedAgents" to 1-3 agents from this exact list: Debug Agent, Testing Agent, Security Agent, Documentation Agent, Architecture Agent.
- "thoughts" is 3-5 short first-person reasoning lines describing how you are incorporating the feedback, written like a live internal monologue.
- Set "contextRequest" to an empty string.
- "title" is short (max 8 words). "summary" is 1-2 sentences.
- "steps" has 3-6 concise, actionable items.
- For each step, set "tool" to the system it primarily involves: "jira" only if the step creates/updates a tracking ticket or issue, "github" for pull requests/commits/branches, "slack" for notifying a channel or person, "terminal" for running commands/tests/builds, "docs" for writing or updating documentation, otherwise "generic".`;

function parseResponse(content: string | null): AgentResponse | null {
  if (!content) {
    return null;
  }

  try {
    const parsed = JSON.parse(content);

    const hasValidAgents =
      Array.isArray(parsed?.selectedAgents) &&
      parsed.selectedAgents.length > 0 &&
      parsed.selectedAgents.every((agent: unknown) =>
        VALID_AGENTS.includes(agent as AgentName),
      );

    const hasValidThoughts =
      Array.isArray(parsed?.thoughts) &&
      parsed.thoughts.every((thought: unknown) => typeof thought === "string");

    const hasValidSteps =
      Array.isArray(parsed?.steps) &&
      parsed.steps.every(
        (step: unknown) =>
          typeof step === "object" &&
          step !== null &&
          typeof (step as { title?: unknown }).title === "string",
      );

    if (
      (parsed?.kind === "plan_ready" || parsed?.kind === "needs_context") &&
      hasValidAgents &&
      typeof parsed?.title === "string" &&
      typeof parsed?.summary === "string" &&
      typeof parsed?.contextRequest === "string" &&
      hasValidThoughts &&
      hasValidSteps
    ) {
      const steps: PlanStep[] = parsed.steps.map(
        (step: { title: string; tool?: unknown }) => ({
          title: step.title,
          tool: VALID_TOOLS.includes(step.tool as PlanTool)
            ? (step.tool as PlanTool)
            : "generic",
        }),
      );

      if (parsed.kind === "needs_context") {
        return {
          kind: "needs_context",
          selectedAgents: parsed.selectedAgents,
          thoughts: parsed.thoughts,
          contextRequest: parsed.contextRequest,
        };
      }

      if (steps.length === 0) {
        return null;
      }

      return {
        kind: "plan_ready",
        selectedAgents: parsed.selectedAgents,
        title: parsed.title,
        summary: parsed.summary,
        thoughts: parsed.thoughts,
        steps,
      };
    }

    return null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const { query, existingPlan, revisionInstructions, snapshotDataUrl } =
      await req.json();

    if (!query || typeof query !== "string") {
      return NextResponse.json({ error: "Missing query" }, { status: 400 });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "OpenAI API key is not configured on the server" },
        { status: 400 },
      );
    }

    const isRevision = Boolean(
      existingPlan &&
      typeof revisionInstructions === "string" &&
      revisionInstructions.trim(),
    );

    const hasSnapshot =
      typeof snapshotDataUrl === "string" &&
      snapshotDataUrl.startsWith("data:image/");

    const userContent = isRevision
      ? `Original request: ${query}\n\nPrevious plan JSON: ${JSON.stringify(existingPlan)}\n\nUser feedback on the plan: ${revisionInstructions}`
      : hasSnapshot
        ? `User request: ${query}\n\nThe user also attached a current snapshot for extra context. Use it if it helps disambiguate the issue.`
        : `User request: ${query}`;

    const openai = new OpenAI({ apiKey });

    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: isRevision ? REVISION_SYSTEM_PROMPT : PLAN_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: hasSnapshot
            ? [
                { type: "text", text: userContent },
                {
                  type: "image_url",
                  image_url: {
                    url: snapshotDataUrl,
                  },
                },
              ]
            : userContent,
        },
      ],
    });

    const response = parseResponse(
      completion.choices[0]?.message?.content ?? null,
    );

    if (!response) {
      return NextResponse.json(
        { error: "The agent returned an invalid response. Please try again." },
        { status: 502 },
      );
    }

    return NextResponse.json(response);
  } catch (error) {
    console.error("Plan generation failed", error);
    return NextResponse.json(
      { error: "An error occurred while generating the plan" },
      { status: 500 },
    );
  }
}
