import { currentMember } from "@/lib/auth";
import HouseholdApp from "@/components/household-app";
import Login from "@/components/login";
export const dynamic = "force-dynamic";
export default async function Page() {
  const member = await currentMember();
  return member ? <HouseholdApp /> : <Login localInvite={process.env.NODE_ENV !== "production" && !process.env.HOUSEHOLD_INVITE_CODE} />;
}
