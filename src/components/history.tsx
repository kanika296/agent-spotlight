"use client";

import { Search } from "lucide-react";

export interface HistorySession {
    id: string;
    title: string;
    timestamp: string;
    preview: string;
    category: string;
    query: string;
    response: string;
}

const makePastIso = (hoursAgo: number) => {
    return new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
};

export const MOCK_HISTORY: HistorySession[] = [
    {
        id: "mock-history-1",
        title: "Payment Service Pod Status",
        timestamp: makePastIso(2),
        preview: "Checked health probes for payment-gateway-v2 in production-east. All pods are currently stable.",
        category: "DevOps",
        query: "Check payment service pod health in production-east",
        response: "All payment-gateway-v2 pods are 1/1 running with no restart spikes.",
    },
    {
        id: "mock-history-2",
        title: "Terraform State Lock Resolution",
        timestamp: makePastIso(9),
        preview: "Resolved DynamoDB lock for staging environment and verified state consistency in S3 backend.",
        category: "Infrastructure",
        query: "Resolve terraform lock for staging",
        response: "Lock was released safely and apply is now unblocked.",
    },
    {
        id: "mock-history-3",
        title: "Code Review: PR #442",
        timestamp: makePastIso(30),
        preview: "Analyzed cache-layer changes in user-profile-service and flagged risk around stale reads.",
        category: "Engineering",
        query: "Review PR #442 cache changes",
        response: "Suggested scoped invalidation and added metrics assertions before merge.",
    },
];

interface ConversationHistoryProps {
    sessions: HistorySession[];
    activeId?: string;
    compact?: boolean;
    listHeightClassName?: string;
}

const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp);

    if (Number.isNaN(date.getTime())) {
        return timestamp;
    }

    return new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(date);
};

export function ConversationHistory({ sessions, activeId, compact = false, listHeightClassName }: ConversationHistoryProps) {
    const listHeightClass = listHeightClassName ?? (compact ? "h-[12.5rem] max-h-[12.5rem]" : "max-h-[28rem]");
    const renderedSessions = sessions.length > 0 ? sessions : MOCK_HISTORY;

    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2 px-1">
                <Search className="h-3.5 w-3.5 text-[color:var(--muted-foreground)]" />
                <p className="text-sm font-medium text-[color:var(--muted-foreground)]">Recent Active Conversations</p>
            </div>

            <div className={`custom-scrollbar space-y-1.5 overflow-y-auto pr-1 ${listHeightClass}`}>
                {renderedSessions.map((session) => (
                    <article
                        key={session.id}
                        className={`rounded-lg border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.05)] px-4 py-3 transition-colors ${activeId === session.id ? "border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.1)]" : "hover:bg-[rgba(255,255,255,0.07)]"}`}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <p className="truncate pr-2 text-xs font-semibold text-[color:var(--foreground)]">{session.title}</p>
                            <p className="shrink-0 text-[11px] text-[color:var(--muted-foreground)]">{formatTimestamp(session.timestamp)}</p>
                        </div>

                        <p className={`mt-1 truncate text-xs text-[color:var(--muted-foreground)] ${compact ? "max-h-[1.25rem]" : ""}`}>
                            {session.preview}
                        </p>
                    </article>
                ))}
            </div>
        </div>
    );
}

export default ConversationHistory;