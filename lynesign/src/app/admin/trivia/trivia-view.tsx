"use client";

import * as React from "react";
import { toast } from "sonner";

import {
  saveTriviaCategoriesAction,
  setSpotDifferenceAction,
  setTriviaQuestionEnabledAction,
} from "@/app/admin/trivia/actions";
import { categoryName, TRIVIA_CATEGORIES } from "@/lib/trivia/categories";
import type { TriviaRow } from "@/lib/platform/trivia";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function Refusal({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}

/** Keeps the picture puzzles on the screens, or off them. */
export function SpotSwitch({ on }: { on: boolean }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function change() {
    setError(null);
    startTransition(async () => {
      const result = await setSpotDifferenceAction(!on);
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="flex items-center gap-3">
        <p className="text-sm text-body">Puzzles are {on ? "on" : "off"}.</p>
        <Button variant="outline" size="sm" disabled={pending} onClick={change}>
          Switch puzzles {on ? "off" : "on"}
        </Button>
      </div>
    </div>
  );
}

/** Which categories screens are asked from. */
export function CategoriesForm({ selected }: { selected: number[] }) {
  const [ticked, setTicked] = React.useState(() => new Set(selected));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function tick(id: number, on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await saveTriviaCategoriesAction([...ticked].sort((a, b) => a - b));
      if (result.error) {
        setError(result.error);
        return;
      }
      toast.success("Categories saved.");
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {TRIVIA_CATEGORIES.map(({ id, name }) => (
          <label key={id} className="flex items-center gap-2 text-sm">
            <Checkbox
              aria-label={name}
              checked={ticked.has(id)}
              onCheckedChange={(on) => tick(id, on === true)}
            />
            {name}
          </label>
        ))}
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving" : "Save categories"}
      </Button>
    </form>
  );
}

/** Each question with its right answer, and a switch to keep it off the screens. */
export function QuestionTable({ rows }: { rows: TriviaRow[] }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  if (rows.length === 0) return <p className="text-sm text-body">No questions to show.</p>;

  function switchTo(id: string, enabled: boolean) {
    setError(null);
    startTransition(async () => {
      const result = await setTriviaQuestionEnabledAction(id, enabled);
      if (result.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-3">
      {error ? <Refusal>{error}</Refusal> : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Question</TableHead>
            <TableHead>Right answer</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Status</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ id, question, category, answers, correct, enabled }) => (
            <TableRow key={id}>
              <TableCell className="whitespace-normal">{question}</TableCell>
              <TableCell className="whitespace-normal">{answers[correct]}</TableCell>
              <TableCell>{categoryName(category)}</TableCell>
              <TableCell>
                <Badge variant="outline">{enabled ? "On" : "Off"}</Badge>
              </TableCell>
              <TableCell className="text-right">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  aria-label={`Switch ${enabled ? "off" : "on"}: ${question}`}
                  onClick={() => switchTo(id, !enabled)}
                >
                  {enabled ? "Switch off" : "Switch on"}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
