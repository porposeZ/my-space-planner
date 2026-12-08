import {selfHosted} from "@/lib/runtime";
import { requireChatGPTUser } from "./chatgpt-auth";
import Planner from "./planner";
export const dynamic = "force-dynamic";
export default async function Home() { const user = await requireChatGPTUser("/"); return <Planner displayName={user.displayName} userId={user.userId} selfHosted={selfHosted()}/>; }
