import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { Chat } from "./chat";

export default async function ChatPage() {
  const session = await getSession();
  if (!session) redirect("/");
  return <Chat name={session.name} />;
}
