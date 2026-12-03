import { useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/Button.tsx";

export function UnavailablePage({ message }: { readonly message: string }) {
  const navigate = useNavigate();
  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-body text-fg-secondary">{message}</p>
      <Button variant="secondary" onClick={() => void navigate({ to: "/" })}>
        Back to home
      </Button>
    </section>
  );
}
