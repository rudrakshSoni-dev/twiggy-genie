import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { SignIn } from "./sign-in";

export default async function Home() {
  if (await getSession()) redirect("/chat");
  return (
    <main className="landing">
      <header>
        <h1>
          Twiggy <span>Genie</span>
        </h1>
        <p>Tell Genie what you feel like eating. It knows your diet and allergies, and it never orders without asking you first.</p>
      </header>
      <SignIn />
    </main>
  );
}
