"use client";

import { CheckCircle2, Circle, Loader2 } from "lucide-react";

interface Props {
    loading: boolean;
    activeStep: number;
}

const steps = [
    "Understanding request",
    "Collecting information",
    "Looking at Jira",
    "Looking at Confluence",
    "Looking through GitHub",
    "Checking documentation",
    "Selecting best agent",
    "Preparing response"
];

export default function AgentExecution({
    loading,
    activeStep
}: Props) {

    if (!loading) return null;

    return (
        <div className="mt-4 rounded-2xl bg-black/80 border border-white/10 shadow-xl p-5">

            <h3 className="text-white text-lg font-semibold mb-4">
                Agent Forge
            </h3>

            <div className="space-y-3">

                {steps.map((step, index) => (

                    <div
                        key={step}
                        className="flex items-center gap-3"
                    >

                        {index < activeStep ? (
                            <CheckCircle2 className="w-4 h-4 text-green-400" />
                        ) : index === activeStep ? (
                            <Loader2 className="w-4 h-4 text-green-400 animate-spin" />
                        ) : (
                            <Circle className="w-4 h-4 text-gray-500" />
                        )}

                        <span className="text-gray-200">
                            {step}
                        </span>

                    </div>

                ))}

            </div>

        </div>
    );
}
