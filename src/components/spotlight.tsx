"use client";

import { useState, useRef, useEffect, useCallback } from "react";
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
  Settings,
  KeyRound
} from "lucide-react";
import { useDebounce } from "@/hooks/useDebounce";
import ResultItemComponent from "./ResultItem";
import { AnimatePresence, motion } from "framer-motion";
import { ConversationHistory } from "./history";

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
  const [status, setStatus] = useState("Ready");
  const [results, setResults] = useState<ResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [tools, setTools] = useState<Tool[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mathResult, setMathResult] = useState<string | null>(null);
  const debouncedQuery = useDebounce(query, 300);
  const [isFocused, setIsFocused] = useState(false);
  const actions = [
    { icon: Brain, title: "Explain this error" },
    { icon: Search, title: "Search GitHub" },
    { icon: FileSearch, title: "Search Documentation" },
    { icon: Wand2, title: "Generate Fix" },
    { icon: Zap, title: "Optimize Code" },
  ];

  const agents = [
    { icon: Bot, title: "Debug Agent" },
    { icon: BookOpen, title: "Documentation Agent" },
    { icon: TestTube, title: "Testing Agent" },
    { icon: Shield, title: "Security Agent" },
    { icon: Server, title: "DevOps Agent" },
  ];
  useEffect(() => {
    inputRef.current?.focus();

    // Poll for tools until they're available
    const checkTools = async (retryCount = 0, delay = 500) => {
      const maxRetries = 10; // Maximum number of retry attempts
      const maxDelay = 8000; // Maximum delay of 8 seconds

      try {
        const availableTools = await invoke<Tool[]>("list_tools");

        // Only log in development to prevent sensitive data exposure
        if (process.env.NODE_ENV === 'development') {
          console.log("Available tools:", availableTools);
        }

        if (availableTools.length > 0) {
          setTools(availableTools);
        } else if (retryCount < maxRetries) {
          // Exponential backoff: double the delay each time, up to maxDelay
          const nextDelay = Math.min(delay * 2, maxDelay);
          setTimeout(() => checkTools(retryCount + 1, nextDelay), delay);
        } else {
          console.warn("Maximum retry attempts reached. Tools may not be available.");
        }
      } catch (error) {
        if (process.env.NODE_ENV === 'development') {
          console.error("Error fetching tools:", error);
        } else {
          console.error("Failed to fetch tools");
        }

        // Retry with exponential backoff if we haven't exceeded max retries
        if (retryCount < maxRetries) {
          const nextDelay = Math.min(delay * 2, maxDelay);
          setTimeout(() => checkTools(retryCount + 1, nextDelay), delay);
        } else {
          console.warn("Maximum retry attempts reached. Tools may not be available.");
        }
      }
    };

    checkTools();

    const storedApiKey = localStorage.getItem("gemini_api_key");
    if (storedApiKey) {
      setApiKey(storedApiKey);
    }
  }, []);

  useEffect(() => {
    if (debouncedQuery.trim().length > 0) {
      // Lazy load mathjs
      import('mathjs').then(math => {
        try {
          // Basic check to see if it's a math expression
          if (/[0-9]/.test(debouncedQuery) && /[\+\-\*\/]/.test(debouncedQuery)) {
            const result = math.evaluate(debouncedQuery);
            setMathResult(result.toString());
          } else {
            setMathResult(null);
          }
        } catch (error) {
          setMathResult(null);
        }
      });
    } else {
      setMathResult(null);
    }
  }, [debouncedQuery]);

  const handleSaveApiKey = () => {
    localStorage.setItem("gemini_api_key", apiKey);
    setShowSettings(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;

    // Check for math directly on submit to avoid race condition with debounce
    let evaluatedMathResult: string | null = null;
    let isMath = false;
    try {
      if (/[0-9]/.test(query) && /[\+\-\*\/]/.test(query)) {
        const math = await import('mathjs');
        evaluatedMathResult = math.evaluate(query).toString();
        isMath = true;
      }
    } catch (error) {
      // Not a valid math expression
    }

    if (isMath && evaluatedMathResult) {
      setResults([{ type: 'math', content: evaluatedMathResult }]);
      setQuery("");
      setMathResult(null); // Clear the debounced result
      return;
    }

    setLoading(true);
    setStatus("Thinking...");
    setResults([]);

    const currentHistory: HistoryItem[] = [...history, { role: "user", parts: [{ text: query }] }];
    setHistory(currentHistory);

    try {
      // Format tools correctly for Gemini
      const geminiTools = tools.length > 0 ? [{
        functionDeclarations: tools.map(tool => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.input_schema || {
            type: "object",
            properties: {},
            required: []
          }
        }))
      }] : [];

      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          tools: geminiTools,
          history: currentHistory,
          apiKey,
        }),
      });

      const agentResponse = await res.json();

      if (agentResponse.type === "text") {
        const responseText = agentResponse.response;
        // Check if the response contains a structured tool list
        if (agentResponse.tools && Array.isArray(agentResponse.tools)) {
          setResults([{ type: 'tool-list', content: agentResponse.tools }]);
        } else if (responseText.includes("I have the following tools available:")) {
          const toolLines = responseText.replace('I have the following tools available: ', '').split('*').filter((line: string) => line.trim());
          const tools = toolLines.map((line: string) => {
            const [name, ...descriptionParts] = line.split(':');
            return {
              name: name.trim().replace(/`/g, ''),
              description: descriptionParts.join(':').trim()
            };
          });
          setResults([{ type: 'tool-list', content: tools }]);
        } else {
          setResults([{ type: 'text', content: responseText }]);
        }
        setHistory(prev => [...prev, { role: "model", parts: [{ text: responseText }] }]);
      } else if (agentResponse.type === "tool_call") {
        const toolNames = agentResponse.tool_calls.map((tc: any) => tc.name).join(', ');
        setStatus(`Calling tools: ${toolNames}`);

        const toolResults = await Promise.all(agentResponse.tool_calls.map(async (toolCall: any) => {
          try {
            // Dynamically determine the server name based on the tool
            const serverName = getServerNameForTool(toolCall.name, tools);

            if (process.env.NODE_ENV === 'development') {
              console.log(`Calling tool ${toolCall.name} on server ${serverName}`);
            }

            const result = await invoke("call_tool", {
              serverName,
              toolName: toolCall.name,
              args: toolCall.args,
            });
            return { toolCall, result };
          } catch (e) {
            // Log detailed error information only in development
            if (process.env.NODE_ENV === 'development') {
              console.error(`Failed to execute tool ${toolCall.name}:`, e);
            } else {
              console.error(`Tool execution failed: ${toolCall.name}`);
            }
            return { toolCall, result: { error: `Failed to execute tool ${toolCall.name}` } };
          }
        }));

        const functionResponseParts = toolResults.map(tr => ({
          functionResponse: { name: tr.toolCall.name, response: tr.result }
        }));

        const newHistory: HistoryItem[] = [
          ...currentHistory,
          { role: "model", parts: agentResponse.tool_calls.map((tc: any) => ({ functionCall: tc })) },
          { role: "function", parts: functionResponseParts }
        ];
        setHistory(newHistory);

        // Display file search results immediately
        const fileSearchResults = toolResults.flatMap(tr =>
          tr.result && Array.isArray(tr.result) ? tr.result : []
        );

        if (fileSearchResults.length > 0) {
          setResults(fileSearchResults.map((item: any) => ({ type: 'file', content: item })));
        }


        // Send results back to the agent for a summary
        setStatus(`Summarizing results from: ${toolNames}`);
        const secondRes = await fetch("/api/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: "Summarize the results. If they are files, just say you've found some files.",
            tools: geminiTools,
            history: newHistory,
            apiKey,
          }),
        });

        const finalAgentResponse = await secondRes.json();
        if (finalAgentResponse.type === 'text') {
          // Prepend the summary to the results
          setResults(prev => [{ type: 'text', content: finalAgentResponse.response }, ...prev]);
          setHistory(prev => [...prev, { role: "model", parts: [{ text: finalAgentResponse.response }] }]);
        }
      }
    } catch (error) {
      setStatus("Error");
      setResults([{ type: 'text', content: "An error occurred while processing your request." }]);
      console.error(error);
    } finally {
      setLoading(false);
      setStatus("Ready");
      setQuery("");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setQuery("");
      setResults([]);
      setStatus("Ready");
    }
  };

  const renderResultItem = useCallback((item: ResultItem, index: number) => {
    return <ResultItemComponent key={index} item={item} index={index} />;
  }, []);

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
                exit={{ opacity: 0, y: -12 }}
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
