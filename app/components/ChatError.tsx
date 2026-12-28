import type { ReactNode } from "react";
import { ChatIcon } from "./Icons";
import { chatErrorDetails } from "../../lib/ui-utils";

export const recoveryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-offset-slate-900";

/** Static, safe copy only. Inherits the transcript's polite live region. */
export default function ChatError({ error, children }: { error: string; children?: ReactNode }) {
  const { title, description } = chatErrorDetails(error);
  return (
    <div
      role="group"
      aria-label={title}
      aria-atomic="true"
      className="not-prose rounded-2xl border border-blue-200/70 bg-blue-50/60 p-4 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-blue-600 dark:bg-slate-800 dark:text-blue-300">
          <ChatIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold tracking-tight">{title}</p>
          <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-300">{description}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1">
        {children}
        <a
          href="/resume"
          className={`${recoveryButtonClass} text-slate-700 hover:bg-blue-100 dark:text-slate-200 dark:hover:bg-slate-800`}
        >
          View resume
        </a>
      </div>
    </div>
  );
}
