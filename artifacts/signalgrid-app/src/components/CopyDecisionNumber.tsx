import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";

/** Copies a whole decision number, to compare it with the one on the phone. */
export function CopyDecisionNumber({ id }: { id: string }) {
  async function copy() {
    try {
      // Absent when the page is not served over HTTPS or from localhost.
      await navigator.clipboard.writeText(id);
      toast({ title: "Decision number copied" });
    } catch {
      toast({ variant: "destructive", title: "Decision number not copied", description: "Select the number and copy it by hand." });
    }
  }
  return (
    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={`Copy decision number ${id}`} onClick={copy}>
      <Copy aria-hidden="true" />
    </Button>
  );
}
