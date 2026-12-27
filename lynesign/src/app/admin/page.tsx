import Link from "next/link";

import { listOrganizations } from "@/lib/admin/organizations";
import { PageHeader } from "@/components/app/page-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { orgFacts } from "@/app/admin/facts";

export const metadata = { title: "Organizations" };

/** Every organization on the platform, newest first. */
export default async function AdminOrganizationsPage() {
  const rows = (await listOrganizations()).map((org) => ({ org, facts: orgFacts(org) }));
  // A free account has one fact more, its reason, which comes last.
  const columns = rows.reduce<ReturnType<typeof orgFacts>>(
    (longest, { facts }) => (facts.length > longest.length ? facts : longest),
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizations"
        description="Every account on the platform. Open one to change its plan or its access."
      />

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            {columns.map(({ label }) => (
              <TableHead key={label}>{label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ org, facts }) => (
            <TableRow key={org.id}>
              <TableCell>
                <Link
                  href={`/admin/organizations/${org.id}`}
                  className="font-medium text-navy underline-offset-4 hover:underline"
                >
                  {org.name}
                </Link>
              </TableCell>
              {/* The reason runs to 200 characters, so unlike the rest it wraps. */}
              {columns.map(({ label }, column) => (
                <TableCell
                  key={label}
                  className={label === "Free because" ? "min-w-48 whitespace-normal" : undefined}
                >
                  {facts[column]?.value}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
