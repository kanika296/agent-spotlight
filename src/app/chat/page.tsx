"use client";

import { motion, AnimatePresence } from "framer-motion";
import PromptCard from "../../components/PromptCard";
import ThinkingTimeline from "../../components/ThinkingTimeline";
import ChatMessage from "../../components/ChatMessage";
import FollowUpBar from "../../components/FollowUpBar";

interface ThinkingStep {
  id: number;
  title: string;
  status: "pending" | "running" | "completed";
}

interface ChatWorkspaceProps {
  visible: boolean;
  prompt: string;
  loading: boolean;
  thinkingSteps: ThinkingStep[];
  response: string;
  onFollowUp: (value: string) => void;
}

export default function ChatWorkspace({
  visible,
  prompt,
  loading,
  thinkingSteps,
  response,
  onFollowUp,
}: ChatWorkspaceProps) {
  return (
    <AnimatePresence>
        hello
      {visible && (
        <motion.div
          initial={{
            opacity: 0,
            scale: 0.94,
            y: 40,
          }}
          animate={{
            opacity: 1,
            scale: 1,
            y: 0,
          }}
          exit={{
            opacity: 0,
            scale: 0.96,
            y: 20,
          }}
          transition={{
            duration: 0.35,
            ease: [0.22, 1, 0.36, 1],
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-md p-8"
        >
          <motion.div
            layout
            className="
              w-full
              max-w-5xl
              h-[82vh]
              rounded-3xl
              bg-white/80
              backdrop-blur-3xl
              border
              border-white/40
              shadow-[0_30px_80px_rgba(0,0,0,0.18)]
              overflow-hidden
              flex
              flex-col
            "
          >
            {/* Prompt */}
            <motion.div
              layout
              className="p-6 border-b border-gray-200"
            >
              <PromptCard prompt={prompt} />
            </motion.div>

            {/* Body */}
            <div className="flex-1 overflow-hidden flex">
              {/* Left */}
              <motion.div
                layout
                className="w-[340px] border-r border-gray-200 bg-gray-50/40 overflow-y-auto"
              >
                <ThinkingTimeline
                  loading={loading}
                  steps={thinkingSteps}
                />
              </motion.div>

              {/* Right */}
              <motion.div
                layout
                className="flex-1 overflow-y-auto p-8"
              >
                <ChatMessage
                  loading={loading}
                  message={response}
                />
              </motion.div>
            </div>

            {/* Bottom */}
            <motion.div
              layout
              className="border-t border-gray-200 p-5"
            >
              <FollowUpBar
                placeholder="Ask a follow-up..."
                onSubmit={onFollowUp}
              />
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}