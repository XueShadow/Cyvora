import type { Metadata } from "next";
import { SectionPage } from "@/components/section-page";

type Props = {
  params: Promise<{ section: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { section } = await params;
  return { title: section.replaceAll("-", " ") };
}

export default async function SectionRoute({ params, searchParams }: Props) {
  const { section } = await params;
  return <SectionPage section={section} searchParams={searchParams} />;
}
