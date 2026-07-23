import React from 'react';
import { Folder, Calculator, Wrench, ChevronRight } from 'lucide-react';
import { getFileIcon } from '../utils/fileIcons';

type ResultItem =
  | { type: 'text'; content: string }
  | { type: 'tool-list'; content: { name: string; description: string }[] }
  | { type: 'file'; content: { path: string; is_dir: boolean } }
  | { type: 'math'; content: string };

const ResultItemComponent = ({ item, index }: { item: ResultItem; index: number }) => {
  switch (item.type) {
    case 'text':
      return (
        <div key={index} className="surface-row px-5 py-4 text-base text-[color:var(--foreground)]">
          <p className="whitespace-pre-wrap leading-7 text-[color:var(--card-foreground)]">
            {item.content}
          </p>
        </div>
      );
    case 'tool-list':
      return (
        <div key={index} className="surface-row px-5 py-4 text-base text-[color:var(--foreground)]">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold">Tools available</h3>
            <span className="surface-pill">{item.content.length} tools</span>
          </div>
          <ul className="mt-4 space-y-3">
            {item.content.map((tool, i) => (
              <li key={i} className="surface-card flex items-start gap-3 rounded-xl p-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[rgba(118,211,255,0.12)] text-[#b9e9ff]">
                  <Wrench className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-[color:var(--foreground)]">{tool.name}</p>
                  <p className="mt-1 text-sm text-[color:var(--muted-foreground)]">{tool.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'file':
      const { path, is_dir } = item.content;
      const fileName = path.split('/').pop();
      return (
        <div key={index} className="surface-row flex items-center gap-4 px-5 py-4 transition-colors duration-150 cursor-pointer hover:border-[rgba(118,211,255,0.22)] hover:bg-[rgba(118,211,255,0.06)]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[rgba(118,211,255,0.12)]">
            {is_dir ? <Folder className="h-5 w-5 text-[#ffd479]" /> : getFileIcon(path)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-[color:var(--foreground)]">{fileName}</p>
            <p className="truncate text-sm text-[color:var(--muted-foreground)]">{path}</p>
          </div>
          <ChevronRight className="h-4 w-4 text-[color:var(--muted-foreground)]" />
        </div>
      );
    case 'math':
      return (
        <div key={index} className="surface-row flex items-center gap-4 px-5 py-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[rgba(118,211,255,0.12)] text-[#76d3ff]">
            <Calculator className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <p className="text-lg font-semibold text-[color:var(--foreground)]">{item.content}</p>
            <p className="text-sm text-[color:var(--muted-foreground)]">Result</p>
          </div>
        </div>
      );
    default:
      return null;
  }
};

export default React.memo(ResultItemComponent);
