import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { SignIn } from "./sign-in";

export default async function Home() {
  if (await getSession()) redirect("/chat");
  return <SignIn />;
}
