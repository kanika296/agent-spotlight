"use client";

import { motion } from "framer-motion";

const dotVariants = {
  animate: {
    y: [0, -6, 0],
    opacity: [0.4, 1, 0.4],
  },
};

export default function TypingDots() {
  return (
    <div className="flex items-center gap-2">
      {[0, 1, 2].map((dot) => (
        <motion.div
          key={dot}
          variants={dotVariants}
          animate="animate"
          transition={{
            duration: 0.8,
            repeat: Infinity,
            repeatType: "loop",
            delay: dot * 0.2,
            ease: "easeInOut",
          }}
          className="h-2.5 w-2.5 rounded-full bg-indigo-500"
        />
      ))}

      <motion.span
        initial={{ opacity: 0.5 }}
        animate={{ opacity: [0.5, 1, 0.5] }}
        transition={{
          duration: 1.8,
          repeat: Infinity,
          ease: "easeInOut",
        }}
        className="ml-3 text-sm text-gray-500"
      >
        Thinking...
      </motion.span>
    </div>
  );
}