import { type FileRef, makesSmall } from "./logic";

/**
 * A message opens the latest version. Only the bytes for its tile need a concrete revision, from the
 * current details. Until they arrive, passing an id without a version would download the full picture.
 */
export function messagePicture(file: { id: string; title: string }, detail: FileRef["detail"], near = true) {
  const version = detail?.shownVersion;
  const id = near && version !== undefined ? file.id : null;
  return { id, version, small: id !== null && makesSmall(detail, file.title) };
}
