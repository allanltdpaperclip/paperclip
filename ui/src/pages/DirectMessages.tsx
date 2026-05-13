import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "@/lib/router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessagesSquare, Paperclip, Search, X } from "lucide-react";
import type { Agent } from "@paperclipai/shared";
import { deriveAgentUrlKey, normalizeAgentUrlKey } from "@paperclipai/shared";
import { agentsApi } from "../api/agents";
import {
  directMessagesApi,
  type DirectMessage,
  type DirectMessageAttachment,
} from "../api/directMessages";
import { issuesApi } from "../api/issues";
import { useCompany } from "../context/CompanyContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { queryKeys } from "../lib/queryKeys";
import { cn, relativeTime } from "../lib/utils";
import { authApi } from "../api/auth";
import { AgentIcon } from "../components/AgentIconPicker";
import { EmptyState } from "../components/EmptyState";
import { MarkdownBody } from "../components/MarkdownBody";

const THREAD_POLL_INTERVAL_MS = 2_000;

export function DirectMessages() {
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const navigate = useNavigate();
  const params = useParams<{ agentRef?: string }>();
  const agentRef = params.agentRef ?? null;

  useEffect(() => {
    setBreadcrumbs([{ label: "Direct Messages" }]);
  }, [setBreadcrumbs]);

  const { data: session } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const currentUserId = session?.session?.userId ?? session?.user?.id ?? null;

  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId!),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });

  const { data: threadSummaries } = useQuery({
    queryKey: queryKeys.directMessages.list(selectedCompanyId!),
    queryFn: () => directMessagesApi.listThreads(selectedCompanyId!),
    enabled: !!selectedCompanyId,
    refetchInterval: 10_000,
  });

  if (!selectedCompanyId) {
    return (
      <EmptyState
        icon={MessagesSquare}
        message="Select a company to view direct messages."
      />
    );
  }

  return (
    <DirectMessagesShell
      companyId={selectedCompanyId}
      currentUserId={currentUserId}
      agents={agents ?? []}
      agentRef={agentRef}
      threadSummaries={threadSummaries ?? []}
      navigate={navigate}
    />
  );
}

interface AgentListRow {
  id: string;
  name: string;
  role: string;
  icon: string | null;
  urlKey: string;
  status: string;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  lastAuthor: "user" | "agent" | null;
}

function DirectMessagesShell({
  companyId,
  currentUserId,
  agents,
  agentRef,
  threadSummaries,
  navigate,
}: {
  companyId: string;
  currentUserId: string | null;
  agents: Agent[];
  agentRef: string | null;
  threadSummaries: Array<{
    agentId: string;
    agentName: string;
    agentUrlKey: string;
    lastMessageAt: string | null;
    lastMessagePreview: string | null;
    lastAuthor: "user" | "agent" | null;
  }>;
  navigate: ReturnType<typeof useNavigate>;
}) {
  const [search, setSearch] = useState("");

  // Resolve the active agent from the URL ref (urlKey, name slug, or uuid).
  const activeAgent = useMemo(() => {
    if (!agentRef) return null;
    const normalized = normalizeAgentUrlKey(agentRef);
    return (
      agents.find((agent) => deriveAgentUrlKey(agent.name, agent.id) === normalized)
      ?? agents.find((agent) => agent.id === agentRef)
      ?? null
    );
  }, [agentRef, agents]);

  // Combine the company's agents with their last-message preview so the rail
  // shows recent threads at the top and brand-new agents below.
  const agentRows: AgentListRow[] = useMemo(() => {
    const summaryByAgentId = new Map(threadSummaries.map((s) => [s.agentId, s]));
    const rows: AgentListRow[] = agents
      .filter((agent) => agent.status !== "terminated")
      .map((agent) => {
        const summary = summaryByAgentId.get(agent.id);
        return {
          id: agent.id,
          name: agent.name,
          role: agent.role,
          icon: agent.icon,
          urlKey: deriveAgentUrlKey(agent.name, agent.id),
          status: agent.status,
          lastMessagePreview: summary?.lastMessagePreview ?? null,
          lastMessageAt: summary?.lastMessageAt ?? null,
          lastAuthor: summary?.lastAuthor ?? null,
        };
      });
    rows.sort((a, b) => {
      const aTime = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
      const bTime = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
      if (aTime !== bTime) return bTime - aTime;
      return a.name.localeCompare(b.name);
    });
    return rows;
  }, [agents, threadSummaries]);

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return agentRows;
    return agentRows.filter(
      (row) =>
        row.name.toLowerCase().includes(needle)
        || row.role.toLowerCase().includes(needle),
    );
  }, [agentRows, search]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden -mx-4 md:-mx-6 -mb-4 md:-mb-6 md:flex-row">
      {/* Left rail: agent list */}
      <aside className="flex h-full w-full shrink-0 flex-col border-b border-border md:w-[280px] md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search agents…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
          />
        </div>
        <div className="flex-1 overflow-y-auto">
          {filteredRows.length === 0 ? (
            <div className="p-4 text-xs text-muted-foreground">
              {search ? "No agents match your search." : "No agents available yet."}
            </div>
          ) : (
            filteredRows.map((row) => {
              const isActive = activeAgent?.id === row.id;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => navigate(`/dm/${row.urlKey}`)}
                  className={cn(
                    "flex w-full items-center gap-2.5 border-b border-border/60 px-3 py-2.5 text-left transition-colors last:border-b-0",
                    isActive ? "bg-accent text-foreground" : "hover:bg-accent/50",
                  )}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted/40 text-muted-foreground">
                    <AgentIcon icon={row.icon} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{row.name}</span>
                      {row.lastMessageAt ? (
                        <span className="shrink-0 text-[10px] text-muted-foreground/70">
                          {relativeTime(row.lastMessageAt)}
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground/80">
                      {row.lastMessagePreview
                        ? (
                          <>
                            {row.lastAuthor === "agent" ? `${row.name}: ` : "You: "}
                            {row.lastMessagePreview}
                          </>
                        )
                        : row.role || "No messages yet"}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right pane: chat thread */}
      <section className="flex h-full min-h-0 flex-1 flex-col">
        {activeAgent ? (
          <ChatThread
            key={`${companyId}:${activeAgent.id}`}
            companyId={companyId}
            currentUserId={currentUserId}
            agent={activeAgent}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <MessagesSquare className="mb-3 h-10 w-10 text-muted-foreground/50" />
            <h2 className="text-base font-semibold">Direct messages</h2>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Pick an agent on the left to start a private conversation. Messages here are scoped to you and live outside the issue stream — perfect for quick questions or one-off requests.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

interface PendingFile {
  id: string;
  file: File;
}

let pendingFileCounter = 0;
const nextPendingFileId = () => `pending-${++pendingFileCounter}`;

function ChatThread({
  companyId,
  currentUserId,
  agent,
}: {
  companyId: string;
  currentUserId: string | null;
  agent: Agent;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastSeenMessageIdRef = useRef<string | null>(null);

  const threadQuery = useQuery({
    queryKey: queryKeys.directMessages.thread(companyId, agent.id),
    queryFn: () => directMessagesApi.getThread(companyId, agent.id),
    enabled: !!companyId && !!agent.id,
    refetchInterval: THREAD_POLL_INTERVAL_MS,
  });

  const threadId = threadQuery.data?.thread.id ?? null;
  const messages = threadQuery.data?.messages ?? [];

  // Auto-scroll to the bottom when new messages arrive.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (messages.length === 0) return;
    const newest = messages[messages.length - 1];
    if (lastSeenMessageIdRef.current === newest.id) return;
    lastSeenMessageIdRef.current = newest.id;
    container.scrollTop = container.scrollHeight;
  }, [messages]);

  const addFiles = useCallback((files: FileList | File[] | null) => {
    if (!files) return;
    const incoming = Array.from(files);
    if (incoming.length === 0) return;
    setPendingFiles((prev) => [
      ...prev,
      ...incoming.map((file) => ({ id: nextPendingFileId(), file })),
    ]);
  }, []);

  const removePendingFile = useCallback((id: string) => {
    setPendingFiles((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const handleSubmit = useCallback(async () => {
    const trimmedBody = draft.trim();
    const filesToUpload = pendingFiles;
    if (isSending) return;
    if (!trimmedBody && filesToUpload.length === 0) return;

    // Synthesize a placeholder body when the user only attached files. The
    // body is required by the comment endpoint and gives the agent a hint
    // that it should read the attachments.
    const messageBody =
      trimmedBody.length > 0
        ? trimmedBody
        : `Attached ${filesToUpload.length} file${filesToUpload.length === 1 ? "" : "s"}:\n${filesToUpload
            .map((entry) => `- ${entry.file.name}`)
            .join("\n")}`;

    setIsSending(true);
    setSendError(null);
    try {
      const newMessage = await directMessagesApi.sendMessage(
        companyId,
        agent.id,
        messageBody,
      );

      // Upload each attachment linked to the new comment. Failures here are
      // surfaced but the message itself is already posted.
      const messageThreadId = newMessage.threadId ?? threadId;
      const uploaded: DirectMessageAttachment[] = [];
      if (messageThreadId && filesToUpload.length > 0) {
        for (const entry of filesToUpload) {
          const attachment = await issuesApi.uploadAttachment(
            companyId,
            messageThreadId,
            entry.file,
            newMessage.id,
          );
          uploaded.push({
            id: attachment.id,
            contentType: attachment.contentType,
            byteSize: attachment.byteSize,
            originalFilename: attachment.originalFilename,
            contentPath: attachment.contentPath ?? `/api/attachments/${attachment.id}/content`,
            createdAt:
              typeof attachment.createdAt === "string"
                ? attachment.createdAt
                : new Date(attachment.createdAt).toISOString(),
          });
        }
      }

      // Optimistically append, then refresh from the server.
      queryClient.setQueryData(
        queryKeys.directMessages.thread(companyId, agent.id),
        (
          prev:
            | {
                thread: { id: string; agentId: string; userId: string; companyId: string; createdAt: string; updatedAt: string };
                messages: DirectMessage[];
              }
            | undefined,
        ) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m.id === newMessage.id)) return prev;
          return {
            ...prev,
            messages: [...prev.messages, { ...newMessage, attachments: uploaded }],
          };
        },
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.directMessages.list(companyId) });
      queryClient.invalidateQueries({
        queryKey: queryKeys.directMessages.thread(companyId, agent.id),
      });

      setDraft("");
      setPendingFiles([]);
      composerRef.current?.focus();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setIsSending(false);
    }
  }, [agent.id, companyId, draft, isSending, pendingFiles, queryClient, threadId]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== "Enter") return;
      // Cmd/Ctrl+Enter submits — plain Enter (and Shift+Enter) inserts a newline.
      // Matches the standardized behavior across every input in the app.
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      void handleSubmit();
    },
    [handleSubmit],
  );

  const onPaste = useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(files);
    },
    [addFiles],
  );

  const onDrop = useCallback(
    (event: React.DragEvent<HTMLFormElement>) => {
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(files);
    },
    [addFiles],
  );

  return (
    <>
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-border px-5 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted/40 text-muted-foreground">
          <AgentIcon icon={agent.icon} className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{agent.name}</h2>
          <p className="truncate text-xs text-muted-foreground">{agent.role || "Agent"}</p>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-5 py-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <p className="text-sm font-medium">Start a direct conversation with {agent.name}.</p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Messages here are private to you and live outside the ticket stream. Attach files for the agent to analyze.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {messages.map((message) => {
              const isMine =
                message.authorUserId !== null
                && (currentUserId ? message.authorUserId === currentUserId : true);
              return (
                <li
                  key={message.id}
                  className={cn("flex", isMine ? "justify-end" : "justify-start")}
                >
                  <div
                    className={cn(
                      "max-w-[75%] rounded-lg border px-3 py-2 text-sm",
                      isMine
                        ? "border-primary/25 bg-primary/[0.07]"
                        : "border-border bg-card",
                    )}
                  >
                    <div className="flex items-baseline gap-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                      <span className="font-medium">{isMine ? "You" : agent.name}</span>
                      <span>{relativeTime(message.createdAt)}</span>
                    </div>
                    {message.body ? (
                      <div className="mt-1">
                        <MarkdownBody className="text-sm">{message.body}</MarkdownBody>
                      </div>
                    ) : null}
                    {message.attachments.length > 0 ? (
                      <div className="mt-2 flex flex-col gap-1.5">
                        {message.attachments.map((attachment) => (
                          <AttachmentPreview key={attachment.id} attachment={attachment} />
                        ))}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
        className="border-t border-border px-5 py-3"
      >
        {pendingFiles.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {pendingFiles.map((entry) => (
              <span
                key={entry.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-xs"
                title={entry.file.name}
              >
                <Paperclip className="h-3 w-3 text-muted-foreground" />
                <span className="max-w-[160px] truncate">{entry.file.name}</span>
                <span className="text-muted-foreground/70">{formatFileSize(entry.file.size)}</span>
                <button
                  type="button"
                  onClick={() => removePendingFile(entry.id)}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={`Remove ${entry.file.name}`}
                  disabled={isSending}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-2 rounded-md border border-border bg-card focus-within:border-primary/40">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files);
              if (event.target) event.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            className="ml-1 mb-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground disabled:opacity-50"
            aria-label="Attach files"
            title="Attach files"
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <textarea
            ref={composerRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            placeholder={`Message ${agent.name}…`}
            rows={2}
            className="block w-full resize-none bg-transparent py-2 pr-3 text-sm outline-none placeholder:text-muted-foreground/60"
          />
        </div>
        <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground/70">
          <span>Cmd/Ctrl+Enter to send · drop or paste files to attach</span>
          {sendError ? (
            <span className="text-destructive">{sendError}</span>
          ) : isSending ? (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" />
              Sending…
            </span>
          ) : null}
        </div>
      </form>
    </>
  );
}

const IMAGE_CONTENT_TYPES = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif|heic)$/i;

function AttachmentPreview({ attachment }: { attachment: DirectMessageAttachment }) {
  const isImage = IMAGE_CONTENT_TYPES.test(attachment.contentType);
  const label = attachment.originalFilename || "attachment";
  if (isImage) {
    return (
      <a
        href={attachment.contentPath}
        target="_blank"
        rel="noreferrer"
        className="block overflow-hidden rounded-md border border-border"
      >
        <img
          src={attachment.contentPath}
          alt={label}
          className="max-h-48 w-auto max-w-full object-contain bg-muted/30"
        />
      </a>
    );
  }
  return (
    <a
      href={attachment.contentPath}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-2 rounded-md border border-border bg-muted/30 px-2 py-1 text-xs no-underline text-inherit hover:bg-muted/50"
      title={label}
    >
      <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="max-w-[260px] truncate font-medium">{label}</span>
      <span className="text-muted-foreground/70">{formatFileSize(attachment.byteSize)}</span>
    </a>
  );
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
