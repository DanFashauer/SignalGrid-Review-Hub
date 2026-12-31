import { useEffect, useRef, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import { Grid } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connection } from "@/lib/connection";

const useConnection = () => useSyncExternalStore(connection.subscribe, connection.getState);

/**
 * The gateway console's front door: no page is mounted until the server accepted an
 * access token. Each session gets its own mount (the `key`), so nothing a page read
 * or kept outlives the token it was read with.
 */
export function ConnectionGate({ children }: { children: ReactNode }) {
  const state = useConnection();
  // The back button can bring a left page back with its memory. It comes back closed.
  useEffect(() => {
    window.addEventListener("pagehide", connection.disconnect);
    return () => window.removeEventListener("pagehide", connection.disconnect);
  }, []);
  if (state.kind !== "open") return <Connect checking={state.kind === "checking"} error={state.kind === "closed" ? state.error : null} />;
  return <Opened key={state.session}>{children}</Opened>;
}

// The form is gone once the console opens, so the keyboard starts at the console.
function Opened({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <div ref={ref} tabIndex={-1} className="outline-none">{children}</div>;
}

function Connect({ checking, error }: { checking: boolean; error: string | null }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!checking) field.current?.focus();
  }, [checking]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (checking || !field.current) return;
    const typed = field.current.value;
    // Emptied at once: neither the page nor a password manager keeps it.
    field.current.value = "";
    void connection.connect(typed);
  }

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-8">
      <Card className="border-border w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-2 pb-2">
            <Grid className="w-6 h-6 text-primary" aria-hidden="true" />
            <span className="font-bold text-lg tracking-tight font-mono">SIGNALGRID</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Connect to your server</h1>
          <p id="access-token-note" className="text-sm text-muted-foreground">
            Access token for setup and test. Sign-in with your company account comes later.
          </p>
        </CardHeader>
        <CardContent>
          {/* The field has no name, so a form the browser sends by itself carries no token. */}
          <form onSubmit={submit} autoComplete="off" noValidate className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="access-token">Access token</Label>
              <Input
                ref={field}
                id="access-token"
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore=""
                data-bwignore=""
                data-lpignore="true"
                readOnly={checking}
                aria-invalid={error ? true : undefined}
                aria-describedby="access-token-note access-token-error"
                className="font-mono"
              />
            </div>
            {/* Always mounted, so a new text is announced. */}
            <p id="access-token-error" role="alert" aria-atomic="true" className="min-h-5 text-sm text-status-deny">
              {error}
            </p>
            <Button type="submit" aria-disabled={checking} className="w-full aria-disabled:opacity-50">
              {checking ? "Checking…" : "Connect"}
            </Button>
            <p className="text-xs text-muted-foreground">
              The token stays in the memory of this tab. Reload the page or press Disconnect, and it is forgotten.
            </p>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

/** For the sidebar: whose token this is, and the way out. */
export function ConnectionFooter() {
  const state = useConnection();
  const [, setLocation] = useLocation();
  if (state.kind !== "open") return null;
  return (
    <div className="space-y-2 pb-2">
      <div className="text-xs font-mono text-muted-foreground break-words">
        Token accepted for {state.tenant}, role {state.role}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => {
          // The address can hold a decision number of the session that ends here.
          setLocation("/", { replace: true });
          connection.disconnect();
        }}
      >
        Disconnect
      </Button>
    </div>
  );
}
