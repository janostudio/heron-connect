// Shared chat message types. Extracted from ChatView so the memoized
// MessageRow / RenderMarkdown components can import them without creating a
// circular dependency back into the page component.

// A file the user has picked for upload in the composer. `dataUrl` is the
// base64 data: URL read via FileReader; we strip the prefix when sending.
export interface PickItem {
  id: string;
  name: string;
  mime_type: string;
  dataUrl: string;
  size: number;
  kind: 'image' | 'file';
}

// A persisted attachment reference loaded from session history. The bytes are
// on disk; `path` is a slash path relative to the project workDir (e.g.
// ".heron-connect/history-attachments/s89/foo.png") served via /files.
export interface HistoryAttachment {
  kind: 'image' | 'file';
  name: string;
  mime_type: string;
  path: string;
  size?: number;
}

// An attachment the agent sent as its own bridge frame (`image` / `file` /
// `audio`), rather than one the user attached. The bytes either arrive inline
// as base64 or — once the connector has persisted them — as a work-dir relative
// path served by /files. Rendering lives in InlineMedia; the reducer only
// records the payload so the row survives re-renders.
export interface InlineMediaPayload {
  kind: 'image' | 'file' | 'audio';
  /** Raw base64, no `data:` prefix. */
  data?: string;
  mimeType?: string;
  name?: string;
  /** Slash path relative to the project workDir, e.g. ".heron-connect/history-attachments/s89/a.png". */
  path?: string;
}

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  format?: 'text' | 'markdown' | 'card' | 'buttons' | 'image' | 'file';
  card?: any;
  buttons?: { text: string; data: string }[][];
  imageUrl?: string;
  fileName?: string;
  fileSize?: number;
  /** Agent-sent attachment carried by its own bridge frame. */
  media?: InlineMediaPayload;
  // Local media attached by the user in this message (rendered before content).
  localMedia?: PickItem[];
  // Persisted attachments from session history (rendered on reload).
  historyAttachments?: HistoryAttachment[];
  streaming?: boolean;
  previewHandle?: string;
  timestamp?: string;
  // Stable id of the bridge reply this row was rendered from. The backend
  // derives it from the originating user message and the content, so a reply
  // that arrives twice (background turn + coordinating reply, or a frame
  // replayed after a reconnect) updates the existing row instead of adding a
  // second one.
  bridgeMessageId?: string;
  // Same answer delivered again by a later turn (the coordinating Team repeating
  // its dispatch line while the task is still blocked). The rows are coalesced
  // and this counts how many times the text arrived.
  repeatCount?: number;
  // When the message body is a structured agent-progress payload (sent by
  // the engine with the __heron_connect_progress_card_v1__: prefix), the
  // parsed payload lives here and takes precedence over `content` for
  // rendering. `content` is still kept verbatim so the message survives a
  // downgrade (server without the prefix, history replay, etc.).
  progressCard?: import('./ProgressCard').ProgressCardPayload;
  // True when the card was assembled from per-event tool frames instead of the
  // backend's structured payload (heron sends plain preview text). Only such a
  // card may absorb further frames; a backend card already lists them.
  frameTools?: boolean;
}
