"use client";

import { motion, AnimatePresence } from "framer-motion";
import { Bot, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import TypingDots from "./TypingDots";

interface ChatMessageProps {
  loading: boolean;
  message: string;
}

export default function ChatMessage({
  loading,
  message,
}: ChatMessageProps) {
  return (
    <div className="h-full overflow-y-auto pr-2">

      <AnimatePresence mode="wait">

        {loading ? (

          <motion.div
            key="thinking"
            initial={{ opacity: 0, y: 25 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >

            <div className="flex gap-4">

              {/* Avatar */}

              <div
                className="
                  h-11
                  w-11
                  rounded-2xl
                  bg-gradient-to-br
                  from-indigo-500
                  to-violet-600
                  flex
                  items-center
                  justify-center
                  shadow-lg
                "
              >
                <Bot className="w-5 h-5 text-white" />
              </div>

              {/* Bubble */}

              <div
                className="
                  rounded-2xl
                  bg-white
                  border
                  border-gray-200
                  shadow-sm
                  px-6
                  py-5
                  max-w-3xl
                "
              >

                <div className="flex items-center gap-2 mb-3">

                  <Sparkles className="w-4 h-4 text-indigo-500" />

                  <span className="font-semibold text-gray-900">
                    Agent Spotlight
                  </span>

                </div>

                <TypingDots />

              </div>

            </div>

          </motion.div>

        ) : (

          <motion.div
            key="answer"
            initial={{ opacity: 0, y: 25 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
          >

            <div className="flex gap-4">

              {/* Avatar */}

              <div
                className="
                  h-11
                  w-11
                  rounded-2xl
                  bg-gradient-to-br
                  from-indigo-500
                  to-violet-600
                  flex
                  items-center
                  justify-center
                  shadow-lg
                "
              >
                <Bot className="w-5 h-5 text-white" />
              </div>

              {/* Response */}

              <div
                className="
                  rounded-2xl
                  bg-white
                  border
                  border-gray-200
                  shadow-sm
                  px-7
                  py-6
                  max-w-4xl
                "
              >

                <div className="flex items-center gap-2 mb-5">

                  <Sparkles className="w-4 h-4 text-indigo-500" />

                  <span className="font-semibold text-gray-900">
                    Agent Spotlight
                  </span>

                </div>

                <article
                  className="
                    prose
                    prose-gray
                    max-w-none
                    prose-headings:font-semibold
                    prose-p:text-gray-700
                    prose-li:text-gray-700
                    prose-strong:text-gray-900
                    prose-code:bg-gray-100
                    prose-code:px-1
                    prose-code:rounded
                    prose-pre:bg-gray-900
                  "
                >
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {message}
                  </ReactMarkdown>
                </article>

              </div>

            </div>

          </motion.div>

        )}

      </AnimatePresence>

    </div>
  );
}