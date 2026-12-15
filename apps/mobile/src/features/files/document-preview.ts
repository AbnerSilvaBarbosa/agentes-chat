import { codeLangOfPath, formatJson } from "@agenteschat/client/lib/code";
import { isCodeName, isJsonFile, mediaKindOfArtifact } from "@agenteschat/client/lib/files";
import type { FileView } from "./logic";

/** A filename can open a PDF or HTML preview even when the server does not support comments on the upload. */
export function supportsDocumentTalk(view: FileView | undefined, detail: Parameters<typeof mediaKindOfArtifact>[0]) {
  const kind = mediaKindOfArtifact(detail);
  return (view === "pdf" && kind === "pdf") || (view === "html" && kind === "page");
}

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
