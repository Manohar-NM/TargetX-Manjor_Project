import { useEffect, type ComponentType } from "react";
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
import Dashboard from "./pages/Dashboard";
import About from "./pages/About";
import Login from "./pages/Login";

function ProtectedRoute({ component: PageComponent }: { component: ComponentType }) {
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

  return <PageComponent />;
}

function PublicAuthRoute({ initialMode }: { initialMode: "login" | "register" }) {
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

function Router() {
  const [location] = useLocation();

  return (
    <AnimatePresence mode="wait">
      <PageTransition key={location}>
        <Switch location={location}>
          <Route path="/" component={Landing} />
          <Route path="/home">{() => <ProtectedRoute component={Home} />}</Route>
          <Route path="/pipeline">{() => <ProtectedRoute component={Pipeline} />}</Route>
          <Route path="/dashboard">{() => <ProtectedRoute component={Dashboard} />}</Route>
          <Route path="/about" component={About} />
          <Route path="/login">{() => <PublicAuthRoute initialMode="login" />}</Route>
          <Route path="/register">{() => <PublicAuthRoute initialMode="register" />}</Route>
          <Route path="/404" component={NotFound} />
          <Route component={NotFound} />
        </Switch>
      </PageTransition>
    </AnimatePresence>
  );
}

function App() {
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
