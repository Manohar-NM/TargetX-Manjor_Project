import { useLocation } from "wouter";
import { ChartBar, FileText, GitFork, House } from "@phosphor-icons/react";

const mobileNavItems = [
  { path: "/home", label: "Home", icon: House },
  { path: "/pipeline", label: "Pipeline", icon: GitFork },
  { path: "/results", label: "Results", icon: FileText },
  { path: "/dashboard", label: "Dashboard", icon: ChartBar },
];

function isRouteActive(currentPath: string, itemPath: string): boolean {
  if (itemPath === "/results") {
    return currentPath === "/results" || currentPath.startsWith("/results/");
  }
  if (itemPath === "/dashboard") {
    return currentPath === "/dashboard" || currentPath.startsWith("/dashboard/");
  }
  if (itemPath === "/pipeline") {
    return currentPath === "/pipeline" || currentPath.startsWith("/pipeline/");
  }
  return currentPath === itemPath;
}

export default function MobileBottomNav() {
  const [location, setLocation] = useLocation();

  return (
    <nav
      aria-label="Mobile app navigation"
      className="fixed bottom-0 inset-x-0 z-40 border-t border-zinc-200/80 bg-white/95 backdrop-blur-md apk-safe-bottom"
    >
      <div className="mx-auto grid max-w-lg grid-cols-4 gap-1 px-2 pt-1.5">
        {mobileNavItems.map((item) => {
          const active = isRouteActive(location, item.path);
          const Icon = item.icon;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => setLocation(item.path)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 transition-colors ${
                active
                  ? "bg-teal-50/80 text-[#0F766E] font-semibold"
                  : "text-zinc-600 hover:text-zinc-950"
              }`}
            >
              <Icon size={20} weight={active ? "bold" : "regular"} />
              <span className="font-sans text-[11px] leading-none">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
