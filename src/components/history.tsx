import React from 'react';

interface ChatSession {
    id: string;
    title: string;
    timestamp: string;
    preview: string;
}

// ... existing code ...

export const MOCK_HISTORY = [
    {
        id: "1",
        title: "Payment Service Pod Status",
        preview: "Checking health probes for payment-gateway-v2 in production-east... All pods currently 1/1 Running.",
        date: "10:45 AM",
        category: "DevOps"
    },
    {
        id: "2",
        title: "Email Summary: Q4 Roadmap",
        preview: "Summarized thread from Engineering VP. Priority: GraphQL migration and deprecating legacy Auth-v1 service.",
        date: "9:15 AM",
        category: "Communication"
    },
    {
        id: "3",
        title: "Terraform State Lock Resolution",
        preview: "Resolved DynamoDB lock for staging environment. State file synchronized with S3 backend successfully.",
        date: "Yesterday",
        category: "Infrastructure"
    },
    {
        id: "4",
        title: "Code Review: PR #442",
        preview: "Analyzing performance impact of the new caching layer in the user-profile-service. Suggested memoization.",
        date: "Oct 24",
        category: "Engineering"
    },
    {
        id: "5",
        title: "SQL Optimization: API Logs",
        preview: "Refined query for fetching high-latency requests (>500ms) from the analytics-db for the weekly report.",
        date: "Oct 23",
        category: "Data"
    }
];

interface ConversationHistoryProps {
    sessions: ChatSession[];
    activeId?: string;
}

export const ConversationHistory: React.FC<ConversationHistoryProps> = ({
    sessions,
    activeId
}) => {
    return (
        <div className="flex flex-col w-full h-full">
            <div className="px-4 py-2">
                <p className='text-muted-foreground  text-sm'>Recent Active Conversations</p>
            </div>
            <div className="w-full overflow-y-auto space-y-1 p-2">
                {MOCK_HISTORY.map((session) => (
                    <div
                        key={session.id}
                        className={`w-full text-left py-4 px-6 bg-white/10 rounded-lg ${activeId === session.id ? 'bg-accent-foreground border-l-4 border-l-accent-foreground' : ''
                            }`}
                    >
                        <div className="flex justify-between items-start mb-1">
                            <span className="text-xs font-medium text-foreground truncate pr-2">
                                {session.title}
                            </span>
                            <span className="text-xs text-gray-400 whitespace-nowrap">
                                {session.date}
                            </span>
                        </div>
                        <p className="text-xs text-gray-500 truncate">
                            {session.preview}
                        </p>
                    </div>
                ))}
            </div>
        </div>
    );
};