import { ChangeSetDetailView } from "@/components/cms/content-change-sets";

export default async function CmsChangeSetDetailPage({
  params,
}: {
  params: Promise<{ changeSetId: string }>;
}) {
  const { changeSetId } = await params;
  return <ChangeSetDetailView changeSetId={changeSetId} />;
}
