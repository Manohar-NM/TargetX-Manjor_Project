import { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ProjectProvider } from "./contexts/ProjectContext";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Pipeline from "./pages/Pipeline";
import PipelineExecution from "./pages/PipelineExecution";
import Results from "./pages/Results";
import Dashboard from "./pages/Dashboard";
import About from "./pages/About";

const KNOWN_ROUTES = [
  "/",
  "/pipeline",
  "/pipeline/execution",
  "/results",
  "/dashboard",
  "/about",
  "/404",
] as const;

export function normalizeRoutePath(rawPath: string): string {
  const cleaned = rawPath.replace(/[*`),.\]]+$/g, "").replace(/\/+$/, "") || "/";
  const lower = cleaned.toLowerCase();
  const matched = KNOWN_ROUTES.find((r) => r === lower);
  return matched ?? cleaned;
}

function Router() {
  const [location, setLocation] = useLocation();
  const normalized = normalizeRoutePath(location);

  useEffect(() => {
    if (normalized !== location) {
      setLocation(normalized, { replace: true });
    }
  }, [location, normalized, setLocation]);

  return (
    <Switch location={normalized}>
      <Route path="/" component={Home} />
      <Route path="/pipeline" component={Pipeline} />
      <Route path="/pipeline/execution/:projectId" component={PipelineExecution} />
      <Route path="/pipeline/execution" component={PipelineExecution} />
      <Route path="/results/:projectId" component={Results} />
      <Route path="/results" component={Results} />
      <Route path="/dashboard" component={Dashboard} />
      <Route path="/about" component={About} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <ProjectProvider>
          <TooltipProvider>
            <Toaster />
            <Router />
          </TooltipProvider>
        </ProjectProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
