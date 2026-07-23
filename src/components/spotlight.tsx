"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { invoke } from "@tauri-apps/api/core";
import {
  Brain,
  Search,
  FileSearch,
  Wand2,
  Zap,
  Bot,
  BookOpen,
  TestTube,
  Shield,
  Server,
  KeyRound
} from "lucide-react";

import { AnimatePresence, motion } from "framer-motion";
import { ConversationHistory } from "./history";
import AgentExecution from "./AgentExecution";
	
// --- Type Definitions ---

interface Tool {
  name: string;
  description: string;
  input_schema: any;
  server_name?: string; // Add server name to track which server provides this tool
}

interface HistoryItem {
  role: 'user' | 'model' | 'function';
  parts: { text?: string; functionCall?: any; functionResponse?: any }[];
}

interface FileSearchResult {
  path: string;
  is_dir: boolean;
}

export type ResultItem =
  | { type: 'text'; content: string }
  | { type: 'file'; content: FileSearchResult }
  | { type: 'math'; content: string }
  | { type: 'tool-list'; content: { name: string; description: string }[] };

// --- Helper Functions ---

// Function to get the server name for a given tool
const getServerNameForTool = (toolName: string, tools: Tool[]): string => {
  const tool = tools.find(t => t.name === toolName);
  if (tool?.server_name) {
    return tool.server_name;
  }
  
  // Fallback to 'filesystem' if no server name is found (for backward compatibility)
  if (process.env.NODE_ENV === 'development') {
    console.warn(`No server name found for tool ${toolName}, falling back to 'filesystem'`);
  }
  return 'filesystem';
};


// --- Main Component ---

export function Spotlight() {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [activeStep, setActiveStep] = useState(-1);

  const actions = [
    { icon: Brain, title: "Explain this error" },
    { icon: Search, title: "Search GitHub" },
    { icon: FileSearch, title: "Search Documentation" },
    { icon: Wand2, title: "Generate Fix" },
    { icon: Zap, title: "Optimize Code" },
  ];
  const router = useRouter();
  
  const agents = [
    { icon: Bot, title: "Debug Agent" },
    { icon: BookOpen, title: "Documentation Agent" },
    { icon: TestTube, title: "Testing Agent" },
    { icon: Shield, title: "Security Agent" },
    { icon: Server, title: "DevOps Agent" },
  ];
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!loading) {
        setActiveStep(-1);
        return;
    }
    setActiveStep(0);
    const interval = setInterval(() => {
        setActiveStep(prev => {
            if (prev >= 7)
                return prev;
            if (prev === 8) setStatus("Ready");
            return prev + 1;
        });
    }, 900);
    return () => clearInterval(interval);
}, [loading]);


  const handleSaveApiKey = () => {
    localStorage.setItem("gemini_api_key", apiKey);
    setShowSettings(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    router.push(`/chat`);


    setLoading(true);
    setStatus("Thinking...");
    
    const currentHistory: HistoryItem[] = [...history, { role: "user", parts: [{ text: query }] }];
    setHistory(currentHistory);

  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setQuery("");
      setStatus("Ready");
    }
  };

  return (
    <div className="fixed inset-0 backdrop-blur-sm flex items-start justify-center pt-[20vh] z-50 font-sans">
      <div className="w-[700px] mx-4">
        <div className="bg-black/80 backdrop-blur-2xl rounded-2xl shadow-2xl border border-white/10 flex flex-col max-h-[70vh]">
          <form onSubmit={handleSubmit} className="flex-shrink-0">
            
            <div className="flex items-center px-5 py-4">
              <Search className="w-6 h-6 text-gray-400 mr-4" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Hi Abhishek, what can I help you with?"
                className="flex-1 text-2xl text-foreground placeholder-gray-400 bg-transparent border-none rounded-md outline-none"
                disabled={loading}
                onFocus={() => setIsFocused(true)}
                onBlur={() => {
                  setTimeout(() => setIsFocused(false), 150);
                }}
              />
              {loading && (
                <div className="ml-4">
                  <div className="animate-spin rounded-full h-5 w-5 border-2 border-gray-400 border-t-gray-700"></div>
                </div>
              )}
            </div>
          </form>
          <AnimatePresence>
              {isFocused && query.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: -12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                className="m-4 rounded-2xl bg-foreground/10 backdrop-blur-xl border border-white/20 shadow-xl p-6"
                >
                  <div className="grid grid-cols-2 gap-8">
                    <div>
                    <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-4">
                        Suggested Actions
                      </h3>
                      {actions.map((action, index) => (
                        <motion.button
                          key={index}
                          whileHover={{ x: 4, backgroundColor: "#F5F5F5" }}
                          whileTap={{ scale: 0.98 }}
                        className="flex items-center gap-3 text-foreground rounded-xl p-3 w-full"
                        >
                          <action.icon className="w-5 h-5 text-gray-500" />
                          <span className="text-sm">{action.title}</span>
                        </motion.button>
                      ))}
                    </div>

                    <div>
                    <h3 className="text-sm font-semibold text-foreground uppercase tracking-wide mb-4">
                        Suggested Agents
                      </h3>
                      {agents.map((agent, index) => (
                        <motion.button
                          key={index}
                          whileTap={{ scale: 0.98 }}
                          className="flex items-center gap-3 rounded-xl p-3 w-full"
                        >
                          <agent.icon className="w-5 h-5 text-gray-500" />
                        <span className="text-sm text-foreground">{agent.title}</span>
                        </motion.button>
                      ))}
                    </div>
                  </div>
                  
                </motion.div>
              )}
            </AnimatePresence>
            <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
          >
            {query.length === 0 && <ConversationHistory sessions={[]} />}
          </motion.div>
          {showSettings && (
            <div className="px-5 py-4 border-t border-gray-200/80">
              <div className="flex items-center">
                <KeyRound className="w-5 h-5 text-gray-500 mr-3" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Enter your Gemini API Key"
                  className="flex-1 text-base text-gray-800 placeholder-gray-400 bg-gray-100 rounded-md px-3 py-2 border-none outline-none"
                />
                <button onClick={handleSaveApiKey} className="ml-3 px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600">
                  Save
                </button>
              </div>
            </div>
          )}

          <AgentExecution
            loading={loading}
            activeStep={activeStep}
            />
          </div>
        
        {/* <div className="mt-4 text-center">
          <p className="text-sm text-white/70">
            Press <kbd className="px-2 py-1 text-xs font-sans bg-white/20 rounded-md border border-white/30">⌘</kbd> + 
            <kbd className="px-2 py-1 text-xs font-sans bg-white/20 rounded-md border border-white/30 ml-1">`</kbd> to toggle
          </p>
        </div> */}
      </div>
    </div>
    
  );
}

