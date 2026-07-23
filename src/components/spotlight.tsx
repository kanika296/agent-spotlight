"use client";

import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    AlertTriangle,
    Bot,
    Brain,
    BookOpen,
    Camera,
    CheckCircle2,
    Cloud,
    FileText,
    Github,
    Loader2,
    Maximize2,
    MessageSquare,
    Minimize2,
    Search,
    Shield,
    Slack,
    Sparkles,
    Terminal,
    TestTube,
    Ticket,
    Users,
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

interface AgentAssignment {
    name: AgentName;
    description: string;
}

type PlanTool = "jira" | "github" | "slack" | "terminal" | "docs" | "generic";

interface PlanStep {
    title: string;
    tool: PlanTool;
}

interface AgentPlan {
    selectedAgents: AgentAssignment[];
    title: string;
    summary: string;
    thoughts: string[];
    steps: PlanStep[];
}

interface ContextRequest {
    selectedAgents: AgentAssignment[];
    thoughts: string[];
    contextRequest: string;
    contextQuestions: string[];
}

type AgentResponse =
    | ({ kind: "plan_ready" } & AgentPlan)
    | ({ kind: "needs_context" } & ContextRequest);

type Stage = "idle" | "thinking" | "context" | "plan" | "executing" | "done";
type StepStatus = "pending" | "running" | "done";

interface ExecutionSummary {
    created: string[];
    completed: string[];
    details: { label: string; value: string }[];
}

const MIN_THINKING_MS = 10000;
const THOUGHT_REVEAL_INTERVAL_MS = 900;
const THOUGHT_REVEAL_SETTLE_MS = 800;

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

// Phrases that suggest the user wants the agent to look at the current screen
// contents before acting (e.g. "capture the screen and solve the problem shown").
const SCREENSHOT_TRIGGER_PATTERNS: RegExp[] = [
    /capture (the |my )?screen/i,
    /take a screenshot/i,
    /screenshot (of|this|the)/i,
    /what('?s| is) on( my)? screen/i,
    /(solve|fix|debug) .*(shown|on( the| my)? screen)/i,
    /problem on (the|my) screen/i,
    /error on (the|my) screen/i,
    /(look at|check|see) (my|the) screen/i,
];

const containsScreenshotTrigger = (text: string) =>
    SCREENSHOT_TRIGGER_PATTERNS.some((pattern) => pattern.test(text));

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

interface LocalAgent {
    name: string;
    description: string;
    icon: typeof Ticket;
    accentClass: string;
}

const LOCAL_AGENTS: LocalAgent[] = [
    {
        name: "Jira Agent",
        description: "Creates and updates Jira issues to track work and incidents.",
        icon: Ticket,
        accentClass: "text-[#2684ff] bg-[rgba(38,132,255,0.14)]",
    },
    {
        name: "Teams Agent",
        description: "Sends updates and notifications to Microsoft Teams channels.",
        icon: MessageSquare,
        accentClass: "text-[#6264a7] bg-[rgba(98,100,167,0.14)]",
    },
    {
        name: "OpenShift Agent",
        description: "Manages deployments, pods, and rollouts on OpenShift clusters.",
        icon: Cloud,
        accentClass: "text-[#ee0000] bg-[rgba(238,0,0,0.14)]",
    },
    {
        name: "GitHub Agent",
        description: "Opens pull requests and manages repository changes.",
        icon: Github,
        accentClass: "text-[color:var(--foreground)] bg-white/10",
    },
    {
        name: "Slack Agent",
        description: "Posts messages and alerts to Slack channels.",
        icon: Slack,
        accentClass: "text-[#36c5ab] bg-[rgba(54,197,171,0.14)]",
    },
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const buildExecutionSummary = (plan: AgentPlan, agents: AgentAssignment[]): ExecutionSummary => {
    const created: string[] = [];
    const completed = plan.steps.map((step) => step.title);
    const details: { label: string; value: string }[] = [];
    const stamp = Date.now().toString().slice(-6);
    const jiraId = `AGT-${stamp}`;
    const incidentNumber = `INC-2026-${stamp}`;

    if (plan.steps.some((step) => step.tool === "jira")) {
        created.push("Created/updated Jira issue(s) for tracking and resolution");
        details.push({ label: "Jira ID", value: jiraId });
    }
    details.push({ label: "Incident Number", value: incidentNumber });
    if (plan.steps.some((step) => step.tool === "github")) {
        created.push("Created/updated GitHub work items (branches/PR changes)");
        details.push({ label: "GitHub Ref", value: `PR-${stamp}` });
    }
    if (plan.steps.some((step) => step.tool === "docs")) {
        created.push("Created/updated technical documentation artifacts");
        details.push({ label: "Documentation Set", value: `DOC-${stamp}` });
    }
    if (plan.steps.some((step) => step.tool === "slack")) {
        created.push("Created stakeholder communication updates in Slack");
        details.push({ label: "Slack Thread", value: `SLK-${stamp}` });
    }
    if (created.length === 0) {
        created.push("Created an execution trail for all approved plan steps");
        details.push({ label: "Execution Run", value: `RUN-${stamp}` });
    }

    for (const agent of agents) {
        details.push({ label: agent.name, value: agent.description });
    }

    return { created, completed, details };
};

const getAgentIcon = (agentName: AgentName) => {
    if (agentName === "Debug Agent") {
        return Bot;
    }

    if (agentName === "Testing Agent") {
        return TestTube;
    }

    if (agentName === "Security Agent") {
        return Shield;
    }

    if (agentName === "Documentation Agent") {
        return BookOpen;
    }

    return Brain;
};

const getPrimaryAgentForTool = (tool: PlanTool, agents: AgentAssignment[]): AgentAssignment | null => {
    if (agents.length === 0) {
        return null;
    }

    const toolToAgent: Partial<Record<PlanTool, AgentName>> = {
        terminal: "Debug Agent",
        docs: "Documentation Agent",
        jira: "Architecture Agent",
    };

    const preferred = toolToAgent[tool];
    if (!preferred) {
        return agents[0];
    }

    return agents.find((agent) => agent.name === preferred) ?? agents[0];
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
    const [selectedAgents, setSelectedAgents] = useState<AgentAssignment[]>([]);
    const [contextRequest, setContextRequest] = useState<string | null>(null);
    const [contextQuestions, setContextQuestions] = useState<string[]>([]);
    const [contextAnswers, setContextAnswers] = useState<string[]>([]);
    const [snapshotDataUrl, setSnapshotDataUrl] = useState<string | null>(null);
    const [snapshotName, setSnapshotName] = useState<string | null>(null);
    const [captureError, setCaptureError] = useState<string | null>(null);
    const [isCapturing, setIsCapturing] = useState(false);
    const [visibleThoughtCount, setVisibleThoughtCount] = useState(0);
    const [stepStatuses, setStepStatuses] = useState<StepStatus[]>([]);
    const [executionSummary, setExecutionSummary] = useState<ExecutionSummary | null>(null);
    const [nextPromptInput, setNextPromptInput] = useState("");
    const [awaitingCaptureConfirm, setAwaitingCaptureConfirm] = useState<string | null>(null);
    const [isSnapshotPreviewOpen, setIsSnapshotPreviewOpen] = useState(false);
    const [showLocalAgents, setShowLocalAgents] = useState(false);

    const spotlightInputRef = useRef<HTMLInputElement>(null);
    const thoughtTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const executionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const requestRunRef = useRef(0);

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
        } else {
            setShowLocalAgents(false);
        }
    }, [stage]);

    useEffect(() => {
        if (stage !== "idle") {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === "a") {
                event.preventDefault();
                setShowLocalAgents((current) => !current);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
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
        requestRunRef.current += 1;
        setStage("idle");
        setPlan(null);
        setPlanError(null);
        setRevisionInput("");
        setLastQuery("");
        setSelectedAgents([]);
        setContextRequest(null);
        setContextQuestions([]);
        setContextAnswers([]);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setCaptureError(null);
        setIsCapturing(false);
        setVisibleThoughtCount(0);
        setStepStatuses([]);
        setExecutionSummary(null);
        setNextPromptInput("");
        setAwaitingCaptureConfirm(null);
        setIsSnapshotPreviewOpen(false);
        if (thoughtTimerRef.current) {
            clearInterval(thoughtTimerRef.current);
            thoughtTimerRef.current = null;
        }
        if (executionTimerRef.current) {
            clearTimeout(executionTimerRef.current);
            executionTimerRef.current = null;
        }
    };

    const requestPlan = async (
        query: string,
        options?: {
            existingPlan?: AgentPlan;
            revisionInstructions?: string;
            snapshotDataUrl?: string | null;
            contextAnswers?: string[];
        }
    ): Promise<AgentResponse> => {
        const res = await fetch("/api/plan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                query,
                existingPlan: options?.existingPlan,
                revisionInstructions: options?.revisionInstructions,
                snapshotDataUrl: options?.snapshotDataUrl,
                contextAnswers: options?.contextAnswers,
            }),
        });

        const data = await res.json();

        if (!res.ok || !data?.kind) {
            throw new Error(data?.error || "Failed to generate a plan");
        }

        return data as AgentResponse;
    };

    const revealThoughts = (thoughtCount: number, requestId: number): Promise<void> => {
        return new Promise((resolve) => {
            if (thoughtTimerRef.current) {
                clearInterval(thoughtTimerRef.current);
            }

            if (thoughtCount === 0) {
                resolve();
                return;
            }

            let revealed = 0;
            thoughtTimerRef.current = setInterval(() => {
                if (requestId !== requestRunRef.current) {
                    if (thoughtTimerRef.current) {
                        clearInterval(thoughtTimerRef.current);
                        thoughtTimerRef.current = null;
                    }
                    resolve();
                    return;
                }

                revealed += 1;
                setVisibleThoughtCount(revealed);

                if (revealed >= thoughtCount) {
                    if (thoughtTimerRef.current) {
                        clearInterval(thoughtTimerRef.current);
                        thoughtTimerRef.current = null;
                    }
                    setTimeout(() => resolve(), THOUGHT_REVEAL_SETTLE_MS);
                }
            }, THOUGHT_REVEAL_INTERVAL_MS);
        });
    };

    const runPlanRequest = async (
        query: string,
        options?: {
            existingPlan?: AgentPlan;
            revisionInstructions?: string;
            snapshotDataUrl?: string | null;
            contextAnswers?: string[];
        }
    ) => {
        const requestId = ++requestRunRef.current;
        const startedAt = Date.now();
        setPlanError(null);
        setCaptureError(null);
        setVisibleThoughtCount(0);
        setStage("thinking");

        try {
            const response = await requestPlan(query, options);
            if (requestId !== requestRunRef.current) {
                return;
            }

            setSelectedAgents(response.selectedAgents);

            const revealPromise =
                response.kind === "plan_ready" ? (() => {
                    setPlan(response);
                    return revealThoughts(response.thoughts.length, requestId);
                })() : Promise.resolve();

            const remaining = Math.max(0, MIN_THINKING_MS - (Date.now() - startedAt));
            await Promise.all([remaining > 0 ? sleep(remaining) : Promise.resolve(), revealPromise]);

            if (requestId !== requestRunRef.current) {
                return;
            }

            if (response.kind === "needs_context") {
                setPlan(null);
                setContextRequest(response.contextRequest);
                setContextQuestions(response.contextQuestions);
                setContextAnswers(response.contextQuestions.map(() => ""));
                setVisibleThoughtCount(response.thoughts.length);
                setStage("context");
                return;
            }

            setContextRequest(null);
            setContextQuestions([]);
            setContextAnswers([]);
            setStage("plan");
        } catch (error) {
            if (requestId !== requestRunRef.current) {
                return;
            }

            const remaining = Math.max(0, MIN_THINKING_MS - (Date.now() - startedAt));
            if (remaining > 0) {
                await sleep(remaining);
            }

            if (requestId !== requestRunRef.current) {
                return;
            }

            setPlanError(error instanceof Error ? error.message : "Failed to generate a plan");
            setStage("plan");
        }
    };

    const handleSpotlightSubmit = async (event: React.FormEvent) => {
        event.preventDefault();

        const prompt = spotlightInput.trim();
        if (!prompt || stage === "thinking" || stage === "executing" || awaitingCaptureConfirm) {
            return;
        }

        if (containsScreenshotTrigger(prompt)) {
            setSpotlightInput("");
            setCaptureError(null);
            setAwaitingCaptureConfirm(prompt);
            return;
        }

        setLastQuery(prompt);
        setSpotlightInput("");
        setPlan(null);
        setRevisionInput("");
        setSelectedAgents([]);
        setContextRequest(null);
        setContextQuestions([]);
        setContextAnswers([]);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setCaptureError(null);
        setExecutionSummary(null);
        await runPlanRequest(prompt);
    };

    const handleConfirmScreenCapture = async () => {
        const query = awaitingCaptureConfirm;
        if (!query || isCapturing) {
            return;
        }

        setIsCapturing(true);
        setCaptureError(null);

        try {
            const result = await invoke<{ dataUrl: string; label: string }>("capture_full_screen");

            setAwaitingCaptureConfirm(null);
            setLastQuery(query);
            setPlan(null);
            setRevisionInput("");
            setSelectedAgents([]);
            setContextRequest(null);
            setContextQuestions([]);
            setContextAnswers([]);
            setSnapshotDataUrl(result.dataUrl);
            setSnapshotName(`Full screen (${result.label})`);
            setExecutionSummary(null);
            await runPlanRequest(query, { snapshotDataUrl: result.dataUrl });
        } catch (error) {
            setCaptureError(error instanceof Error ? error.message : "Failed to capture the screen");
        } finally {
            setIsCapturing(false);
        }
    };

    const handleSkipScreenCapture = async () => {
        const query = awaitingCaptureConfirm;
        if (!query) {
            return;
        }

        setAwaitingCaptureConfirm(null);
        setLastQuery(query);
        setPlan(null);
        setRevisionInput("");
        setSelectedAgents([]);
        setContextRequest(null);
        setContextQuestions([]);
        setContextAnswers([]);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setCaptureError(null);
        setExecutionSummary(null);
        await runPlanRequest(query);
    };

    const handleCancelScreenCapture = () => {
        setAwaitingCaptureConfirm(null);
        setCaptureError(null);
    };

    const handleClearSnapshot = () => {
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setIsSnapshotPreviewOpen(false);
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
            setRevisionInput("");
            await runPlanRequest(lastQuery, {
                existingPlan: plan,
                revisionInstructions: instructions,
                snapshotDataUrl,
                contextAnswers,
            });
        } catch (error) {
            setPlanError(error instanceof Error ? error.message : "Failed to update the plan");
        } finally {
            setIsRevising(false);
        }
    };

    const handleCaptureScreenArea = useCallback(async () => {
        if (!lastQuery || isCapturing) {
            return;
        }

        setIsCapturing(true);
        setCaptureError(null);

        try {
            // Simulates the OS-level Ctrl+Shift+P screenshot shortcut, then Ctrl+V to
            // paste the resulting clipboard image back into this window, where the
            // paste listener below picks it up as the snapshot.
            await invoke("simulate_capture_and_paste");
        } catch (error) {
            setCaptureError(error instanceof Error ? error.message : "Failed to capture the selected screen area");
        } finally {
            setIsCapturing(false);
        }
    }, [lastQuery, isCapturing]);

    const handlePastedSnapshot = useCallback((dataUrl: string) => {
        setSnapshotDataUrl(dataUrl);
        setSnapshotName("Pasted image");
        setCaptureError(null);
    }, []);

    useEffect(() => {
        if (stage !== "context") {
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "p") {
                event.preventDefault();
                handleCaptureScreenArea();
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [stage, handleCaptureScreenArea]);

    useEffect(() => {
        if (stage !== "context") {
            return;
        }

        const handlePaste = (event: ClipboardEvent) => {
            const items = event.clipboardData?.items;
            if (!items) {
                return;
            }

            for (const item of items) {
                if (!item.type.startsWith("image/")) {
                    continue;
                }

                const file = item.getAsFile();
                if (!file) {
                    continue;
                }

                event.preventDefault();
                const reader = new FileReader();
                reader.onload = () => {
                    if (typeof reader.result === "string") {
                        handlePastedSnapshot(reader.result);
                    }
                };
                reader.readAsDataURL(file);
                break;
            }
        };

        window.addEventListener("paste", handlePaste);
        return () => window.removeEventListener("paste", handlePaste);
    }, [stage, handlePastedSnapshot]);

    const handleContextAnswerChange = (index: number, value: string) => {
        setContextAnswers((current) => current.map((answer, answerIndex) => (answerIndex === index ? value : answer)));
    };

    const handleContextSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!lastQuery || isCapturing) {
            return;
        }

        await runPlanRequest(lastQuery, {
            snapshotDataUrl,
            contextAnswers,
        });
    };

    const runExecutionStep = (steps: PlanStep[], index: number) => {
        if (index >= steps.length) {
            executionTimerRef.current = setTimeout(() => {
                if (plan) {
                    setExecutionSummary(buildExecutionSummary(plan, selectedAgents));
                }
                setStage("done");
            }, 1000);
            return;
        }

        setStepStatuses((current) => current.map((status, i) => (i === index ? "running" : status)));

        const durationByTool: Record<PlanTool, number> = {
            jira: 4200,
            github: 3600,
            slack: 2500,
            terminal: 3400,
            docs: 2800,
            generic: 2600,
        };
        const duration = durationByTool[steps[index].tool];
        executionTimerRef.current = setTimeout(() => {
            setStepStatuses((current) => current.map((status, i) => (i === index ? "done" : status)));
            runExecutionStep(steps, index + 1);
        }, duration);
    };

    const handleApprovePlan = () => {
        if (!plan) {
            return;
        }

        requestRunRef.current += 1;
        setStepStatuses(plan.steps.map(() => "pending"));
        setExecutionSummary(null);
        setStage("executing");
        runExecutionStep(plan.steps, 0);
    };

    const handleDiscardPlan = () => {
        resetFlow();
    };

    const handleFinishExecution = () => {
        if (plan) {
            const createdSummary = executionSummary?.created.join("; ") ?? "Execution artifacts created.";
            const completedSummary = executionSummary?.completed.join(" -> ") ?? plan.steps.map((step) => step.title).join(" -> ");
            const detailsSummary = executionSummary?.details.map((detail) => `${detail.label}: ${detail.value}`).join("; ") ?? "No additional execution details.";
            const summary = `${plan.summary} Created: ${createdSummary}. Completed: ${completedSummary}. Details: ${detailsSummary}.`;
            recordConversation(lastQuery, summary, "Plan executed");
        }

        resetFlow();
    };

    const handleNextPromptSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        const prompt = nextPromptInput.trim();
        if (!prompt) {
            return;
        }

        setNextPromptInput("");
        setSpotlightInput("");
        setPlan(null);
        setRevisionInput("");
        setSelectedAgents([]);
        setContextRequest(null);
        setContextQuestions([]);
        setContextAnswers([]);
        setSnapshotDataUrl(null);
        setSnapshotName(null);
        setCaptureError(null);
        setExecutionSummary(null);
        setLastQuery(prompt);
        await runPlanRequest(prompt);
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
                        <span className="surface-pill">{stageLabel}</span>
                        {snapshotDataUrl && (
                            <button
                                type="button"
                                onClick={() => setIsSnapshotPreviewOpen(true)}
                                className="surface-pill items-center gap-2 pl-1.5 hover:border-[rgba(118,211,255,0.35)] hover:bg-[rgba(118,211,255,0.1)]"
                                title="View captured screenshot"
                            >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                    src={snapshotDataUrl}
                                    alt="Captured screenshot thumbnail"
                                    className="h-4.5 w-4.5 rounded object-cover"
                                />
                                {snapshotName ?? "Screenshot attached"}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => setShowLocalAgents((current) => !current)}
                            className={`surface-pill hover:border-[rgba(118,211,255,0.35)] hover:bg-[rgba(118,211,255,0.1)] ${showLocalAgents ? "border-[rgba(118,211,255,0.35)] bg-[rgba(118,211,255,0.1)]" : ""}`}
                            title="Show local agents (Ctrl+A)"
                        >
                            <Users className="h-3.5 w-3.5" />
                            Agents
                        </button>
                        <button
                            type="button"
                            onClick={() => setIsMaximized((current) => !current)}
                            className="surface-pill hover:border-[rgba(118,211,255,0.35)] hover:bg-[rgba(118,211,255,0.1)]"
                        >
                            {isMaximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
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
                                disabled={stage === "thinking" || stage === "executing" || isCapturing || !!awaitingCaptureConfirm}
                            />
                            <span className="surface-pill">Enter</span>
                        </div>
                    </form>
                </div>

                <div className="px-5 py-5 sm:px-7">
                    {awaitingCaptureConfirm && (
                        <div className={`surface-card rounded-[1.4rem] p-5 sm:p-6 ${spotlightBodyHeightClass}`}>
                            <div className="flex items-start gap-3">
                                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[rgba(118,211,255,0.35)] bg-[rgba(118,211,255,0.12)] text-[#76d3ff]">
                                    <Camera className="h-5 w-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold text-[color:var(--foreground)]">Capture your screen for context?</p>
                                    <p className="mt-1 text-xs leading-5 text-[color:var(--muted-foreground)]">
                                        It looks like this needs to see what&apos;s currently on your screen. Agent Spotlight will hide itself,
                                        take a screenshot, then reopen automatically with the image attached.
                                    </p>
                                    <div className="mt-3 rounded-xl border border-white/10 bg-[rgba(8,15,26,0.45)] px-3 py-2 text-xs text-[color:var(--muted-foreground)]">
                                        &ldquo;{awaitingCaptureConfirm}&rdquo;
                                    </div>
                                    {captureError && (
                                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-[rgba(248,113,113,0.3)] bg-[rgba(248,113,113,0.08)] px-3 py-2 text-xs text-[rgb(254,202,202)]">
                                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                            <span>{captureError}</span>
                                        </div>
                                    )}
                                    <div className="mt-4 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={handleConfirmScreenCapture}
                                            disabled={isCapturing}
                                            className="surface-button inline-flex items-center gap-2"
                                        >
                                            {isCapturing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                                            {isCapturing ? "Capturing..." : "Capture screen"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleSkipScreenCapture}
                                            disabled={isCapturing}
                                            className="surface-pill hover:border-white/20"
                                        >
                                            Continue without screenshot
                                        </button>
                                        <button
                                            type="button"
                                            onClick={handleCancelScreenCapture}
                                            disabled={isCapturing}
                                            className="surface-pill hover:border-white/20"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    {!awaitingCaptureConfirm && stage === "idle" && (
                        !shouldShowSuggestions ? (
                            showLocalAgents ? (
                                <div className={`surface-card custom-scrollbar overflow-y-auto rounded-[1.4rem] p-4 sm:p-5 ${spotlightBodyHeightClass}`}>
                                    <div className="flex items-center justify-between gap-2">
                                        <h2 className="text-sm font-semibold text-[color:var(--foreground)]">Local agents</h2>
                                        <span className="surface-pill">{LOCAL_AGENTS.length} available</span>
                                    </div>
                                    <div className="mt-4 grid gap-2">
                                        {LOCAL_AGENTS.map((agent) => {
                                            const AgentIcon = agent.icon;
                                            return (
                                                <div
                                                    key={agent.name}
                                                    className="surface-row flex items-start gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[color:var(--foreground)]"
                                                >
                                                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${agent.accentClass}`}>
                                                        <AgentIcon className="h-4 w-4" />
                                                    </span>
                                                    <div className="min-w-0">
                                                        <p className="font-medium leading-5">{agent.name}</p>
                                                        <p className="mt-0.5 text-xs leading-5 text-[color:var(--muted-foreground)]">{agent.description}</p>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            ) : (
                                <div className={`surface-card rounded-[1.4rem] p-4 sm:p-5 ${spotlightBodyHeightClass}`}>
                                    <ConversationHistory
                                        sessions={visibleConversationHistory}
                                        compact
                                        listHeightClassName={historyListHeightClass}
                                    />
                                </div>
                            )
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
                        <div className={`surface-card custom-scrollbar max-h-[70vh] overflow-y-auto rounded-[1.4rem] p-6 transition-all duration-300 ${spotlightBodyHeightClass}`}>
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
                                        const AgentIcon = getAgentIcon(agent.name);
                                        return (
                                            <span key={agent.name} className="surface-pill" title={agent.description}>
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent.name}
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
                        <div className="surface-card custom-scrollbar max-h-[70vh] overflow-y-auto rounded-[1.4rem] p-6 transition-all duration-300">
                            <div className="space-y-5">
                                <div className="text-center">
                                    <p className="surface-kicker">Extra context required</p>
                                    <h2 className="mt-1 text-lg font-semibold text-[color:var(--foreground)]">The agent needs a screen capture</h2>
                                    <p className="mt-2 text-sm leading-6 text-[color:var(--muted-foreground)]">
                                        {contextRequest ?? "Please capture a portion of the screen so the agent can continue."}
                                    </p>
                                </div>

                                {selectedAgents.length > 0 && (
                                    <div className="flex flex-wrap justify-center gap-2">
                                        {selectedAgents.map((agent) => {
                                            const AgentIcon = getAgentIcon(agent.name);
                                            return (
                                                <span key={agent.name} className="surface-pill" title={agent.description}>
                                                    <AgentIcon className="h-3.5 w-3.5" />
                                                    {agent.name}
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}

                                {snapshotDataUrl && (
                                    <button
                                        type="button"
                                        onClick={() => setIsSnapshotPreviewOpen(true)}
                                        className="group block w-full overflow-hidden rounded-xl border border-white/10 bg-[rgba(8,15,26,0.4)] text-left"
                                    >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={snapshotDataUrl}
                                            alt="Captured screenshot preview"
                                            className="max-h-56 w-full object-contain transition-opacity group-hover:opacity-90"
                                        />
                                        <div className="flex items-center justify-between gap-2 border-t border-white/10 px-4 py-2 text-xs text-[color:var(--muted-foreground)]">
                                            <span>
                                                Latest capture source: <span className="text-[color:var(--foreground)]">{snapshotName}</span>
                                            </span>
                                            <span className="text-[#76d3ff]">View full size</span>
                                        </div>
                                    </button>
                                )}

                                {captureError && (
                                    <div className="rounded-xl border border-[rgba(248,113,113,0.3)] bg-[rgba(248,113,113,0.08)] px-4 py-3 text-sm text-[rgb(254,202,202)]">
                                        {captureError}
                                    </div>
                                )}

                                <p className="text-center text-xs text-[color:var(--muted-foreground)]">
                                    Agent reasoning stays active for at least 20 seconds to mimic real autonomous analysis.
                                </p>

                                <p className="text-center text-xs text-[color:var(--muted-foreground)]">
                                    Tip: press <span className="text-[color:var(--foreground)]">Ctrl+Shift+P</span> to capture the screen, then <span className="text-[color:var(--foreground)]">Ctrl+V</span> to paste an image directly.
                                </p>

                                <form onSubmit={handleContextSubmit} className="space-y-3">
                                    {contextQuestions.map((question, index) => (
                                        <div key={`${question}-${index}`} className="space-y-1.5">
                                            <p className="text-xs font-medium text-[color:var(--foreground)]">{index + 1}. {question}</p>
                                            <input
                                                value={contextAnswers[index] ?? ""}
                                                onChange={(event) => handleContextAnswerChange(index, event.target.value)}
                                                placeholder="Type your answer"
                                                className="surface-input w-full rounded-xl px-3 py-2.5 text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:var(--muted-foreground)]"
                                            />
                                        </div>
                                    ))}

                                    <div className="flex flex-wrap items-center justify-center gap-3">
                                        <button
                                            type="button"
                                            onClick={handleCaptureScreenArea}
                                            className="surface-button"
                                            disabled={isCapturing}
                                        >
                                            <FileText className="h-4 w-4" />
                                            {isCapturing ? "Capturing..." : "Capture screen area"}
                                        </button>
                                        <button type="submit" className="surface-button" disabled={isCapturing}>
                                            Continue
                                        </button>
                                        <button type="button" onClick={handleDiscardPlan} className="surface-pill">
                                            Cancel
                                        </button>
                                    </div>
                                </form>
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
                                                const AgentIcon = getAgentIcon(agent.name);
                                                return (
                                                    <span key={agent.name} className="surface-pill" title={agent.description}>
                                                        <AgentIcon className="h-3.5 w-3.5" />
                                                        {agent.name}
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
                                        const AgentIcon = getAgentIcon(agent.name);
                                        return (
                                            <span key={agent.name} className="surface-pill" title={agent.description}>
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent.name}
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
                                    const primaryAgent = getPrimaryAgentForTool(step.tool, selectedAgents);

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
                                                    <p className="mt-1 text-xs text-[#76d3ff]">
                                                        {primaryAgent ? `${primaryAgent.name}: ${primaryAgent.description}` : meta.activity}...
                                                    </p>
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
                        <div className={`surface-card custom-scrollbar max-h-[70vh] overflow-y-auto rounded-[1.4rem] p-6 transition-all duration-300 ${spotlightBodyHeightClass}`}>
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
                                        const AgentIcon = getAgentIcon(agent.name);
                                        return (
                                            <span key={agent.name} className="surface-pill" title={agent.description}>
                                                <AgentIcon className="h-3.5 w-3.5" />
                                                {agent.name}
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

                            {executionSummary && (
                                <div className="mx-auto mt-5 w-full max-w-2xl rounded-xl border border-white/10 bg-[rgba(8,15,26,0.45)] p-4">
                                    <p className="surface-kicker">Execution summary</p>
                                    <div className="mt-2 space-y-2">
                                        <p className="text-sm font-medium text-[color:var(--foreground)]">What was created</p>
                                        {executionSummary.created.map((item) => (
                                            <p key={item} className="text-xs text-[color:var(--muted-foreground)]">
                                                - {item}
                                            </p>
                                        ))}
                                    </div>
                                    <div className="mt-3 space-y-2">
                                        <p className="text-sm font-medium text-[color:var(--foreground)]">What was done</p>
                                        {executionSummary.completed.map((item) => (
                                            <p key={item} className="text-xs text-[color:var(--muted-foreground)]">
                                                - {item}
                                            </p>
                                        ))}
                                    </div>
                                    <div className="mt-3 space-y-2">
                                        <p className="text-sm font-medium text-[color:var(--foreground)]">Details</p>
                                        {executionSummary.details.map((item) => (
                                            <p key={`${item.label}-${item.value}`} className="text-xs text-[color:var(--muted-foreground)]">
                                                - {item.label}: {item.value}
                                            </p>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="mx-auto mt-5 w-full max-w-xl rounded-xl border border-white/10 bg-[rgba(8,15,26,0.45)] p-4">
                                <p className="text-sm font-medium text-[color:var(--foreground)]">What next should I work on?</p>
                                <form onSubmit={handleNextPromptSubmit} className="mt-3 flex flex-col gap-2 sm:flex-row">
                                    <input
                                        value={nextPromptInput}
                                        onChange={(event) => setNextPromptInput(event.target.value)}
                                        placeholder="Ask the agent what to do next..."
                                        className="surface-input min-w-0 flex-1 rounded-xl px-3 py-2.5 text-sm text-[color:var(--foreground)] outline-none placeholder:text-[color:var(--muted-foreground)]"
                                    />
                                    <button type="submit" className="surface-button" disabled={!nextPromptInput.trim()}>
                                        Continue
                                    </button>
                                </form>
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

            {isSnapshotPreviewOpen && snapshotDataUrl && (
                <div
                    className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-6 py-10"
                    onClick={() => setIsSnapshotPreviewOpen(false)}
                >
                    <div
                        className="relative max-h-full max-w-4xl overflow-hidden rounded-2xl border border-white/10 bg-[rgba(8,15,26,0.9)] shadow-2xl"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                            <p className="text-sm font-medium text-[color:var(--foreground)]">
                                {snapshotName ?? "Captured screenshot"}
                            </p>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={handleClearSnapshot}
                                    className="surface-pill hover:border-[rgba(248,113,113,0.35)] hover:bg-[rgba(248,113,113,0.1)]"
                                >
                                    Remove
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsSnapshotPreviewOpen(false)}
                                    className="surface-pill hover:border-white/20"
                                >
                                    Close
                                </button>
                            </div>
                        </div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={snapshotDataUrl}
                            alt="Captured screenshot"
                            className="max-h-[75vh] w-full object-contain"
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
