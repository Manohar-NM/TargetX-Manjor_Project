import { useEffect, type ComponentType } from "react";
import { type PluginListenerHandle } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { isNativeApk } from "@/lib/platform";
import { AnimatePresence, MotionConfig } from "framer-motion";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import PageTransition from "@/components/PageTransition";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ProjectProvider } from "./contexts/ProjectContext";
import { ThemeProvider } from "./contexts/ThemeContext";

import Landing from "./pages/Landing";
import Home from "./pages/Home";
import Pipeline from "./pages/Pipeline";
import PipelineExecution from "./pages/PipelineExecution";
import Results from "./pages/Results";
import Dashboard from "./pages/Dashboard";
import About from "./pages/About";
import Login from "./pages/Login";

function ProtectedRoute({
  component: PageComponent,
  params,
}: {
  component: ComponentType<{ params?: { projectId?: string } }>;
  params?: { projectId?: string };
}) {
  const { loading, isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!loading && !isAuthenticated) {
      if (import.meta.env.VITE_OAUTH_PORTAL_URL) {
        startLogin();
      } else {
        setLocation("/login");
      }
    }
  }, [loading, isAuthenticated, setLocation]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-zinc-600">
        <div className="flex items-center gap-3 text-sm font-medium">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-[#0F766E]" />
          <span>Verifying session...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return <PageComponent params={params} />;
}

function PublicAuthRoute({
  initialMode,
}: {
  initialMode: "login" | "register";
}) {
  const { loading, isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!loading && isAuthenticated) {
      setLocation("/home");
    }
  }, [loading, isAuthenticated, setLocation]);

  if (!loading && isAuthenticated) {
    return null;
  }

  return <Login initialMode={initialMode} />;
}

const KNOWN_ROUTES = [
  "/",
  "/home",
  "/pipeline",
  "/pipeline/execution",
  "/results",
  "/dashboard",
  "/about",
  "/login",
  "/register",
  "/404",
] as const;

export function normalizeRoutePath(rawPath: string): string {
  const cleaned =
    rawPath.replace(/[*`),.\]]+$/g, "").replace(/\/+$/, "") || "/";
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
    <AnimatePresence mode="wait">
      <PageTransition key={normalized}>
        <Switch location={normalized}>
          {/* Public landing page */}
          <Route path="/" component={Landing} />

          {/* Authenticated home */}
          <Route path="/home">
            {() => <ProtectedRoute component={Home} />}
          </Route>

          {/* Authenticated scientific pipeline */}
          <Route path="/pipeline">
            {() => <ProtectedRoute component={Pipeline} />}
          </Route>

          {/* Pipeline execution */}
          <Route path="/pipeline/execution/:projectId">
            {(params) => <ProtectedRoute component={PipelineExecution} params={params} />}
          </Route>

          <Route path="/pipeline/execution">
            {() => <ProtectedRoute component={PipelineExecution} />}
          </Route>

          {/* Scientific results */}
          <Route path="/results/:projectId">
            {(params) => <ProtectedRoute component={Results} params={params} />}
          </Route>

          <Route path="/results">
            {() => <ProtectedRoute component={Results} />}
          </Route>

          {/* Dashboard */}
          <Route path="/dashboard/:projectId">
            {(params) => <ProtectedRoute component={Dashboard} params={params} />}
          </Route>

          <Route path="/dashboard">
            {() => <ProtectedRoute component={Dashboard} />}
          </Route>

          {/* Public information page */}
          <Route path="/about" component={About} />

          {/* Authentication */}
          <Route path="/login">
            {() => <PublicAuthRoute initialMode="login" />}
          </Route>

          <Route path="/register">
            {() => <PublicAuthRoute initialMode="register" />}
          </Route>

          <Route path="/404" component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </PageTransition>
    </AnimatePresence>
  );
}

function App() {
  useEffect(() => {
    if (!isNativeApk()) return;

    document.documentElement.classList.add("capacitor-app");

    let mounted = true;
    let backHandle: PluginListenerHandle | null = null;

    void CapacitorApp.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack && window.history.length > 1) {
        window.history.back();
      } else {
        void CapacitorApp.exitApp();
      }
    }).then((handle) => {
      if (mounted) {
        backHandle = handle;
      } else {
        void handle.remove();
      }
    });

    return () => {
      mounted = false;
      document.documentElement.classList.remove("capacitor-app");
      void backHandle?.remove();
    };
  }, []);

  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ThemeProvider defaultTheme="light">
          <ProjectProvider>
            <TooltipProvider>
              <Toaster />
              <Router />
            </TooltipProvider>
          </ProjectProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}

export default App;