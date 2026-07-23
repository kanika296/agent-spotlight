"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUp,
  Paperclip,
  Mic,
} from "lucide-react";

interface FollowUpBarProps {
  placeholder?: string;
  onSubmit: (value: string) => void;
}

export default function FollowUpBar({
  placeholder = "Ask a follow-up...",
  onSubmit,
}: FollowUpBarProps) {
  const [value, setValue] = useState("");

  const handleSubmit = () => {
    if (!value.trim()) return;

    onSubmit(value);
    setValue("");
  };

  return (
    <div className="w-full">

      <motion.div
        layout
        className="
          flex
          items-center
          gap-3
          rounded-2xl
          border
          border-gray-200
          bg-white/80
          backdrop-blur-xl
          px-4
          py-3
          shadow-sm
        "
      >

        {/* Attachment */}

        <button
          className="
            rounded-xl
            p-2
            text-gray-500
            transition
            hover:bg-gray-100
          "
        >
          <Paperclip className="w-5 h-5" />
        </button>

        {/* Input */}

        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleSubmit();
            }
          }}
          placeholder={placeholder}
          className="
            flex-1
            bg-transparent
            outline-none
            text-gray-800
            placeholder:text-gray-400
          "
        />

        {/* Mic */}

        <button
          className="
            rounded-xl
            p-2
            text-gray-500
            transition
            hover:bg-gray-100
          "
        >
          <Mic className="w-5 h-5" />
        </button>

        {/* Send */}

        <motion.button
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
          onClick={handleSubmit}
          disabled={!value.trim()}
          className="
            rounded-xl
            bg-indigo-600
            p-2.5
            text-white
            transition
            disabled:cursor-not-allowed
            disabled:bg-gray-300
          "
        >
          <ArrowUp className="w-5 h-5" />
        </motion.button>

      </motion.div>

    </div>
  );
}