"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  CheckCircle2,
  Loader2,
  Circle,
  Sparkles,
} from "lucide-react";

export interface ThinkingStep {
  id: number;
  title: string;
  description?: string;
  status: "pending" | "running" | "completed";
}

interface ThinkingTimelineProps {
  loading: boolean;
  steps: ThinkingStep[];
}

export default function ThinkingTimeline({
  loading,
  steps,
}: ThinkingTimelineProps) {
  return (
    <div className="h-full flex flex-col">

      {/* Header */}
      <div className="border-b border-gray-200 px-6 py-5">
        <div className="flex items-center gap-3">

          <motion.div
            animate={
              loading
                ? {
                    rotate: [0, 12, -12, 0],
                  }
                : {}
            }
            transition={{
              repeat: Infinity,
              duration: 1.8,
            }}
          >
            <Sparkles className="w-5 h-5 text-indigo-500" />
          </motion.div>

          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Agent Execution
            </h2>

            <p className="text-sm text-gray-500">
              Planning and executing tools...
            </p>
          </div>

        </div>
      </div>

      {/* Timeline */}

      <div className="flex-1 overflow-y-auto p-6">

        <div className="relative">

          {/* Vertical Line */}

          <div
            className="
              absolute
              left-[10px]
              top-0
              bottom-0
              w-px
              bg-gray-200
            "
          />

          <div className="space-y-5">

            <AnimatePresence>

              {steps.map((step, index) => {

                const isRunning = step.status === "running";
                const isCompleted = step.status === "completed";

                return (

                  <motion.div
                    key={step.id}
                    initial={{
                      opacity: 0,
                      x: -15,
                    }}
                    animate={{
                      opacity: 1,
                      x: 0,
                    }}
                    exit={{
                      opacity: 0,
                    }}
                    transition={{
                      delay: index * 0.08,
                    }}
                    className="relative flex gap-4"
                  >

                    {/* Icon */}

                    <div className="relative z-10 bg-white">

                      {isCompleted ? (
                        <CheckCircle2 className="w-5 h-5 text-green-500" />
                      ) : isRunning ? (
                        <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
                      ) : (
                        <Circle className="w-5 h-5 text-gray-300" />
                      )}

                    </div>

                    {/* Text */}

                    <motion.div
                      layout
                      className="pb-2"
                    >

                      <div
                        className={`
                          font-medium
                          ${
                            isRunning
                              ? "text-gray-900"
                              : isCompleted
                              ? "text-gray-700"
                              : "text-gray-400"
                          }
                        `}
                      >
                        {step.title}
                      </div>

                      {step.description && (

                        <motion.p
                          initial={{
                            opacity: 0,
                          }}
                          animate={{
                            opacity: 1,
                          }}
                          className="mt-1 text-sm text-gray-500"
                        >
                          {step.description}
                        </motion.p>

                      )}

                    </motion.div>

                  </motion.div>

                );

              })}

            </AnimatePresence>

          </div>

        </div>

      </div>

    </div>
  );
}