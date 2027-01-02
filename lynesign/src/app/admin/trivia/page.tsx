import Link from "next/link";
import { format } from "date-fns";

import { requirePlatform } from "@/lib/auth/context";
import { listTrivia, triviaOverview } from "@/lib/platform/trivia";
import { Heading } from "@/components/app/heading";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CategoriesForm, QuestionTable, SpotSwitch } from "@/app/admin/trivia/trivia-view";

export const metadata = { title: "Trivia" };

const number = new Intl.NumberFormat("en-US");

/** What trivia screens are asked. For an Owner or a Manager. */
export default async function AdminTriviaPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatform("breaks.manage");
  const search = await searchParams;
  const q = typeof search.q === "string" ? search.q : "";
  const asked = typeof search.page === "string" ? Number(search.page) : 1;
  const [{ categories, collectedAt, onHand, spotDifference }, { rows, page, pages }] = await Promise.all([
    triviaOverview(),
    listTrivia(q, asked),
  ]);
  const pageHref = (to: number) =>
    `/admin/trivia?${new URLSearchParams({ ...(q && { q }), page: String(to) })}`;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Trivia"
        description="Screens ask a question or set a picture puzzle between their content, in turn with the weather. Questions are collected once a day from Open Trivia DB."
      />

      <section className="space-y-3">
        <Heading as="h2" lead="Spot the difference" />
        <SpotSwitch on={spotDifference} />
      </section>

      <section className="space-y-3">
        <Heading as="h2" lead="Categories" />
        <CategoriesForm selected={categories} />
      </section>

      <section className="space-y-3">
        <Heading as="h2" lead="Questions" />
        <p className="text-sm text-body">
          {number.format(onHand)} {onHand === 1 ? "question" : "questions"} on hand.{" "}
          {collectedAt
            ? `Last collected ${format(collectedAt, "d MMM yyyy")}.`
            : "Not collected yet. That takes a few minutes with the background worker running."}
        </p>
        <form action="/admin/trivia" method="get" className="flex max-w-md gap-2">
          <Input type="search" name="q" defaultValue={q} aria-label="Search questions" />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <QuestionTable rows={rows} />
        {pages > 1 && (
          <nav className="flex items-center gap-3 text-sm" aria-label="Pages">
            {page > 1 && <Link href={pageHref(page - 1)}>Previous</Link>}
            <span>
              Page {page} of {pages}
            </span>
            {page < pages && <Link href={pageHref(page + 1)}>Next</Link>}
          </nav>
        )}
      </section>
    </div>
  );
}
