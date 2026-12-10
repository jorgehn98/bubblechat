import { requireAdmin } from "../_auth/access";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: await fetch(`/titles/${id}`).then((r) => r.text()) };
}

export default async function Page() {
  await requireAdmin();
  return "checked";
}
