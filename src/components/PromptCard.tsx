"use client";

import { motion } from "framer-motion";
import { Search } from "lucide-react";

interface PromptCardProps {
  prompt: string;
}

export default function PromptCard({ prompt }: PromptCardProps) {
  return (
    <motion.div
      layout
      initial={{
        opacity: 0,
        y: -15,
      }}
      animate={{
        opacity: 1,
        y: 0,
      }}
      transition={{
        duration: 0.3,
        ease: "easeOut",
      }}
      className="
        rounded-2xl
        border
        border-gray-200
        bg-white/70
        backdrop-blur-xl
        shadow-sm
      "
    >
      <div className="flex items-start gap-4 p-5">
        {/* Search Icon */}
        <div
          className="
            flex
            h-11
            w-11
            shrink-0
            items-center
            justify-center
            rounded-xl
            bg-gray-100
          "
        >
          <Search className="h-5 w-5 text-gray-600" />
        </div>

        {/* Prompt */}
        <div className="flex-1 overflow-hidden">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-400">
            Prompt
          </p>

          <h2
            className="
              text-xl
              font-medium
              leading-relaxed
              text-gray-900
              break-words
            "
          >
            {prompt}
          </h2>
        </div>
      </div>
    </motion.div>
  );
}