"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    AlertTriangle,
    Bot,
    Brain,
    BookOpen,
    CheckCircle2,
    FileText,
    Github,
    Loader2,
    Maximize2,
    Minimize2,
    Search,
    Shield,
    Slack,
    Sparkles,
    Terminal,
    TestTube,
    Ticket,
    Wand2,
    Zap,
} from "lucide-react";
import ConversationHistory from "./history";
import { useDebounce } from "@/hooks/useDebounce";

interface ConversationSession {
    id: string;
    title: string;
    timestamp: string;
    preview: string;
    category: string;
    query: string;
    response: string;
}

interface SuggestionItem {
    title: string;
    category: "Action" | "Agent";
}

type AgentName = "Debug Agent" | "Testing Agent" | "Security Agent" | "Documentation Agent" | "Architecture Agent";

type PlanTool = "jira" | "github" | "slack" | "terminal" | "docs" | "generic";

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

type Stage = "idle" | "thinking" | "context" | "plan" | "executing" | "done";
type StepStatus = "pending" | "running" | "done";

const TOOL_META: Record<PlanTool, { label: string; icon: typeof Ticket; accentClass: string; activity: string }> = {
    jira: {
        label: "Jira",
        icon: Ticket,
        accentClass: "text-[#2684ff] bg-[rgba(38,132,255,0.14)]",
        activity: "Creating a Jira issue to track and resolve this",
    },
    github: {
        label: "GitHub",
        icon: Github,
        accentClass: "text-[color:var(--foreground)] bg-white/10",
        activity: "Opening a pull request on GitHub",
    },
    slack: {
        label: "Slack",
        icon: Slack,
        accentClass: "text-[#36c5ab] bg-[rgba(54,197,171,0.14)]",
        activity: "Posting an update to Slack",
    },
    terminal: {
        label: "Terminal",
        icon: Terminal,
        accentClass: "text-[#8fa4c3] bg-white/5",
        activity: "Running commands in the terminal",
    },
    docs: {
        label: "Docs",
        icon: FileText,
        accentClass: "text-[#f5c451] bg-[rgba(245,196,81,0.14)]",
        activity: "Updating documentation",
    },
    generic: {
        label: "Action",
        icon: Zap,
        accentClass: "text-[#8fa4c3] bg-white/5",
        activity: "Executing this step",
    },
};

const HISTORY_STORAGE_KEY = "agent-spotlight-history";
const HISTORY_LIMIT = 20;

const MOCK_ACTIONS: SuggestionItem[] = [
    { title: "Explain this error", category: "Action" },
    { title: "Generate a fix plan", category: "Action" },
    { title: "Search workspace docs", category: "Action" },
    { title: "Optimize this function", category: "Action" },
    { title: "Draft test cases", category: "Action" },
];

const MOCK_AGENTS: SuggestionItem[] = [
    { title: "Debug Agent", category: "Agent" },
    { title: "Testing Agent", category: "Agent" },
    { title: "Security Agent", category: "Agent" },
    { title: "Documentation Agent", category: "Agent" },
    { title: "Architecture Agent", category: "Agent" },
];

const makePastIso = (hoursAgo: number) => {
    return new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
};

const MOCK_SAVED_CONVERSATIONS: ConversationSession[] = [
    {
        id: "mock-conv-1",
        title: "Stabilize CI pipeline for release branch",
        timestamp: makePastIso(3),
        preview: "Reviewed GitHub Actions logs, isolated flaky Playwright step, and proposed retry plus cache key fix.",
        category: "DevOps",
        query: "Why is release/2026.07 failing in CI after test stage?",
        response: "The failures correlate with a stale pnpm cache key and a flaky browser startup in Playwright.",
    },
    {
        id: "mock-conv-2",
        title: "Investigate auth service latency spike",
        timestamp: makePastIso(8),
        preview: "Compared p95 latency before and after deployment and suggested rolling back a token introspection change.",
        category: "Backend",
        query: "Auth API p95 jumped from 180ms to 720ms in production. What changed?",
        response: "Most added latency is in the remote introspection call path introduced in build 2419.",
    },
    {
        id: "mock-conv-3",
        title: "Plan zero-downtime Postgres migration",
        timestamp: makePastIso(21),
        preview: "Outlined expand-and-contract migration steps with backfill job, verification queries, and rollback plan.",
        category: "Database",
        query: "Create a safe migration plan for adding customer_tier to billing_accounts.",
        response: "Use nullable add, dual-write period, backfill in batches, then switch reads and enforce constraints.",
    },
    {
        id: "mock-conv-4",
        title: "Harden audit logs for SOC 2",
        timestamp: makePastIso(32),
        preview: "Mapped missing audit events and generated acceptance criteria for admin actions and key management events.",
        category: "Security",
        query: "Which audit events are missing for SOC 2 evidence collection?",
        response: "Admin role updates, API key revocations, and policy edits are currently not captured consistently.",
    },
    {
        id: "mock-conv-5",
        title: "Debug flaky checkout E2E tests",
        timestamp: makePastIso(46),
        preview: "Identified race condition in cart hydration and suggested waiting on network idle plus deterministic fixture setup.",
        category: "QA",
        query: "Why do checkout E2E tests fail only on parallel CI workers?",
        response: "Parallel workers share stale session artifacts; isolate storage state and reset cart fixtures per run.",
    },
    {
        id: "mock-conv-6",
        title: "Prepare sprint architecture briefing",
        timestamp: makePastIso(72),
        preview: "Drafted a concise architecture update covering event bus adoption, service ownership, and rollout milestones.",
        category: "Architecture",
        query: "Summarize architecture changes for the platform team sprint review.",
        response: "Main updates are event-driven order sync, bounded contexts for billing, and observability ownership split.",
    },
];

const toConversationTitle = (query: string) => {
    const compact = query.trim().replace(/\s+/g, " ");
    if (!compact) {
        return "New conversation";
    }

    const title = compact.split(" ").slice(0, 6).join(" ");
    return title.charAt(0).toUpperCase() + title.slice(1);
};

const toConversationPreview = (response: string, fallback: string) => {
    const content = response.trim() || fallback;
    if (content.length <= 140) {
        return content;
    }

    return `${content.slice(0, 137).trimEnd()}...`;
};

const getAgentIcon = (agent: AgentName) => {
    if (agent === "Debug Agent") {
        return Bot;
    }

    if (agent === "Testing Agent") {
        return TestTube;
    }

    if (agent === "Security Agent") {
        return Shield;
    }

    if (agent === "Documentation Agent") {
        return BookOpen;
    }

    return Brain;
};

export function Spotlight() {
    const [isMaximized, setIsMaximized] = useState(false);
    const [spotlightInput, setSpotlightInput] = useState("");
    const [conversationHistory, setConversationHistory] = useState<ConversationSession[]>(MOCK_SAVED_CONVERSATIONS);

    const [stage, setStage] = useState<Stage>("idle");
    const [plan, setPlan] = useState<AgentPlan | null>(null);
    const [planError, setPlanError] = useState<string | null>(null);
    const [lastQuery, setLastQuery] = useState("");
    const [revisionInput, setRevisionInput] = useState("");
    const [isRevising, setIsRevising] = useState(false);
    const [selectedAgents, setSelectedAgents] = useState<AgentName[]>([]);
    const [contextRequest, setContextRequest] = useState<string | null>(null);
    const [snapshotDataUrl, setSnapshotDataUrl] = useState<string | null>(null);
    const [snapshotName, setSnapshotName] = useState<string | null>(null);
    const [visibleThoughtCount, setVisibleThoughtCount] = useState(0);
    const [stepStatuses, setStepStatuses] = useState<StepStatus[]>([]);

    const spotlightInputRef = useRef<HTMLInputElement>(null);
    const snapshotInputRef = useRef<HTMLInputElement>(null);
    const thoughtTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const executionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        try {
            const storedHistory = localStorage.getItem(HISTORY_STORAGE_KEY);
            if (storedHistory) {
                const parsed = JSON.parse(storedHistory);
                if (Array.isArray(parsed)) {
                    setConversationHistory(parsed.slice(0, HISTORY_LIMIT));
                    return;
                }
            }

            setConversationHistory(MOCK_SAVED_CONVERSATIONS.slice(0, HISTORY_LIMIT));
        } catch {
            // Ignore malformed local storage data.
            setConversationHistory(MOCK_SAVED_CONVERSATIONS.slice(0, HISTORY_LIMIT));
        }
    }, []);

    useEffect(() => {
        try {
            localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(conversationHistory));
        } catch {
            // Ignore storage failures.
        }
    }, [conversationHistory]);

    useEffect(() => {
        if (stage === "idle") {
            spotlightInputRef.current?.focus();
        }
    }, [stage]);

    useEffect(() => {
        return () => {
            if (thoughtTimerRef.current) {
                clearInterval(thoughtTimerRef.current);
            }
            if (executionTimerRef.current) {
                clearTimeout(executionTimerRef.current);
            }
        };
    }, []);

    const debouncedSpotlightInput = useDebounce(spotlightInput, 220);
    const normalizedSpotlightInput = debouncedSpotlightInput.trim().toLowerCase();
    const rawSpotlightInput = spotlightInput.trim().toLowerCase();
    const isDebouncingSuggestions = rawSpotlightInput.length > 0 && rawSpotlightInput !== normalizedSpotlightInput;

    const filteredActions = useMemo(() => {
        if (!normalizedSpotlightInput) {
            return MOCK_ACTIONS;
        }

        return MOCK_ACTIONS.filter((action) => action.title.toLowerCase().includes(normalizedSpotlightInput));
    }, [normalizedSpotlightInput]);

    const filteredAgents = useMemo(() => {
        if (!normalizedSpotlightInput) {
            return MOCK_AGENTS;
        }

        return MOCK_AGENTS.filter((agent) => agent.title.toLowerCase().includes(normalizedSpotlightInput));
    }, [normalizedSpotlightInput]);

    const shouldShowSuggestions = rawSpotlightInput.length > 0;
    const visibleConversationHistory = useMemo(() => conversationHistory.slice(0, 2), [conversationHistory]);
    const spotlightContainerClass = isMaximized ? "max-w-6xl" : "max-w-4xl";
    const suggestionAreaHeightClass = isMaximized ? "max-h-[34rem]" : "max-h-[16rem]";
    const spotlightBodyHeightClass = isMaximized ? "min-h-[30rem]" : "min-h-[19rem]";
    const historyListHeightClass = isMaximized ? "h-[22rem] max-h-[22rem]" : "h-[12.5rem] max-h-[12.5rem]";

    const recordConversation = (query: string, response: string, category: string) => {
        const now = new Date();
        const nextSession: ConversationSession = {
            id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
            title: toConversationTitle(query),
            timestamp: now.toISOString(),
            preview: toConversationPreview(response, query),
            category,
            query,
            response,
        };

        setConversationHistory((current) => [nextSession, ...current].slice(0, HISTORY_LIMIT));
    };

    const resetFlow = () => {
        setStage("idle");
        setPlan(null);
        setPlanError(null);
        setRevisionInput("");
        setLastQuery("");
        setSelectedAgents([]);
        setContextRequest(null);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setVisibleThoughtCount(0);
        setStepStatuses([]);
        if (snapshotInputRef.current) {
            snapshotInputRef.current.value = "";
        }
    };

    const requestPlan = async (
        query: string,
        options?: { existingPlan?: AgentPlan; revisionInstructions?: string; snapshotDataUrl?: string | null }
    ): Promise<AgentResponse> => {
        const res = await fetch("/api/plan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                query,
                existingPlan: options?.existingPlan,
                revisionInstructions: options?.revisionInstructions,
                snapshotDataUrl: options?.snapshotDataUrl,
            }),
        });

        const data = await res.json();

        if (!res.ok || !data?.kind) {
            throw new Error(data?.error || "Failed to generate a plan");
        }

        return data as AgentResponse;
    };

    const revealThoughtsThenShowPlan = (thoughtCount: number) => {
        if (thoughtTimerRef.current) {
            clearInterval(thoughtTimerRef.current);
        }

        if (thoughtCount === 0) {
            setStage("plan");
            return;
        }

        let revealed = 0;
        thoughtTimerRef.current = setInterval(() => {
            revealed += 1;
            setVisibleThoughtCount(revealed);

            if (revealed >= thoughtCount) {
                if (thoughtTimerRef.current) {
                    clearInterval(thoughtTimerRef.current);
                    thoughtTimerRef.current = null;
                }
                setTimeout(() => setStage("plan"), 400);
            }
        }, 650);
    };

    const runPlanRequest = async (
        query: string,
        options?: { existingPlan?: AgentPlan; revisionInstructions?: string; snapshotDataUrl?: string | null }
    ) => {
        setPlanError(null);
        setVisibleThoughtCount(0);
        setStage("thinking");

        try {
            const response = await requestPlan(query, options);
            setSelectedAgents(response.selectedAgents);

            if (response.kind === "needs_context") {
                setPlan(null);
                setContextRequest(response.contextRequest);
                setVisibleThoughtCount(response.thoughts.length);
                setStage("context");
                return;
            }

            setContextRequest(null);
            setPlan(response);
            revealThoughtsThenShowPlan(response.thoughts.length);
        } catch (error) {
            setPlanError(error instanceof Error ? error.message : "Failed to generate a plan");
            setStage("plan");
        }
    };

    const handleSpotlightSubmit = async (event: React.FormEvent) => {
        event.preventDefault();

        const prompt = spotlightInput.trim();
        if (!prompt || stage === "thinking" || stage === "executing") {
            return;
        }

        setLastQuery(prompt);
        setSpotlightInput("");
        setPlan(null);
        setRevisionInput("");
        setSelectedAgents([]);
        setContextRequest(null);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        await runPlanRequest(prompt);
    };

    const handleRetryPlan = async () => {
        if (!lastQuery) {
            return;
        }

        await runPlanRequest(lastQuery);
    };

    const handleRequestChanges = async (event: React.FormEvent) => {
        event.preventDefault();

        const instructions = revisionInput.trim();
        if (!instructions || !plan || isRevising) {
            return;
        }

        setIsRevising(true);
        setPlanError(null);

        try {
            const response = await requestPlan(lastQuery, {
                existingPlan: plan,
                revisionInstructions: instructions,
                snapshotDataUrl,
            });

            if (response.kind === "needs_context") {
                setContextRequest(response.contextRequest);
                setSelectedAgents(response.selectedAgents);
                setVisibleThoughtCount(response.thoughts.length);
                setStage("context");
                return;
            }

            setPlan(response);
            setSelectedAgents(response.selectedAgents);
            setVisibleThoughtCount(response.thoughts.length);
            setRevisionInput("");
        } catch (error) {
            setPlanError(error instanceof Error ? error.message : "Failed to update the plan");
        } finally {
            setIsRevising(false);
        }
    };

    const handleSnapshotSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file || !lastQuery) {
            return;
        }

        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result === "string") {
                    resolve(reader.result);
                    return;
                }

                reject(new Error("Failed to read snapshot"));
            };
            reader.onerror = () => reject(new Error("Failed to read snapshot"));
            reader.readAsDataURL(file);
        });

        setSnapshotDataUrl(dataUrl);
        setSnapshotName(file.name);
        await runPlanRequest(lastQuery, { snapshotDataUrl: dataUrl });
    };

    const runExecutionStep = (steps: PlanStep[], index: number) => {
        if (index >= steps.length) {
            executionTimerRef.current = setTimeout(() => {
                setStage("done");
            }, 500);
            return;
        }

        setStepStatuses((current) => current.map((status, i) => (i === index ? "running" : status)));

        const duration = steps[index].tool === "generic" ? 900 : 1200;
        executionTimerRef.current = setTimeout(() => {
            setStepStatuses((current) => current.map((status, i) => (i === index ? "done" : status)));
            runExecutionStep(steps, index + 1);
        }, duration);
    };

    const handleApprovePlan = () => {
        if (!plan) {
            return;
        }

        setStepStatuses(plan.steps.map(() => "pending"));
        setStage("executing");
        runExecutionStep(plan.steps, 0);
    };

    const handleDiscardPlan = () => {
        resetFlow();
    };

    const handleFinishExecution = () => {
        if (plan) {
            const summary = `${plan.summary} Steps executed: ${plan.steps.map((step) => step.title).join(" -> ")}`;
            recordConversation(lastQuery, summary, "Plan executed");
        }

        resetFlow();
    };

    const stageLabel =
        stage === "thinking"
            ? "Thinking"
            : stage === "context"
                ? "Need context"
                : stage === "plan"
                    ? "Reviewing plan"
                    : stage === "executing"
                        ? "Executing plan"
                        : stage === "done"
                            ? "Completed"
                            : "Ready";

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 sm:px-6">
            <div className={`panel w-full overflow-hidden rounded-[2rem] transition-all duration-300 ${spotlightContainerClass}`}>
                <div className="border-b border-white/10 px-5 py-5 sm:px-7">
                    <div className="mb-3 flex items-center gap-2">
                        <span className="surface-pill">
                            <Sparkles className="h-3.5 w-3.5" />
                            Agent Spotlight
                        </span>
                        <span className="surface-pill">{stageLabel}</span>
                        <button
                            type="button"
                            onClick={() => setIsMaximized((current) => !current)}
                            className="surface-pill hover:border-[rgba(118,211,255,0.35)] hover:bg-[rgba(118,211,255,0.1)]"
                        >
                            {isMaximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                            {isMaximized ? "Compact" : "Max"}
                        </button>
                    </div>

                    <form onSubmit={handleSpotlightSubmit}>
                        <div className="surface-input flex items-center gap-3 rounded-[1.2rem] px-4 py-3">
                            <Search className="h-4.5 w-4.5 text-[#8fa4c3]" />
                            <input
                                ref={spotlightInputRef}
                                value={spotlightInput}
                                onChange={(event) => setSpotlightInput(event.target.value)}
                                placeholder="Ask the agent to investigate, explain, or act..."
                                className="min-w-0 flex-1 bg-transparent text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:var(--muted-foreground)] sm:text-base"
                                disabled={stage === "thinking" || stage === "executing"}
                            />
                            <span className="surface-pill">Enter</span>
                        </div>
                    </form>
                    <input
                        ref={snapshotInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleSnapshotSelection}
                    />
                </div>

                <div className="px-5 py-5 sm:px-7">
                    {stage === "idle" && (
                        !shouldShowSuggestions ? (
                            <div className={`surface-card rounded-[1.4rem] p-4 sm:p-5 ${spotlightBodyHeightClass}`}>
                                <ConversationHistory
                                    sessions={visibleConversationHistory}
                                    compact
                                    listHeightClassName={historyListHeightClass}
                                />
                            </div>
                        ) : (
                            <div className={`surface-card rounded-[1.4rem] p-4 sm:p-5 ${spotlightBodyHeightClass}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <h2 className="text-sm font-semibold text-[color:var(--foreground)]">Suggestions</h2>
                                    <span className="surface-pill">
                                        {isDebouncingSuggestions
                                            ? "Updating..."
                                            : `${filteredActions.length + filteredAgents.length} matches`}
                                    </span>
                                </div>

                                <div className={`custom-scrollbar mt-4 overflow-y-auto pr-1 transition-all duration-300 ${suggestionAreaHeightClass}`}>
                                    <div className="space-y-4">
                                        <div>
                                            <p className="surface-kicker">Actions</p>
                                            <div className="mt-2 grid gap-2">
                                                {filteredActions.map((action) => (
                                                    <button
                                                        key={action.title}
                                                        type="button"
                                                        onClick={() => setSpotlightInput(action.title)}
                                                        className="surface-row flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[color:var(--foreground)]"
                                                    >
                                                        <Wand2 className="h-4 w-4 text-[#8fa4c3]" />
                                                        <span>{action.title}</span>
                                                    </button>
                                                ))}
                                                {filteredActions.length === 0 && !isDebouncingSuggestions && (
                                                    <p className="rounded-xl border border-dashed border-white/10 bg-[rgba(8,15,26,0.45)] px-3 py-2 text-sm text-[color:var(--muted-foreground)]">
                                                        No matching actions.
                                                    </p>
                                                )}
                                            </div>
                                        </div>

                                        <div>
                                            <p className="surface-kicker">Agents</p>
                                            <div className="mt-2 grid gap-2">
                                                {filteredAgents.map((agent) => (
                                                    <button
                                                        key={agent.title}
                                                        type="button"
                                                        onClick={() => setSpotlightInput(agent.title)}
                                                        className="surface-row flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[color:var(--foreground)]"
                                                    >
                                                        {agent.title.includes("Debug") ? <Bot className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        {agent.title.includes("Testing") ? <TestTube className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        {agent.title.includes("Security") ? <Shield className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        {agent.title.includes("Documentation") ? <BookOpen className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        {agent.title.includes("Architecture") ? <Brain className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        {!agent.title.includes("Debug") && !agent.title.includes("Testing") && !agent.title.includes("Security") && !agent.title.includes("Documentation") && !agent.title.includes("Architecture") ? <Zap className="h-4 w-4 text-[#8fa4c3]" /> : null}
                                                        <span>{agent.title}</span>
                                                    </button>
                                                ))}
                                                {filteredAgents.length === 0 && !isDebouncingSuggestions && (
                                                    <p className="rounded-xl border border-dashed border-white/10 bg-[rgba(8,15,26,0.45)] px-3 py-2 text-sm text-[color:var(--muted-foreground)]">
                                                        No matching agents.
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )
                    )}

                    {stage === "thinking" && (
                        <div className={`surface-card rounded-[1.4rem] p-6 transition-all duration-300 ${spotlightBodyHeightClass}`}>
                            <div className="flex flex-col items-center text-center">
                                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-[#76d3ff]">
                                    <Loader2 className="h-5 w-5 animate-spin" />
                                </div>
                                <p className="mt-3 text-sm font-semibold text-[color:var(--foreground)]">Thinking through your request...</p>
                                <p className="mt-1 max-w-sm text-xs text-[color:var(--muted-foreground)]">
                                    Agent Spotlight is reasoning about your request before drafting a plan.
                                </p>
                            </div>

                            {selectedAgents.length > 0 && (
                                <div className="mt-4 flex flex-wrap justify-center gap-2">
                                    {selectedAgents.map((agent) => {
                                        const AgentIcon = getAgentIcon(agent);
                                        return (
                                            <span key={agent} className="surface-pill">
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent}
                                            </span>
                                        );
                                    })}
                                </div>
                            )}

                            {plan && plan.thoughts.length > 0 && (
                                <div className="mx-auto mt-5 w-full max-w-xl space-y-2">
                                    {plan.thoughts.slice(0, visibleThoughtCount).map((thought, index) => (
                                        <div
                                            key={index}
                                            className="animate-slide-up surface-row flex items-start gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[color:var(--muted-foreground)]"
                                        >
                                            <Brain className="mt-0.5 h-4 w-4 shrink-0 text-[#76d3ff]" />
                                            <span className="leading-6">{thought}</span>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {!plan && (
                                <div className="mt-5 flex items-center justify-center gap-1.5">
                                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#76d3ff] [animation-delay:-0.3s]" />
                                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#76d3ff] [animation-delay:-0.15s]" />
                                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#76d3ff]" />
                                </div>
                            )}
                        </div>
                    )}

                    {stage === "context" && (
                        <div className="surface-card rounded-[1.4rem] p-6 transition-all duration-300">
                            <div className="space-y-5">
                                <div className="text-center">
                                    <p className="surface-kicker">Extra context required</p>
                                    <h2 className="mt-1 text-lg font-semibold text-[color:var(--foreground)]">The agent needs a snapshot</h2>
                                    <p className="mt-2 text-sm leading-6 text-[color:var(--muted-foreground)]">
                                        {contextRequest ?? "Please share a snapshot so the agent can continue."}
                                    </p>
                                </div>

                                {selectedAgents.length > 0 && (
                                    <div className="flex flex-wrap justify-center gap-2">
                                        {selectedAgents.map((agent) => {
                                            const AgentIcon = getAgentIcon(agent);
                                            return (
                                                <span key={agent} className="surface-pill">
                                                    <AgentIcon className="h-3.5 w-3.5" />
                                                    {agent}
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}

                                {snapshotName && (
                                    <div className="rounded-xl border border-white/10 bg-[rgba(8,15,26,0.4)] px-4 py-3 text-sm text-[color:var(--muted-foreground)]">
                                        Selected snapshot: <span className="text-[color:var(--foreground)]">{snapshotName}</span>
                                    </div>
                                )}

                                <div className="flex flex-wrap items-center justify-center gap-3">
                                    <button
                                        type="button"
                                        onClick={() => snapshotInputRef.current?.click()}
                                        className="surface-button"
                                    >
                                        <FileText className="h-4 w-4" />
                                        Select snapshot
                                    </button>
                                    <button type="button" onClick={handleDiscardPlan} className="surface-pill">
                                        Cancel
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {stage === "plan" && (
                        <div className="surface-card custom-scrollbar max-h-[70vh] overflow-y-auto rounded-[1.4rem] p-5 transition-all duration-300 sm:p-6">
                            {planError ? (
                                <div className="space-y-4">
                                    <div className="flex items-start gap-3 rounded-xl border border-[rgba(248,113,113,0.3)] bg-[rgba(248,113,113,0.08)] px-4 py-3 text-sm text-[rgb(254,202,202)]">
                                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                        <div className="min-w-0">
                                            <p className="font-medium">Plan generation failed</p>
                                            <p className="mt-1 text-[rgba(254,226,226,0.92)]">{planError}</p>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <button type="button" onClick={handleRetryPlan} className="surface-button">
                                            Try again
                                        </button>
                                        <button type="button" onClick={handleDiscardPlan} className="surface-pill">
                                            Discard
                                        </button>
                                    </div>
                                </div>
                            ) : plan ? (
                                <div className="space-y-5">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="surface-kicker">Proposed plan</p>
                                            <h2 className="mt-1 text-lg font-semibold text-[color:var(--foreground)]">{plan.title}</h2>
                                            <p className="mt-2 text-sm leading-6 text-[color:var(--muted-foreground)]">{plan.summary}</p>
                                        </div>
                                        <span className="surface-pill shrink-0">{plan.steps.length} steps</span>
                                    </div>

                                    {selectedAgents.length > 0 && (
                                        <div className="flex flex-wrap gap-2">
                                            {selectedAgents.map((agent) => {
                                                const AgentIcon = getAgentIcon(agent);
                                                return (
                                                    <span key={agent} className="surface-pill">
                                                        <AgentIcon className="h-3.5 w-3.5" />
                                                        {agent}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {plan.thoughts.length > 0 && (
                                        <details className="group rounded-xl border border-white/10 bg-[rgba(8,15,26,0.4)] px-3 py-2.5">
                                            <summary className="cursor-pointer text-xs font-medium text-[color:var(--muted-foreground)] transition-colors group-hover:text-[color:var(--foreground)]">
                                                Agent reasoning
                                            </summary>
                                            <div className="mt-2 space-y-1.5">
                                                {plan.thoughts.map((thought, index) => (
                                                    <p key={index} className="text-xs leading-5 text-[color:var(--muted-foreground)]">
                                                        {thought}
                                                    </p>
                                                ))}
                                            </div>
                                        </details>
                                    )}

                                    <ol className="space-y-2">
                                        {plan.steps.map((step, index) => {
                                            const meta = TOOL_META[step.tool];
                                            const ToolIcon = meta.icon;
                                            return (
                                                <li key={index} className="surface-row flex items-start gap-3 rounded-xl px-3 py-2.5 text-sm text-[color:var(--foreground)]">
                                                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[rgba(118,211,255,0.16)] text-xs font-semibold text-[#76d3ff]">
                                                        {index + 1}
                                                    </span>
                                                    <span className="min-w-0 flex-1 leading-6">{step.title}</span>
                                                    <span className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${meta.accentClass}`}>
                                                        <ToolIcon className="h-3.5 w-3.5" />
                                                        {meta.label}
                                                    </span>
                                                </li>
                                            );
                                        })}
                                    </ol>

                                    <div className="space-y-3 border-t border-white/10 pt-4">
                                        <form onSubmit={handleRequestChanges} className="flex flex-col gap-2 sm:flex-row">
                                            <input
                                                value={revisionInput}
                                                onChange={(event) => setRevisionInput(event.target.value)}
                                                placeholder="Ask for changes to this plan..."
                                                className="surface-input min-w-0 flex-1 rounded-xl px-3 py-2.5 text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:var(--muted-foreground)]"
                                                disabled={isRevising}
                                            />
                                            <button
                                                type="submit"
                                                className="surface-pill disabled:opacity-50"
                                                disabled={isRevising || !revisionInput.trim()}
                                            >
                                                {isRevising ? "Updating..." : "Update plan"}
                                            </button>
                                        </form>

                                        <div className="flex flex-wrap items-center justify-end gap-2">
                                            <button type="button" onClick={handleApprovePlan} className="surface-button">
                                                Approve plan
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    )}

                    {stage === "executing" && plan && (
                        <div className="surface-card custom-scrollbar max-h-[70vh] overflow-y-auto rounded-[1.4rem] p-5 transition-all duration-300 sm:p-6">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="surface-kicker">Executing plan</p>
                                    <h2 className="mt-1 text-lg font-semibold text-[color:var(--foreground)]">{plan.title}</h2>
                                </div>
                                <span className="surface-pill shrink-0">
                                    {stepStatuses.filter((status) => status === "done").length}/{plan.steps.length} done
                                </span>
                            </div>

                            {selectedAgents.length > 0 && (
                                <div className="mt-4 flex flex-wrap gap-2">
                                    {selectedAgents.map((agent) => {
                                        const AgentIcon = getAgentIcon(agent);
                                        return (
                                            <span key={agent} className="surface-pill">
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent}
                                            </span>
                                        );
                                    })}
                                </div>
                            )}

                            <ol className="mt-4 space-y-2">
                                {plan.steps.map((step, index) => {
                                    const meta = TOOL_META[step.tool];
                                    const ToolIcon = meta.icon;
                                    const status = stepStatuses[index] ?? "pending";

                                    return (
                                        <li
                                            key={index}
                                            className={`surface-row flex items-start gap-3 rounded-xl px-3 py-2.5 text-sm text-[color:var(--foreground)] transition-all duration-300 ${status === "running" ? "border-[rgba(118,211,255,0.35)]" : ""
                                                }`}
                                        >
                                            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                                                {status === "done" ? (
                                                    <CheckCircle2 className="h-5 w-5 text-[#4ade80]" />
                                                ) : status === "running" ? (
                                                    <Loader2 className="h-5 w-5 animate-spin text-[#76d3ff]" />
                                                ) : (
                                                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/5 text-xs font-semibold text-[color:var(--muted-foreground)]">
                                                        {index + 1}
                                                    </span>
                                                )}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="leading-6">{step.title}</span>
                                                    <span className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${meta.accentClass}`}>
                                                        <ToolIcon className="h-3.5 w-3.5" />
                                                        {meta.label}
                                                    </span>
                                                </div>
                                                {status === "running" && (
                                                    <p className="mt-1 text-xs text-[#76d3ff]">{meta.activity}...</p>
                                                )}
                                                {status === "done" && (
                                                    <p className="mt-1 text-xs text-[color:var(--muted-foreground)]">Done</p>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>
                        </div>
                    )}

                    {stage === "done" && plan && (
                        <div className={`surface-card rounded-[1.4rem] p-6 transition-all duration-300 ${spotlightBodyHeightClass}`}>
                            <div className="flex flex-col items-center text-center">
                                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[rgba(74,222,128,0.35)] bg-[rgba(74,222,128,0.12)] text-[#4ade80]">
                                    <CheckCircle2 className="h-6 w-6" />
                                </div>
                                <p className="mt-3 text-sm font-semibold text-[color:var(--foreground)]">Plan executed successfully</p>
                                <p className="mt-1 max-w-sm text-xs text-[color:var(--muted-foreground)]">{plan.title}</p>
                            </div>

                            {selectedAgents.length > 0 && (
                                <div className="mt-4 flex flex-wrap justify-center gap-2">
                                    {selectedAgents.map((agent) => {
                                        const AgentIcon = getAgentIcon(agent);
                                        return (
                                            <span key={agent} className="surface-pill">
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent}
                                            </span>
                                        );
                                    })}
                                </div>
                            )}

                            <div className="mx-auto mt-5 w-full max-w-xl space-y-2">
                                {plan.steps.map((step, index) => {
                                    const meta = TOOL_META[step.tool];
                                    const ToolIcon = meta.icon;
                                    return (
                                        <div key={index} className="surface-row flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[color:var(--foreground)]">
                                            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ade80]" />
                                            <span className="min-w-0 flex-1 leading-6">{step.title}</span>
                                            <span className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${meta.accentClass}`}>
                                                <ToolIcon className="h-3.5 w-3.5" />
                                                {meta.label}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>

                            <div className="mt-5 flex justify-center">
                                <button type="button" onClick={handleFinishExecution} className="surface-button">
                                    Done
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
