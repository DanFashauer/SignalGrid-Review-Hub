import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LifeBuoy, Home, List, Activity, Plug } from "lucide-react";
// The default Access-support tab is lightweight and loads eagerly for an instant
// first paint; the other monitoring tabs (and the charting library on Overview)
// load on demand the first time they're opened.
import AccessSupport from "@/pages/AccessSupport";
const Overview = lazy(() => import("@/pages/Overview"));
const Decisions = lazy(() => import("@/pages/Decisions"));
const Signals = lazy(() => import("@/pages/Signals"));
const Integrations = lazy(() => import("@/pages/Integrations"));

function MainLayout() {
  // This PWA is an operator/support surface on iOS/Android (per
  // docs/EMBEDDED_UX_PRINCIPLE.md the end user never opens a SignalGrid app).
  // Default to Access support — a support lead's window into worker sessions.
  const [activeTab, setActiveTab] = useState("access");

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-background text-foreground overflow-hidden">
      <div className="flex-1 overflow-hidden relative">
        <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading…</div>}>
          {activeTab === "access" && <AccessSupport />}
          {activeTab === "overview" && <Overview />}
          {activeTab === "decisions" && <Decisions />}
          {activeTab === "signals" && <Signals />}
          {activeTab === "integrations" && <Integrations />}
        </Suspense>
      </div>

      <div className="h-14 shrink-0 bg-card border-t border-border flex items-center justify-around pb-safe">
        <TabButton icon={<LifeBuoy size={20} />} label="Support" active={activeTab === "access"} onClick={() => setActiveTab("access")} />
        <TabButton icon={<Home size={20} />} label="Overview" active={activeTab === "overview"} onClick={() => setActiveTab("overview")} />
        <TabButton icon={<List size={20} />} label="Decisions" active={activeTab === "decisions"} onClick={() => setActiveTab("decisions")} />
        <TabButton icon={<Activity size={20} />} label="Signals" active={activeTab === "signals"} onClick={() => setActiveTab("signals")} />
        <TabButton icon={<Plug size={20} />} label="Integrations" active={activeTab === "integrations"} onClick={() => setActiveTab("integrations")} />
      </div>
    </div>
  );
}

function TabButton({ icon, label, active, onClick }: { icon: React.ReactNode, label: string, active: boolean, onClick: () => void }) {
  return (
    <button 
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex flex-col items-center justify-center w-full h-full space-y-1 active:scale-95 transition-transform ${active ? "text-primary" : "text-muted-foreground"}`}
    >
      {icon}
      <span className="text-[10px] font-medium">{label}</span>
    </button>
  );
}

// The tabs' data hooks are generated into @workspace/api-client-react on top of
// react-query; this QueryClient is the data path (see the desktop App.tsx note).
const queryClient = new QueryClient();

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <MainLayout />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
