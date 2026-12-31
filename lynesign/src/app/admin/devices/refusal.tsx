/** Why the server refused a change. */
export function Refusal({ children }: { children: string }) {
  return (
    <p
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}
