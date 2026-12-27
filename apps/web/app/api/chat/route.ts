import { convertToModelMessages, type UIMessage } from "ai";
import { connectTwiggy, streamTurn } from "@twiggy/genie";
import { API_URL } from "@/lib/api";
import { mealContext } from "@/lib/meal";
import { getSession } from "@/lib/session";

export const maxDuration = 60;

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { messages } = (await req.json()) as { messages: UIMessage[] };

  const twiggy = await connectTwiggy({ apiUrl: API_URL, token: session.token });
  const result = streamTurn({
    session: twiggy,
    messages: await convertToModelMessages(messages.slice(-40), { ignoreIncompleteToolCalls: true }),
    context: mealContext(),
    onFinish: () => void twiggy.close(),
  });
  return result.toUIMessageStreamResponse({
    onError: (err) => {
      void twiggy.close();
      console.error(err);
      return "Genie hit a problem. Please try again.";
    },
  });
}
