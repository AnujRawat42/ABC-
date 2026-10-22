import PlacementsPage from "../placements/page";

export default async function LiveLinksPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const { add } = await searchParams;
  return PlacementsPage({ searchParams: Promise.resolve({ view: "live", add }) });
}
