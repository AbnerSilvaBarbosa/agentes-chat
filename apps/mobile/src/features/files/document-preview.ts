import { codeLangOfPath, formatJson } from "@agenteschat/client/lib/code";
import { isCodeName, isJsonFile } from "@agenteschat/client/lib/files";

/** Format a JSON upload once. Keep its original text for Copy and for switching back to the source. */
export function documentText(name: string, mime: string, source: string) {
  const json = isJsonFile(name, mime);
  const formatted = json ? formatJson(source) : null;
  return {
    language: json ? "json" : isCodeName(name) ? codeLangOfPath(name) : "",
    formatted: formatted !== null && formatted !== source.trim() ? formatted : null,
  };
}

/** Remount once if the OS discarded the page. A recurring termination or a load error needs an explicit retry. */
type PageState = "open" | "restored" | "failed";
export function documentPage(state: PageState, event: "discarded" | "error" | "retry"): PageState {
  if (event === "retry") return "open";
  return event === "discarded" && state === "open" ? "restored" : "failed";
}
