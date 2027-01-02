import Board from "@/components/Board";
import { companies, getRoleSnapshot } from "@/lib/jobs";

export const revalidate = 3600;

export default async function Home() {
  const { roles, freshness } = await getRoleSnapshot();
  return <Board roles={roles} freshness={freshness} companies={companies.map(({ slug, name }) => ({ slug, name }))} />;
}
