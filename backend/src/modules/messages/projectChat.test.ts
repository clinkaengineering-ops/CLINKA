/** Who reads what in a project's chat (audit of January 2027): engineer A bids and writes, the client hires B. */
import db from "../../config/db";
import { giveProjectChatTo } from "./projectChat";
import { getMessages, getMyConversations } from "./messages.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: {} }));

type Row = Record<string, any>;
const matches = (r: Row, w: Row = {}): boolean =>
  Object.entries(w).every(([k, v]) => {
    if (k === "OR") return (v as Row[]).some((o) => matches(r, o));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("gt" in v) return r[k] > v.gt;
      if ("not" in v) return r[k] !== v.not;
      if ("notIn" in v) return !v.notIn.includes(r[k]);
    }
    return r[k] === v;
  });

let conversations: Row[], messages: Row[];
const say = (conversationId: number, senderId: string, content: string) =>
  messages.push({ id: messages.length + 1, conversationId, senderId, content, attachmentUrl: null, createdAt: new Date(2027, 0, 1, 0, messages.length) });

beforeEach(() => {
  conversations = [{ id: 1, projectId: "p", clientId: "client", engineerId: "A", invitationId: null, clientLastReadAt: null, engineerLastReadAt: null, createdAt: new Date(2027, 0, 1) }];
  messages = [];
  say(1, "A", "my price is 900, and this is how I would do it");
  say(1, "client", "thank you, I will think of it");
  const withMessages = (c: Row) => ({ ...c, project: null, client: { id: "client", name: "Client" }, engineer: { id: c.engineerId, name: c.engineerId }, messages: messages.filter((m) => m.conversationId === c.id).slice(-1) });
  Object.assign(db, {
    conversation: {
      findUnique: async (a: Row) => conversations.find((c) => matches(c, a.where)) ?? null,
      findMany: async (a: Row) => conversations.filter((c) => matches(c, a.where)).map(withMessages),
      create: async (a: Row) => { const c = { id: conversations.length + 1, invitationId: null, clientLastReadAt: null, engineerLastReadAt: null, createdAt: new Date(), ...a.data }; conversations.push(c); return c; },
      update: async (a: Row) => Object.assign(conversations.find((c) => matches(c, a.where))!, a.data),
    },
    message: {
      findMany: async (a: Row) => messages.filter((m) => matches(m, a.where)).reverse(),
      findFirst: async (a: Row) => [...messages].reverse().find((m) => matches(m, a.where)) ?? null,
      count: async (a: Row) => messages.filter((m) => matches(m, a.where)).length,
    },
  });
});
const hire = (engineerId: string, invitationId?: number) => giveProjectChatTo(db as never, { projectId: "p", clientId: "client", engineerId, invitationId });
const texts = async (conversation: number, who: string) => (await getMessages(conversation, who)).messages.map((m) => m.content);

it("the hired engineer gets a chat of their own, with nothing of the other's in it", async () => {
  const chat = await hire("B");
  expect(chat).toMatchObject({ projectId: "p", engineerId: "B" });
  expect(await texts(chat.id, "B")).toEqual([]);
  await expect(getMessages(1, "B")).rejects.toMatchObject({ statusCode: 403 });
});

it("the other engineer and the client keep what they said to each other", async () => {
  await hire("B");
  expect(await texts(1, "A")).toHaveLength(2);
  expect(await texts(1, "client")).toHaveLength(2);
  expect(conversations.filter((c) => c.projectId === "p")).toHaveLength(1);
});

it("the engineer who was already talking goes on in the same chat", async () => {
  expect((await hire("A")).id).toBe(1);
  expect(conversations).toHaveLength(1);
});

it("an engineer invited after another's bid is in the project's chat, and the other is not", async () => {
  const chat = await hire("B", 5);
  expect(chat).toMatchObject({ projectId: "p", engineerId: "B", invitationId: 5 });
  await expect(getMessages(chat.id, "A")).rejects.toMatchObject({ statusCode: 403 });
});

it("a chat handed over in place before this: the present engineer sees only what came after the other's last word", async () => {
  conversations[0].engineerId = "B"; // as it was done
  say(1, "client", "welcome B");
  say(1, "B", "thank you");
  // the client's line between the two was said to A, and came before nothing of A's: only what is past A's last message shows
  expect(await texts(1, "B")).toEqual(["thank you, I will think of it", "welcome B", "thank you"]);
  expect(await texts(1, "client")).toHaveLength(4);
  const before = await getMyConversations("client");
  expect(before[0].lastMessage).toBe("thank you");
});
