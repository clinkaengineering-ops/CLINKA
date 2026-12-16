"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/UI";
import { IconSearch } from "@/components/Icons";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { MessageBubble } from "@/features/messages/components/MessageBubble";
import { MessageAttachment } from "@/features/messages/components/MessageAttachment";
import type { ChatMessage } from "@/features/messages/types";
import {
  fetchAdminConversationMessages,
  fetchAdminConversations,
  type AdminConversationItem,
  type AdminChatMessage,
} from "../api/admin.api";

const PAGE_SIZE = 50;

function axiosMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message ?? e?.message ?? fallback;
}

function toChatMessage(msg: AdminChatMessage): ChatMessage {
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    content: msg.content,
    attachmentUrl: msg.attachmentUrl,
    attachmentName: msg.attachmentName,
    attachmentMime: msg.attachmentMime,
    attachmentDuration: msg.attachmentDuration,
    createdAt: msg.createdAt,
    sender: msg.sender,
  };
}

/**
 * Read-only view of every conversation on the platform (opening one is written
 * to the audit log). Most recently active chats first; newest messages shown,
 * with "load earlier messages" for long chats.
 */
export function AdminChatViewer() {
  const { t, lang } = useI18n();
  const locale = lang === "ar" ? "ar-EG" : "en-US";
  const [conversations, setConversations] = useState<AdminConversationItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AdminChatMessage[]>([]);
  const [msgPage, setMsgPage] = useState(1);
  const [msgPages, setMsgPages] = useState(1);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async (q?: string) => {
    setLoadingList(true);
    setListError(null);
    try {
      const page = await fetchAdminConversations(1, 100, q);
      setConversations(page.conversations);
      setActiveId((prev) =>
        prev != null && page.conversations.some((c) => c.id === prev) ? prev : page.conversations[0]?.id ?? null,
      );
    } catch (err) {
      setListError(axiosMessage(err, t("ui.requestFailed")));
    } finally {
      setLoadingList(false);
    }
  }, [t]);

  // Search across the whole platform (debounced).
  useEffect(() => {
    const id = window.setTimeout(() => loadConversations(search.trim() || undefined), search ? 350 : 0);
    return () => window.clearTimeout(id);
  }, [search, loadConversations]);

  // Open a conversation: its newest messages.
  useEffect(() => {
    if (activeId == null) return;
    let cancelled = false;
    setLoadingMessages(true);
    setMessages([]);
    fetchAdminConversationMessages(activeId, 1, PAGE_SIZE)
      .then((page) => {
        if (cancelled) return;
        setMessages(page.messages);
        setMsgPage(1);
        setMsgPages(page.totalPages || 1);
        window.setTimeout(() => bottomRef.current?.scrollIntoView?.({ block: "end" }), 0);
      })
      .catch((err) => {
        if (!cancelled) setListError(axiosMessage(err, t("ui.requestFailed")));
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, t]);

  async function loadEarlier() {
    if (activeId == null || msgPage >= msgPages) return;
    setLoadingMessages(true);
    try {
      const page = await fetchAdminConversationMessages(activeId, msgPage + 1, PAGE_SIZE);
      setMessages((prev) => [...page.messages, ...prev]);
      setMsgPage(msgPage + 1);
    } catch (err) {
      setListError(axiosMessage(err, t("ui.requestFailed")));
    } finally {
      setLoadingMessages(false);
    }
  }

  const activeConv = conversations.find((c) => c.id === activeId) ?? null;

  return (
    <Card className="overflow-hidden h-[min(78vh,720px)] flex flex-col">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold">{t("adm.chats.title")}</h2>
          <p className="text-sm text-slate-500 mt-0.5">{t("adm.chats.subtitle")}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => loadConversations(search.trim() || undefined)}>
          {t("adm.refresh")}
        </Button>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[300px_1fr]">
        <aside className="border-e border-slate-200 dark:border-slate-800 flex flex-col min-h-0">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800">
            <div className="relative">
              <IconSearch
                width={14}
                height={14}
                className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("adm.chats.searchPh")}
                aria-label={t("adm.chats.searchPh")}
                className="w-full h-9 ps-9 pe-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-sm"
              />
            </div>
            {!loadingList && (
              <p className="mt-2 text-xs text-slate-500">{t("adm.chats.count", { n: conversations.length })}</p>
            )}
          </div>
          <div className="flex-1 overflow-y-auto">
            {loadingList ? (
              <p className="p-4 text-sm text-slate-500">{t("common.loading")}</p>
            ) : listError && conversations.length === 0 ? (
              <p className="p-4 text-sm text-rose-500">{listError}</p>
            ) : conversations.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">{t("adm.chats.none")}</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  className={cn(
                    "w-full text-start p-3 border-b border-slate-100 dark:border-slate-800 transition",
                    activeId === c.id
                      ? "bg-electric-500/10 border-s-2 border-s-brand-teal"
                      : "hover:bg-slate-50 dark:hover:bg-slate-900/50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold truncate">
                      {c.projectId ? c.projectTitle : t("adm.chats.general")}
                    </p>
                    <span className="shrink-0 text-[10px] text-slate-400">
                      {new Date(c.lastMessageAt).toLocaleDateString(locale, { day: "numeric", month: "short" })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 truncate">
                    {c.clientName} ↔ {c.engineerName}
                  </p>
                  <p className="text-xs text-slate-400 mt-1 truncate">
                    {c.lastMessage ?? t("adm.chats.noMessages")} · {t("adm.chats.msgs", { n: c.messageCount })}
                  </p>
                </button>
              ))
            )}
          </div>
        </aside>

        <main className="flex flex-col min-h-0 bg-slate-50/50 dark:bg-slate-950/40">
          {!activeConv ? (
            <p className="flex-1 flex items-center justify-center text-sm text-slate-500">
              {t("msg.selectConversation")}
            </p>
          ) : (
            <>
              <div className="p-3 border-b border-slate-200 dark:border-slate-800 shrink-0 bg-white dark:bg-slate-900">
                <p className="font-semibold text-sm">
                  {activeConv.projectId ? activeConv.projectTitle : t("adm.chats.general")}
                </p>
                <p className="text-xs text-slate-500">
                  {activeConv.clientName} ({t("adm.role.CLIENT")}) · {activeConv.engineerName} ({t("adm.role.ENGINEER")})
                </p>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {msgPage < msgPages && (
                  <div className="text-center">
                    <Button size="sm" variant="ghost" onClick={loadEarlier} disabled={loadingMessages}>
                      {t("adm.chats.loadEarlier")}
                    </Button>
                  </div>
                )}
                {loadingMessages && messages.length === 0 ? (
                  <p className="text-center text-sm text-slate-500">{t("common.loading")}</p>
                ) : messages.length === 0 ? (
                  <p className="text-center text-sm text-slate-500">{t("adm.chats.noMessages")}</p>
                ) : (
                  messages.map((msg) => {
                    const chat = toChatMessage(msg);
                    const isClient = msg.senderId === activeConv.clientId;
                    return (
                      <MessageBubble
                        key={msg.id}
                        side={isClient ? "them" : "me"}
                        name={msg.sender.name}
                        time={new Date(msg.createdAt).toLocaleString(locale, {
                          day: "numeric",
                          month: "short",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      >
                        <MessageAttachment message={chat} side={isClient ? "them" : "me"} />
                        {msg.content.trim() ? (
                          <p dir="auto" className="whitespace-pre-wrap break-words">{msg.content}</p>
                        ) : null}
                      </MessageBubble>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>
            </>
          )}
        </main>
      </div>
    </Card>
  );
}
