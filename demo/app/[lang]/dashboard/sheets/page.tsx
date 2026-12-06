import { getDictionary, type Locale } from "@/lib/i18n";
import { redirect } from "next/navigation";

export default async function SheetsPage({
  params: { lang },
}: {
  params: { lang: Locale };
}) {
  redirect(`/${lang}/dashboard/sheets/students`);
  return null;
}