import { api } from "./client";

export interface DirectMessageSummary {
  agentId: string;
  agentName: string;
  agentRole: string;
  agentIcon: string | null;
  agentUrlKey: string;
  threadId: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastAuthor: "user" | "agent" | null;
}

export interface DirectMessageThread {
  id: string;
  agentId: string;
  userId: string;
  companyId: string;
  createdAt: string;
  updatedAt: string;
}

export interface DirectMessageAttachment {
  id: string;
  contentType: string;
  byteSize: number;
  originalFilename: string | null;
  contentPath: string;
  createdAt: string;
}

export interface DirectMessage {
  id: string;
  threadId: string;
  body: string;
  authorAgentId: string | null;
  authorUserId: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: DirectMessageAttachment[];
}

export interface DirectMessageThreadResponse {
  thread: DirectMessageThread;
  messages: DirectMessage[];
}

export const directMessagesApi = {
  listThreads: (companyId: string) =>
    api.get<DirectMessageSummary[]>(`/companies/${companyId}/dm/threads`),

  getThread: (companyId: string, agentId: string) =>
    api.get<DirectMessageThreadResponse>(`/companies/${companyId}/dm/threads/${agentId}`),

  sendMessage: (companyId: string, agentId: string, body: string) =>
    api.post<DirectMessage>(`/companies/${companyId}/dm/threads/${agentId}/messages`, { body }),
};
